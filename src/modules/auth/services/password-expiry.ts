const INDIA_OFFSET_MS = 330 * 60_000;
const MESSAGE = 'Your password is too old. Please update your password.';

// Calendar days in the application's India timezone; a later time today is expired too.
export function passwordExpiryNotice(value: unknown, now = new Date()) {
  const expiry = value ? new Date(value as string | Date) : null;
  const passwordExpired = !!expiry && Number.isFinite(expiry.getTime()) &&
    new Date(expiry.getTime() + INDIA_OFFSET_MS).toISOString().slice(0, 10) <=
    new Date(now.getTime() + INDIA_OFFSET_MS).toISOString().slice(0, 10);
  return { passwordExpired, passwordExpiryMessage: passwordExpired ? MESSAGE : '' };
}

export function nextPasswordExpiry(now = new Date()): Date {
  const local = new Date(now.getTime() + INDIA_OFFSET_MS);
  const day = local.getUTCDate();
  local.setUTCDate(1);
  local.setUTCMonth(local.getUTCMonth() + 3);
  const lastDay = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 0)).getUTCDate();
  local.setUTCDate(Math.min(day, lastDay));
  return new Date(local.getTime() - INDIA_OFFSET_MS);
}

export function assertPasswordNotExpired(user: {
  passwordExpiredAt?: unknown;
  createdAt?: unknown;
  createdOn?: unknown;
  get?: (path: string) => unknown;
}, now = new Date()): void {
  // Legacy createdOn is stored outside the current schema on hydrated users.
  const created = user.createdAt || user.createdOn || user.get?.('createdOn');
  const creationDate = created ? new Date(created as string | Date) : null;
  const expiry = user.passwordExpiredAt || (
    creationDate && Number.isFinite(creationDate.getTime()) ? nextPasswordExpiry(creationDate) : null
  );
  const validExpiry = expiry && Number.isFinite(new Date(expiry as string | Date).getTime());
  if (!validExpiry || passwordExpiryNotice(expiry, now).passwordExpired) {
    throw Object.assign(new Error('Your password has expired. Change it using email OTP before signing in.'), {
      status: 403, code: 'PASSWORD_EXPIRED'
    });
  }
}
