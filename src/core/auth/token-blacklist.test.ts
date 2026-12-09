import assert from 'node:assert/strict';
import test from 'node:test';
import * as redis from '@core/cache/redis.client';
import { TokenBlacklist, tokenBlacklistKey } from './token-blacklist';

test('only the scoped digest reaches Redis; unavailability leaves Mongo authoritative', async t => {
  const token = 'synthetic-session-fixture';
  let ready = true;
  let writeCount = 0;
  const key = tokenBlacklistKey(token);
  assert(!key.includes(token));
  assert.match(key, /:blacklist:v2:[a-f0-9]{64}$/);
  t.mock.method(redis, 'isRedisReady', () => ready);
  t.mock.method(redis, 'getRedisClient', () => ({
    set: async (...args: unknown[]) => { assert.deepEqual(args, [key, '1', 'EX', 20]); writeCount++; },
    exists: async (k: string) => { assert.equal(k, key); return 1; }
  }));
  await TokenBlacklist.add(token, 20);
  assert.equal(await TokenBlacklist.isBlacklisted(token), true);
  ready = false;
  assert.equal(await TokenBlacklist.isBlacklisted(token), false);
  await TokenBlacklist.add(token, 20);
  assert.equal(writeCount, 1);
});
