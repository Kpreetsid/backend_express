import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import express from 'express';
import test from 'node:test';
import { startRuntime, type RuntimeServices } from './runtime';

const noop = async () => {};
const defaults: RuntimeServices = {
  connectDatabase: noop, connectCache: noop, initializeSocket: () => {},
  initializeScheduler: noop, initializeConsumers: noop, stopConsumers: noop,
  stopScheduler: () => {}, stopSocket: noop, disconnectCache: noop, disconnectDatabase: noop
};

test('shutdown waits for in-flight HTTP and audit writes before dependencies disconnect', async () => {
  const app = express();
  let enter!: () => void;
  let reply!: () => void;
  const entered = new Promise<void>(r => { enter = r; });
  const hold = new Promise<void>(r => { reply = r; });
  const events: string[] = [];
  app.get('/', async (_req, res) => {
    enter();
    await hold;
    res.send('done');
  });
  const runtime = await startRuntime(app, 0, '127.0.0.1', {
    ...defaults, drainAuditWrites: async () => { events.push('audit'); },
    disconnectCache: async () => { events.push('redis'); },
    disconnectDatabase: async () => { events.push('mongo'); }
  });
  const address = runtime.server.address();
  assert(address && typeof address === 'object');
  const req = http.get({ host: '127.0.0.1', port: address.port, agent: false });
  const response = once(req, 'response');
  await entered;
  const shuttingDown = runtime.shutdown();
  await new Promise<void>(r => setImmediate(r));
  assert.deepEqual(events, []);
  reply();
  (await response)[0].resume();
  await shuttingDown;
  assert.deepEqual(events, ['audit', 'redis', 'mongo']);
});

test('deadline covers stalled worker cleanup', async () => {
  const runtime = await startRuntime(express(), 0, '127.0.0.1', {
    ...defaults, stopConsumers: () => new Promise<void>(() => {})
  }, 30);
  await assert.rejects(runtime.shutdown(), /deadline exceeded/);
});
