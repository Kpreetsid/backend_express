# Limits and verification prompts

These are scope notes, not security findings.

- Initial inspection targeted feature/two-step-auth at d55f2b46. Infrastructure guidance was refreshed on master at 488affec6bc4fcd1d32127c62d45eb78e9f420ff on 2026-12-11; unrelated historical security claims remain unverified.
- No application compilation, test suite, endpoint smoke test, DB/Redis/SMTP connection, mail send or deployment was performed for this instruction-only setup.
- Targeted test:* scripts exist, but the catalog/asset-train/report test entry files are missing in this checkout; no general test/lint script. They do not establish complete repository or two-step coverage.
- A local lockfile exists but is ignored/untracked. Installed versions and cross-machine reproducibility need separate verification.
- Build invokes undeclared shx through npx; shx was absent in the inspected node_modules. ts-node is transitive rather than directly declared. No Node engine/version pin is supplied. Clean-machine installation/build compatibility remains unverified; no dependency changes were made for this audit.
- Auth, CSRF, crypto, authenticated files, permission versions and cache invalidation exist in source; that does not prove security across every route.
- withTransaction now runs once without a session, rollback or replay. Isolated tests cover its execution contract; live standalone persistence, partial-failure repair and cache freshness remain integration checks.
- Idempotency/sync versions are route/model specific, not global exactly-once delivery or a complete frontend offline queue.
- Two-step uses atomic store operations and injected test seams. Concurrency, delivery failures, policy changes and final session issuance need relevant tests before changing guarantees.
- Cron uses 15 0 * * * without an explicit timezone option. The scheduler has an atomic persisted lease, but occurrence-level deduplication, stale loaded schedule state, lease expiry and crash recovery still need operational context/tests.

Resolve prompts with current source and reproducible evidence; keep guides/reference copies synchronized.

- The 2026-12-11 catalog:check run failed on legacy cmmsF/data_processors sibling paths (including an ENOENT for cmmsF/src/app/shared/catalog/asset-train-catalog.ts). No catalog artifacts were regenerated. This is separate from standalone persistence.

## Local storage integration update (2026-12-11)

The disposable real Redis/MongoDB suite now verifies the storage and shared HTTP middleware scenarios listed in LOCAL-STORAGE-INTEGRATION.md. The earlier mocked-only limitation no longer applies to those named local cases. It reproduced and fixed repeated Mongo lifecycle listener registration across explicit reconnects. Production behavior, Redis durability settings, deployed multi-instance failover, actual Redis 5, frontend and complete CMMS workflows remain outside this evidence. No existing application database or environment file was used.
