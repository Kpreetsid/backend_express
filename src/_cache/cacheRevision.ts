import { randomUUID } from 'crypto';
import { getRedisClient, getRedisConnectionEpoch, isRedisCacheReady, isRedisReady } from '../_config/redis';
import { redisKey } from './redisKeys';
import { AccountModel } from '../models/account.model';

export const cacheMetrics = { hits: 0, misses: 0, bypasses: 0, invalidations: 0, errors: 0, discardedWrites: 0, finalizationFailures: 0 };
const REVISION_TTL = 7200;
let uncertainEpoch: string | undefined;
const uncertain = (): boolean => uncertainEpoch === getRedisConnectionEpoch();
const INITIALIZE = `local v=redis.call('GET',KEYS[1]); if not v then v=ARGV[1]; redis.call('SET',KEYS[1],v,'EX',ARGV[2]); end; return v`;
const READ = `if redis.call('GET',KEYS[1])~=ARGV[1] then return {0,false}; end; return {1,redis.call('GET',KEYS[2])}`;
const WRITE = `if redis.call('GET',KEYS[1])~=ARGV[1] then return 0; end; redis.call('SET',KEYS[2],ARGV[2],'EX',ARGV[3]); return 1`;
export const cacheRevisionKey = (accountId: string): string => redisKey('cache', 'revision', accountId);

export const cacheRevision = {
  async snapshot(accountId: string): Promise<string | null> {
    try {
      const account = await AccountModel.findOne({ _id: accountId, $or: [{ visible: true }, { visible: { $exists: false } }], account_status: { $ne: 'inactive' } })
        .select('+cache_revision +cache_active_writes').read('primary').lean();
      if (!account || Number(account.cache_active_writes || 0) !== 0) return null;
      return String(account.cache_revision || 0);
    } catch { cacheMetrics.errors++; return null; }
  },
  async beginMutation(accountId: string): Promise<void> {
    if (!accountId) throw Object.assign(new Error('Authentication is required'), { status: 401 });
    const result = await AccountModel.updateOne({ _id: accountId, $or: [{ visible: true }, { visible: { $exists: false } }], account_status: { $ne: 'inactive' } },
      { $inc: { cache_revision: 1, cache_active_writes: 1 } }, { timestamps: false });
    if (result.matchedCount !== 1) throw Object.assign(new Error('Account is unavailable'), { status: 409 });
    await this.invalidate(accountId);
  },
  async finishMutation(accountId: string): Promise<void> {
    const result = await AccountModel.updateOne({ _id: accountId, cache_active_writes: { $gt: 0 } },
      { $inc: { cache_revision: 1, cache_active_writes: -1 } }, { timestamps: false });
    if (result.matchedCount !== 1) throw Object.assign(new Error('The update may have completed. Refresh before retrying.'), { status: 503 });
    await this.invalidate(accountId);
  },
  async current(accountId: string): Promise<string | null> {
    if (uncertain()) return null;
    const client = getRedisClient();
    if (!client || !isRedisCacheReady()) return null;
    try {
      return String(await client.eval(INITIALIZE, 1, cacheRevisionKey(accountId), randomUUID(), REVISION_TTL));
    } catch { cacheMetrics.errors++; return null; }
  },
  async invalidate(accountId: string): Promise<void> {
    if (!accountId || !isRedisReady()) return;
    const client = getRedisClient();
    if (!client) return;
    try {
      await client.set(cacheRevisionKey(accountId), randomUUID(), 'EX', REVISION_TTL);
      cacheMetrics.invalidations++;
    } catch {
      // Do not serve old responses after an unconfirmed invalidation. A new
      // connection epoch forces cold response keys before caching resumes.
      uncertainEpoch = getRedisConnectionEpoch();
      cacheMetrics.errors++;
    }
  },
  async read<T>(accountId: string, revision: string, key: string): Promise<T | null> {
    if (uncertain()) return null;
    const client = getRedisClient();
    if (!client || !isRedisCacheReady()) return null;
    try {
      const result = await client.eval(READ, 2, cacheRevisionKey(accountId), key, revision) as [number, string | null];
      return result[0] === 1 && result[1] ? JSON.parse(result[1]) as T : null;
    } catch { cacheMetrics.errors++; return null; }
  },
  async write(accountId: string, revision: string, key: string, value: unknown, ttl: number): Promise<void> {
    if (uncertain()) return;
    const client = getRedisClient();
    if (!client || !isRedisCacheReady()) return;
    try {
      const written = await client.eval(WRITE, 2, cacheRevisionKey(accountId), key, revision, JSON.stringify(value), Math.max(1, Math.min(3600, ttl)));
      if (written !== 1) cacheMetrics.discardedWrites++;
    } catch { cacheMetrics.errors++; }
  }
};
