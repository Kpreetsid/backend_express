# Redis hardening documentation update

Updated `docs/ai/REDIS.md` from the current cache revision, controller wrapper, account model, Redis producer/consumer and metrics sources. It now documents the MongoDB durable revision and active-writer gate, pre-handler failure behavior, preserved business responses after finalization failure, manual reconciliation requirement, mutation metadata writes, legacy missing-field defaults, rollout compatibility, bounded stream admission/fallback/recovery, and metrics limits.

Implementation and independent-review evidence is recorded in the local task ledger. The new Redis guide has no standalone bundled REDIS.md reference; existing canonical playbooks with reference copies are synchronized separately.

## Checks

- PASS: Reviewed current source for cache revision, controller finalization, account defaults, stream producer/consumer and metrics behavior.
- PASS: Confirmed `test:redis` is configured in the current `package.json`; tests were not run for this Markdown-only task.
- NOT RUN: Runtime Redis/MongoDB checks, migration/backfill, deployment and operational reconciliation.
