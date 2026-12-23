import { Request } from 'express';
import { redisConfig } from '../configDB';
import { isRedisCacheReady } from '../_config/redis';

/** Only use the account bound by authentication; never a caller-controlled header. */
export const getRequestAccountId = (req: Request): string => {
  const request = req as any;
  return String(request.companyID || request.user?.account_id || '');
};

export const canUseRedisForRequest = async (req: Request): Promise<boolean> =>
  redisConfig.enabled && isRedisCacheReady() && !!getRequestAccountId(req);
