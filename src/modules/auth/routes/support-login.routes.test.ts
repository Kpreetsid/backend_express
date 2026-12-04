import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import express from 'express';
import { supportLogin } from '@core/config/env.config';
import createPublicRouter from '../../../routes/v1/public.routes';
import * as authenticationService from '../services/authentication.service';

test('the internal support-login POST alias shares the issuer and rejects unauthenticated requests', async t => {
  const fixtureKey = 'isolated-test-service-key';
  const originalKey = supportLogin.serviceKey;
  supportLogin.serviceKey = fixtureKey;
  t.after(() => { supportLogin.serviceKey = originalKey; });

  const payload = {
    email: 'recipient@example.test',
    company_id: 'fixture-company',
    actor_id: 'fixture-actor',
    environment: 'staging',
    state_challenge: 'fixture-browser-state-challenge'
  };
  const expected = { status: true, data: { external_token: 'fixture-grant' } };
  const issue = t.mock.method(authenticationService, 'createAuthenticationByToken', async (req: express.Request, res: express.Response) => {
    assert.deepEqual(req.body, payload);
    return res.json(expected);
  });

  const app = express();
  app.use(express.json());
  app.use('/api', createPublicRouter());
  const errors: express.ErrorRequestHandler = (error, _req, res, _next) => {
    res.status(error.status || 500).json({ status: false });
  };
  app.use(errors);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const post = (path: string, key?: string) => fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(key ? { 'X-Support-Login-Key': key } : {}) },
    body: JSON.stringify(payload)
  });

  for (const path of ['/internal/support-login-tokens', '/users/create_external_token']) {
    for (const key of [undefined, 'wrong-fixture-key']) {
      const rejected = await post(path, key);
      assert.equal(rejected.status, 401, path);
      assert.equal(rejected.headers.get('cache-control'), 'no-store');
      assert.deepEqual(await rejected.json(), { status: false });
    }
  }
  assert.equal(issue.mock.callCount(), 0);

  for (const path of ['/internal/support-login-tokens', '/users/create_external_token']) {
    const accepted = await post(path, fixtureKey);
    assert.equal(accepted.status, 200, path);
    assert.equal(accepted.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await accepted.json(), expected);
  }
  for (const path of ['/internal/support-login-tokens', '/users/create_external_token/fixture']) {
    const rejected = await fetch(base + path, { headers: { 'X-Support-Login-Key': fixtureKey } });
    assert.equal(rejected.status, 404, path);
    await rejected.text();
  }
  assert.equal(issue.mock.callCount(), 2);
});
