import type Redis from 'ioredis';
import { redisKey } from './redisKeys';

/** Remove only this deployment's cache entries; sessions and streams survive API restarts. */
export const clearCacheOnStartup = async (client: Redis): Promise<number> => {
  const prefix = `${redisKey('cache')}:`;
  const pattern = `${prefix.replace(/[\\*?[\]]/g, '\\$&')}*`;
  let cursor = '0';
  let removed = 0;
  do {
    const [next, found] = await client.scan(cursor, 'MATCH', pattern, 'COUNT', 200);
    const keys = found.filter(key => key.startsWith(prefix));
    if (keys.length) removed += await client.unlink(...keys);
    cursor = next;
  } while (cursor !== '0');
  return removed;
};
