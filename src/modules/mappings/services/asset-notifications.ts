export const notificationChannels = ['email', 'push', 'sms', 'whatsapp'] as const;
export const notificationLevels = ['alert', 'danger', 'critical'] as const;

export type NotificationChannel = typeof notificationChannels[number];
export type NotificationLevel = typeof notificationLevels[number];
export type AssetNotificationSettings = Record<NotificationChannel, Record<NotificationLevel, boolean>>;

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function defaultAssetNotificationSettings(): AssetNotificationSettings {
  const defaultLevels = () => ({ alert: false, danger: false, critical: false });
  return {
    email: defaultLevels(),
    push: defaultLevels(),
    sms: defaultLevels(),
    whatsapp: defaultLevels()
  };
}

export function emailNotificationsFromAlarmType(alarmType: unknown): Record<NotificationLevel, boolean> {
  const selectedLevels = new Set(Array.isArray(alarmType) ? alarmType : []);
  return {
    alert: selectedLevels.has('alert'),
    danger: selectedLevels.has('danger'),
    critical: selectedLevels.has('critical')
  };
}

export function assetNotificationSettingsFromAlarmType(alarmType: unknown): AssetNotificationSettings {
  return {
    ...defaultAssetNotificationSettings(),
    email: emailNotificationsFromAlarmType(alarmType)
  };
}

export function emailNotificationPatchFromAlarmType(alarmType: unknown): Record<string, boolean> {
  const email = emailNotificationsFromAlarmType(alarmType);
  return {
    'notifications.email.alert': email.alert,
    'notifications.email.danger': email.danger,
    'notifications.email.critical': email.critical
  };
}

export function emailNotificationsFromLegacyFlags(flags: {
  sendMail: boolean;
  alert: boolean;
  danger: boolean;
  critical: boolean;
}): Record<NotificationLevel, boolean> {
  return {
    alert: flags.sendMail && flags.alert,
    danger: flags.sendMail && flags.danger,
    critical: flags.sendMail && flags.critical
  };
}

export function normalizeMappingNotifications(value: unknown): AssetNotificationSettings {
  const mapping = isRecord(value) ? value : {};
  const stored = isRecord(mapping.notifications) ? mapping.notifications : {};
  const settings = defaultAssetNotificationSettings();

  for (const channel of notificationChannels) {
    const storedChannel = isRecord(stored[channel]) ? stored[channel] : {};
    for (const level of notificationLevels) {
      const current = storedChannel[level];
      if (typeof current === 'boolean') {
        settings[channel][level] = current;
      } else if (channel === 'email') {
        settings.email[level] = mapping.sendMail === true && mapping[level] === true;
      }
    }
  }

  return settings;
}
