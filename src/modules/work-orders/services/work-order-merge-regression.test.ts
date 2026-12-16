import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose, { type ClientSession } from 'mongoose';
import { notificationService } from '@modules/communications/services/notification-sender.service';
import { WorkOrderModel } from '../models/workOrder.model';
import { HistoryWorkOrderModel, createTaskSchema } from '../models/history-work-order.model';
import { orderService } from './order.service';
import { workOrderActivityService } from './workOrderActivity.service';

const id = new mongoose.Types.ObjectId();
const user = { _id: new mongoose.Types.ObjectId(), account_id: new mongoose.Types.ObjectId() } as any;
const session = {} as ClientSession;

test('live and history task schemas retain defaults and independent instances', () => {
  const live = (WorkOrderModel.schema.path('tasks') as any).schema;
  const history = (HistoryWorkOrderModel.schema.path('tasks') as any).schema;
  assert.notEqual(live, history);
  assert.deepEqual(Object.keys(live.paths), Object.keys(history.paths));
  assert.equal(live.path('priority').options.default, 'Medium');
  assert.equal(live.path('status').options.default, 'Open');
  assert.equal(live.path('completed').options.default, false);
  assert.equal(live.options._id, false);
  assert.equal(history.options.versionKey, false);
  assert.equal(live.path('assigned_user_id').options.ref, 'Schema_User');
  const independent = createTaskSchema();
  independent.path('title').options.required = false;
  assert.equal(live.path('title').options.required, true);
  assert.equal(history.path('title').options.required, true);
});

test('status, labor and procedure snapshots keep separate matching schemas', () => {
  for (const name of ['status_details', 'labor_entries', 'procedure_entries']) {
    const live = (WorkOrderModel.schema.path(name) as any).schema;
    const history = (HistoryWorkOrderModel.schema.path(name) as any).schema;
    assert.notEqual(live, history);
    assert.deepEqual(Object.keys(live.paths), Object.keys(history.paths));
    assert.equal(live.options._id, false);
    assert.equal(history.options.versionKey, false);
  }
  const labor = (WorkOrderModel.schema.path('labor_entries') as any).schema;
  assert.equal(labor.path('hours').options.required, true);
  assert.equal(labor.path('labor_cost').options.min, 0);
  assert.equal(labor.path('labor_cost').options.validate.validator(Infinity), false);
  const procedure = (HistoryWorkOrderModel.schema.path('procedure_entries') as any).schema;
  assert.equal(procedure.path('name').options.required, true);
  assert.equal(procedure.path('submitted').options.default, false);
  assert.equal(procedure.path('procedure_id').options.ref, 'Schema_Procedure');
});

for (const allowAutomaticStart of [false, true]) {
  test(`recording work starts an open leaf order only with status permission (${allowAutomaticStart})`, async t => {
    const order = { _id: id, account_id: user.account_id, visible: true, status: 'Open',
      sync_version: 2, status_details: [], actual_time: null, order_no: 'WO-TEST' };
    const current = { ...order, toObject: () => ({ ...order }) };
    const read = t.mock.method(WorkOrderModel, 'findOne', (() => ({ session: async () => current })) as any);
    t.mock.method(orderService as any, 'getChildOrderCount', async () => 0);
    t.mock.method(orderService as any, 'logWorkOrderUpdateActivities', async () => {});
    const activity = t.mock.method(workOrderActivityService, 'logActivity', async () => {});
    t.mock.method(orderService, 'getAllOrders', async () => [order]);
    t.mock.method(notificationService, 'notifyAccountUsers', async () => {});
    const update = t.mock.method(WorkOrderModel, 'findOneAndUpdate', (async (_filter: any, patch: any) => ({
      ...patch, toObject: () => patch
    })) as any);

    await orderService.updateById(id, { actual_time: 2 }, user, 2, { allowAutomaticStart, session });
    const scope = { _id: id, account_id: user.account_id, visible: true };
    assert.deepEqual(read.mock.calls[0].arguments[0], scope);
    const [filter, patch] = update.mock.calls[0].arguments as [any, any];
    assert.deepEqual(filter, { ...scope, ...(allowAutomaticStart ? { status: 'Open' } : {}), sync_version: 2 });
    assert.equal(patch.actual_time, 2);
    assert.equal(patch.status, allowAutomaticStart ? 'In-Progress' : 'Open');
    assert.equal(activity.mock.callCount(), allowAutomaticStart ? 1 : 0);

    await assert.rejects(orderService.updateById(id, { actual_time: 2 }, user, 1, { allowAutomaticStart, session }), { status: 412 });
    assert.equal(update.mock.callCount(), 1);
  });
}
