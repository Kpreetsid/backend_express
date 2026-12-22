# Build and deployment boundaries

package.json build removes/recreates dist, compiles and copies assets. It currently invokes undeclared shx through npx; shx was absent locally, so registry access may be required unless tooling is deliberately resolved first. start builds and runs the server; dev starts with a network-bound debugger. Do not run either as a documentation check.

src/server.ts initializes standalone MongoDB, Redis, sockets, scheduled work and the log consumer. Readiness/startup/shutdown need runtime evidence, not compilation alone.

.github/workflows/main.yml, appspec.yml and scripts/ own deployment. appspec.yml targets Linux; scripts/start_app.sh runs npm start through PM2. Check actual triggers, paths, config injection and logs before making deployment claims.

For an authorized deployment change, check runtime/compiler compatibility, test evidence, artifacts, protected config, DB/cache topology, health/readiness, duplicate jobs, monitoring and rollback. Schema/index changes need compatibility and rollback planning.

Do not trigger deployment, change cloud resources, restart PM2, run cleanup scripts, migrate live records, rotate secrets or push/merge as a side effect of local coding/setup. Those actions must be within explicit user scope. Keep .env, logs and customer uploads out of artifacts and guidance.

## Standalone MongoDB rollout

Set `DB_HOST`, `DB_PORT`, and `DB_NAME` for a single host. `DB_HOSTS` and `CACHE_CHANGE_STREAMS_ENABLED` are no longer read. A deployment that previously supplied only `DB_HOSTS` must supply `DB_HOST` before deploying this change. The application does not reconfigure MongoDB servers or convert an existing replica set; those are separate operational actions.

Database change-stream cache invalidation and transaction attempts have been removed. Verify controller/service eviction for the affected mutations; external/direct database writes require explicit invalidation or TTL expiry. Multi-document failures can leave partial writes and need existing compensation or repair. No schema migration, index change or backfill is introduced by this removal. Rolling application code back restores its prior optional stream/transaction behavior and requires reviewing the old configuration.

## Redis namespace rollout

All Redis keys use the configured `REDIS_KEY_PREFIX` plus `NODE_ENV`. A namespace change makes old cache/session entries unreachable to the new code. Pending entries in legacy user-log streams require an explicit operational drain/export before switching; the new consumer does not automatically consume the old shared key. Coordinate identical namespace configuration across all instances and review [Redis guidance](REDIS.md).

Redis is disabled by default; set `REDIS_ENABLED=true` to enable it. Keep the setting consistent across instances intended to share Redis-backed behavior. Optional connection settings include `REDIS_USERNAME`, `REDIS_TLS`, and `REDIS_COMMAND_TIMEOUT_MS` (default 2000 ms); keep credentials in protected configuration.

Each API process clears its own namespace's `cache:` keys on its first Redis connection. Allow for the startup scan and a cold cache after restart; response caching remains off if cleanup fails. The scan does not remove session, blacklist or user-log stream data, and it does not touch other namespaces. A rolling restart may clear cache entries another active instance just populated.
