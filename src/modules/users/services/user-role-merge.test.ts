import test from 'node:test';
import assert from 'node:assert/strict';
import { usersService } from './user.service';
import { UserModel } from '../models/user.model';
import { RoleMenuModel } from '../models/userRoleMenu.model';
import { rolesService } from './roles.service';
import { TokenModel } from '../../auth/models/userToken.model';
import { tokenSessionStore } from '@core/auth/token-session-store';

const id = '64a000000000000000000001';
const accountId = '64a000000000000000000002';

test('role changes replace scoped permissions and revoke sessions', async t => {
  const old: any = { _id: id, account_id: accountId, user_role: 'employee', get: () => undefined };
  const updated = { ...old, user_role: 'manager' };
  let reads = 0;
  t.mock.method(UserModel, 'findOne', (() => ++reads === 1 ? { lean: async () => old } : Promise.resolve(updated)) as any);
  const write = t.mock.method(UserModel, 'findOneAndUpdate', (async () => updated) as any);
  const menu = t.mock.method(RoleMenuModel, 'findOneAndUpdate', (async () => ({})) as any);
  t.mock.method(rolesService, 'resetUserRole', (async () => ({})) as any);
  const tokens = t.mock.method(TokenModel, 'deleteMany', (async () => ({})) as any);
  const cache = t.mock.method(tokenSessionStore, 'deleteUserSessions', async () => {});
  await usersService.updateUserDetails(id, { user_role: 'manager' }, accountId);
  assert.equal((write.mock.calls[0].arguments[0] as any).account_id, accountId);
  assert.equal((write.mock.calls[0].arguments[0] as any).user_role, 'employee');
  assert.deepEqual(menu.mock.calls[0].arguments[0], { user_id: id, account_id: accountId });
  assert.equal(tokens.mock.callCount(), 1);
  assert.equal(cache.mock.callCount(), 1);
});

test('stale writes cannot reset role permissions', async t => {
  t.mock.method(UserModel, 'findOne', (() => ({ lean: async () => ({ user_role: 'employee' }) })) as any);
  t.mock.method(UserModel, 'findOneAndUpdate', (async () => null) as any);
  const menu = t.mock.method(RoleMenuModel, 'findOneAndUpdate', (async () => ({})) as any);
  await assert.rejects(usersService.updateUserDetails(id, { user_role: 'manager' }, accountId), (error: any) => error.status === 409);
  assert.equal(menu.mock.callCount(), 0);
});

test('invalid roles are rejected before persistence', async t => {
  const read = t.mock.method(UserModel, 'findOne', (() => { throw new Error('unexpected read'); }) as any);
  await assert.rejects(usersService.updateUserDetails(id, { user_role: 'owner' as any }, accountId), (error: any) => error.status === 400);
  assert.equal(read.mock.callCount(), 0);
});

test('standalone menu failure rolls back the role and rebuilds current permissions', async t => {
  const old: any = { _id: id, account_id: accountId, user_role: 'employee', get: () => undefined };
  let reads = 0;
  t.mock.method(UserModel, 'findOne', (() => ++reads === 1 ? { lean: async () => old } : Promise.resolve(old)) as any);
  const writes: any[] = [];
  t.mock.method(UserModel, 'findOneAndUpdate', (async (filter: any, update: any) => {
    writes.push({ filter, update }); return writes.length === 1 ? { ...old, user_role: 'manager' } : old;
  }) as any);
  t.mock.method(RoleMenuModel, 'findOneAndUpdate', (async () => { throw new Error('menu write failed'); }) as any);
  const reset = t.mock.method(rolesService, 'resetUserRole', (async () => ({})) as any);
  await assert.rejects(usersService.updateUserDetails(id, { user_role: 'manager' }, accountId), /menu write failed/);
  assert.equal(writes[1].filter.user_role, 'manager');
  assert.equal(writes[1].update.$set.user_role, 'employee');
  assert.equal(reset.mock.calls[0].arguments[0], 'employee');
});
