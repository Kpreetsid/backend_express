# Standalone MongoDB

Updated 2026-12-11 against CMMS_API master at base HEAD 488affec6bc4fcd1d32127c62d45eb78e9f420ff and the local removal changes.

## Current behavior

- `src/_db/mongo.connection.ts` connects to one `DB_HOST`/`DB_PORT` and `DB_NAME`, with optional credentials and `DB_AUTH_SOURCE`. Connection pooling remains; retryable writes are disabled.
- `DB_HOSTS`, `CACHE_CHANGE_STREAMS_ENABLED`, topology probing and all MongoDB change-stream listeners have been removed. Old values for those removed variables have no effect.
- `src/utils/transaction.helper.ts` retains the `withTransaction` export for existing callers. It runs the callback exactly once with `undefined`, ignores a supplied legacy session, propagates the original failure and never creates a transaction or retries the callback. Nested calls follow the same rule. Query session setters use `null` when no session is present.
- Multi-document operations have no automatic rollback. Existing compensation, role reconciliation, account predicates, idempotency and concurrency checks remain application responsibilities. Earlier successful writes remain persisted if a later step fails.
- Redis response-cache freshness uses account-wide generation invalidation around covered API mutations, plus TTLs. Writes outside those API paths are not detected automatically. Redis user-log streams are a separate mechanism from MongoDB change streams; see [Redis guidance](REDIS.md).

## Rollout

Supply `DB_HOST` before deploying if the environment previously supplied only `DB_HOSTS`; otherwise the default host is localhost. Configuration secrets were not modified. This application change does not reconfigure a MongoDB server or convert an existing replica set. No schema migration, backfill or index change is introduced.

Review cache invalidation and partial-write repair for affected operational workflows before deployment. Direct database edits need explicit cache invalidation or TTL expiry. Restoring old application code restores its prior optional streams and transaction attempts; review the old configuration when rolling back.

## Verification and documentation

Run the isolated connection and helper tests plus `npm run typecheck`; see [TESTING.md](TESTING.md). Connection tests mock MongoDB and inject configuration without loading .env. Helper tests pin no session creation, single execution, unchanged error propagation and no callback replay after partial work. These checks do not establish live MongoDB/Redis integration or cache freshness for every route.

The Markdown audit includes repository guides, scoped AGENTS.md, docs/ai, downloaded docs/ai-suite, skill files and bundled references, including hidden Markdown outside dependencies/generated output. Affected current guidance was refreshed for standalone behavior, current branch/package versions, removed settings and actual test availability. Bundled references mirror their canonical playbooks. Historical remote snapshots and dated work records retain their provenance; their old commands are not current local instructions. Unrelated sibling repositories were not changed or re-audited.

The build still uses undeclared, locally absent `shx`; configured report/catalog/asset-train test commands still reference absent files. Those pre-existing tooling gaps are documented, not repaired by this database feature removal. Live server startup, database conversion and deployment are outside the local verification performed here.

### Executed checks (2026-12-11)

- PASS: npm run typecheck.
- PASS: Node/ts-node runner on all five current test files: 17 tests passed, zero failures.
- FAIL: npm run catalog:check expects absent cmmsF/data_processors sibling paths and exits with ENOENT. The API catalog was not regenerated.
- NOT RUN: production build (undeclared/absent shx), configured report/catalog/asset-train suites (missing entry files), live server/database/Redis integration and deployment.
