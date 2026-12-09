// Isolated middleware tests. No configuration secrets, databases, Redis or mail.
require('ts-node/register/transpile-only');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const Module = require('node:module');
const crypto = require('node:crypto');

const config = {
  auth: { expiresIn: '1h' }, cookieAuth: { accountCookieName: 'account' },
  payloadCrypto: { enabled: true, strictMode: false, requestDecryptEnabled: true,
    responseEncryptEnabled: true, bootstrapTtlSeconds: 300, replayTtlSeconds: 300 }
};
let accountResponseEnabled = true;
const load = Module._load;
let service, requestMiddleware, responseMiddleware;
try {
  Module._load = function (name, parent, main) {
    if (name === '../configDB') return config;
    if (name === '../masters/company/accountFeature.service') {
      return { accountFeatureService: { getFeaturesForAccount: async () => ({
        payloadEncryptionEnabled: true, responseEncryptionEnabled: accountResponseEnabled
      }) } };
    }
    return load.call(this, name, parent, main);
  };
  service = require('../src/_config/payloadCrypto').payloadCryptoService;
  const middleware = require('../src/middlewares/payloadCrypto.middleware');
  requestMiddleware = middleware.payloadCryptoRequestMiddleware;
  responseMiddleware = middleware.payloadCryptoResponseMiddleware;
} finally { Module._load = load; }

async function exchange(headers = {}, encrypted = false) {
  const metadata = service.createAuthenticatedSession({ token: crypto.randomUUID(), userId: 'user', accountId: 'account' });
  const record = service.getKeyRecord(metadata.keyId);
  const req = { method: 'POST', path: '/api/reports/locations/cmms-data',
    originalUrl: '/cmms_express/api/reports/locations/cmms-data',
    headers: { accountid: 'account', ...headers }, userToken: record.token,
    body: { org_id: 'account' } };
  if (encrypted) {
    const timestamp = String(Date.now()), nonce = crypto.randomUUID();
    Object.assign(req.headers, { 'x-cmms-payload-encrypted': 'v1',
      'x-cmms-crypto-key-id': record.keyId, 'x-cmms-crypto-timestamp': timestamp,
      'x-cmms-crypto-nonce': nonce });
    req.body = service.encryptJson(req.body, record, service.buildAad(req, record, timestamp, nonce));
  }
  const output = new Map();
  const res = { body: undefined, setHeader(name, value) { output.set(name, value); },
    getHeader(name) { return output.get(name); },
    json(body) { this.body = body; return this; }, send(body) { this.body = body; return this; } };
  responseMiddleware()(req, res, () => {});
  await requestMiddleware(req, res, error => { if (error) throw error; });
  assert.deepEqual(req.body, { org_id: 'account' });
  res.json({ status: true, data: { order: 1 } });
  return { req, res, record, output };
}

for (const value of ['false', 'FALSE', ['false']]) {
  test(`explicit response opt-out survives token-based fallback: ${JSON.stringify(value)}`, async () => {
    const { res, output } = await exchange({ 'x-cmms-crypto-encrypt-response': value });
    assert.equal(res.body.status, true);
    assert.equal(output.has('X-CMMS-Payload-Encrypted'), false);
  });
}
test('existing session fallback still encrypts when no opt-out is provided', async () => {
  const { req, res, record, output } = await exchange();
  assert.equal(res.body._encrypted, true);
  assert.deepEqual(service.decryptJson(res.body, record, service.buildAad(req, record,
    output.get('X-CMMS-Crypto-Timestamp'), output.get('X-CMMS-Crypto-Nonce'), true)),
    { status: true, data: { order: 1 } });
});
test('encrypted writes can opt out of response encryption', async () => {
  const { res } = await exchange({ 'x-cmms-crypto-encrypt-response': 'false' }, true);
  assert.equal(res.body.status, true);
  assert.equal(res.body._encrypted, undefined);
});
test('account response policy remains authoritative', async () => {
  accountResponseEnabled = false;
  try { assert.equal((await exchange()).res.body._encrypted, undefined); }
  finally { accountResponseEnabled = true; }
});
