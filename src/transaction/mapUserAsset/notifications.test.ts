import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assetNotificationSettingsFromAlarmType,
  defaultAssetNotificationSettings,
  emailNotificationsFromLegacyFlags,
  emailNotificationPatchFromAlarmType,
  emailNotificationsFromAlarmType,
  normalizeMappingNotifications,
  notificationSettingsPatch
} from './notifications';

test('new asset mappings start with all channel and severity preferences disabled', () => {
  assert.deepEqual(defaultAssetNotificationSettings(), {
    email: { alert: false, danger: false, critical: false },
    push: { alert: false, danger: false, critical: false },
    sms: { alert: false, danger: false, critical: false },
    whatsapp: { alert: false, danger: false, critical: false }
  });
});

test('converts legacy mail and severity flags to nested email preferences', () => {
  assert.deepEqual(emailNotificationsFromLegacyFlags({
    sendMail: true,
    alert: true,
    danger: false,
    critical: true
  }), { alert: true, danger: false, critical: true });
  assert.deepEqual(emailNotificationsFromLegacyFlags({
    sendMail: false,
    alert: true,
    danger: true,
    critical: true
  }), { alert: false, danger: false, critical: false });
});

test('builds updates only for supported nested notification values', () => {
  assert.deepEqual(notificationSettingsPatch({
    email: { alert: true },
    whatsapp: { critical: false }
  }), {
    'notifications.email.alert': true,
    'notifications.whatsapp.critical': false
  });
  assert.throws(() => notificationSettingsPatch({ pager: { alert: true } }), { status: 400 });
  assert.throws(() => notificationSettingsPatch({ push: { danger: 'enabled' } }), { status: 400 });
});

test('maps alarm types to email only and leaves other channels disabled on creation', () => {
  assert.deepEqual(emailNotificationsFromAlarmType(['alert', 'critical']), {
    alert: true, danger: false, critical: true
  });
  assert.deepEqual(assetNotificationSettingsFromAlarmType(['alert', 'critical']), {
    email: { alert: true, danger: false, critical: true },
    push: { alert: false, danger: false, critical: false },
    sms: { alert: false, danger: false, critical: false },
    whatsapp: { alert: false, danger: false, critical: false }
  });
});

test('updates only email severity fields from alarm type', () => {
  assert.deepEqual(emailNotificationPatchFromAlarmType(['danger']), {
    'notifications.email.alert': false,
    'notifications.email.danger': true,
    'notifications.email.critical': false
  });
});

test('normalizes legacy mappings and preserves explicit nested settings', () => {
  assert.deepEqual(normalizeMappingNotifications({
    sendMail: true,
    alert: true,
    danger: true,
    critical: false,
    notifications: {
      email: { alert: false },
      push: { critical: true }
    }
  }), {
    email: { alert: false, danger: true, critical: false },
    push: { alert: false, danger: false, critical: true },
    sms: { alert: false, danger: false, critical: false },
    whatsapp: { alert: false, danger: false, critical: false }
  });
});
