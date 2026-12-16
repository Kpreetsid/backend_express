import test from 'node:test';
import assert from 'node:assert/strict';
import { scheduleService } from './schedule.service';
import { SchedulerModel } from '../models/scheduleMaster.model';
import { UserModel } from '@modules/users/models/user.model';
import { PartsTypeModel } from '@modules/inventory/models/parts-types.model';

test('schedule enrichment reuses duplicate lookups within an account only', async t => {
  const partId = '64a000000000000000000001';
  const userId = '64a000000000000000000002';
  const schedules = ['account-a', 'account-a', 'account-b'].map(account_id => ({
    account_id, work_order: { userIdList: [userId], parts: [{ part_type: partId }] }
  }));
  t.mock.method(SchedulerModel, 'aggregate', (async () => schedules) as any);
  const userQueries: any[] = [], partQueries: any[] = [];
  t.mock.method(UserModel, 'find', ((filter: any) => {
    userQueries.push(filter);
    return { select: () => ({ lean: () => ({ exec: async () => [{ id: userId, firstName: filter.account_id }] }) }) };
  }) as any);
  t.mock.method(PartsTypeModel, 'findOne', ((filter: any) => {
    partQueries.push(filter);
    return { select: () => ({ lean: () => ({ exec: async () => ({ _id: partId, name: filter.account_id }) }) }) };
  }) as any);
  const result: any[] = await scheduleService.getSchedules({});
  assert.equal(userQueries.length, 2);
  assert.equal(partQueries.length, 2);
  assert.equal(result[0].work_order.users[0].firstName, 'account-a');
  assert.equal(result[2].work_order.users[0].firstName, 'account-b');
  assert.equal(result[0].work_order.parts[0].partTypeData.id, partId);
  assert.equal(result[2].work_order.parts[0].partTypeData.name, 'account-b');
});
