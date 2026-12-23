import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import express, { Request, Response, NextFunction } from 'express';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import mongoose from 'mongoose';
import { database, redisConfig } from '../../configDB';
import { MongoConnection } from '../../_db/mongo.connection';
import { connectRedis, disconnectRedis, getRedisClient, getRedisConnectionEpoch } from '../../_config/redis';
import { generateAccessToken, isAuthenticated } from '../../_config/auth';
import { AccountModel } from '../../models/account.model';
import { UserModel } from '../../models/user.model';
import { RoleMenuModel } from '../../models/userRoleMenu.model';
import { TokenModel } from '../../models/userToken.model';
import { IdempotencyRecordModel } from '../../models/idempotency-record.model';
import { idempotencyMiddleware } from '../../middlewares/idempotency.middleware';
import { controllerCache } from '../controllerCache.service';
import { cacheMetrics, cacheRevision, cacheRevisionKey } from '../cacheRevision';

async function waitForReplay(key: string, accountId: string): Promise<void> {
  const deadline = Date.now() + 5000;
  do {
    if ((await IdempotencyRecordModel.findOne({ key, account_id: accountId }).lean())?.state === 'completed') return;
    await delay(20);
  } while (Date.now() < deadline);
  assert.fail('The actual MongoDB idempotency record did not complete');
}

/** A focused HTTP slice: actual auth/cache/idempotency middleware and both stores. */
export async function runHttpIntegration(): Promise<void> {
  assert.ok(database.host === '127.0.0.1' && redisConfig.host === '127.0.0.1'
    && /^cmms_integration_[a-f0-9]{32}$/.test(database.databaseName)
    && database.databaseName === redisConfig.keyPrefix, 'Use the isolated storage integration runner');
  let server: Server | undefined;
  try {
    await MongoConnection.connect(); await connectRedis();
    await IdempotencyRecordModel.init();
    const account = await AccountModel.create({ account_name: `HTTP integration ${randomUUID()}`, type: 'integration', description: 'original' });
    const username = `http-${randomUUID()}`;
    const user = await UserModel.create({ firstName: 'Integration', username, email: `${username}@example.test`, password: 'unused integration value', phone_no: { number: '000' }, user_role: 'admin', account_id: account._id });
    await RoleMenuModel.create({ data: { integration: true }, roleMenu: { integration: true }, account_id: account._id, user_id: user._id, createdBy: user._id });
    const token = generateAccessToken({ id: String(user._id), companyID: String(account._id), username });
    await TokenModel.create({ _id: token, userId: user._id, account_id: account._id, principalType: 'user', ttl: 180, expiresAt: new Date(Date.now() + 180000) });
    let writes = 0;
    const controller = controllerCache.withCache({
      async getResource(req: Request, res: Response): Promise<Response> {
        const data = await AccountModel.findById((req as any).companyID).select('description').lean();
        return res.json({ description: data?.description });
      },
      async updateResource(req: Request, res: Response): Promise<Response> {
        writes++;
        await AccountModel.updateOne({ _id: (req as any).companyID }, { $set: { description: req.body.description } });
        if (req.body.failFinalization === true) {
          await mongoose.connection.db!.admin().command({ configureFailPoint: 'failCommand', mode: { times: 1 }, data: { failCommands: ['update'], errorCode: 2 } });
        }
        return res.status(200).json({ saved: true, description: req.body.description });
      }
    }, { namespace: 'integration-http', tags: ['integration'] });
    const app = express(); app.use(express.json()); app.use(isAuthenticated);
    app.get('/resource', controller.getResource);
    app.patch('/resource', idempotencyMiddleware, controller.updateResource);
    app.use((error: any, _req: Request, res: Response, _next: NextFunction) => res.status(error.status || 500).json({ message: error.message }));
    server = await new Promise<Server>(resolve => { const listening = app.listen(0, '127.0.0.1', () => resolve(listening)); });
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/resource`;
    const headers = { Authorization: `Bearer ${token}`, accountid: String(account._id) };

    await test('real HTTP auth/cache reads refresh after a durable MongoDB write and replay from MongoDB', async () => {
      const anonymous = await fetch(url); assert.equal(anonymous.status, 401); await anonymous.arrayBuffer();
      assert.deepEqual(await (await fetch(url, { headers })).json(), { description: 'original' });
      const hit = await fetch(url, { headers }); assert.equal(hit.headers.get('X-CMMS-Cache'), 'HIT'); await hit.arrayBuffer();
      const key = 'http-normal-write';
      const options = { method: 'PATCH', headers: { ...headers, 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify({ description: 'updated' }) };
      const update = await fetch(url, options); assert.equal(update.status, 200); assert.deepEqual(await update.json(), { saved: true, description: 'updated' });
      await waitForReplay(key, String(account._id));
      const replay = await fetch(url, options); assert.equal(replay.headers.get('Idempotency-Replayed'), 'true'); assert.equal(replay.status, 200); await replay.arrayBuffer();
      assert.equal(writes, 1);
      const refreshed = await fetch(url, { headers }); assert.equal(refreshed.headers.get('X-CMMS-Cache'), 'MISS'); assert.deepEqual(await refreshed.json(), { description: 'updated' });
    });

    await test('real MongoDB finalization failure preserves committed HTTP and persisted idempotency replay', async () => {
      const before = cacheMetrics.finalizationFailures;
      const key = 'http-committed-write';
      const options = { method: 'PATCH', headers: { ...headers, 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify({ description: 'committed', failFinalization: true }) };
      try {
        const update = await fetch(url, options); assert.equal(update.status, 200); assert.deepEqual(await update.json(), { saved: true, description: 'committed' });
        assert.equal(cacheMetrics.finalizationFailures, before + 1);
        await waitForReplay(key, String(account._id));
        const replay = await fetch(url, options); assert.equal(replay.status, 200); assert.equal(replay.headers.get('Idempotency-Replayed'), 'true'); await replay.arrayBuffer();
        assert.equal(writes, 2);
        const state = await AccountModel.collection.findOne({ _id: account._id }); assert.equal(state?.cache_active_writes, 1);
        const bypass = await fetch(url, { headers }); assert.equal(bypass.headers.get('X-CMMS-Cache'), 'BYPASS'); assert.deepEqual(await bypass.json(), { description: 'committed' });
        // This process owns the completed test operation; no writer remains active.
        await cacheRevision.finishMutation(String(account._id));
      } finally {
        await mongoose.connection.db!.admin().command({ configureFailPoint: 'failCommand', mode: 'off' });
      }
    });

    await test('a separate Redis-disabled writer invalidates a connected reader through real MongoDB', async () => {
      const separateAccount = await AccountModel.create({ account_name: `Worker integration ${randomUUID()}`, type: 'integration', description: 'before' });
      const accountId = String(separateAccount._id);
      const request = { method: 'GET', url: '/cross-worker', companyID: accountId,
        user: { _id: 'reader', user_role: 'admin' } } as unknown as Request;
      const options = { namespace: 'integration-workers', operation: 'read', loader: async () =>
        (await AccountModel.findById(separateAccount._id).select('description').lean())?.description };
      await controllerCache.getOrSet(request, options);
      assert.equal((await controllerCache.getOrSet(request, options)).hit, true);
      const epoch = getRedisConnectionEpoch();
      const revision = await getRedisClient()!.get(cacheRevisionKey(accountId));
      const project = path.resolve(__dirname, '../../..');
      const script = `
        const path = require('node:path');
        const project = process.argv[1], id = process.argv[2];
        const { MongoConnection } = require(path.join(project, 'src/_db/mongo.connection'));
        const { cacheRevision } = require(path.join(project, 'src/_cache/cacheRevision'));
        const { AccountModel } = require(path.join(project, 'src/models/account.model'));
        (async () => {
          try {
            await MongoConnection.connect();
            await cacheRevision.beginMutation(id);
            await AccountModel.updateOne({ _id: id }, { $set: { description: 'after' } });
            await cacheRevision.finishMutation(id);
          } finally { await MongoConnection.disconnect(); }
        })().catch(() => { process.exitCode = 1; });
      `;
      await new Promise<void>((resolve, reject) => {
        const child = spawn(process.execPath, ['--require', path.join(project, 'node_modules/ts-node/register/transpile-only'), '-e', script, project, accountId], {
          cwd: process.cwd(), env: { ...process.env, REDIS_ENABLED: 'false' }, stdio: ['ignore', 'ignore', 'ignore']
        });
        const timer = setTimeout(() => { child.kill('SIGTERM'); reject(new Error('Isolated writer did not finish')); }, 15000);
        child.once('error', error => { clearTimeout(timer); reject(error); });
        child.once('exit', code => { clearTimeout(timer); if (code === 0) resolve(); else reject(new Error('Isolated writer failed')); });
      });
      assert.equal(getRedisConnectionEpoch(), epoch);
      assert.equal(await getRedisClient()!.get(cacheRevisionKey(accountId)), revision, 'The writer never changed Redis');
      const refreshed = await controllerCache.getOrSet(request, options);
      assert.deepEqual(refreshed, { value: 'after', hit: false, bypass: false });
    });

    await test('real HTTP demotion bypasses the old cache and durable token deletion rejects a hot session', async () => {
      await UserModel.updateOne({ _id: user._id }, { $set: { user_role: 'employee' } });
      const demoted = await fetch(url, { headers }); assert.equal(demoted.status, 200); assert.equal(demoted.headers.get('X-CMMS-Cache'), 'BYPASS'); await demoted.arrayBuffer();
      await TokenModel.deleteOne({ _id: token });
      const revoked = await fetch(url, { headers }); assert.equal(revoked.status, 401); await revoked.arrayBuffer();
    });
  } finally {
    if (server) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
    await disconnectRedis(); await MongoConnection.disconnect();
  }
}
