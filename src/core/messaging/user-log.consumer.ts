import { getRedisClient, isRedisReady } from '@core/cache/redis.client';
import { Types } from 'mongoose';
import { redisConfig } from '@core/config/env.config';
import { randomUUID } from 'node:crypto';
import { UserLogModel } from '@modules/users/models/userLogs.model';
import { USER_LOGS_STREAM_KEY, USER_LOGS_CONSUMER_GROUP } from './user-log.producer';

const CONSUMER_NAME = `consumer-${process.pid}-${randomUUID()}`;
const BATCH_SIZE = 500;
const BLOCK_TIME_MS = 5000;
const RECOVERY_INTERVAL_MS = 30_000;
const CLAIM_AFTER_MS = 60_000;

export class UserLogConsumer {
  private static isRunning = false;
  private static pollTask: Promise<void> | null = null;
  private static consumerClient: any = null;
  private static nextRecovery = 0;
  private static claimCursor = '0-0';
  private static autoClaimAvailable = true;

  private static mainClient: ReturnType<typeof getRedisClient> = null;
  private static pendingStart: Promise<void> | null = null;
  private static readonly onRedisReady = (): void => { void this.startWhenReady(); };

  static async initialize(): Promise<void> {
    if (!redisConfig.legacyAuditDrain) return;
    const mainClient = getRedisClient();
    if (!mainClient) return;
    if (this.mainClient !== mainClient) {
      this.mainClient?.off('ready', this.onRedisReady);
      this.mainClient = mainClient;
      // ioredis can reconnect after a failed initial connection. Do not leave
      // the stream without a consumer once producers begin using Redis again.
      mainClient.on('ready', this.onRedisReady);
    }
    await this.startWhenReady();
  }

  private static async startWhenReady(): Promise<void> {
    const mainClient = this.mainClient;
    if (!mainClient || this.isRunning || !isRedisReady()) return;

    if (!this.pendingStart) {
      this.pendingStart = this.start(mainClient).finally(() => { this.pendingStart = null; });
    }
    await this.pendingStart;
  }

  private static async start(mainClient: NonNullable<ReturnType<typeof getRedisClient>>): Promise<void> {
    try {
      await mainClient.xgroup('CREATE', USER_LOGS_STREAM_KEY, USER_LOGS_CONSUMER_GROUP, '0', 'MKSTREAM');
    } catch (error: unknown) {
      if (!(error instanceof Error) || !error.message.includes('BUSYGROUP')) {
        console.error('[UserLogConsumer] Unable to initialize the Redis consumer group:', error);
        return;
      }
    }

    if (this.mainClient !== mainClient || this.isRunning) return;
    try {
      this.consumerClient = mainClient.duplicate({ commandTimeout: BLOCK_TIME_MS + 2000 });
      this.consumerClient.on('error', (error: Error) =>
        console.warn('[UserLogConsumer] Legacy Redis connection error:', error.name));
      this.nextRecovery = 0;
      this.claimCursor = '0-0';
      this.autoClaimAvailable = true;
      this.isRunning = true;
      this.pollTask = this.poll();
    } catch (error: unknown) {
      console.error('[UserLogConsumer] Unable to start the Redis consumer:', error);
    }
  }

  private static async poll() {
    while (this.isRunning) {
      try {
        if (!this.consumerClient) {
          await new Promise(r => setTimeout(r, 5000));
          continue;
        }

        if (this.consumerClient.status === 'wait') {
           this.consumerClient.connect().catch(() => {});
        }

        if (this.consumerClient.status !== 'ready') {
          await new Promise(r => setTimeout(r, 1000));
          continue;
        }

        if (Date.now() >= this.nextRecovery) {
          this.nextRecovery = Date.now() + RECOVERY_INTERVAL_MS;
          await this.recoverPending(this.consumerClient);
        }

        const results = await this.consumerClient.xreadgroup(
          'GROUP', USER_LOGS_CONSUMER_GROUP, CONSUMER_NAME,
          'COUNT', BATCH_SIZE,
          'BLOCK', BLOCK_TIME_MS,
          'STREAMS', USER_LOGS_STREAM_KEY, '>'
        ) as any[];

        if (results && results.length > 0) {
          const streamData = results[0];
          const messages = streamData[1]; // Array of [messageId, [field1, value1, ...]]

          if (messages.length > 0) {
            await this.processBatch(messages, this.consumerClient);
          }
        }
      } catch (error) {
        console.error('[UserLogConsumer] Error during polling:', error);
        await new Promise(r => setTimeout(r, 2000));
      }
    }
  }

  private static async recoverPending(client: any): Promise<void> {
    if (this.autoClaimAvailable) {
      try {
        const [nextCursor, messages] = await client.xautoclaim(USER_LOGS_STREAM_KEY, USER_LOGS_CONSUMER_GROUP,
          CONSUMER_NAME, CLAIM_AFTER_MS, this.claimCursor, 'COUNT', BATCH_SIZE);
        this.claimCursor = nextCursor;
        if (messages.length) await this.processBatch(messages, client);
        return;
      } catch (error) {
        if (!(error instanceof Error) || !/(?:unknown command|NOPERM).*xautoclaim/i.test(error.message)) throw error;
        this.autoClaimAvailable = false;
        console.warn('[UserLogConsumer] Redis does not allow XAUTOCLAIM; recovering idle pending entries with XPENDING/XCLAIM.');
      }
    }
    // Inclusive ranges also work with Redis 5/6.0. Skip the cursor overlap and
    // scan a bounded page so active consumers keep their visibility window.
    const pending = await client.xpending(USER_LOGS_STREAM_KEY, USER_LOGS_CONSUMER_GROUP,
      this.claimCursor, '+', BATCH_SIZE) as [string, string, number, number][];
    const cursor = this.claimCursor;
    this.claimCursor = pending.length === BATCH_SIZE ? pending[pending.length - 1][0] : '0-0';
    const ids = pending.filter(([id, , idle]) => id !== cursor && idle >= CLAIM_AFTER_MS).map(([id]) => id);
    if (!ids.length) return;
    const messages = await client.xclaim(USER_LOGS_STREAM_KEY, USER_LOGS_CONSUMER_GROUP,
      CONSUMER_NAME, CLAIM_AFTER_MS, ...ids);
    if (messages.length) await this.processBatch(messages, client);
  }

  private static async processBatch(messages: [string, string[]][], client: any): Promise<void> {
    const now = new Date();
    const operations = [];
    const ackIds: string[] = [];
    for (const [messageId, fields] of messages) {
      try {
        const index = fields.indexOf('payload');
        if (index < 0 || index + 1 >= fields.length) throw new Error('Missing payload');
        const payload = JSON.parse(fields[index + 1]);
        // The producer serializes a Mongoose document, including its durable identity.
        if (!payload || !Types.ObjectId.isValid(payload._id)) throw new Error('Missing log identity');
        const log = new UserLogModel(payload);
        await log.validate();
        const { _id, ...data } = log.toObject();
        operations.push({ updateOne: {
          filter: { _id },
          // Acknowledge only after writing. Retrying an already-written entry is a no-op.
          update: { $setOnInsert: { createdAt: now, updatedAt: now, ...data } },
          upsert: true,
          timestamps: false,
        } });
      } catch {
        // Invalid records cannot succeed on retry; never print the payload.
        console.warn(`[UserLogConsumer] Discarding invalid log entry ${messageId}`);
      }
      ackIds.push(messageId);
    }

    // If Mongo throws, valid pending entries remain available for recovery.
    if (operations.length) await UserLogModel.bulkWrite(operations, { ordered: false, writeConcern: { w: 'majority', journal: true } });
    if (ackIds.length) await client.xack(USER_LOGS_STREAM_KEY, USER_LOGS_CONSUMER_GROUP, ...ackIds);
  }

  static async stop(): Promise<void> {
    this.mainClient?.off('ready', this.onRedisReady);
    this.mainClient = null;
    this.isRunning = false;
    await this.pendingStart;
    await this.pollTask;
    this.pollTask = null;
    const client = this.consumerClient;
    this.consumerClient = null;
    if (client) {
      try {
        await client.quit();
      } catch {
        client.disconnect();
      }
    }
  }
}
