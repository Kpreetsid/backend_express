import { randomUUID } from 'node:crypto';
import Redis from 'ioredis';
import { redisConfig } from '../configDB';
import { clearCacheOnStartup } from '../_cache/cacheStartup';

let redisClient: Redis | null = null;
let connectionEpoch = randomUUID();
let cacheStartupComplete = false;
let cacheStartupPromise: Promise<void> | null = null;

const ensureStartupCacheClear = async (client: Redis): Promise<void> => {
  if (cacheStartupComplete) return;
  if (!cacheStartupPromise) {
    cacheStartupPromise = (async () => {
      try {
        const removed = await clearCacheOnStartup(client);
        if (client.status !== 'ready') throw new Error('Redis disconnected during cache cleanup');
        cacheStartupComplete = true;
        console.log(`Redis startup cache cleared (${removed} keys)`);
      } catch {
        // Keep response caching disabled until a later ready event retries cleanup.
        console.warn('Redis startup cache cleanup failed; response cache remains disabled');
      } finally { cacheStartupPromise = null; }
    })();
  }
  await cacheStartupPromise;
};

const createRedisClient = (): Redis => {
  const client = new Redis({
    host: redisConfig.host,
    port: redisConfig.port,
    username: redisConfig.username,
    password: redisConfig.password,
    tls: redisConfig.tls ? {} : undefined,
    db: redisConfig.db,
    lazyConnect: true,
    enableOfflineQueue: false,
    autoResendUnfulfilledCommands: false,
    maxRetriesPerRequest: 1,
    connectTimeout: redisConfig.connectTimeoutMs,
    commandTimeout: redisConfig.commandTimeoutMs,
    socketTimeout: redisConfig.commandTimeoutMs + 100,
    retryStrategy: (times: number) => Math.min(times * 100, 2000)
  });

  client.on('connect', () => console.log('Redis connecting'));
  client.on('ready', () => {
    connectionEpoch = randomUUID();
    console.log('Redis ready');
    void ensureStartupCacheClear(client);
  });
  client.on('error', (error: Error) => console.error('Redis error:', error.message));
  client.on('close', () => console.log('Redis connection closed'));

  return client;
};

export const getRedisClient = (): Redis | null => {
  if (!redisConfig.enabled) {
    return null;
  }

  if (!redisClient) {
    redisClient = createRedisClient();
  }

  return redisClient;
};

export const connectRedis = async (): Promise<void> => {
  if (!redisConfig.enabled) {
    console.log('Redis disabled by REDIS_ENABLED');
    return;
  }

  const client = getRedisClient();
  if (!client || (client.status !== 'wait' && client.status !== 'end')) {
    return;
  }

  try {
    await client.connect();
    await ensureStartupCacheClear(client);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unknown Redis connection error';
    console.error('Redis unavailable, continuing without cache:', message);
  }
};

export const disconnectRedis = async (): Promise<void> => {
  if (!redisClient) {
    return;
  }

  try {
    if (redisClient.status === 'ready') await redisClient.quit();
    else redisClient.disconnect();
  } catch (error: unknown) {
    redisClient.disconnect();
  } finally {
    redisClient = null;
  }
};

export const isRedisReady = (): boolean => {
  return !!redisClient && redisClient.status === 'ready';
};

export const isRedisCacheReady = (): boolean => isRedisReady() && cacheStartupComplete;

export const getRedisConnectionEpoch = (): string => connectionEpoch;
