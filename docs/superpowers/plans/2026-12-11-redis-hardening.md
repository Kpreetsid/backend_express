# Redis reliability and cache correctness implementation plan

**Goal:** Fix all findings from the Redis review in the existing master checkout, retaining the standalone MongoDB changes and existing authorization contracts.

**Scope:** CMMS_API only; no secrets, live dependencies, deployments, installs or commits. The user explicitly requested the existing branch and subagents. Prior review plus the user's implementation request supplies the requirements; no further approval is required.

## Tasks and ownership

- [x] Cache coordinator: prevent cached responses bypassing current object visibility; remove redundant asset service cache; explicitly cover missed mutations; prevent stale cache publication after invalidation using revisioned keys; use `REDIS_ENABLED` as the Redis availability switch; keep a consistent environment namespace; expose cache/error metrics and isolated regression tests.
- [x] Stream agent: durable acknowledgments, pending recovery and idempotent writes; safe retention/backpressure; reconnect startup and graceful drain/shutdown; producer failure behavior; isolated tests. Own streams, logging helpers, server.ts, _config/redis.ts only.
- [x] Security agent: hash blacklist keys, remove token logging, preserve durable MongoDB revocation, prevent session-index TTL shortening, isolated tests. Own tokenSessionStore/tokenBlacklist and tests only.
- [x] Documentation agent: read-only initial source/doc audit; after implementation update canonical Redis guidance and synchronize bundled references. Own Markdown only.
- [x] Independent final reviewer: inspect the new Redis changes against all findings; report security/correctness issues without edits. Coordinator resolves findings and runs combined validation.

## Shared interfaces

`src/_cache/redisKeys.ts` exports `redisKey(...parts: string[]): string`; it uses configured prefix and NODE_ENV. Coordinator owns it. Security and stream agents consume it. Coordinator supplies optional Redis username/TLS/command timeout configuration; stream agent owns client wiring.

MongoDB remains authoritative for session validity. No cache hit may skip current resource visibility. Optional caching must degrade to normal service execution on unavailable Redis or uncertain invalidation. No callback transaction replay or MongoDB change streams are reintroduced.

## Acceptance

Regression checks cover stale role data, independent cache layers, missed mutation methods, read/write races, disabled accounts, stream DB failure/crash/reconnect/shutdown/duplicates, hashed credentials, session-index lifetime and environment isolation. Run local typecheck and all isolated current tests. Validate Markdown links/reference consistency and git diff whitespace. Report live integration and unavailable tooling separately.

## Validation result

2026-12-11: Typecheck and all 57 current isolated tests passed (40 Redis and 17 existing). The suite ran from /tmp with NODE_ENV=test, mocked storage and no workspace environment file. Independent reviews found no remaining blockers after fixes. Live Redis/MongoDB/failover and production build were not run; Docker access was denied and the existing build requires undeclared shx. No commits or deployment were performed. See [Redis guidance](../../ai/REDIS.md) for configuration, namespace rollout and unfinished-write recovery.
