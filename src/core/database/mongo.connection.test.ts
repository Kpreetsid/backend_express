import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { database } from '@core/config/env.config';
import { MongoConnection } from './mongo.connection';

test('standalone connection registers listeners once across reconnects', async t => {
  const original = { ...database };
  t.after(() => Object.assign(database, original));
  Object.assign(database, { host: '127.0.0.1', port: 27017, databaseName: 'isolated-test', userName: '', password: '' });
  const connect = t.mock.method(mongoose, 'connect', (async () => mongoose) as any);
  t.mock.method(mongoose, 'disconnect', async () => {});
  const on = t.mock.method(mongoose.connection, 'on', (() => mongoose.connection) as any);
  await MongoConnection.connect(); await MongoConnection.disconnect();
  await MongoConnection.connect(); await MongoConnection.disconnect();
  assert.equal(connect.mock.calls[0].arguments[0], 'mongodb://127.0.0.1:27017/isolated-test?retryWrites=false');
  assert.equal(connect.mock.callCount(), 2);
  assert.equal(on.mock.callCount(), 3);
});
