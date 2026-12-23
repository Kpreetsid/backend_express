/**
 * TokenBlacklist — Redis-backed JWT revocation store.
 *
 * On logout, a complete token is hashed and stored in Redis with a TTL matching
 * the token's remaining lifetime. Middleware checks that same token hash.
 *
 * Key pattern: {configured-prefix}:{environment}:blacklist:{sha256-token}
 *
 * This remains an optional cache: a miss or Redis error continues to MongoDB's
 * authoritative token checks in authenticateTokenContext.
 */

import { getRedisClient } from '../../_config/redis';
import crypto from 'crypto';
import { redisKey } from '../redisKeys';

const blacklistKey = (token: string): string => redisKey('blacklist', crypto.createHash('sha256').update(token).digest('hex'));

export const TokenBlacklist = {
  /**
   * Blacklist a token for its remaining lifetime.
   *
   * @param token   - The complete token
   * @param ttlSeconds - Time until the token naturally expires (seconds)
   */
  async add(token: string, ttlSeconds: number): Promise<void> {
    if (ttlSeconds <= 0) return; // already expired — no need to store
    const client = getRedisClient();
    if (!client) throw new Error('Redis unavailable; token could not be blacklisted');
    const key = blacklistKey(token);
    try {
      await client.set(key, '1', 'EX', ttlSeconds);
    } catch {
      throw new Error('Redis blacklist update failed');
    }
  },

  /**
   * Check if a token has been revoked.
   * Redis failures are treated as cache misses; MongoDB remains authoritative.
   *
   * @param token - The complete token
   */
  async isBlacklisted(token: string): Promise<boolean> {
    const client = getRedisClient();
    if (!client) return false;
    try {
      return (await client.exists(blacklistKey(token))) === 1;
    } catch {
      return false;
    }
  },
};
