import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { Request } from 'express';
import type Redis from 'ioredis';
import IORedis from 'ioredis';
import mongoose from 'mongoose';
import { MongoConnection } from '../../_db/mongo.connection';
import { authenticateTokenContext, generateAccessToken } from '../../_config/auth';
import { connectRedis, disconnectRedis, getRedisClient, getRedisConnectionEpoch, isRedisReady } from '../../_config/redis';
import { database, redisConfig } from '../../configDB';
import { AccountModel } from '../../models/account.model';
import { UserModel } from '../../models/user.model';
import { UserLogModel } from '../../models/userLogs.model';
import { RoleMenuModel } from '../../models/userRoleMenu.model';
import { TokenModel } from '../../models/userToken.model';
import { cacheMetrics, cacheRevision, cacheRevisionKey } from '../cacheRevision';
import { controllerCache } from '../controllerCache.service';
import { redisKey } from '../redisKeys';
import { tokenSessionStore } from '../session/tokenSessionStore';
import { UserLogConsumer } from '../streams/userLogConsumer';
import { userLogStreamMetrics } from '../streams/userLogMetrics';
import {
  USER_LOGS_CONSUMER_GROUP, USER_LOGS_DEAD_LETTER_KEY, USER_LOGS_STREAM_KEY, UserLogProducer
} from '../streams/userLogProducer';

interface StorageControls {
  stopRedis(): Promise<void>;
  startRedis(): Promise<void>;
  stopMongo(): Promise<void>;
  startMongo(): Promise<void>;
}

type PendingEntry = [id: string, consumer: string, idleMs: number, deliveries: number];

async function eventually(description: string, check: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 10_000;
  do {
    if (await check()) return;
    await delay(25);
  } while (Date.now() < deadline);
  assert.fail(`Timed out waiting for ${description}`);
}

const newAccount = () => AccountModel.create({
  account_name: `Integration ${randomUUID()}`,
  type: 'integration',
  account_status: 'active'
});

const requestFor = (accountId: string, userRole = 'admin', userId = 'integration-user'): Request => ({
  method: 'GET',
  url: '/integration/cache',
  companyID: accountId,
  user: { _id: userId, user_role: userRole }
} as unknown as Request);

const newLog = () => new UserLogModel({
  method: 'GET',
  module: 'integration',
  description: 'Synthetic activity',
  statusCode: 200,
  requestUrl: '/integration/user-logs',
  host: 'localhost',
  hostName: 'localhost',
  protocol: 'http',
  port: 80,
  ipAddress: '127.0.0.1',
  userAgent: 'integration-test'
});

async function waitForEmptyStream(redis: Redis): Promise<void> {
  await eventually('stream entries to retire', async () => await redis.xlen(USER_LOGS_STREAM_KEY) === 0);
  const [pending] = await redis.xpending(USER_LOGS_STREAM_KEY, USER_LOGS_CONSUMER_GROUP);
  assert.equal(pending, 0);
}

async function ageOnlyPendingEntry(redis: Redis): Promise<PendingEntry> {
  const pending = await redis.xpending(USER_LOGS_STREAM_KEY, USER_LOGS_CONSUMER_GROUP, '-', '+', 10) as PendingEntry[];
  assert.equal(pending.length, 1);
  const [id, consumer] = pending[0];
  // Age the real pending entry past the production recovery threshold.
  assert.deepEqual(await redis.xclaim(USER_LOGS_STREAM_KEY, USER_LOGS_CONSUMER_GROUP, consumer,
    0, id, 'IDLE', 61_000, 'JUSTID'), [id]);
  return pending[0];
}

export async function runIntegration(controls: StorageControls): Promise<void> {
  assert.ok(database.host === '127.0.0.1' && redisConfig.host === '127.0.0.1' &&
    /^cmms_integration_[a-f0-9]{32}$/.test(database.databaseName) && database.databaseName === redisConfig.keyPrefix,
    'Use the isolated storage integration runner');
  try {
    await MongoConnection.connect();
    const seed = new IORedis({ host: redisConfig.host, port: redisConfig.port, username: redisConfig.username,
      password: redisConfig.password, db: redisConfig.db, lazyConnect: true });
    const startupCacheKeys = Array.from({ length: 220 }, (_, index) => redisKey('cache', 'startup', String(index)));
    const preservedSessionKey = redisKey('session', 'access', 'startup-sentinel');
    const preservedBlacklistKey = redisKey('blacklist', 'startup-sentinel');
    const preservedLogKey = redisKey('user', 'logs', 'startup-sentinel');
    const otherAppKey = `other-app:${redisConfig.keyPrefix}:cache:startup`;
    try {
      await seed.connect();
      const batch = seed.pipeline();
      for (const key of startupCacheKeys) batch.set(key, 'stale', 'EX', 3600);
      for (const key of [preservedSessionKey, preservedBlacklistKey, preservedLogKey, otherAppKey]) batch.set(key, 'keep', 'EX', 3600);
      await batch.exec();
    } finally { seed.disconnect(); }
    await connectRedis();
    const redis = getRedisClient();
    const db = mongoose.connection.db;
    assert.ok(redis && isRedisReady(), 'The isolated Redis server must be ready');
    assert.ok(db, 'The isolated MongoDB database must be connected');

    await test('startup releases this namespace cache without deleting durable Redis subsystems', async () => {
      for (const key of startupCacheKeys) assert.equal(await redis.exists(key), 0, key);
      for (const key of [preservedSessionKey, preservedBlacklistKey, preservedLogKey, otherAppKey]) {
        assert.equal(await redis.get(key), 'keep', key);
      }
    });

    await test('connects to real Redis and standalone MongoDB', async (t) => {
      const hello = await db.admin().command({ hello: 1 });
      const build = await db.admin().command({ buildInfo: 1 });
      const redisInfo = await redis.info('server');
      const redisVersion = /^redis_version:([^\r\n]+)/m.exec(redisInfo)?.[1];
      assert.equal(hello.isWritablePrimary, true);
      assert.equal(hello.setName, undefined);
      assert.notEqual(hello.msg, 'isdbgrid');
      assert.ok(redisVersion);
      t.diagnostic(`Redis ${redisVersion}, MongoDB ${build.version} (standalone)`);
    });

    await test('controller cache hits through Lua without account Redis policy', async () => {
      const account = await newAccount();
      const accountId = String(account._id);
      const admin = requestFor(accountId);
      let loads = 0;
      const options = { namespace: 'integration', operation: 'policy', loader: async () => ++loads };

      assert.deepEqual(await controllerCache.getOrSet(admin, options), { value: 1, hit: false, bypass: false });
      assert.deepEqual(await controllerCache.getOrSet(admin, options), { value: 1, hit: true, bypass: false });
      const revision = await redis.get(cacheRevisionKey(accountId));
      assert.ok(revision);
      await controllerCache.invalidate(admin);
      assert.notEqual(await redis.get(cacheRevisionKey(accountId)), revision);
      assert.deepEqual(await controllerCache.getOrSet(admin, options), { value: 2, hit: false, bypass: false });

      const employee = requestFor(accountId, 'employee');
      assert.deepEqual(await controllerCache.getOrSet(employee, options), { value: 3, hit: false, bypass: true });
      assert.deepEqual(await controllerCache.getOrSet(employee, options), { value: 4, hit: false, bypass: true });
      await AccountModel.collection.updateOne({ _id: account._id }, { $set: { redis_status: 'disabled' } });
      assert.deepEqual(await controllerCache.getOrSet(admin, options), { value: 2, hit: true, bypass: false });
      await AccountModel.collection.updateOne({ _id: account._id }, { $unset: { redis_status: '' } });
      assert.deepEqual(await controllerCache.getOrSet(admin, options), { value: 2, hit: true, bypass: false });
    });

    await test('Redis rejects a stale cache fill after a concurrent durable mutation', async () => {
      const account = await newAccount();
      const accountId = String(account._id);
      const admin = requestFor(accountId);
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const readProfile = async () => (await AccountModel.findById(account._id).select('description').lean())?.description;
      const options = { namespace: 'integration', operation: 'race', loader: readProfile };
      await AccountModel.updateOne({ _id: account._id }, { $set: { description: 'before' } });
      const discarded = cacheMetrics.discardedWrites;
      const stale = controllerCache.getOrSet(admin, {
        ...options,
        loader: async () => {
          const value = await readProfile();
          entered.resolve();
          await release.promise;
          return value;
        }
      });

      try {
        await Promise.race([entered.promise, stale.then(() => assert.fail('Loader did not enter'))]);
        await cacheRevision.beginMutation(accountId);
        await AccountModel.updateOne({ _id: account._id }, { $set: { description: 'after' } });
        assert.deepEqual(await controllerCache.getOrSet(admin, options), { value: 'after', hit: false, bypass: true });
        await cacheRevision.finishMutation(accountId);
        assert.deepEqual(await controllerCache.getOrSet(admin, options), { value: 'after', hit: false, bypass: false });
      } finally {
        release.resolve();
        await stale;
      }

      assert.equal((await stale).value, 'before');
      assert.equal(cacheMetrics.discardedWrites, discarded + 1);
      assert.deepEqual(await controllerCache.getOrSet(admin, options), { value: 'after', hit: true, bypass: false });
    });

    await test('legacy account revisions survive concurrent writers and a MongoDB restart', async () => {
      const _id = new mongoose.Types.ObjectId();
      const accountId = String(_id);
      const createdAt = new Date('2025-01-02T03:04:05Z');
      const updatedAt = new Date('2025-02-03T04:05:06Z');
      await AccountModel.collection.insertOne({
        _id, account_name: `Legacy integration ${randomUUID()}`, type: 'integration',
        account_status: 'active', createdAt, updatedAt
      });

      const assertStoredCounters = async (revision: number, activeWrites: number) => {
        const account = await AccountModel.collection.findOne({ _id });
        assert.ok(account);
        assert.equal(account.cache_revision, revision);
        assert.equal(account.cache_active_writes, activeWrites);
        assert.deepEqual(account.createdAt, createdAt);
        assert.deepEqual(account.updatedAt, updatedAt);
      };

      assert.equal(await cacheRevision.snapshot(accountId), '0');
      await Promise.all(Array.from({ length: 4 }, () => cacheRevision.beginMutation(accountId)));
      await assertStoredCounters(4, 4);
      assert.equal(await cacheRevision.snapshot(accountId), null);
      await Promise.all(Array.from({ length: 3 }, () => cacheRevision.finishMutation(accountId)));
      await assertStoredCounters(7, 1);
      assert.equal(await cacheRevision.snapshot(accountId), null);

      const listenersBefore = ['connected', 'disconnected', 'error'].map(event => mongoose.connection.listenerCount(event));
      await MongoConnection.disconnect();
      await controls.stopMongo();
      await controls.startMongo();
      await MongoConnection.connect();
      assert.deepEqual(['connected', 'disconnected', 'error'].map(event => mongoose.connection.listenerCount(event)), listenersBefore, 'Reconnect must not accumulate lifecycle listeners');
      await assertStoredCounters(7, 1);
      assert.equal(await cacheRevision.snapshot(accountId), null);
      await Promise.all([cacheRevision.beginMutation(accountId), cacheRevision.finishMutation(accountId)]);
      await assertStoredCounters(9, 1);
      assert.equal(await cacheRevision.snapshot(accountId), null);
      await cacheRevision.finishMutation(accountId);
      await assertStoredCounters(10, 0);
      await assert.rejects(cacheRevision.finishMutation(accountId), { status: 503 });
      await assertStoredCounters(10, 0);
      assert.equal(await cacheRevision.snapshot(accountId), '10');
    });

    await test('stores hashed session keys and keeps the longest user-session index TTL', async () => {
      const token = randomUUID();
      const tokenHash = createHash('sha256').update(randomUUID()).digest('hex');
      const userId = String(new mongoose.Types.ObjectId());
      const accountId = String(new mongoose.Types.ObjectId());
      const expiresAt = new Date(Date.now() + 600_000).toISOString();
      const record = { userId, accountId, expiresAt };

      await tokenSessionStore.setAccessSession({ ...record, token, principalType: 'user', ttlSeconds: 480 });
      const indexKey = tokenSessionStore.userSessionsKey(accountId, userId);
      const previousIndexTtl = await redis.pttl(indexKey);
      await tokenSessionStore.setRefreshSession({ ...record, tokenHash, principalType: 'refresh_token', ttlSeconds: 60 });

      const accessKey = redisKey('session', 'access', createHash('sha256').update(token).digest('hex'));
      const refreshKey = redisKey('session', 'refresh', tokenHash);
      assert.equal(await redis.exists(accessKey, refreshKey), 2);
      assert.equal(await redis.exists(redisKey('session', 'access', token)), 0);
      const indexMembers = new Set(await redis.smembers(indexKey));
      assert.equal(indexMembers.size, 2);
      assert.ok(indexMembers.has(accessKey) && indexMembers.has(refreshKey));
      assert.ok(previousIndexTtl > 450_000 && previousIndexTtl <= 480_000);
      assert.ok(await redis.pttl(indexKey) > previousIndexTtl - 10_000);
      const refreshTtl = await redis.pttl(refreshKey);
      assert.ok(refreshTtl > 0 && refreshTtl <= 60_000);
      assert.equal((await tokenSessionStore.getAccessSession(token))?.userId, userId);
      assert.equal((await tokenSessionStore.getRefreshSession(tokenHash))?.userId, userId);
      await tokenSessionStore.deleteUserSessions(accountId, userId);
      assert.equal(await redis.exists(accessKey, refreshKey, indexKey), 0);
    });

    await test('auth falls back from malformed session metadata and honors MongoDB deletion while Redis is hot', async () => {
      const account = await newAccount();
      const username = `integration-${randomUUID()}`;
      const user = await UserModel.create({
        firstName: 'Integration', username, email: `${username}@example.invalid`,
        password: 'unused fixture value', phone_no: { number: '000' }, user_role: 'admin', account_id: account._id
      });
      await RoleMenuModel.create({
        data: { integration: true }, roleMenu: { integration: true },
        account_id: account._id, user_id: user._id, createdBy: user._id
      });
      const accountId = String(account._id);
      const userId = String(user._id);
      const token = generateAccessToken({ id: userId, companyID: accountId, username });
      await TokenModel.create({
        _id: token, userId: user._id, account_id: account._id, principalType: 'user', ttl: 120,
        expiresAt: new Date(Date.now() + 120_000)
      });

      const key = tokenSessionStore.accessKey(token);
      await redis.set(key, '{invalid json', 'EX', 60);
      assert.ok(await tokenSessionStore.getAccessSession(token) === null);
      assert.equal(await redis.exists(key), 0);
      await redis.set(key, JSON.stringify({ userId, accountId, principalType: 'refresh_token' }), 'EX', 60);
      const context = await authenticateTokenContext(token, accountId);
      assert.equal(String(context.userData._id), userId);
      assert.equal((await tokenSessionStore.getAccessSession(token))?.userId, userId);
      assert.equal((await TokenModel.deleteOne({ _id: token })).deletedCount, 1);
      assert.equal(await redis.exists(key), 1);
      await assert.rejects(authenticateTokenContext(token, accountId), { status: 401, message: 'Invalid token' });
      assert.equal(await redis.exists(key), 0);
    });

    await test('log stream persists and retires entries, deduplicates stable IDs and dead-letters malformed data', async () => {
      await UserLogConsumer.initialize();
      try {
        await eventually('the stream consumer to be ready', () => userLogStreamMetrics.consumerReady);
        const log = newLog();
        const duplicate = new UserLogModel({ ...log.toObject(), description: 'Duplicate retry' });
        const duplicates = userLogStreamMetrics.duplicates;
        const malformed = await redis.xadd(USER_LOGS_STREAM_KEY, '*', 'payload', '{invalid json');
        const invalidSchema = await redis.xadd(USER_LOGS_STREAM_KEY, '*', 'payload', '{}');
        await UserLogProducer.pushLog(log);
        await waitForEmptyStream(redis);
        await UserLogProducer.pushLog(duplicate);
        await waitForEmptyStream(redis);
        assert.equal(await UserLogModel.countDocuments({ _id: log._id }), 1);
        assert.equal((await UserLogModel.findById(log._id).lean())?.description, log.description);
        assert.equal(userLogStreamMetrics.duplicates, duplicates + 1);
        const deadLetters = await redis.xrange(USER_LOGS_DEAD_LETTER_KEY, '-', '+');
        const reasons = Object.fromEntries(deadLetters.map(([, fields]) => {
          const sourceId = fields[fields.indexOf('sourceId') + 1];
          const reason = fields[fields.indexOf('reason') + 1];
          return [sourceId, reason];
        }));
        assert.ok(malformed && invalidSchema);
        assert.equal(reasons[malformed], 'invalid_payload');
        assert.equal(reasons[invalidSchema], 'schema_validation');
      } finally {
        await UserLogConsumer.stop();
      }
    });

    await test('MongoDB insert failure keeps the stream entry pending until a Redis claim retries it', async () => {
      const admin = mongoose.connection.db?.admin();
      assert.ok(admin);
      const log = newLog();
      const failed = userLogStreamMetrics.persistenceFailures;
      const claimed = userLogStreamMetrics.claimed;
      await UserLogConsumer.initialize();
      try {
        await admin.command({ configureFailPoint: 'failCommand', mode: { times: 1 }, data: {
          failCommands: ['insert'], errorCode: 2
        } });
        await UserLogProducer.pushLog(log);
        await eventually('the MongoDB insert failure', () => userLogStreamMetrics.persistenceFailures === failed + 1);
        assert.equal(await UserLogModel.countDocuments({ _id: log._id }), 0);
        assert.equal(await redis.xlen(USER_LOGS_STREAM_KEY), 1);
        await ageOnlyPendingEntry(redis);

        await waitForEmptyStream(redis);
        assert.equal(await UserLogModel.countDocuments({ _id: log._id }), 1);
        assert.equal(userLogStreamMetrics.claimed, claimed + 1);
      } finally {
        try {
          await admin.command({ configureFailPoint: 'failCommand', mode: 'off' });
        } finally {
          await UserLogConsumer.stop();
        }
      }
    });

    await test('Redis ACL denial of XAUTOCLAIM recovers pending logs through XPENDING and XCLAIM', async () => {
      const currentUser = String(await redis.acl('WHOAMI'));
      const log = newLog();
      const previousConsumer = 'integration-disconnected-consumer';
      await UserLogProducer.pushLog(log);
      const result = await redis.xreadgroup('GROUP', USER_LOGS_CONSUMER_GROUP, previousConsumer,
        'COUNT', 1, 'STREAMS', USER_LOGS_STREAM_KEY, '>');
      assert.ok(result);
      const [, consumer] = await ageOnlyPendingEntry(redis);
      assert.equal(consumer, previousConsumer);
      await redis.acl('SETUSER', currentUser, '-xautoclaim');
      const claimed = userLogStreamMetrics.claimed;
      try {
        await assert.rejects(redis.xautoclaim(USER_LOGS_STREAM_KEY, USER_LOGS_CONSUMER_GROUP, previousConsumer,
          0, '0-0'), { message: /^NOPERM / });
        await UserLogConsumer.initialize();
        await waitForEmptyStream(redis);
        assert.equal(await UserLogModel.countDocuments({ _id: log._id }), 1);
        assert.equal(userLogStreamMetrics.claimed, claimed + 1);
      } finally {
        try {
          await UserLogConsumer.stop();
        } finally {
          await redis.acl('SETUSER', currentUser, '+xautoclaim');
        }
      }
    });

    await test('Redis outage bypasses cache, drains MongoDB fallback and reconnects the log consumer', async () => {
      const account = await newAccount();
      const accountId = String(account._id);
      const request = requestFor(accountId);
      const options = {
        namespace: 'integration', operation: 'reconnect',
        loader: async () => (await AccountModel.findById(account._id).select('description').lean())?.description
      };
      await AccountModel.updateOne({ _id: account._id }, { $set: { description: 'before outage' } });
      assert.equal((await controllerCache.getOrSet(request, options)).hit, false);
      assert.equal((await controllerCache.getOrSet(request, options)).hit, true);
      const epoch = getRedisConnectionEpoch();
      await UserLogConsumer.initialize();
      try {
        await eventually('the stream consumer to be ready', () => userLogStreamMetrics.consumerReady);
        await controls.stopRedis();
        await eventually('the Redis clients to disconnect', () => !isRedisReady() && !userLogStreamMetrics.consumerReady);
        const value = 'updated during outage';
        await cacheRevision.beginMutation(accountId);
        await AccountModel.updateOne({ _id: account._id }, { $set: { description: value } });
        await cacheRevision.finishMutation(accountId);
        assert.deepEqual(await controllerCache.getOrSet(request, options), { value, hit: false, bypass: true });

        const admin = mongoose.connection.db?.admin();
        assert.ok(admin);
        const log = newLog();
        const fallbackWrites = userLogStreamMetrics.fallbackWrites;
        try {
          await admin.command({ configureFailPoint: 'failCommand', mode: { times: 1 }, data: {
            failCommands: ['insert'], blockConnection: true, blockTimeMS: 250
          } });
          let persisted = false;
          const push = UserLogProducer.pushLog(log).then(() => { persisted = true; }, () => {});
          await UserLogProducer.drain();
          assert.equal(persisted, true, 'Drain must wait for the in-flight fallback write');
          await push;
          assert.equal(await UserLogModel.countDocuments({ _id: log._id }), 1);
          assert.equal(userLogStreamMetrics.fallbackWrites, fallbackWrites + 1);
        } finally {
          await admin.command({ configureFailPoint: 'failCommand', mode: 'off' });
        }

        await controls.startRedis();
        await eventually('Redis and the consumer to reconnect', () => isRedisReady() && userLogStreamMetrics.consumerReady);
        assert.notEqual(getRedisConnectionEpoch(), epoch);
        assert.deepEqual(await controllerCache.getOrSet(request, options), { value, hit: false, bypass: false });
        assert.deepEqual(await controllerCache.getOrSet(request, options), { value, hit: true, bypass: false });

        const postRestart = newLog();
        await UserLogProducer.pushLog(postRestart);
        await waitForEmptyStream(redis);
        assert.equal(await UserLogModel.countDocuments({ _id: postRestart._id }), 1);
      } finally {
        await UserLogConsumer.stop();
      }
      assert.equal(userLogStreamMetrics.consumerRunning, false);
      assert.equal(userLogStreamMetrics.consumerReady, false);
    });
  } finally {
    try {
      await UserLogConsumer.stop();
      await UserLogProducer.drain();
    } finally {
      try {
        await disconnectRedis();
      } finally {
        await MongoConnection.disconnect();
      }
    }
  }
}
