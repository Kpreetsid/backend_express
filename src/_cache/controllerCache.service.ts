import crypto from 'crypto';
import { NextFunction, Request, Response } from 'express';
import { redisConfig } from '../configDB';
import { getRedisConnectionEpoch } from '../_config/redis';
import { canUseRedisForRequest, getRequestAccountId } from '../settings/redisStatus.service';
import { cacheMetrics, cacheRevision } from './cacheRevision';
import { redisKey } from './redisKeys';
import { generateDeterministicUrl } from '../utils/cacheHelper';

type CacheScope = 'account' | 'user';
type ControllerMethod = (req: Request, res: Response, next: NextFunction) => Promise<any> | any;
interface ControllerCacheOptions {
  namespace: string; tags: string[]; ttlSeconds?: number; scope?: CacheScope;
  readMethods?: string[]; mutationMethods?: string[]; skipMethods?: string[]; mutationTags?: string[];
}
interface CachePayload { statusCode: number; body: unknown; etag?: string; }
const MUTATIONS = ['create', 'update', 'remove', 'delete', 'set', 'approve', 'reject', 'mark', 'transfer', 'like', 'dislike', 'make', 'upload', 'import', 'generate', 'regenerate', 'toggle', 'statusupdate', 'partialupdate'];
const stableStringify = (value: unknown): string => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableStringify((value as Record<string, unknown>)[key])}`).join(',')}}`;
};
const buildTagKey = (accountId: string, _tag: string): string => redisKey('cache', 'revision', accountId);
const buildCacheKey = (req: Request, namespace: string, operation: string, _scope: CacheScope, parts: unknown[]): string => {
  const request = req as any;
  // User scope is retained even for account-level callers: permissions are user-specific.
  const userId = String(request.user?._id || request.user?.id || '');
  const fingerprint = crypto.createHash('sha256').update(stableStringify([
    parts, request.user?.user_role, request.role, request.roleMenu, request.accountPermissionVersion,
    request.authFlags, getRedisConnectionEpoch()
  ])).digest('hex');
  return redisKey('cache', getRequestAccountId(req), userId, namespace, operation, fingerprint);
};
const defaultKeyParts = (req: Request): unknown[] => [generateDeterministicUrl(req.originalUrl || req.url), req.body || {}];
const ttlSeconds = (ttl: number | undefined): number => Number.isFinite(ttl) && Number(ttl) > 0 ? Math.min(3600, Math.floor(Number(ttl))) : 300;

class ControllerCacheService {
  private readonly loading = new Map<string, Promise<unknown>>();

  withCache<T extends Record<string, any>>(controller: T, options: ControllerCacheOptions): T {
    return new Proxy(controller, {
      get: (target, property, receiver) => {
        const method = Reflect.get(target, property, receiver);
        if (typeof property !== 'string' || typeof method !== 'function') return method;
        return async (req: Request, res: Response, next: NextFunction): Promise<any> => {
          const read = options.readMethods?.includes(property) || property.toLowerCase().startsWith('get');
          const mutation = options.mutationMethods?.includes(property)
            || (!read && (MUTATIONS.some(prefix => property.toLowerCase().startsWith(prefix))
              || !['GET', 'HEAD', 'OPTIONS'].includes(req.method || 'GET')));
          if (mutation) return this.mutate(controller, method, req, res, next);
          if (!read || options.skipMethods?.includes(property)) return (method as ControllerMethod).apply(controller, [req, res, next]);
          return this.readResponse(controller, method, property, options, req, res, next);
        };
      }
    });
  }

  private async context(req: Request): Promise<{ accountId: string; revision: string; durableRevision: string } | null> {
    // These controllers enforce mapping/object visibility inside the method. A response
    // cache must not skip those checks for users with restricted resource visibility.
    const user = (req as any).user;
    if (user?.user_role !== 'admin' || !(user._id || user.id) || !(await canUseRedisForRequest(req))) return null;
    const accountId = getRequestAccountId(req);
    const durableRevision = await cacheRevision.snapshot(accountId);
    if (durableRevision === null) return null;
    const revision = await cacheRevision.current(accountId);
    return revision ? { accountId, revision, durableRevision } : null;
  }

  async getOrSet<T>(req: Request, options: {
    namespace: string; operation: string; ttlSeconds?: number; scope?: CacheScope;
    tags?: string[]; keyParts?: unknown[]; loader: () => Promise<T>;
  }): Promise<{ value: T; hit: boolean; bypass: boolean }> {
    const context = await this.context(req);
    if (!context) { cacheMetrics.bypasses++; return { value: await options.loader(), hit: false, bypass: true }; }
    const key = `${buildCacheKey(req, options.namespace, options.operation, options.scope || 'user', options.keyParts || defaultKeyParts(req))}:${context.durableRevision}:${context.revision}`;
    const cached = await cacheRevision.read<T>(context.accountId, context.revision, key);
    if (cached !== null) { cacheMetrics.hits++; return { value: cached, hit: true, bypass: false }; }
    cacheMetrics.misses++;
    let pending = this.loading.get(key) as Promise<T> | undefined;
    if (!pending) {
      pending = (async () => {
        const value = await options.loader();
        await cacheRevision.write(context.accountId, context.revision, key, value, ttlSeconds(options.ttlSeconds ?? redisConfig.defaultTtlSeconds));
        return value;
      })();
      this.loading.set(key, pending);
    }
    try { return { value: await pending, hit: false, bypass: false }; }
    finally { if (this.loading.get(key) === pending) this.loading.delete(key); }
  }

  async invalidate(req: Request, _tags: string[] = []): Promise<void> {
    // Invalidation also runs when this account has just disabled caching.
    await cacheRevision.invalidate(getRequestAccountId(req));
  }

  mutation(method: ControllerMethod): ControllerMethod {
    return (req, res, next) => this.mutate({}, method, req, res, next);
  }

  private async readResponse(controller: object, method: ControllerMethod, operation: string, options: ControllerCacheOptions, req: Request, res: Response, next: NextFunction): Promise<any> {
    const context = await this.context(req);
    if (!context) {
      cacheMetrics.bypasses++; res.setHeader('X-CMMS-Cache', 'BYPASS');
      return method.apply(controller, [req, res, next]);
    }
    const key = `${buildCacheKey(req, options.namespace, operation, options.scope || 'user', defaultKeyParts(req))}:${context.durableRevision}:${context.revision}`;
    const cached = await cacheRevision.read<CachePayload>(context.accountId, context.revision, key);
    if (cached && Number.isInteger(cached.statusCode) && cached.statusCode >= 200 && cached.statusCode < 300
      && Object.prototype.hasOwnProperty.call(cached, 'body')) {
      cacheMetrics.hits++; res.setHeader('X-CMMS-Cache', 'HIT');
      if (cached.etag) res.setHeader('ETag', cached.etag);
      return res.status(cached.statusCode).json(cached.body);
    }
    cacheMetrics.misses++; res.setHeader('X-CMMS-Cache', 'MISS');
    const originalJson = res.json.bind(res); const originalSend = res.send.bind(res);
    let captured = false;
    const capture = (body: unknown): void => {
      if (captured || res.statusCode < 200 || res.statusCode >= 300) return;
      captured = true;
      if (String(res.getHeader?.('Cache-Control') || '').includes('no-store')) return;
      const etag = res.getHeader?.('ETag');
      void cacheRevision.write(context.accountId, context.revision, key,
        { statusCode: res.statusCode, body, ...(typeof etag === 'string' ? { etag } : {}) }, ttlSeconds(options.ttlSeconds ?? redisConfig.defaultTtlSeconds));
    };
    res.json = ((body: unknown) => { capture(body); return originalJson(body); }) as Response['json'];
    res.send = ((body: unknown) => { capture(body); return originalSend(body); }) as Response['send'];
    return method.apply(controller, [req, res, next]);
  }

  private async mutate(controller: object, method: ControllerMethod, req: Request, res: Response, next: NextFunction): Promise<any> {
    const accountId = getRequestAccountId(req);
    await cacheRevision.beginMutation(accountId);
    const originalJson = res.json; const originalSend = res.send;
    let send: (() => Response) | undefined;
    let forwarded = false; let forwardedError: unknown;
    res.json = ((body: unknown) => { send = () => originalJson.call(res, body); return res; }) as Response['json'];
    res.send = ((body: unknown) => { send = () => originalSend.call(res, body); return res; }) as Response['send'];
    const forward: NextFunction = (error?: unknown) => { forwarded = true; forwardedError = error; };
    let result: unknown;
    try { result = await method.apply(controller, [req, res, forward]); }
    catch (error) { forwarded = true; forwardedError = error; }
    try { await cacheRevision.finishMutation(accountId); }
    catch {
      // The durable active-write marker stays set. Other workers bypass their
      // caches until this unfinished operation is reconciled operationally.
      // Preserve the business outcome: changing a committed success into 5xx
      // would discard its idempotency record and make retries unsafe.
      cacheMetrics.finalizationFailures++;
      console.warn('[Cache] Write finalization was not confirmed; account cache state needs reconciliation');
    }
    res.json = originalJson; res.send = originalSend;
    if (forwarded) return next(forwardedError);
    if (send) return send();
    return result;
  }
}
export const controllerCache = new ControllerCacheService();
export const __controllerCacheTestUtils = { buildCacheKey, buildTagKey, stableStringify };
