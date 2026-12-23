import { getRedisClient, isRedisReady } from '../../_config/redis';
import { IUserLog } from '../../models/userLogs.model';
import { redisKey } from '../redisKeys';
import { userLogStreamMetrics } from './userLogMetrics';
import { persistUserLog } from './userLogPersistence';

export const USER_LOGS_STREAM_KEY = redisKey('user', 'logs', 'stream');
export const USER_LOGS_CONSUMER_GROUP = redisKey('user', 'logs', 'group');
export const USER_LOGS_DEAD_LETTER_KEY = redisKey('user', 'logs', 'dead-letter');

const MAX_STREAM_LENGTH = 10_000;
const MAX_PAYLOAD_BYTES = 64 * 1024;
const MAX_PENDING_WRITES = 128;

// The admission check and append must be atomic across API instances.
const ENQUEUE_LOG = `
  if redis.call('XLEN', KEYS[1]) >= tonumber(ARGV[1]) then
    return false
  end
  return redis.call('XADD', KEYS[1], '*', 'payload', ARGV[2])
`;

export class UserLogProducer {
  private static readonly pending = new Set<Promise<void>>();

  /** Queue the document in Redis or persist its original _id directly. */
  static async pushLog(logDocument: IUserLog): Promise<void> {
    if (this.pending.size >= MAX_PENDING_WRITES) {
      userLogStreamMetrics.queueRejected += 1;
      throw new Error('User activity log queue is full');
    }
    const write = this.write(logDocument);
    this.pending.add(write);
    try {
      await write;
    } finally {
      this.pending.delete(write);
    }
  }

  static async drain(): Promise<void> {
    await Promise.allSettled(this.pending);
  }

  private static async write(logDocument: IUserLog): Promise<void> {
    const client = isRedisReady() ? getRedisClient() : null;
    if (client) {
      try {
        const payload = JSON.stringify(logDocument.toObject({ transform: false, virtuals: false }));
        if (Buffer.byteLength(payload) <= MAX_PAYLOAD_BYTES) {
          const id = await client.eval(ENQUEUE_LOG, 1, USER_LOGS_STREAM_KEY, MAX_STREAM_LENGTH, payload);
          if (typeof id === 'string') {
            userLogStreamMetrics.enqueued += 1;
            return;
          }
        }
        userLogStreamMetrics.overflow += 1;
      } catch {
        userLogStreamMetrics.enqueueFailures += 1;
      }
    }

    try {
      const result = await persistUserLog(logDocument);
      userLogStreamMetrics.fallbackWrites += 1;
      if (result === 'duplicate') userLogStreamMetrics.duplicates += 1;
    } catch {
      userLogStreamMetrics.fallbackFailures += 1;
      // The error propagates to the caller without exposing the log document.
      throw new Error('Unable to persist user activity log');
    }
  }
}
