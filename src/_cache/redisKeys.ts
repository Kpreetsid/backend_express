import { redisConfig } from '../configDB';

/** Namespace every Redis subsystem by deployment and environment. */
export const redisKey = (...parts: string[]): string =>
  [redisConfig.keyPrefix, process.env.NODE_ENV || 'development', ...parts].join(':');
