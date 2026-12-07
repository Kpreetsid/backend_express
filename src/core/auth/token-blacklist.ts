import { createHash } from 'node:crypto';
import { redisConfig } from '@core/config/env.config';
import { getRedisClient, isRedisReady } from '@core/cache/redis.client';

// Mongo is authoritative for revocation; Redis is an optional early rejection.
export const tokenBlacklistKey = (token: string): string =>
  `${redisConfig.keyPrefix}:blacklist:v2:${createHash('sha256').update(token).digest('hex')}`;

export const TokenBlacklist = {
  async add(token: string, ttlSeconds: number): Promise<void> {
    if (!token || ttlSeconds <= 0 || !isRedisReady()) return;
    await getRedisClient()?.set(tokenBlacklistKey(token), '1', 'EX', ttlSeconds);
  },

  async isBlacklisted(token: string): Promise<boolean> {
    if (!isRedisReady()) return false;
    try {
      return await getRedisClient()?.exists(tokenBlacklistKey(token)) === 1;
    } catch {
      return false;
    }
  },
};
