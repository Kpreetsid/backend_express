import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('dotenv', () => ({ default: { config: vi.fn() } }));

describe('global Redis environment configuration', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it.each([
    [undefined, false],
    ['false', false],
    ['true', true],
    ['invalid', false],
  ])('REDIS_ENABLED=%s yields enabled=%s', async (flag, enabled) => {
    vi.stubEnv('REDIS_ENABLED', flag);
    vi.stubEnv('REDIS_SESSION_ENABLED', enabled ? 'false' : 'true');
    const { redisConfig } = await import('./env.config.js');
    expect(redisConfig.enabled).toBe(enabled);
    expect(redisConfig).not.toHaveProperty('sessionEnabled');
  });
});
