import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Request, Response } from 'express';
import { payloadCryptoResponseMiddleware } from './payloadCrypto.middleware';

test('payload crypto bypass requires the configured key', () => {
  const previousKey = process.env.CRYPTO_BYPASS_KEY;
  process.env.CRYPTO_BYPASS_KEY = 'test-only-bypass-key';
  try {
    for (const [suppliedKey, shouldBypass] of [
      ['test-only-bypass-key', true],
      ['wrong-key', false],
      ['', false]
    ] as const) {
      const originalJson = () => undefined;
      const response = { json: originalJson, send: () => undefined } as unknown as Response;
      const request = { headers: suppliedKey ? { 'x-cmms-crypto-bypass-key': suppliedKey } : {} } as unknown as Request;
      payloadCryptoResponseMiddleware()(request, response, () => undefined);
      assert.equal(Object.is(response.json, originalJson), shouldBypass);
    }
    delete process.env.CRYPTO_BYPASS_KEY;
    const originalJson = () => undefined;
    const response = { json: originalJson, send: () => undefined } as unknown as Response;
    const request = { headers: { 'x-cmms-crypto-bypass-key': 'test-only-bypass-key' } } as unknown as Request;
    payloadCryptoResponseMiddleware()(request, response, () => undefined);
    assert.notEqual(response.json, originalJson);
  } finally {
    if (previousKey === undefined) delete process.env.CRYPTO_BYPASS_KEY;
    else process.env.CRYPTO_BYPASS_KEY = previousKey;
  }
});
