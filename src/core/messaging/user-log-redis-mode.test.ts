import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import test from 'node:test';
import Redis from 'ioredis';
import * as redisClient from '@core/cache/redis.client';
import { redisConfig } from '@core/config/env.config';
import { UserLogConsumer } from './user-log.consumer';
import { UserLogProducer, USER_LOGS_STREAM_KEY, USER_LOGS_CONSUMER_GROUP } from './user-log.producer';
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

test('legacy audit recovery claims idle entries owned by another consumer when XAUTOCLAIM is denied', async t => {
  const consumer = UserLogConsumer as unknown as {
    autoClaimAvailable: boolean; claimCursor: string;
    recoverPending(client: unknown): Promise<void>;
    processBatch(messages: unknown, client: unknown): Promise<void>;
  };
  const saved = { available: consumer.autoClaimAvailable, cursor: consumer.claimCursor };
  t.after(() => { consumer.autoClaimAvailable = saved.available; consumer.claimCursor = saved.cursor; });
  consumer.autoClaimAvailable = true; consumer.claimCursor = '0-0';
  const process = t.mock.method(consumer, 'processBatch', async () => {});
  const claim = t.mock.fn(async () => [['1-0', ['payload', 'synthetic']]]);
  const client = {
    xautoclaim: async () => { throw new Error('NOPERM this user has no permissions to run xautoclaim'); },
    xpending: async () => [['1-0', 'retired-consumer', 60001, 1], ['2-0', 'active-consumer', 10, 1]],
    xclaim: claim,
    xreadgroup: async () => []
  };
  await consumer.recoverPending(client);
  assert.equal(claim.mock.callCount(), 1);
  assert.deepEqual(claim.mock.calls[0].arguments.slice(-2), [60000, '1-0']);
  assert.equal(process.mock.callCount(), 1);
});

const isolatedRedisPort = Number(process.env.CMMS_CACHE_TEST_REDIS_PORT);
test('isolated Redis ACL fallback recovers retired-consumer entries without claiming fresh entries', {
  skip: !Number.isInteger(isolatedRedisPort) || isolatedRedisPort < 10000 || isolatedRedisPort > 65535
}, async t => {
  const { randomUUID } = await import('node:crypto');
  const fixture = 'cmms_legacy_test_' + randomUUID().replaceAll('-', '');
  const stream = fixture + ':stream', group = fixture + ':group';
  const username = fixture, password = randomUUID();
  const admin = new Redis({ host: '127.0.0.1', port: isolatedRedisPort, maxRetriesPerRequest: 1 });
  let limited: Redis | undefined;
  t.after(async () => {
    try {
      await limited?.quit();
      await admin.del(stream);
      await admin.acl('DELUSER', username);
    } finally { await admin.quit(); }
  });
  await admin.xgroup('CREATE', stream, group, '0', 'MKSTREAM');
  const stale = await admin.xadd(stream, '*', 'payload', 'synthetic-stale');
  const fresh = await admin.xadd(stream, '*', 'payload', 'synthetic-fresh');
  assert(stale && fresh);
  await admin.xreadgroup('GROUP', group, 'retired-consumer', 'COUNT', 2, 'STREAMS', stream, '>');
  await admin.xclaim(stream, group, 'retired-consumer', 0, stale, 'IDLE', 60001);
  await admin.acl('SETUSER', username, 'on', '>' + password, '~' + fixture + ':*',
    '+ping', '+quit', '+xpending', '+xclaim', '+xreadgroup');
  limited = new Redis({ host: '127.0.0.1', port: isolatedRedisPort, username, password,
    enableReadyCheck: false, maxRetriesPerRequest: 1 });
  await limited.ping();
  const client = new Proxy(limited, {
    get(target, property) {
      if (['xautoclaim', 'xpending', 'xclaim', 'xreadgroup'].includes(String(property))) {
        return (...args: unknown[]) => Reflect.apply((target as any)[property], target, args.map(arg =>
          arg === USER_LOGS_STREAM_KEY ? stream : arg === USER_LOGS_CONSUMER_GROUP ? group : arg));
      }
      return Reflect.get(target, property);
    }
  });
  const consumer = UserLogConsumer as unknown as {
    autoClaimAvailable: boolean; claimCursor: string;
    recoverPending(client: unknown): Promise<void>;
    processBatch(messages: [string, string[]][], client: unknown): Promise<void>;
  };
  const saved = { available: consumer.autoClaimAvailable, cursor: consumer.claimCursor };
  t.after(() => { consumer.autoClaimAvailable = saved.available; consumer.claimCursor = saved.cursor; });
  consumer.autoClaimAvailable = true; consumer.claimCursor = '0-0';
  const processed: string[] = [];
  t.mock.method(consumer, 'processBatch', async (messages: [string, string[]][]) => { processed.push(...messages.map(([id]) => id)); });
  await consumer.recoverPending(client);
  assert.deepEqual(processed, [stale]);
  assert.equal(consumer.autoClaimAvailable, false, 'real Redis ACL rejected XAUTOCLAIM');
  const pending = await admin.xpending(stream, group, '-', '+', 10) as [string, string, number, number][];
  assert.notEqual(pending.find(([id]) => id === stale)![1], 'retired-consumer');
  assert.equal(pending.find(([id]) => id === fresh)![1], 'retired-consumer');
});
