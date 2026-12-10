import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import mongoose from 'mongoose';
import { redisConfig } from '@core/config/env.config';
import { controllerCache } from './controller-cache.service';
import { connectRedis, disconnectRedis, isRedisReady } from './redis.client';
import { withResponseCacheWrite } from './cache-freshness';

const mongoPort = Number(process.env.CMMS_CACHE_TEST_MONGO_PORT);
const redisPort = Number(process.env.CMMS_CACHE_TEST_REDIS_PORT);
const isolated = [mongoPort, redisPort].every(port =>
  Number.isInteger(port) && port >= 10000 && port <= 65535);

test('isolated MongoDB and Redis preserve the first post-write read across a reconnect', { skip: !isolated }, async t => {
  const fixture = 'cmms_cache_test_' + randomUUID().replaceAll('-', '');
  const saved = { ...redisConfig };
  Object.assign(redisConfig, {
    enabled: true, host: '127.0.0.1', port: redisPort, tls: false, username: undefined,
    password: undefined, db: 0, keyPrefix: fixture, commandTimeoutMs: 1500
  });
  t.after(async () => {
    await disconnectRedis();
    await mongoose.disconnect();
    Object.assign(redisConfig, saved);
  });
  await mongoose.connect('mongodb://127.0.0.1:' + mongoPort + '/' + fixture, { serverSelectionTimeoutMS: 2500 });
  await connectRedis();
  assert(isRedisReady());
  const records = mongoose.connection.db!.collection<{ key: string; account: string; state: string }>('fixture_orders');
  const readController = controllerCache.withCache({
    async getOrders(req: express.Request, res: express.Response) {
      const rows = await records.find({ account: req.get('test-account') || 'a' }).toArray();
      res.json(rows.map(row => row.state));
    },
    async createOrder(_req: express.Request, res: express.Response) {
      await records.insertOne({ key: 'synthetic-order', account: 'a', state: 'Open' });
      res.status(201).json({ saved: true });
    },
    async statusUpdateOrder(_req: express.Request, res: express.Response) {
      await records.updateOne({ key: 'synthetic-order', account: 'a' }, { $set: { state: 'Complete' } });
      res.json({ saved: true });
    },
    async removeOrder(_req: express.Request, res: express.Response) {
      await records.deleteOne({ key: 'synthetic-order', account: 'a' });
      res.status(204).end();
    }
  }, { namespace: 'orders-test', tags: ['work-orders'] });
  const app = express();
  app.use((req, _res, next) => {
    Object.assign(req, { companyID: req.get('test-account') || 'a', user: { _id: 'synthetic-user' } });
    next();
  });
  app.get('/', readController.getOrders);
  app.post('/', readController.createOrder);
  app.patch('/', readController.statusUpdateOrder);
  app.delete('/', readController.removeOrder);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  await once(server, 'listening');
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const request = (method: string, account = 'a') => fetch('http://127.0.0.1:' + addr.port, {
    method, headers: { 'test-account': account }
  });
  const read = async (state: string[], cache: string, account = 'a') => {
    const res = await request('GET', account);
    assert.deepEqual(await res.json(), state);
    assert.equal(res.headers.get('x-cmms-cache'), cache);
  };
  await read([], 'MISS'); await read([], 'HIT');
  await read([], 'MISS', 'b');
  const create = await request('POST'); assert.equal(create.status, 201); await create.arrayBuffer();
  await read(['Open'], 'MISS'); await read(['Open'], 'HIT');
  await disconnectRedis();
  const update = await request('PATCH'); assert.equal(update.status, 200); await update.arrayBuffer();
  await read(['Complete'], 'BYPASS');
  await connectRedis();
  await read(['Complete'], 'MISS'); await read(['Complete'], 'HIT');
  await read([], 'HIT', 'b');
  const remove = await request('DELETE'); assert.equal(remove.status, 204); await remove.arrayBuffer();
  await read([], 'MISS');
  await withResponseCacheWrite('a', async () => {
    await records.insertOne({ key: 'scheduled-order', account: 'a', state: 'Scheduled' });
  });
  await read(['Scheduled'], 'MISS'); await read([], 'HIT', 'b');
});
