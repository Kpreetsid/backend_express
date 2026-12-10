import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import express, { type Request } from 'express';
import cookieParser from 'cookie-parser';
import { auth, cookieAuth, payloadCrypto, redisConfig } from '@core/config/env.config';
import { getAccessTokenFromCookies, setAccessCookies } from '@core/auth/auth-cookie.service';
import { csrfProtection } from '@common/middlewares/csrf.middleware';
import { payloadCryptoRequestMiddleware, payloadCryptoResponseMiddleware } from '@common/middlewares/payload-crypto.middleware';
import { payloadCryptoService } from '@common/utils/crypto.helper';
import { accountFeatureService } from '@modules/company/services/accountFeature.service';
import * as redisClient from './redis.client';
import { controllerCache } from './controller-cache.service';
import { responseCacheState } from './cache-freshness';

test('cookies, CSRF and AES-GCM retain their behavior on Redis MISS, HIT and BYPASS', async t => {
  const saved = [redisConfig.enabled, { ...payloadCrypto }, auth.secret] as const;
  t.after(() => {
    redisConfig.enabled = saved[0];
    Object.assign(payloadCrypto, saved[1]);
    auth.secret = saved[2];
  });
  auth.secret = 'synthetic-test-cookie-signing-secret';
  Object.assign(payloadCrypto, { enabled: true, requestDecryptEnabled: true, responseEncryptEnabled: true, strictMode: true });
  redisConfig.enabled = true;
  let ready = true;
  t.mock.method(responseCacheState, 'read', async () => 'fixture-epoch');
  let releasedWrites = 0;
  t.mock.method(responseCacheState, 'begin', async () => async () => { releasedWrites++; });
  let lookups = 0;
  const values = new Map<string, string>();
  const redis = {
    async get(key: string) { lookups++; return values.get(key) ?? null; },
    async set(key: string, value: string) { values.set(key, value); return 'OK'; }
  };
  t.mock.method(redisClient, 'getRedisClient', () => redis);
  t.mock.method(redisClient, 'isRedisReady', () => ready);
  t.mock.method(accountFeatureService, 'getFeaturesForAccount', async () => ({
    cookieEnabled: true, payloadEncryptionEnabled: true, responseEncryptionEnabled: true, accountRoleMenu: {}
  }));
  const token = 'synthetic-cookie-session';
  const accountId = 'fixture-account';
  const userId = 'fixture-user';
  const { keyId } = payloadCryptoService.createAuthenticatedSession({ token, accountId, userId });
  const record = payloadCryptoService.getKeyRecord(keyId);
  const app = express();
  app.use(cookieParser(), csrfProtection, express.json(), payloadCryptoResponseMiddleware(), payloadCryptoRequestMiddleware);
  app.get('/fixture-cookie', (_req, res) => {
    setAccessCookies(res, { token, tokenId: 'fixture-sid', userId, accountId, ttlSeconds: 60 });
    res.json({ ok: true });
  });
  const path = '/api/cache-fixture';
  const mutationPath = '/api/cache-mutation';
  const controller = controllerCache.withCache({
    getRead: (req: Request, res: express.Response) => {
      res.setHeader('Cache-Control', 'private, max-age=0');
      res.json({ filter: req.body?.filter || 'all' });
    },
    getVersion: (_req: Request, res: express.Response) => {
      res.setHeader('ETag', '"7"');
      res.json({ ok: true });
    },
    getNoStore: (_req: Request, res: express.Response) => {
      res.setHeader('Cache-Control', 'private, no-store');
      res.json({ ok: true });
    },
    getCookie: (_req: Request, res: express.Response) => {
      res.cookie('fixture', 'not-a-credential');
      res.json({ ok: true });
    },
    updateFixture: (req: Request, res: express.Response) => {
      res.setHeader('ETag', '"8"');
      res.status(201).json({ saved: req.body?.filter });
    }
  }, { namespace: 'compat-fixture', tags: [] });
  app.use('/api', (req, res, next) => {
    // Only identity plumbing is synthetic; cookie parsing, CSRF, cache and crypto are real.
    if (getAccessTokenFromCookies(req) !== token) { res.sendStatus(401); return; }
    Object.assign(req, { companyID: accountId, user: { _id: userId }, userToken: token });
    next();
  });
  app.get(path, controller.getRead);
  app.post(path, controller.getRead);
  app.post(mutationPath, controller.updateFixture);
  app.get('/api/version', controller.getVersion);
  app.get('/api/no-store', controller.getNoStore);
  app.get('/api/cookie', controller.getCookie);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  await once(server, 'listening');
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const base = 'http://127.0.0.1:' + addr.port;
  const bootstrap = await fetch(base + '/fixture-cookie');
  await bootstrap.json();
  const pieces = bootstrap.headers.getSetCookie().map(entry => entry.split(';')[0]);
  const cookie = pieces.join('; ');
  const csrf = decodeURIComponent(pieces.find(entry => entry.startsWith(cookieAuth.csrfCookieName + '='))!.split('=')[1]);
  const requestShape = (method: string, url = path) => ({ method, originalUrl: url, headers: { accountid: accountId } }) as unknown as Request;
  const decode = async (res: Response, method: string, url = path) => {
    assert.equal(res.headers.get('x-cmms-payload-encrypted'), 'v1');
    const aad = payloadCryptoService.buildAad(requestShape(method, url), record,
      res.headers.get('x-cmms-crypto-timestamp')!, res.headers.get('x-cmms-crypto-nonce')!, true);
    const envelope = await res.json();
    assert(payloadCryptoService.isEnvelope(envelope));
    return payloadCryptoService.decryptJson(envelope, record, aad);
  };
  const get = (url = path) => fetch(base + url, { headers: { Cookie: cookie } });
  const miss = await get();
  assert.equal(miss.headers.get('x-cmms-cache'), 'MISS');
  assert.deepEqual(await decode(miss, 'GET'), { filter: 'all' });
  const hit = await get();
  assert.equal(hit.headers.get('x-cmms-cache'), 'HIT');
  assert.equal(hit.headers.get('cache-control'), 'private, max-age=0');
  assert.notEqual(hit.headers.get('etag'), miss.headers.get('etag'));
  assert.notEqual(hit.headers.get('x-cmms-crypto-nonce'), miss.headers.get('x-cmms-crypto-nonce'));
  assert.deepEqual(await decode(hit, 'GET'), { filter: 'all' });
  for (const [url, expectation] of [['/api/version', 'HIT'], ['/api/no-store', 'MISS'], ['/api/cookie', 'MISS']]) {
    for (const cacheStatus of ['MISS', expectation]) {
      const res = await get(url);
      assert.equal(res.headers.get('x-cmms-cache'), cacheStatus);
      if (url === '/api/version') assert.equal(res.headers.get('etag'), '"7"');
      if (url === '/api/cookie') assert.equal(res.headers.getSetCookie().length, 1);
      await res.arrayBuffer();
    }
  }
  const post = (includeCsrf: boolean, url = path) => {
    const timestamp = String(Date.now());
    const nonce = randomUUID();
    const body = payloadCryptoService.encryptJson({ filter: 'active' }, record,
      payloadCryptoService.buildAad(requestShape('POST', url), record, timestamp, nonce));
    return fetch(base + url, {
      method: 'POST', body: JSON.stringify(body), headers: {
        Cookie: cookie, accountid: accountId, 'Content-Type': 'application/json',
        'X-CMMS-Payload-Encrypted': 'v1', 'X-CMMS-Crypto-Key-Id': keyId,
        'X-CMMS-Crypto-Timestamp': timestamp, 'X-CMMS-Crypto-Nonce': nonce,
        ...(includeCsrf ? { 'X-CMMS-CSRF': csrf } : {})
      }
    });
  };
  for (const mode of ['enabled', 'outage', 'disabled']) {
    ready = mode !== 'outage';
    redisConfig.enabled = mode !== 'disabled';
    const count = lookups;
    const blocked = await post(false);
    assert.equal(blocked.status, 403);
    assert.equal(lookups, count);
    await blocked.arrayBuffer();
    const response = await post(true);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-cmms-cache'), mode === 'enabled' ? 'MISS' : 'BYPASS');
    assert.deepEqual(await decode(response, 'POST'), { filter: 'active' });
    if (mode !== 'enabled') assert.equal(lookups, count);
  }
  ready = true;
  redisConfig.enabled = true;
  const deniedMutation = await post(false, mutationPath);
  assert.equal(deniedMutation.status, 403);
  await deniedMutation.arrayBuffer();
  assert.equal(releasedWrites, 0);
  const mutation = await post(true, mutationPath);
  assert.equal(mutation.status, 201);
  assert.equal(mutation.headers.get('etag'), '"8"');
  assert.deepEqual(await decode(mutation, 'POST', mutationPath), { saved: 'active' });
  assert.equal(releasedWrites, 1);
  Object.assign(payloadCrypto, { enabled: false });
  redisConfig.enabled = true;
  const plain = await get();
  assert.equal(plain.headers.get('x-cmms-cache'), 'HIT');
  assert.equal(plain.headers.get('x-cmms-payload-encrypted'), null);
  assert.deepEqual(await plain.json(), { filter: 'all' });
});
