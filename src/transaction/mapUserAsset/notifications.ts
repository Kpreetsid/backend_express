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
  const levelDefaults = () => ({ alert: false, danger: false, critical: false });
  return {
    email: levelDefaults(),
    push: levelDefaults(),
    sms: levelDefaults(),
    whatsapp: levelDefaults()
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

export function notificationSettingsPatch(value: unknown): Record<string, boolean> {
  if (!isRecord(value) || !Object.keys(value).length) {
    throw Object.assign(new Error('Provide a nonempty notifications object'), { status: 400 });
  }
  const leaves: Record<string, boolean> = {};
  for (const [channel, levels] of Object.entries(value)) {
    if (!(notificationChannels as readonly string[]).includes(channel) || !isRecord(levels) || !Object.keys(levels).length) {
      throw Object.assign(new Error('Unknown or empty notification channel'), { status: 400 });
    }
    for (const [level, enabled] of Object.entries(levels)) {
      if (!(notificationLevels as readonly string[]).includes(level) || typeof enabled !== 'boolean') {
        throw Object.assign(new Error('Notification severities must be known boolean values'), { status: 400 });
      }
      leaves[`notifications.${channel}.${level}`] = enabled;
    }
  }
  return leaves;
}

export function normalizeMappingNotifications(value: unknown): AssetNotificationSettings {
  const mapping = isRecord(value) ? value : {};
  const stored = isRecord(mapping.notifications) ? mapping.notifications : {};
  const settings = defaultAssetNotificationSettings();

  for (const channel of notificationChannels) {
    const storedChannel = isRecord(stored[channel]) ? stored[channel] as UnknownRecord : {};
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
