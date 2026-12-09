import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import test from 'node:test';
import * as redisClient from '@core/cache/redis.client';
import { redisConfig } from '@core/config/env.config';
import { UserLogConsumer } from './user-log.consumer';
import { UserLogProducer } from './user-log.producer';
import { LogWriter } from '@core/logger/log-writer';
import { UserLogModel } from '@modules/users/models/userLogs.model';
import type { IUserLog } from '@modules/users/models/userLogs.model';

test('an enabled audit consumer starts once when Redis recovers and detaches on stop', async t => {
  const saved = redisConfig.legacyAuditDrain;
  redisConfig.legacyAuditDrain = true;
  t.after(() => { redisConfig.legacyAuditDrain = saved; });
  let ready = false;
  const main = new EventEmitter();
  const quit = t.mock.fn(async () => {});
  const xgroup = t.mock.fn(async () => { await new Promise<void>(resolve => setImmediate(resolve)); });
  const duplicate = t.mock.fn(() => Object.assign(new EventEmitter(), { quit }));
  Object.assign(main, { xgroup, duplicate });
  t.mock.method(redisClient, 'getRedisClient', () => main);
  t.mock.method(redisClient, 'isRedisReady', () => ready);
  const loop = new EventEmitter();
  t.mock.method(UserLogConsumer as unknown as { poll(): Promise<void> }, 'poll', async () => {
    loop.emit('running');
  });
  t.after(() => UserLogConsumer.stop());

  await UserLogConsumer.initialize();
  await UserLogConsumer.initialize();
  assert.equal(main.listenerCount('ready'), 1);
  assert.equal(xgroup.mock.callCount(), 0);
  const started = once(loop, 'running', { signal: AbortSignal.timeout(1000) });
  ready = true;
  main.emit('ready');
  main.emit('ready');
  await started;
  assert.equal(xgroup.mock.callCount(), 1);
  assert.equal(duplicate.mock.callCount(), 1);
  await UserLogConsumer.stop();
  assert.equal(main.listenerCount('ready'), 0);
  assert.equal(quit.mock.callCount(), 1);
  main.emit('ready');
  assert.equal(duplicate.mock.callCount(), 1);
});

test('with Redis disabled, only the Mongo audit-log fallbacks run', async t => {
  t.mock.method(redisClient, 'isRedisReady', () => false);
  const client = t.mock.method(redisClient, 'getRedisClient', () => null);
  const insert = t.mock.method(UserLogModel, 'bulkWrite', async () => ({ insertedCount: 1 }));
  const save = t.mock.fn(async () => {});
  await UserLogConsumer.initialize();
  await UserLogProducer.pushLog({ save } as unknown as IUserLog);
  await LogWriter.writeBatch([{ action: 'fixture' } as Partial<IUserLog>]);
  assert.equal(save.mock.callCount(), 1);
  assert.equal(insert.mock.callCount(), 1);
  assert.equal(client.mock.callCount(), 0, 'normal audit writes do not touch Redis');
  assert.deepEqual(save.mock.calls[0].arguments, [{ w: 'majority', j: true }]);
});
