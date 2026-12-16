import test from 'node:test';
import assert from 'node:assert/strict';
import { withTransaction } from './transaction.helper';

test('standalone callbacks execute once and ignore legacy sessions', async () => {
  let count = 0;
  const legacy = { startTransaction() { throw new Error('unexpected transaction'); } };
  await withTransaction(async session => {
    count++;
    assert.equal(session, undefined);
    await withTransaction(async nested => assert.equal(nested, undefined), legacy);
  }, legacy);
  assert.equal(count, 1);
});

test('later failure preserves earlier work without replay', async () => {
  const writes: string[] = [];
  const failure = new Error('Transaction is not supported');
  await assert.rejects(withTransaction(async () => { writes.push('first'); throw failure; }), error => error === failure);
  assert.deepEqual(writes, ['first']);
});
