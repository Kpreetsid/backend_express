import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import mongoose from 'mongoose';
import { redisConfig } from '@core/config/env.config';
import * as redis from './redis.client';
import { controllerCache } from './controller-cache.service';
import { RedisUtils } from './redis.utils';
import { withResponseCacheWrite } from './cache-freshness';

test('write markers isolate the same account across environments', async t => {
  const enabled = redisConfig.enabled;
  const environment = process.env.NODE_ENV;
  const connection = mongoose.connection as unknown as { db: typeof mongoose.connection.db };
  const original = connection.db;
  t.after(() => {
    redisConfig.enabled = enabled; connection.db = original;
    if (environment === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = environment;
  });
  redisConfig.enabled = true;
  const markers: string[] = [];
  connection.db = { collection: () => ({ updateOne: async (filter: any, update: any) => {
    if (update.$addToSet) markers.push(filter._id);
    return { matchedCount: 1 };
  } }) } as unknown as typeof mongoose.connection.db;
  process.env.NODE_ENV = 'environment-a';
  await withResponseCacheWrite('same-account', async () => undefined);
  process.env.NODE_ENV = 'environment-b';
  await withResponseCacheWrite('same-account', async () => undefined);
  assert.equal(markers.length, 2);
  assert.notEqual(markers[0], markers[1]);
});

test('the first read after create, update, status change or delete is fresh, including after Redis recovery', async t => {
  const previous = redisConfig.enabled;
  redisConfig.enabled = true;
  const connection = mongoose.connection as unknown as { db: typeof mongoose.connection.db };
  const originalDb = connection.db;
  t.after(() => { redisConfig.enabled = previous; connection.db = originalDb; });
  const states = new Map<string, { epoch: string; pending: string[] }>();
  let holdRelease: (() => Promise<void>) | undefined;
  let failRelease = false;
  connection.db = { collection: () => ({
    async findOne({ _id }: { _id: string }) {
      return states.get(_id) ?? null;
    },
    async updateOne({ _id }: { _id: string }, update: any) {
      const entry = states.get(_id) ?? { epoch: '', pending: [] };
      if (update.$set?.epoch) entry.epoch = update.$set.epoch;
      if (update.$addToSet?.pending) entry.pending.push(update.$addToSet.pending);
      if (update.$pull?.pending) {
        if (failRelease) throw new Error('synthetic marker release outage');
        await holdRelease?.();
        entry.pending = entry.pending.filter(id => id !== update.$pull.pending);
      }
      states.set(_id, entry);
      return { acknowledged: true, matchedCount: 1 };
    }
  }) } as unknown as typeof mongoose.connection.db;
  let ready = true;
  const generations = new Map<string, string>();
  const values = new Map<string, unknown>();
  t.mock.method(redis, 'isRedisReady', () => ready);
  t.mock.method(redis, 'getRedisClient', () => ({
    mget: async (...keys: string[]) => keys.map(key => generations.get(key) ?? null),
    pipeline: () => ({
      set(key: string, version: string) { if (!generations.has(key)) generations.set(key, version); return this; },
      async exec() { return []; }
    }),
    del: async () => 0 // Redis can fail to remove old generations; the Mongo fence must still protect the read.
  }));
  t.mock.method(RedisUtils, 'get', async (key: string) => values.get(key) ?? null);
  t.mock.method(RedisUtils, 'set', async (key: string, value: unknown) => { values.set(key, value); });

  const app = express();
  let current = 'empty';
  app.use((req, _res, next) => {
    Object.assign(req, { companyID: req.get('test-account') || 'a', user: { _id: 'fixture-user' } });
    next();
  });
  const controller = controllerCache.withCache({
    getAll(req: express.Request, res: express.Response) { res.json(req.get('test-account') === 'b' ? 'other' : current); },
    create(_req: express.Request, res: express.Response) { current = 'created'; res.status(201).json(true); },
    update(_req: express.Request, res: express.Response) { current = 'updated'; res.json(true); },
    statusUpdate(_req: express.Request, res: express.Response) { current = 'closed'; res.json(true); },
    remove(_req: express.Request, res: express.Response) { current = 'empty'; res.status(204).end(); }
  }, { namespace: 'cache-freshness-test', tags: ['work-orders'] });
  app.get('/', controller.getAll);
  app.post('/', controller.create);
  app.put('/', controller.update);
  app.patch('/', controller.statusUpdate);
  app.delete('/', controller.remove);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  await once(server, 'listening');
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const request = (method = 'GET', account = 'a') => fetch('http://127.0.0.1:' + addr.port, {
    method, headers: { 'test-account': account }
  });
  const read = async (value: string, cache: string, tenant = 'a') => {
    const res = await request('GET', tenant);
    assert.equal(await res.json(), value);
    assert.equal(res.headers.get('x-cmms-cache'), cache);
  };
  await read('empty', 'MISS');
  await read('empty', 'HIT');
  await read('other', 'MISS', 'b');
  for (const [method, value, code] of [['POST','created',201],['PUT','updated',200],['PATCH','closed',200],['DELETE','empty',204]] as const) {
    ready = method !== 'PATCH';
    const response = await request(method);
    assert.equal(response.status, code);
    await response.arrayBuffer();
    ready = true;
    await read(value, 'MISS');
    await read(value, 'HIT');
    await read('other', 'HIT', 'b');
  }

  let started!: () => void;
  let allow!: () => void;
  const entered = new Promise<void>(resolve => { started = resolve; });
  holdRelease = () => new Promise<void>(resolve => { allow = resolve; started(); });
  const write = request('POST');
  let writeReplied = false;
  void write.then(() => { writeReplied = true; });
  try {
    await Promise.race([entered, write]);
    assert.equal(writeReplied, false, 'a successful response must wait for the cache fence');
    await read('created', 'BYPASS');
  } finally {
    allow?.();
  }
  await (await write).arrayBuffer();
  holdRelease = undefined;
  await read('created', 'MISS');

  await withResponseCacheWrite('a', async () => {
    current = 'scheduled';
    ready = false;
  });
  ready = true;
  await read('scheduled', 'MISS');
  await read('scheduled', 'HIT');

  failRelease = true;
  const committed = await request('PUT');
  assert.equal(committed.status, 200);
  await committed.arrayBuffer();
  failRelease = false;
  await read('updated', 'BYPASS');
  await read('other', 'HIT', 'b');
});
