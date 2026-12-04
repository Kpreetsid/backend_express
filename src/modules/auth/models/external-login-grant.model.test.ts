import assert from 'node:assert/strict';
import test from 'node:test';
import { ExternalLoginGrantModel } from './external-login-grant.model';

test('declares exactly one standalone expiry index for external login grants, with TTL enabled', () => {
  const indexes: Array<[Record<string, unknown>, { expireAfterSeconds?: number }]> =
    ExternalLoginGrantModel.schema.indexes();
  const expiryIndexes = indexes.filter(([keys]) =>
    Object.keys(keys).length === 1 && keys.expiresAt === 1
  );

  assert.equal(expiryIndexes.length, 1);
  assert.equal(expiryIndexes[0][1].expireAfterSeconds, 0);
});
