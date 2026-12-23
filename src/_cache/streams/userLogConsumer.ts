import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type Redis from 'ioredis';
import mongoose from 'mongoose';
import { getRedisClient } from '../../_config/redis';
import { UserLogModel } from '../../models/userLogs.model';
import { userLogStreamMetrics } from './userLogMetrics';
import { persistUserLog } from './userLogPersistence';
import { USER_LOGS_CONSUMER_GROUP, USER_LOGS_DEAD_LETTER_KEY, USER_LOGS_STREAM_KEY } from './userLogProducer';

const CONSUMER_NAME = `consumer-${randomUUID()}`;
const BATCH_SIZE = 50;
const BLOCK_TIME_MS = 1000;
const CLAIM_IDLE_MS = 60_000;
const CLAIM_INTERVAL_MS = 2000;
const RETRY_DELAY_MS = 1000;
const MAX_DEAD_LETTER_LENGTH = 1000;

type StreamEntry = [id: string, fields: string[] | null];
type StreamRead = [key: string, entries: StreamEntry[]][];
type StreamClaim = [cursor: string, entries: StreamEntry[], deletedIds?: string[]];
type PendingEntry = [id: string, consumer: string, idleMs: number, deliveries: number];

// This stream has a single consumer group. Only persisted entries are retired.
const RETIRE_LOGS = `
  local acked = redis.call('XACK', KEYS[1], ARGV[1], unpack(ARGV, 2))
  redis.call('XDEL', KEYS[1], unpack(ARGV, 2))
  return acked
`;

// Check that the entry is still pending to avoid duplicate dead letters when claims overlap.
const DEAD_LETTER_LOG = `
  local id = ARGV[2]
  local pending = redis.call('XPENDING', KEYS[1], ARGV[1], id, id, 1)
  if #pending == 0 then return 0 end
  redis.call('XADD', KEYS[2], 'MAXLEN', ARGV[3], '*',
    'sourceId', id, 'reason', ARGV[4], 'fields', ARGV[5])
  redis.call('XACK', KEYS[1], ARGV[1], id)
  redis.call('XDEL', KEYS[1], id)
  return 1
`;

const hasRedisErrorCode = (error: unknown, code: string): boolean =>
  error instanceof Error && error.message.startsWith(`${code} `);

const autoClaimUnavailable = (error: unknown): boolean =>
  hasRedisErrorCode(error, 'NOPERM') || (error instanceof Error && /^ERR unknown command\b/i.test(error.message));

async function claimWithPendingScan(client: Redis, cursor: string): Promise<StreamClaim> {
  // Redis 5 and 6.0 use inclusive XPENDING ranges. Skip the overlapping cursor entry.
  const pending = await client.xpending(
    USER_LOGS_STREAM_KEY, USER_LOGS_CONSUMER_GROUP, cursor, '+', BATCH_SIZE
  ) as PendingEntry[];
  const nextCursor = pending.length === BATCH_SIZE ? pending[BATCH_SIZE - 1][0] : '0-0';
  const idleIds = pending.filter(([id, , idleMs]) => id !== cursor && idleMs >= CLAIM_IDLE_MS)
    .map(([id]) => id);
  if (!idleIds.length) return [nextCursor, []];

  const entries = await client.xclaim(
    USER_LOGS_STREAM_KEY, USER_LOGS_CONSUMER_GROUP, CONSUMER_NAME, CLAIM_IDLE_MS, ...idleIds
  ) as StreamEntry[];
  return [nextCursor, entries];
}

function parsePayload([id, fields]: StreamEntry): Record<string, unknown> | null {
  if (!fields) return null;
  for (let index = 0; index < fields.length; index += 2) {
    const payload = fields[index + 1];
    if (fields[index] !== 'payload' || payload === undefined) continue;
    try {
      const document = JSON.parse(payload) as unknown;
      if (!document || typeof document !== 'object' || Array.isArray(document)) return null;

      const record = document as Record<string, unknown>;
      // Older producers could enqueue a document without assigning an ObjectId.
      if (!Object.hasOwn(record, '_id')) {
        record._id = createHash('sha256').update(`${USER_LOGS_STREAM_KEY}:${id}`).digest('hex').slice(0, 24);
      }
      return mongoose.isObjectIdOrHexString(record._id) ? record : null;
    } catch {
      return null;
    }
  }
  return null;
}

export class UserLogConsumer {
  private static running = false;
  private static worker: Promise<void> | null = null;

  static async initialize(): Promise<void> {
    if (this.worker) return;
    const mainClient = getRedisClient();
    if (!mainClient) return;

    // Blocking reads must never delay cache, session, or producer commands.
    const commandTimeout = BLOCK_TIME_MS + (mainClient.options.commandTimeout ?? 1000);
    const client = mainClient.duplicate({
      lazyConnect: true,
      enableOfflineQueue: false,
      autoResendUnfulfilledCommands: false,
      commandTimeout,
      socketTimeout: commandTimeout + 100
    });
    client.on('error', () => {}); // Read/connection failures are counted by the loop.
    this.running = true;
    userLogStreamMetrics.consumerRunning = true;
    this.worker = this.poll(client).finally(() => {
      client.disconnect();
      this.running = false;
      this.worker = null;
      userLogStreamMetrics.consumerRunning = false;
      userLogStreamMetrics.consumerReady = false;
    });
  }

  static async stop(): Promise<void> {
    this.running = false;
    await this.worker;
  }

  private static async poll(client: Redis): Promise<void> {
    let groupReady = false;
    let claimCursor = '0-0';
    let nextClaimAt = 0;
    let useAutoClaim = true;
    client.on('close', () => {
      groupReady = false;
      claimCursor = '0-0';
      nextClaimAt = 0;
      useAutoClaim = true;
      userLogStreamMetrics.consumerReady = false;
    });

    const claimPending = async (): Promise<StreamClaim> => {
      if (useAutoClaim) {
        try {
          return await client.xautoclaim(
            USER_LOGS_STREAM_KEY, USER_LOGS_CONSUMER_GROUP, CONSUMER_NAME,
            CLAIM_IDLE_MS, claimCursor, 'COUNT', BATCH_SIZE
          ) as StreamClaim;
        } catch (error) {
          if (!autoClaimUnavailable(error)) throw error;
          useAutoClaim = false;
          claimCursor = '0-0';
        }
      }
      return claimWithPendingScan(client, claimCursor);
    };

    while (this.running) {
      try {
        if (client.status === 'wait' || client.status === 'end') await client.connect();
        if (!this.running) break;
        if (client.status !== 'ready') {
          await delay(RETRY_DELAY_MS);
          continue;
        }
        if (!groupReady) {
          try {
            await client.xgroup('CREATE', USER_LOGS_STREAM_KEY, USER_LOGS_CONSUMER_GROUP, '0', 'MKSTREAM');
          } catch (error) {
            if (!hasRedisErrorCode(error, 'BUSYGROUP')) throw error;
          }
          groupReady = true;
          userLogStreamMetrics.consumerReady = true;
        }
        if (this.running && Date.now() >= nextClaimAt) {
          const [cursor, entries, deletedIds] = await claimPending().catch((error: unknown): StreamClaim => {
            if (hasRedisErrorCode(error, 'NOGROUP')) throw error;
            // Failed recovery is visible and retried periodically while new entries keep flowing.
            userLogStreamMetrics.claimRecoveryFailures += 1;
            userLogStreamMetrics.consumerErrors += 1;
            return ['0-0', []];
          });
          claimCursor = cursor;
          nextClaimAt = cursor === '0-0' ? Date.now() + CLAIM_INTERVAL_MS : 0;
          userLogStreamMetrics.claimed += entries.length;
          userLogStreamMetrics.missingPendingEntries += deletedIds?.length ?? 0;
          await this.processBatch(client, entries);
        }
        if (!this.running) break;

        const result = await client.xreadgroup(
          'GROUP', USER_LOGS_CONSUMER_GROUP, CONSUMER_NAME, 'COUNT', BATCH_SIZE,
          'BLOCK', BLOCK_TIME_MS, 'STREAMS', USER_LOGS_STREAM_KEY, '>'
        ) as StreamRead | null;
        if (result) await this.processBatch(client, result[0][1]);
      } catch {
        groupReady = false;
        claimCursor = '0-0';
        nextClaimAt = 0;
        userLogStreamMetrics.consumerReady = false;
        userLogStreamMetrics.consumerErrors += 1;
        if (this.running) await delay(RETRY_DELAY_MS);
      }
    }
  }

  private static async processBatch(client: Redis, entries: StreamEntry[]): Promise<void> {
    const outcomes = await Promise.allSettled(entries.map(entry => this.persistEntry(client, entry)));
    const persistedIds: string[] = [];
    for (const outcome of outcomes) {
      if (outcome.status === 'rejected') {
        userLogStreamMetrics.consumerErrors += 1;
      } else if (outcome.value) {
        persistedIds.push(outcome.value);
      }
    }
    if (persistedIds.length) {
      await client.eval(RETIRE_LOGS, 1, USER_LOGS_STREAM_KEY, USER_LOGS_CONSUMER_GROUP, ...persistedIds);
    }
  }

  private static async persistEntry(client: Redis, entry: StreamEntry): Promise<string | undefined> {
    const [id, fields] = entry;
    const document = parsePayload(entry);
    if (!document) {
      await this.deadLetter(client, id, fields, 'invalid_payload');
      return;
    }

    try {
      const result = await persistUserLog(new UserLogModel(document));
      if (result === 'duplicate') userLogStreamMetrics.duplicates += 1;
      else userLogStreamMetrics.persisted += 1;
      return id;
    } catch (error) {
      if (error instanceof mongoose.Error.ValidationError) {
        await this.deadLetter(client, id, fields, 'schema_validation');
      } else {
        userLogStreamMetrics.persistenceFailures += 1;
      }
      return;
    }
  }

  private static async deadLetter(client: Redis, id: string, fields: string[] | null, reason: string): Promise<void> {
    const moved = await client.eval(
      DEAD_LETTER_LOG, 2, USER_LOGS_STREAM_KEY, USER_LOGS_DEAD_LETTER_KEY,
      USER_LOGS_CONSUMER_GROUP, id, MAX_DEAD_LETTER_LENGTH, reason, JSON.stringify(fields)
    );
    if (moved === 1) userLogStreamMetrics.deadLettered += 1;
  }
}
