# Local checks and test execution

Checked against master at base HEAD 488affec6bc4fcd1d32127c62d45eb78e9f420ff on 2026-12-11. Run commands from CMMS_API. Inspect imports and isolate external dependencies before testing.

## Current commands

| Command | Behavior / current limitation |
| --- | --- |
| npm run typecheck | No-emit TypeScript check; installed compiler required; does not start the server |
| npm run build | Recreates dist, compiles, copies public assets; uses undeclared and locally absent shx through npx |
| npm run test:asset-train | Configured, but its three catalog/asset test entry files are absent in this checkout |
| npm run test:catalog | Configured, but src/catalog/asset-train-catalog.test.ts is absent |
| npm run test:cmms-report | Configured, but both referenced report test files are absent |
| npm run catalog:check | Checks consistency without regeneration; currently FAILS because the generator expects absent cmmsF/data_processors sibling paths |
| npm run catalog:generate | Rewrites catalog artifacts; run only for intended catalog changes |

There is no generic npm test or lint script, nor a configured test:password-security, test:user-notifications or test:two-step script. Do not invoke those historical commands as current verification. A local package-lock.json exists but is ignored/untracked; ts-node is transitive through ts-node-dev. No Node runtime is pinned. Do not install packages or allow incidental npx downloads for documentation checks.

## Isolated standalone persistence checks

```sh
node --require ts-node/register/transpile-only --test src/_db/mongo.connection.test.ts src/utils/transaction.helper.test.ts
npm run typecheck
git diff --check
```

Connection tests inject configuration before importing the connection and mock MongoDB connection/disconnection. They cover the single host, ignored legacy host list, pooling, credentials and authentication database without loading .env or connecting a database. Helper tests cover exactly one execution, no session creation, unchanged error propagation, no replay after a partial write and nested calls ignoring legacy sessions.

## Other available tests

The current test files also include src/_role/accountRoleMenu.test.ts, src/work/order/workOrderExecution.test.ts and src/user/registration/registration-profile.test.ts. Run them through the same ts-node/register/transpile-only Node test runner after reviewing their dependencies. Registration tests mock persistence and mail but import configuration; use an isolated environment. These tests do not establish live database, Redis, auth transport or frontend behavior.

The previously documented src/masters/user/profile.routes.test.ts and dedicated email-login/two-step route tests are absent. Profile PATCH routes exist in source, but those historical tests are not current evidence. Add relevant isolated coverage when changing those contracts.

## Redis cache, session and log-stream tests

Run `npm run test:redis` from CMMS_API. The configured script covers controller cache and account policy, blacklist/session metadata, user-log producer/consumer recovery, Redis client configuration and RedisUtils. The current files are src/_cache/controllerCache.test.ts, src/_cache/redis-policy.test.ts, src/_cache/auth/tokenBlacklist.test.ts, src/_cache/session/tokenSessionStore.test.ts, src/_cache/streams/userLogs.test.ts, src/_config/redis.test.ts and src/utils/redis.service.test.ts.

The tests cover mapping-scoped bypass after demotion, permission/environment/connection partitioning, stale fills, REDIS_ENABLED disabled behavior and admin-only cache access, durable cross-worker revisions, unfinished writes, real local HTTP response/error and idempotency behavior, token hashing, malformed session entries, TTL preservation, Redis outage fallback, failed/duplicate log persistence, pending recovery on newer and older Redis APIs, denied recovery commands, producer saturation, client configuration and graceful drain. Redis, account persistence and mail dependencies are isolated; Lua is exercised through mocks, not executed by a live Redis server.

`npm run typecheck` checks all included TypeScript tests separately from transpile-only execution. These checks do not establish live storage, distributed failover, Redis persistence/eviction configuration, deployment recovery or every API visibility path. See [Redis guidance](REDIS.md) for rollout and reconciliation boundaries.

## Actual local storage integration

`npm run test:storage-integration` starts process-owned Redis and standalone MongoDB servers using explicit `REDIS_SERVER_BIN` and `MONGOD_BIN` executable paths. It overrides database/test configuration, uses fresh loopback ports and a unique test database, runs from an empty temporary directory, and cleans up synthetic data even if the test worker exits fatally. It executes actual Lua and MongoDB persistence, including startup cache cleanup, injected failures and focused HTTP auth/cache/idempotency checks. No application server, scheduler, real mail or configured database is used. See [local storage integration](LOCAL-STORAGE-INTEGRATION.md) for the exact command, verified server versions, scenarios and limitations.

## Runtime boundaries

npm start builds then executes dist/server.js. npm run dev starts the server and exposes an inspector on 0.0.0.0:9229. Startup connects MongoDB/Redis, initializes sockets/jobs and starts the Redis user-log consumer. Neither command is static verification. MongoDB change streams and transaction creation are removed; Redis log streams remain.

Mock DB/Redis/network/storage/mail and control time as appropriate. Do not contact production services or send real messages. For mutations test wrong tenant, invalid input, concurrency and partial failure/compensation; the standalone compatibility helper provides no multi-document rollback or automatic replay. Cache invalidation needs account generation/revision checks and representative controller mutation coverage; writes outside API invalidation paths remain unobserved. Redis stream recovery, backpressure, persistence idempotency and shutdown require their own focused checks and runtime evidence.

For instruction-only changes check frontmatter, local links/source paths, synchronized references, Git visibility and whitespace. Distinguish PASS, FAIL and NOT RUN. Typecheck and mocked tests do not establish a running endpoint or production integration.
