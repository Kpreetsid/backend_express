import type { Request } from 'express';
import { redisConfig } from '@core/config/env.config';
import { isRedisReady } from './redis.client';

type ScopedRequest = Request & { companyID?: string; user?: { account_id?: unknown } };

export const getRequestAccountId = (req: Request): string => {
  const scoped = req as ScopedRequest;
  return String(scoped.companyID || scoped.user?.account_id || '');
};

// A server-established tenant scope protects cache keys; it is not a Redis setting.
export const canUseRedisForRequest = (req: Request): boolean =>
  redisConfig.enabled && Boolean(getRequestAccountId(req)) && isRedisReady();
