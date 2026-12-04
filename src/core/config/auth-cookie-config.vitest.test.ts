import { afterEach, describe, expect, it, vi } from 'vitest';

async function loadCookieConfig(overrides: Record<string, string>) {
  vi.resetModules();
  const defaults = {
    NODE_ENV: 'test',
    AUTH_SECRET: 'local-auth-test-secret-123456',
    AUTH_ISSUER: 'cmms-test',
    AUTH_AUDIENCE: 'cmms-test',
    DB_NAME: 'cmms-test',
    PAYLOAD_CRYPTO_ENABLED: 'false',
    AUTH_COOKIE_SECURE: '',
    AUTH_COOKIE_SAMESITE: '',
    REFRESH_TOKEN_COOKIE_SECURE: '',
    REFRESH_TOKEN_COOKIE_SAMESITE: '',
  };
  for (const [key, value] of Object.entries({ ...defaults, ...overrides })) vi.stubEnv(key, value);
  return import('./env.config.js');
}

afterEach(() => { vi.unstubAllEnvs(); });

describe('browser session cookie deployment settings', () => {
  it('allows local development cookies for a same-site HTTP app', async () => {
    const config = await loadCookieConfig({});
    expect(config.cookieAuth.sameSite).toBe('lax');
    expect(config.cookieAuth.secure).toBe(false);
    expect(config.validateEnvConfig()).toEqual({ valid: true, errors: [] });
  });

  it('requires Secure on both production session cookies', async () => {
    const config = await loadCookieConfig({
      NODE_ENV: 'production', AUTH_COOKIE_SECURE: 'false', REFRESH_TOKEN_COOKIE_SECURE: 'false',
    });
    const result = config.validateEnvConfig();
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(expect.arrayContaining([
      expect.stringContaining('AUTH_COOKIE_SECURE'),
      expect.stringContaining('REFRESH_TOKEN_COOKIE_SECURE'),
    ]));
  });

  it('rejects SameSite=None without Secure even outside production', async () => {
    const config = await loadCookieConfig({
      AUTH_COOKIE_SAMESITE: 'none', REFRESH_TOKEN_COOKIE_SAMESITE: 'none',
    });
    const result = config.validateEnvConfig();
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual(expect.arrayContaining([
      expect.stringContaining('AUTH_COOKIE_SAMESITE'),
      expect.stringContaining('REFRESH_TOKEN_COOKIE_SAMESITE'),
    ]));
  });

  it('accepts default production HTTPS cookie settings', async () => {
    const config = await loadCookieConfig({ NODE_ENV: 'production' });
    expect(config.cookieAuth.secure).toBe(true);
    expect(config.refreshToken.cookieSecure).toBe(true);
    expect(config.validateEnvConfig()).toEqual({ valid: true, errors: [] });
  });
});
