import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

it('requires authenticated TLS and a distinct namespace only when Redis is enabled in production', async () => {
  for (const [key, value] of Object.entries({
    REDIS_ENABLED: 'true', REDIS_TLS: 'false', REDIS_USERNAME: 'default', REDIS_PASSWORD: '',
    REDIS_COMMAND_TIMEOUT_MS: '0', REDIS_KEY_PREFIX: ''
  })) vi.stubEnv(key, value);
  const { redisConfig, validateEnvConfig } = await import('./env.config.js');
  const redisErrors = () => validateEnvConfig(true).errors.filter(error => /redis/i.test(error));
  expect(redisErrors()).toHaveLength(2);
  Object.assign(redisConfig, {
    username: 'isolated-test-user', password: 'synthetic-fixture', tls: true, commandTimeoutMs: 500
  });
  vi.stubEnv('REDIS_KEY_PREFIX', 'isolated:production');
  expect(redisErrors()).toEqual([]);
  Object.assign(redisConfig, { tls: false, enabled: false });
  expect(redisErrors()).toEqual([]);
});
