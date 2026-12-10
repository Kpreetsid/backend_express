import assert from 'node:assert/strict';
import test from 'node:test';
import type { Request } from 'express';
import { redisConfig } from '@core/config/env.config';
import * as redisClient from '@core/cache/redis.client';
import { controllerCache } from '@core/cache/controller-cache.service';
import { RedisUtils } from '@core/cache/redis.utils';
import { responseCacheState } from './cache-freshness';
import { tokenSessionStore } from '@core/auth/token-session-store';
import { AccountModel } from '@modules/company/models/account.model';
import { SettingsModel } from '@modules/settings/models/settings.model';

const request = (accountId?: string, accountRedisEnabled?: boolean, redis_status?: string) => ({
  companyID: accountId,
  accountRedisEnabled,
  user: accountId ? { _id: 'test-user', account_id: accountId, redis_status } : undefined,
  headers: { accountid: 'unverified-header-account' },
  originalUrl: '/api/fixture'
}) as unknown as Request;

test('global Redis on caches both tenants, ignores legacy opt-outs, and keeps keys and invalidation isolated', async t => {
  const saved = redisConfig.enabled;
  t.after(() => { redisConfig.enabled = saved; });
  redisConfig.enabled = true;
  t.mock.method(responseCacheState, 'read', async () => 'fixture-epoch');
  t.mock.method(responseCacheState, 'begin', async () => undefined);
  t.mock.method(redisClient, 'isRedisReady', () => true);
  const values = new Map<string, unknown>();
  const generations = new Map<string, string>();
  const pipeline = {
    set(key: string, value: string) { if (!generations.has(key)) generations.set(key, value); return this; },
    async exec() { return []; }
  };
  t.mock.method(redisClient, 'getRedisClient', () => ({
    pipeline: () => pipeline,
    mget: async (...keys: string[]) => keys.map(key => generations.get(key) ?? null),
    del: async (...keys: string[]) => keys.forEach(key => generations.delete(key))
  }));
  t.mock.method(RedisUtils, 'get', async (key: string) => values.get(key) ?? null);
  t.mock.method(RedisUtils, 'set', async (key: string, value: unknown) => { values.set(key, value); });
  const read = (req: Request, value: string) => controllerCache.getOrSet(req, {
    namespace: 'global-mode-fixture', operation: 'list', tags: ['assets'],
    loader: async () => value
  });
  const a = request('test-account-A', false, 'disabled'), b = request('test-account-B', true, 'enabled');
  assert.deepEqual(await read(a, 'A data'), { value: 'A data', hit: false, bypass: false });
  assert.deepEqual(await read(b, 'B data'), { value: 'B data', hit: false, bypass: false });
  assert.deepEqual(await read(a, 'unused'), { value: 'A data', hit: true, bypass: false });
  assert.deepEqual(await read(b, 'unused'), { value: 'B data', hit: true, bypass: false });
  await controllerCache.invalidate(a, ['assets']);
  let entered!: () => void;
  let release!: (value: string) => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const stale = controllerCache.getOrSet(a, {
    namespace: 'global-mode-fixture', operation: 'list', tags: ['assets'],
    loader: () => new Promise<string>(resolve => { release = resolve; entered(); })
  });
  await started;
  await controllerCache.invalidate(a, ['assets']);
  release('pre-mutation data');
  await stale;
  assert.deepEqual(await read(a, 'A new'), { value: 'A new', hit: false, bypass: false });
  assert.deepEqual(await read(b, 'unused'), { value: 'B data', hit: true, bypass: false });
});

test('global off, an unavailable connection, and an unverified tenant all bypass the request cache', async t => {
  const saved = redisConfig.enabled;
  t.after(() => { redisConfig.enabled = saved; });
  let ready = true;
  t.mock.method(redisClient, 'isRedisReady', () => ready);
  const get = t.mock.method(RedisUtils, 'get');
  const set = t.mock.method(RedisUtils, 'set');
  const read = (req: Request) => controllerCache.getOrSet(req, {
    namespace: 'global-mode-fixture', operation: 'list', loader: async () => 'database'
  });
  const expected = { value: 'database', hit: false, bypass: true };
  redisConfig.enabled = false;
  assert.deepEqual(await read(request('test-account-A', true, 'enabled')), expected);
  assert.deepEqual(await read(request('test-account-B', false, 'disabled')), expected);
  assert.equal(redisClient.getRedisClient(), null);
  redisConfig.enabled = true;
  ready = false;
  assert.deepEqual(await read(request('test-account-A')), expected);
  ready = true;
  assert.deepEqual(await read(request()), expected);
  assert.equal(get.mock.callCount(), 0);
  assert.equal(set.mock.callCount(), 0);
});

test('session cache follows only the global enable switch and readiness', async t => {
  const config = redisConfig as typeof redisConfig & { sessionEnabled?: boolean };
  const saved = { enabled: config.enabled, oldFlag: config.sessionEnabled };
  t.after(() => {
    config.enabled = saved.enabled;
    if (saved.oldFlag === undefined) delete config.sessionEnabled;
    else config.sessionEnabled = saved.oldFlag;
  });
  config.sessionEnabled = false;
  let ready = true;
  t.mock.method(redisClient, 'isRedisReady', () => ready);
  const load = t.mock.method(RedisUtils, 'get', async () => null);
  config.enabled = false;
  await tokenSessionStore.getAccessSession('test-only-session-input');
  assert.equal(load.mock.callCount(), 0);
  config.enabled = true;
  await tokenSessionStore.getAccessSession('test-only-session-input');
  assert.equal(load.mock.callCount(), 1);
  ready = false;
  await tokenSessionStore.getAccessSession('test-only-session-input');
  assert.equal(load.mock.callCount(), 1);
});

test('company and settings models do not expose or save the retired Redis flag', () => {
  assert.equal(AccountModel.schema.paths.redis_status, undefined);
  assert.equal(SettingsModel.schema.paths.redis_status, undefined);
  const stored = { name: 'Fixture', account_name: 'Fixture', redis_status: 'disabled' };
  for (const legacy of [AccountModel.hydrate(stored), SettingsModel.hydrate(stored),
    new AccountModel(stored), new SettingsModel(stored)]) {
    assert.equal(Object.hasOwn(legacy.toJSON(), 'redis_status'), false);
    assert.equal(Object.hasOwn(legacy.toObject(), 'redis_status'), false);
  }
});
