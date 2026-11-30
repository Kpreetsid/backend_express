import assert from 'node:assert/strict';
import test from 'node:test';
import { orderService } from './order.service';
import { WorkOrderModel } from '../../models/workOrder.model';

test('the pending queue permits an empty result while required work-order lookups retain 404', async t => {
  t.mock.method(WorkOrderModel, 'aggregate', (() => Promise.resolve([])) as any);
  const filter = { visible: true };
  assert.deepEqual(await orderService.getAllOrders(filter, undefined, true), []);
  await assert.rejects(orderService.getAllOrders(filter), (err: any) => err.status === 404);
});

test('a pending queue read failure still propagates', async t => {
  const failure = new Error('mock database unavailable');
  t.mock.method(WorkOrderModel, 'aggregate', (() => Promise.reject(failure)) as any);
  await assert.rejects(orderService.getAllOrders({}, undefined, true), failure);
});
