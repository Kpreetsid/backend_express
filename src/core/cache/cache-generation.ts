import { randomUUID } from 'node:crypto';
import { redisConfig } from '@core/config/env.config';
import { getRedisClient, isRedisReady } from './redis.client';

export const cacheMetrics = { hit: 0, miss: 0, bypass: 0, error: 0 };
export const buildTagKey = (accountId: string, tag: string): string =>
  `${redisConfig.keyPrefix}:generation:v3:${accountId}:${tag}`;

export async function readGenerations(accountId: string, tags: string[]): Promise<string[] | null> {
  const keys = [...new Set(tags)].sort().map(tag => buildTagKey(accountId, tag));
  if (!keys.length) return [];
  const client = getRedisClient();
  if (!client || !isRedisReady()) return null;
  try {
    let versions = await client.mget(...keys);
    if (versions.includes(null)) {
      // Never reuse a default generation: expiry or eviction must not revive old data.
      const writes = client.pipeline();
      for (const [i, key] of keys.entries()) {
        if (versions[i] === null) writes.set(key, randomUUID(), 'EX', 86400, 'NX');
      }
      await writes.exec();
      versions = await client.mget(...keys);
    }
    return versions.every((version): version is string => version !== null) ? versions : null;
  } catch {
    cacheMetrics.error++;
    return null;
  }
}

export async function invalidateGenerations(accountId: string, tags: string[]): Promise<void> {
  if (!accountId || !tags.length || !redisConfig.enabled) return;
  if (!isRedisReady()) { cacheMetrics.error++; return; }
  try {
    // Invalidate by rotating generations, not scanning or deleting cached results.
    await getRedisClient()?.del(...[...new Set(tags)].map(tag => buildTagKey(accountId, tag)));
  } catch {
    cacheMetrics.error++;
  }
}
