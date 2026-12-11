import crypto from 'crypto';
import { redisConfig } from '../../configDB';
import { getRedisClient, isRedisReady } from '../../_config/redis';
import { RedisUtils } from '../../utils/redis.service';
import { redisKey } from '../redisKeys';

export type TokenPrincipalType = 'user' | 'refresh_token';

export interface TokenSessionRecord {
  tokenId?: string;
  userId: string;
  accountId?: string;
  principalType: TokenPrincipalType;
  expiresAt: string;
  isExternal?: boolean;
  isInternal?: boolean;
  userAgent?: string;
  ipAddress?: string;
}

interface SetAccessSessionInput extends TokenSessionRecord {
  token: string;
  ttlSeconds: number;
}

interface SetRefreshSessionInput extends TokenSessionRecord {
  tokenHash: string;
  ttlSeconds: number;
}

const hashToken = (token: string): string => crypto
  .createHash('sha256')
  .update(token)
  .digest('hex');

const accessKey = (token: string): string => redisKey('session', 'access', hashToken(token));
const refreshKey = (tokenHash: string): string => redisKey('session', 'refresh', tokenHash);
const userSessionsKey = (accountId: string, userId: string): string => redisKey('user-sessions', accountId, userId);

const addToUserSessionIndex = async (record: TokenSessionRecord, key: string, ttlSeconds: number): Promise<void> => {
  if (!record.accountId || !record.userId || ttlSeconds <= 0) return;
  const indexKey = userSessionsKey(record.accountId, record.userId);
  const client = getRedisClient();
  if (!client) return;
  try {
    await client.eval(
      "redis.call('SADD', KEYS[1], ARGV[1]); local ttl = redis.call('TTL', KEYS[1]); local requested = tonumber(ARGV[2]); if ttl == -1 or ttl == -2 or ttl < requested then return redis.call('EXPIRE', KEYS[1], requested); end; return ttl",
      1,
      indexKey,
      key,
      String(ttlSeconds)
    );
  } catch {
    console.warn('[tokenSessionStore] Redis session index update failed; continuing without index update');
  }
};

const canUseSessionStore = (): boolean => redisConfig.enabled && isRedisReady();

const normalizeRecord = (record: TokenSessionRecord): TokenSessionRecord => ({
  ...record,
  tokenId: record.tokenId ? String(record.tokenId) : undefined,
  userId: String(record.userId),
  accountId: record.accountId ? String(record.accountId) : undefined,
  expiresAt: new Date(record.expiresAt).toISOString()
});

const isValidSessionRecord = (value: unknown, principalType: TokenPrincipalType): value is TokenSessionRecord => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Partial<TokenSessionRecord>;
  const expiresAt = new Date(record.expiresAt as string).getTime();
  return typeof record.userId === 'string' && record.userId.length > 0
    && typeof record.accountId === 'string' && record.accountId.length > 0
    && record.principalType === principalType
    && Number.isFinite(expiresAt) && expiresAt > Date.now();
};

const removeFromUserSessionIndex = async (record: TokenSessionRecord | null, key: string): Promise<void> => {
  if (!record?.accountId || !record.userId) {
    return;
  }

  await RedisUtils.removeFromSet(userSessionsKey(record.accountId, record.userId), key);
};

export const tokenSessionStore = {
  accessKey,
  refreshKey,
  userSessionsKey,

  async getAccessSession(token: string): Promise<TokenSessionRecord | null> {
    if (!token || !canUseSessionStore()) {
      return null;
    }

    const key = accessKey(token);
    const record = await RedisUtils.get<unknown>(key);
    if (!record) {
      return null;
    }

    if (!isValidSessionRecord(record, 'user')) {
      await RedisUtils.delete(key);
      return null;
    }

    return normalizeRecord(record);
  },

  async setAccessSession(input: SetAccessSessionInput): Promise<void> {
    if (!input.token || input.ttlSeconds <= 0 || !canUseSessionStore()) {
      return;
    }

    const key = accessKey(input.token);
    const record = normalizeRecord({
      tokenId: input.tokenId,
      userId: input.userId,
      accountId: input.accountId,
      principalType: 'user',
      expiresAt: input.expiresAt,
      isExternal: input.isExternal,
      isInternal: input.isInternal
    });

    await RedisUtils.set(key, record, input.ttlSeconds);
    await addToUserSessionIndex(record, key, input.ttlSeconds);
  },

  async deleteAccessSession(token: string): Promise<void> {
    if (!token || !canUseSessionStore()) {
      return;
    }

    const key = accessKey(token);
    const record = await RedisUtils.get<TokenSessionRecord>(key);
    await RedisUtils.delete(key);
    await removeFromUserSessionIndex(record, key);
  },

  async getRefreshSession(tokenHash: string): Promise<TokenSessionRecord | null> {
    if (!tokenHash || !canUseSessionStore()) {
      return null;
    }

    const key = refreshKey(tokenHash);
    const record = await RedisUtils.get<unknown>(key);
    if (!record) {
      return null;
    }

    if (!isValidSessionRecord(record, 'refresh_token')) {
      await RedisUtils.delete(key);
      return null;
    }

    return normalizeRecord(record);
  },

  async setRefreshSession(input: SetRefreshSessionInput): Promise<void> {
    if (!input.tokenHash || input.ttlSeconds <= 0 || !canUseSessionStore()) {
      return;
    }

    const key = refreshKey(input.tokenHash);
    const record = normalizeRecord({
      tokenId: input.tokenId,
      userId: input.userId,
      accountId: input.accountId,
      principalType: 'refresh_token',
      expiresAt: input.expiresAt,
      userAgent: input.userAgent,
      ipAddress: input.ipAddress
    });

    await RedisUtils.set(key, record, input.ttlSeconds);
    await addToUserSessionIndex(record, key, input.ttlSeconds);
  },

  async deleteRefreshSession(tokenHash: string): Promise<void> {
    if (!tokenHash || !canUseSessionStore()) {
      return;
    }

    const key = refreshKey(tokenHash);
    const record = await RedisUtils.get<TokenSessionRecord>(key);
    await RedisUtils.delete(key);
    await removeFromUserSessionIndex(record, key);
  },

  async deleteUserSessions(accountId: string, userId: string): Promise<void> {
    if (!accountId || !userId || !canUseSessionStore()) {
      return;
    }

    const indexKey = userSessionsKey(accountId, userId);
    const sessionKeys = await RedisUtils.getSet<string>(indexKey);
    await RedisUtils.deleteMany(sessionKeys);
    await RedisUtils.delete(indexKey);
  }
};

