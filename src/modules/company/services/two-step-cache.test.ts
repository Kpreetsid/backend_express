import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import companyRoutes from '../routes/company.routes';
import { companyService } from './company.service';
import { AccountModel } from '../models/account.model';
import { redisConfig } from '@core/config/env.config';
import * as redisClient from '@core/cache/redis.client';
import * as generations from '@core/cache/cache-generation';
import { RedisUtils } from '@core/cache/redis.utils';
import { responseCacheState } from '@core/cache/cache-freshness';

test('changing two-step policy refreshes an already cached company detail', async t => {
  const accountId = '111111111111111111111111';
  const enabled = redisConfig.enabled; redisConfig.enabled = true;
  t.after(() => { redisConfig.enabled = enabled; });
  let epoch = 0, policy = true, reads = 0;
  const values = new Map<string, unknown>();
  t.mock.method(redisClient, 'isRedisReady', () => true);
  t.mock.method(generations, 'readGenerations', async () => []);
  t.mock.method(responseCacheState, 'read', async () => String(epoch));
  t.mock.method(responseCacheState, 'begin', async () => { epoch++; return async () => {}; });
  t.mock.method(RedisUtils, 'get', async (key: string) => values.get(key) ?? null);
  t.mock.method(RedisUtils, 'set', async (key: string, value: unknown) => { values.set(key, value); });
  t.mock.method(companyService, 'getAllCompanies', async () => {
    reads++; return [{ _id: accountId, two_step_auth_enabled: policy }];
  });
  t.mock.method(AccountModel, 'findOneAndUpdate', async () => { policy = false; return { two_step_auth_enabled: policy }; });
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => {
    Object.assign(req, { companyID: accountId, user: { _id: 'fixture-user', account_id: accountId, user_role: 'admin' } }); next();
  });
  companyRoutes(app);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  await once(server, 'listening');
  const addr = server.address(); assert(addr && typeof addr === 'object');
  const url = 'http://127.0.0.1:' + addr.port + '/companies';
  const get = async () => {
    const res = await fetch(url + '/' + accountId); assert.equal(res.status, 200);
    return ((await res.json()) as { data: { two_step_auth_enabled: boolean }[] }).data[0].two_step_auth_enabled;
  };
  assert.equal(await get(), true); assert.equal(await get(), true); assert.equal(reads, 1);
  const changed = await fetch(url + '/two-step-auth', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: false }) });
  assert.equal(changed.status, 200); await changed.arrayBuffer();
  assert.equal(await get(), false); assert.equal(reads, 2);
});
