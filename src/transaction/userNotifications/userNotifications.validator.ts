import {
  normalizeMappingNotifications,
  notificationChannels,
  notificationLevels,
  notificationSettingsPatch
} from '../mapUserAsset/notifications';

export const channels = notificationChannels;
export const severities = notificationLevels;

export type Channel = typeof channels[number];
export type Severity = typeof severities[number];
export type Notifications = Record<Channel, Record<Severity, boolean>>;

export const failure = (message: string, status: number) =>
  Object.assign(new Error(message), { status });

export const record = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

export function normalizeNotifications(value: any): Notifications {
  return normalizeMappingNotifications(value);
}

export function notificationPatch(body: unknown): Record<string, boolean> {
  if (!record(body) || Object.keys(body).length !== 1 || !Object.hasOwn(body, 'notifications') ||
      !record(body.notifications) || !Object.keys(body.notifications).length) {
    throw failure('Provide a nonempty notifications object', 400);
  }
  return notificationSettingsPatch(body.notifications);
}

export function validId(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^[a-fA-F0-9]{24}$/.test(value)) {
    throw failure(`Invalid ${label}`, 400);
  }
  return value;
}
