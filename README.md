# CMMS ExpressJS

## Redis behavior

Redis is optional and disabled by default. Set `REDIS_ENABLED=true` to enable it; unavailable Redis must not make request caching a correctness dependency. Non-admin users bypass response caching so object and mapping visibility filters run for each request. See [Redis guidance](docs/ai/REDIS.md) for cache scope, invalidation, sessions, streams and rollout.

Every Redis subsystem key is built through `redisKey(...)`, which prefixes the configured `REDIS_KEY_PREFIX` (default `cmms`) and `NODE_ENV` (default `development`). Cache response keys include account/user/operation/query context, fresh role-menu and account-permission versions, account-wide cache revision and client reconnect epoch. Cache generations are checked atomically on reads and writes; Redis failures remain optional and requests continue through the service path.

At API startup, Redis removes this deployment namespace's `cache:` keys with a bounded scan and `UNLINK`. Response caching stays unavailable until cleanup succeeds. Session entries, token blacklist entries and user-log streams remain available; the cleanup does not flush the Redis database. Other running API instances can refill cache entries after cleanup.

Wrapped writes also maintain durable MongoDB account revisions and active-write markers, so a Redis-disconnected writer cannot leave another worker using an older response. Reads bypass caches during active or unfinished writes. Failed cache finalization preserves the business response and idempotency record, but requires operational reconciliation if its active marker remains. See [Redis guidance](docs/ai/REDIS.md) for metadata-write costs and recovery.

Cache invalidation uses account-wide generation changes around mutations, including explicitly recognized GET mutation names, mark and reject operations, and controller mutation wrappers. Tag membership scans are not the invalidation mechanism. The revision check prevents an in-flight stale fill from being accepted after a mutation. Direct database writes that do not pass through these invalidation paths are not automatically observed; use an explicit invalidation or allow the entry TTL to expire. MongoDB change streams were removed and are unrelated to Redis log streams.

## Redis configuration and rollout

`REDIS_ENABLED` defaults to false. Set it to true to enable Redis. Redis can be configured with `REDIS_HOST`, `REDIS_PORT`, `REDIS_USERNAME`, `REDIS_PASSWORD`, `REDIS_TLS`, `REDIS_DB`, `REDIS_KEY_PREFIX`, `REDIS_COMMAND_TIMEOUT_MS` (default 2000 ms), `REDIS_CONNECT_TIMEOUT_MS`, and the cache/session TTL settings in `src/configDB.ts`. Do not put credentials in docs or logs. Redis-backed behavior follows the environment setting and connection readiness.

Because key names now include configured prefix and environment, existing unprefixed or differently namespaced values will not be read by this code. This causes cache/session lookups to start cold under the new namespace. Redis user-log stream keys are also namespaced: do not expect the new consumer to drain a shared old stream automatically. Before rollout, explicitly drain or export pending legacy stream entries using an operationally approved procedure, then coordinate the prefix/environment change across all instances. No live Redis migration or production data operation is part of this change.

Redis session metadata is an acceleration layer. MongoDB `CustomAccessToken` remains authoritative for authentication; Redis unavailability falls back to MongoDB where the auth path supports it. Access-token blacklist entries store token hashes rather than raw tokens and are not logged. Session metadata has its own bounded TTL; a shorter session-entry TTL does not shorten the longer user-session index TTL. See [auth guidance](docs/ai/AUTH-RBAC-SECURITY.md) for token and revocation boundaries.

Redis log streams are separate from response cache and session metadata. Their consumer lifecycle, recovery, idempotent persistence, backpressure and shutdown behavior are documented in [Redis guidance](docs/ai/REDIS.md). Verify runtime behavior from the current source and tests; a connected Redis instance is not implied by this documentation.

## Standalone MongoDB

The API uses one MongoDB host configured with `DB_HOST`, `DB_PORT`, and `DB_NAME`, with optional credentials and `DB_AUTH_SOURCE`. Retryable writes are disabled. MongoDB change streams, replica-set detection, multi-host `DB_HOSTS`, and the `CACHE_CHANGE_STREAMS_ENABLED` switch have been removed; legacy values for those removed switches are ignored. Set `DB_HOST` explicitly if the deployment previously used only `DB_HOSTS`.

The legacy `withTransaction` helper now runs its callback once without a session, including nested calls. It does not retry or roll back multi-document writes. Existing application compensation and concurrency checks remain in place. See [standalone MongoDB guidance](docs/ai/STANDALONE-MONGODB.md).

### Verification

See [testing guidance](docs/ai/TESTING.md) for the current Redis-focused test command, other isolated checks, and runtime boundaries. Do not treat typechecking or mocked Redis tests as proof of live Redis, cache freshness across every route, or stream recovery in deployment.

For tests against disposable real Redis and standalone MongoDB servers, use `npm run test:storage-integration` with `MONGOD_BIN` and `REDIS_SERVER_BIN`. See [local storage integration](docs/ai/LOCAL-STORAGE-INTEGRATION.md) for setup, isolation and the exercised failure cases.
