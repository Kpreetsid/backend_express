import crypto from 'crypto';
import { NextFunction, Request, Response } from 'express';
import { redisConfig } from '@core/config/env.config';
import { canUseRedisForRequest, getRequestAccountId } from './request-cache-scope';
import { RedisUtils } from './redis.utils';
import { buildTagKey, cacheMetrics, invalidateGenerations, readGenerations } from './cache-generation';
import { responseCacheState } from './cache-freshness';

type CacheScope = 'account' | 'user';
type ControllerMethod = (req: Request, res: Response, next: NextFunction) => Promise<any> | any;

interface ControllerCacheOptions {
  namespace: string;
  tags: string[];
  ttlSeconds?: number;
  scope?: CacheScope;
  readMethods?: string[];
  mutationMethods?: string[];
  skipMethods?: string[];
}

interface CachePayload {
  statusCode: number;
  body: unknown;
  etag?: string;
  cacheControl?: string;
}

const READ_PREFIXES = ['get'];
const MUTATION_PREFIXES = [
  'create',
  'update',
  'remove',
  'delete',
  'set',
  'approve',
  'reject',
  'markasopened',
  'markallasopened',
  'transfer',
  'like',
  'dislike',
  'make',
  'upload',
  'import',
  'generate',
  'statusupdate',
  'partialupdate'
];

const stableStringify = (value: unknown): string => {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }

  return `{${Object.keys(value as Record<string, unknown>).sort().map((key) => {
    const record = value as Record<string, unknown>;
    return `${JSON.stringify(key)}:${stableStringify(record[key])}`;
  }).join(',')}}`;
};

const hashValue = (value: string): string => crypto.createHash('sha256').update(value).digest('hex');

const getRequestUserId = (req: Request): string => {
  const requestData = req as any;
  return String(requestData.user?._id || requestData.user?.id || requestData.user_id || 'anonymous');
};

const buildCacheKey = (
  req: Request,
  namespace: string,
  operation: string,
  scope: CacheScope,
  keyParts: unknown[]
): string => {
  const accountId = getRequestAccountId(req) || 'unknown-account';
  const userId = scope === 'user' ? getRequestUserId(req) : 'account';
  const keyHash = hashValue(stableStringify(keyParts));
  const permissionVersion = String((req as any).accountPermissionVersion || 1);
  const dataScopeRole = scope === 'user' ? String((req as any).user?.user_role || 'unknown') : 'account';
  return `${redisConfig.keyPrefix}:v5:${accountId}:${userId}:${dataScopeRole}:${permissionVersion}:${namespace}:${operation}:${keyHash}`;
};

import { generateDeterministicUrl } from './cache-helper';

const defaultKeyParts = (req: Request): unknown[] => [
  req.method,
  generateDeterministicUrl(req.originalUrl || req.url),
  req.body || {}
];

async function readVersions(req: Request, tags: string[]): Promise<string[] | null> {
  if (!canUseRedisForRequest(req)) return null;
  const accountId = getRequestAccountId(req);
  const epoch = await responseCacheState.read(accountId);
  if (epoch === null) return null;
  const versions = await readGenerations(accountId, tags);
  return versions === null ? null : [epoch, ...versions];
}

class ControllerCacheService {
  private readonly inFlight = new Map<string, Promise<unknown>>();
  withCache<TController extends Record<string, any>>(controller: TController, options: ControllerCacheOptions): TController {
    const readMethods = new Set(options.readMethods || []);
    const mutationMethods = new Set(options.mutationMethods || []);
    const skipMethods = new Set(options.skipMethods || []);

    return new Proxy(controller, {
      get: (target, property, receiver) => {
        const value = Reflect.get(target, property, receiver);
        if (typeof property !== 'string' || typeof value !== 'function' || skipMethods.has(property)) {
          return value;
        }

        if (readMethods.has(property) || this.isReadMethod(property)) {
          return this.wrapReadMethod(target, value as ControllerMethod, property, options);
        }

        if (mutationMethods.has(property) || this.isMutationMethod(property)) {
          return this.wrapMutationMethod(target, value as ControllerMethod);
        }

        return (value as ControllerMethod).bind(target);
      }
    });
  }

  async getOrSet<T>(req: Request, options: {
    namespace: string;
    operation: string;
    ttlSeconds?: number;
    scope?: CacheScope;
    tags?: string[];
    keyParts?: unknown[];
    loader: () => Promise<T>;
  }): Promise<{ value: T; hit: boolean; bypass: boolean }> {
    const ttlSeconds = options.ttlSeconds ?? redisConfig.defaultTtlSeconds;
    const scope = options.scope ?? 'user';
    const tags = options.tags || [];

    const generations = await readVersions(req, tags);
    if (!generations) {
      cacheMetrics.bypass++;
      return { value: await options.loader(), hit: false, bypass: true };
    }
    const cacheKey = buildCacheKey(req, options.namespace, options.operation, scope,
      [options.keyParts || defaultKeyParts(req), generations]);

    const cached = await RedisUtils.get<T>(cacheKey);
    if (cached !== null) {
      cacheMetrics.hit++;
      return { value: cached, hit: true, bypass: false };
    }
    cacheMetrics.miss++;
    const pending = this.inFlight.get(cacheKey);
    if (pending) return { value: await pending as T, hit: false, bypass: false };

    const load = async () => {
      const value = await options.loader();
      if (value != null) await this.set(cacheKey, value, ttlSeconds);
      return value;
    };
    // Bound process-local bookkeeping; do not create an unbounded lock map.
    if (this.inFlight.size >= 1000) return { value: await load(), hit: false, bypass: false };
    const result = load();
    this.inFlight.set(cacheKey, result);
    try {
      return { value: await result, hit: false, bypass: false };
    } finally {
      this.inFlight.delete(cacheKey);
    }
  }

  async invalidate(req: Request, tags: string[]): Promise<void> {
    await this.invalidateForAccount(getRequestAccountId(req), tags);
  }

  async invalidateForAccount(accountId: string, tags: string[]): Promise<void> {
    if (!accountId || !tags.length || !redisConfig.enabled) return;
    const release = await responseCacheState.begin(accountId);
    try {
      await invalidateGenerations(accountId, tags);
    } finally {
      await release?.();
    }
  }

  private wrapReadMethod<TController extends Record<string, any>>(
    controller: TController,
    method: ControllerMethod,
    operation: string,
    options: ControllerCacheOptions
  ): ControllerMethod {
    return async (req: Request, res: Response, next: NextFunction): Promise<any> => {
      const cacheResult = await this.getCachedPayload(req, operation, options);
      if (cacheResult.hit) {
        res.setHeader('X-CMMS-Cache', 'HIT');
        if (cacheResult.payload.etag) res.setHeader('ETag', cacheResult.payload.etag);
        if (cacheResult.payload.cacheControl) res.setHeader('Cache-Control', cacheResult.payload.cacheControl);
        return res.status(cacheResult.payload.statusCode).json(cacheResult.payload.body);
      }

      res.setHeader('X-CMMS-Cache', cacheResult.bypass ? 'BYPASS' : 'MISS');
      if (!cacheResult.bypass) this.captureSuccessfulResponse(res, options, cacheResult.cacheKey);
      return method.apply(controller, [req, res, next]);
    };
  }

  private wrapMutationMethod<TController extends Record<string, any>>(
    controller: TController,
    method: ControllerMethod
  ): ControllerMethod {
    return async (req: Request, res: Response, next: NextFunction): Promise<any> => {
      const release = await responseCacheState.begin(getRequestAccountId(req));
      if (!release) return method.apply(controller, [req, res, next]);

      // Wrapped mutations are buffered JSON/empty responses. Delay sending
      // the already-serialized bytes, leaving crypto, ETags and headers alone.
      const end = res.end;
      let pending: unknown[] | undefined;
      res.end = ((...args: unknown[]) => {
        pending ??= args;
        return res;
      }) as Response['end'];
      try {
        return await method.apply(controller, [req, res, next]);
      } finally {
        await release();
        res.end = end;
        if (pending && !res.destroyed) Reflect.apply(end, res, pending);
      }
    };
  }

  private async getCachedPayload(req: Request, operation: string, options: ControllerCacheOptions): Promise<{
    hit: boolean;
    bypass: boolean;
    cacheKey: string;
    payload: CachePayload;
  }> {
    const scope = options.scope || 'user';
    const emptyPayload: CachePayload = { statusCode: 200, body: undefined };
    const versions = await readVersions(req, options.tags);

    if (!versions) {
      cacheMetrics.bypass++;
      return { hit: false, bypass: true, cacheKey: '', payload: emptyPayload };
    }
    const cacheKey = buildCacheKey(req, options.namespace, operation, scope, [defaultKeyParts(req), versions]);
    const cached = await RedisUtils.get<CachePayload>(cacheKey);
    if (cached !== null) {
      cacheMetrics.hit++;
      return { hit: true, bypass: false, cacheKey, payload: cached };
    }
    cacheMetrics.miss++;
    return { hit: false, bypass: false, cacheKey, payload: emptyPayload };
  }

  private captureSuccessfulResponse(
    res: Response,
    options: ControllerCacheOptions,
    cacheKey: string
  ): void {
    const originalJson = res.json.bind(res);
    const ttlSeconds = options.ttlSeconds || redisConfig.defaultTtlSeconds;
    let persisted = false;

    const persistPayload = (body: unknown, explicitETag: string | number | string[] | undefined): void => {
      if (persisted) {
        return;
      }
      if (res.statusCode < 200 || res.statusCode >= 300) {
        return;
      }
      persisted = true;
      const cacheControl = res.getHeader('Cache-Control');
      // Express can compute an ETag from ciphertext with a per-request nonce.
      // Only controller-supplied resource versions are safe to replay.
      const payload: CachePayload = {
        statusCode: res.statusCode, body,
        ...(typeof explicitETag === 'string' ? { etag: explicitETag } : {}),
        ...(typeof cacheControl === 'string' ? { cacheControl } : {})
      };
      void this.set(cacheKey, payload, ttlSeconds);
    };

    res.json = ((body?: unknown): Response => {
      const explicitETag = res.getHeader('ETag');
      const response = originalJson(body);
      if (!res.hasHeader('Set-Cookie') && !/\bno-store\b/i.test(String(res.getHeader('Cache-Control') || ''))) {
        persistPayload(body, explicitETag);
      }
      return response;
    }) as Response['json'];

  }

  private async set(cacheKey: string, value: unknown, ttlSeconds: number): Promise<void> {
    // Jitter shortens the TTL, never extending the feature's staleness budget.
    const ttl = Math.max(1, ttlSeconds - Math.floor(Math.random() * ttlSeconds * 0.1));
    await RedisUtils.set(cacheKey, value, ttl);
  }

  private isReadMethod(methodName: string): boolean {
    const normalized = methodName.toLowerCase();
    return READ_PREFIXES.some((prefix) => normalized.startsWith(prefix));
  }

  private isMutationMethod(methodName: string): boolean {
    const normalized = methodName.toLowerCase();
    return MUTATION_PREFIXES.some((prefix) => normalized.startsWith(prefix));
  }
}

export const controllerCache = new ControllerCacheService();

export const __controllerCacheTestUtils = {
  buildCacheKey,
  buildTagKey,
  stableStringify
};
