import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAssetTrainCreationPlan } from './asset-train-creation';
import { buildChildComponent } from './asset-component-management';

const userIds = [
  '507f1f77bcf86cd799439011',
  '507f1f77bcf86cd799439012'
];

function createBody(alarmType: string[] = ['alert', 'critical']): any {
  return {
    top_level: true,
    asset_type: 'Centrifugal Pump',
    locationId: '507f1f77bcf86cd799439013',
    asset_timezone: 'UTC',
    asset_name: 'Feed pump',
    userIdList: userIds,
    alarmType,
    components: [],
  };
}

test('uses the shared notification settings for each assigned user mapping', () => {
  const plan = buildAssetTrainCreationPlan(createBody(), '507f1f77bcf86cd799439014', userIds[0]);

  assert.equal('notifications' in plan.assets[0], false);
  assert.deepEqual(plan.mappings.map(mapping => mapping.notifications), [
    {
      email: { alert: true, danger: false, critical: true },
      push: { alert: false, danger: false, critical: false },
      sms: { alert: false, danger: false, critical: false },
      whatsapp: { alert: false, danger: false, critical: false }
    },
    {
      email: { alert: true, danger: false, critical: true },
      push: { alert: false, danger: false, critical: false },
      sms: { alert: false, danger: false, critical: false },
      whatsapp: { alert: false, danger: false, critical: false }
    }
  ]);
});

test('defaults all notification settings when Alarm Type has no severity levels', () => {
  const plan = buildAssetTrainCreationPlan(createBody(['sendMail']), '507f1f77bcf86cd799439014', userIds[0]);
  assert.equal(plan.mappings.length, userIds.length);
  assert.deepEqual(plan.mappings[0].notifications, {
    email: { alert: false, danger: false, critical: false },
    push: { alert: false, danger: false, critical: false },
    sms: { alert: false, danger: false, critical: false },
    whatsapp: { alert: false, danger: false, critical: false }
  });
});

test('child creation follows parent Alarm Type for email and preserves other channel settings', () => {
  const plan = buildChildComponent({
    _id: 'parent-asset',
    account_id: 'account-1',
    top_level: true,
    alarmType: ['danger']
  }, {
    name: 'Main motor',
    asset_type: 'Motor'
  }, 'account-1', 'user-1', [{
    userId: 'user-1',
    notifications: {
      email: { alert: true, danger: false, critical: true },
      push: { alert: true, danger: false, critical: false },
      sms: { alert: false, danger: true, critical: false },
      whatsapp: { alert: false, danger: false, critical: true }
    }
  }]);

  assert.deepEqual(plan.mappings[0].notifications, {
    email: { alert: false, danger: true, critical: false },
    push: { alert: true, danger: false, critical: false },
    sms: { alert: false, danger: true, critical: false },
    whatsapp: { alert: false, danger: false, critical: true }
  });
});
