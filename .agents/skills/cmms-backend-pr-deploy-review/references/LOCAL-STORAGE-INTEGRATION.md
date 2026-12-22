# Local Redis and MongoDB integration

Run `npm run test:storage-integration` from CMMS_API with local server executable paths:

```sh
MONGOD_BIN=/absolute/path/to/mongod \
REDIS_SERVER_BIN=/absolute/path/to/redis-server \
npm run test:storage-integration
```

The runner targets Unix-like systems with Unix-domain-socket support (tested on Ubuntu 26.04). It uses installed project dependencies and does not download packages, install services, use Docker, or require administrator access. The runner requires an ACL-capable Redis server (Redis 6 or newer). Obtain compatible local binaries separately; this audit used a MongoDB Community tarball and locally extracted Ubuntu Redis packages. If a locally extracted executable needs additional shared-library directories, supply its `LD_LIBRARY_PATH` for the command. See the official [MongoDB tarball setup](https://www.mongodb.com/docs/v8.0/tutorial/install-mongodb-on-ubuntu-tarball/) and [Redis setup](https://redis.io/docs/latest/install/install-redis/) for binary prerequisites.

## Isolation and cleanup

`scripts/run-storage-integration.cjs` owns disposable standalone MongoDB and Redis servers and exposes them only through 127.0.0.1 endpoints on dynamically allocated ports. Before tests and after each restart it checks the server-reported process ID against the exact child it started. The supervisor holds the Redis TCP endpoint throughout the run and forwards only to a verified private Unix-socket backend, closing connections during restarts. This prevents reconnecting workers from reaching an unrelated TCP listener. A private per-run named ACL user and random password also authenticate the Redis fixture. It creates a fresh `cmms_integration_<uuid>` database and matching Redis key prefix. The integration modules refuse other host/namespace configurations.

The worker runs from a fresh temporary directory with explicit test configuration, so it does not load the workspace .env or reuse application database settings. Synthetic signing keys and mail configuration are supplied; it does not send mail, start app.ts/server.ts, register cron, or exercise external processor services.

The supervisor preserves the test worker's exit status, stops its own servers, and removes synthetic database files after normal completion or a failed/fatally exiting worker. Signal and normal shutdown paths share the same cleanup promise. Small server logs remain in the printed temporary directory for diagnosis. No existing database, production data, system service, credentials, package dependency or global Docker configuration is changed.

MongoDB test commands are enabled only on the newly owned server. Tests use server-side failCommand injection and a temporary Redis ACL restriction, and restore those settings inside the isolated fixtures. Expected outage errors and a cache-finalization warning are part of the failure scenarios, not evidence of a failed suite.

## Executed scope

On 2026-12-11, the suite ran against Redis 8.0.5 and MongoDB 8.0.17 in standalone mode. The tests execute real Redis Lua, actual Mongoose queries and persisted records, and focused localhost HTTP handlers with the production auth/cache/idempotency middleware. They do not mock either database.

Coverage includes startup removal of 220 cache keys while preserving session/blacklist/log and unrelated keys, cache fills/hits/invalidation, a delayed stale read, non-admin bypass, ignored legacy account Redis fields, concurrent durable revision counters, unchanged profile timestamps, MongoDB process restart, and unchanged MongoDB lifecycle-listener counts across reconnects. Session cases cover hashed Redis keys, index TTL preservation, malformed metadata fallback, and persisted-token deletion while Redis is hot.

Log cases cover MongoDB persistence before retirement, stable-ID duplicates, malformed/schema-invalid dead letters, a rejected MongoDB insert left pending until retry, and a real Redis ACL denial that exercises XPENDING/XCLAIM instead of XAUTOCLAIM. The Redis outage case performs a real MongoDB mutation and direct log fallback, waits for producer drain, restarts Redis, and verifies cache/consumer recovery and shutdown.

The HTTP cases cover authenticated reads, persisted idempotency replay, failed cache finalization after a committed business write, non-admin bypass after demotion, and token revocation. A second Node process writes to the same test account with Redis disabled while the reader remains connected and retains its old Redis entries; the durable MongoDB revision makes the reader miss the stale response.

## Regression and limits

The restart scenario first reproduced duplicate Mongoose lifecycle listeners (counts increased from one to two per event). `MongoConnection` now registers them once for the persistent default connection object; the same live scenario verifies counts remain unchanged after reconnect.

This is a repeatable local storage/middleware integration suite. It is not a production deployment, Redis persistence/eviction-policy certification, TLS/ACL deployment audit, MongoDB replica-set test, frontend test, or complete CMMS business-workflow end-to-end suite. Redis 5 compatibility is exercised through the fallback commands on Redis 8; a Redis 5 server was not started. Run `npm run typecheck`, the Redis unit suite and existing focused tests separately.

## Latest result

PASS on 2026-12-11: all 14 real-storage integration cases, all 57 existing isolated tests, TypeScript typecheck, and whitespace/documentation consistency checks. Separate failure-path checks confirmed cleanup and non-success status after failed server startup, fatal worker termination, and overlapping interrupt signals. The supervisors stopped the owned processes and removed synthetic database files; no application database or .env was used.
