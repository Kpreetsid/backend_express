# CMMS Express REST API

Enterprise-grade Computerized Maintenance Management System (CMMS) REST API organized as a modular monolith.

## Architecture

The codebase follows a pragmatic modular monolith pattern with clear dependency boundaries:

```txt
src/
  app.ts                         # Express app construction & middleware composition only (no listening/connections)
  server.ts                      # Process entrypoint, config validation, and runtime bootstrap
  core/                          # Technical infrastructure & runtime platform
    auth/                        # Auth middleware, cookie handling, tokens
    bootstrap/                   # Dependency-aware startup, shutdown, and rollback lifecycle
    cache/                       # Redis client, controller cache gates and invalidation
    config/                      # Environment configuration & fail-fast schema validation
    database/                    # MongoDB connection pooling & Mongoose plugins
    logger/                      # Centralized structured logging & log queue
    mailer/                      # SMTP / transactional email services
    messaging/                   # User log producers & consumers
    scheduler/                   # Automated cron jobs & cadence runners
    socket/                      # Socket.IO notification gateway & metrics
  common/                        # Shared, business-neutral utilities & middlewares
    constants/                   # Canonical system constants & experience profiles
    errors/                      # Typed application error classes
    middlewares/                 # Request context, CSRF, rate limiter, payload crypto, sanitize
    types/                       # Common Express request & pagination type augmentations
    utils/                       # Cryptographic helpers, response formatters, ID validation
  modules/                       # Domain & business capabilities
    assets/                      # Asset inventory, equipment, buzzer, sensors
    auth/                        # User registration, verification, authentication
    communications/              # Mail logs, posts, notification dispatching
    company/                     # Accounts, organizations, features
    locations/                   # Plant hierarchy, buildings, floors, rooms
    maintenance/                 # Preventative maintenance schedules & masters
    mappings/                    # User-to-location & user-to-asset mapping
    reports/                     # Analytics, operational reports, exports
    settings/                    # Analysis features, system settings, status
    users/                       # User management, roles, permissions, menus
    work-orders/                 # Work requests, orders, documentation
  routes/                        # Route registration & legacy prefix mounts
    index.ts                     # API mounts: /api/v1, /api, and ${API_BASE_PATH} aliases
    v1/                          # Versioned route group definitions
    health.routes.ts             # Health, liveness, readiness, and metrics endpoints
    crypto.routes.ts             # Cryptographic handshake & session bootstrap
openapi/
  cmms-api.v1.yaml               # OpenAPI 3.0 specification for API contracts
```

## Runtime Lifecycle & Observability

The application implements a dependency-aware bootstrap and idempotent shutdown lifecycle (`src/core/bootstrap/runtime.ts`):
1. **Config Validation**: Validates ports, secrets, and crypto parameters before any network connections.
2. **Resource Sequencing**: Connects MongoDB (required), Redis (optional), Socket.IO, Schedulers, and Consumers before opening the HTTP port.
3. **Rollback**: Automatically cleans up all opened resources if startup fails at any point.
4. **Graceful Shutdown**: Idempotent shutdown with a 15-second bounded deadline when receiving SIGINT/SIGTERM.

### Health & Metrics Endpoints

- `GET /health`: Backward-compatible process health check.
- `GET /health/live`: Liveness probe for process supervision.
- `GET /health/ready`: Readiness probe verifying MongoDB connectivity and Redis state (HTTP 200 when ready, 503 if degraded).
- `GET /metrics`: Prometheus formatted metrics for uptime, database status, redis status, and notification socket connections.

## Payload Cryptography

| Variable | Description | Default |
|---|---|---|
| `PAYLOAD_CRYPTO_ENABLED` | Master toggle for payload encryption/decryption | `false` |
| `PAYLOAD_CRYPTO_REQUEST_ENABLED` | Decrypts incoming request payload envelopes | `false` |
| `PAYLOAD_CRYPTO_RESPONSE_ENABLED` | Encrypts outgoing response bodies | `false` |
| `PAYLOAD_CRYPTO_MASTER_SECRET` | Master AES-256 key for payload cryptography | - |

- Plaintext requests pass naturally without mandatory custom header requirements.
- Request payload envelopes are decrypted using the envelope's key identifier (`kid`).
- Cryptography flags are completely decoupled from database account records.

## Controller-Based Redis Caching

Redis is optional and configured once per CMMS_API process. Set the same mode on every replica and restart the API after changing the environment:

~~~dotenv
# false (default): no Redis connections or commands
# true: enable Redis for every account when the Redis connection is ready
REDIS_ENABLED=false
REDIS_HOST=127.0.0.1
REDIS_PORT=6379
REDIS_DB=0
REDIS_KEY_PREFIX=cmms
~~~

REDIS_ENABLED is the only on/off switch. Legacy company and application settings named redis_status are ignored. Older clients may still send the field, but the API does not save or return it on account/settings documents. The old REDIS_SESSION_ENABLED flag is no longer read. No MongoDB migration is required.

Controller responses stay scoped to the verified tenant and, where required, the user and permission version. Missing scope, disabled Redis, or an unavailable connection bypasses response caching. MongoDB remains authoritative for sessions, and audit logs fall back to MongoDB when Redis is unavailable. The /health/ready endpoint reports Redis separately as disabled, connected, or degraded.

Normal API writes rotate tenant-scoped cache generations; old values expire under their feature TTL. Direct database writes and mutations while Redis is unavailable may leave responses stale until TTL. Before reconnecting after maintenance involving direct writes, allow stale response entries to expire or roll to a new REDIS_KEY_PREFIX across all API replicas.

Production with Redis enabled requires an explicit environment-specific REDIS_KEY_PREFIX, REDIS_TLS=true, a named non-default REDIS_USERNAME, and REDIS_PASSWORD from a secret store. Use a private endpoint, a trusted server certificate, and least-privilege ACLs. For a private CA, set NODE_EXTRA_CA_CERTS before launching Node; REDIS_TLS_SERVERNAME optionally overrides the certificate hostname. REDIS_COMMAND_TIMEOUT_MS defaults to 500; tune against observed latency. A Redis outage degrades caching, not Mongo authorization or audit persistence. API payload encryption and Redis transport TLS are separate. The internal response cache stores the application JSON, not per-request encrypted envelopes. Use private, access-controlled Redis and configure encryption at rest at the service/storage layer if required. Payload-crypto sessions and replay tracking are process-local and are not shared by enabling Redis. Validate request routing and session continuity in staging if running multiple API replicas.

New audit records go directly to MongoDB, with majority+journal writes. Enable REDIS_LEGACY_AUDIT_DRAIN=true only to migrate old stream entries from the existing cmms:user:logs:stream and group; stop all old producers first. Redis 6.2+ and permission for XAUTOCLAIM are required to drain entries left pending by another consumer. Verify both undelivered and pending entries are zero before disabling the drainer. On Redis versions without a reliable XINFO GROUPS lag field, compare the group's last-delivered-id against the stream tail after all older producers have stopped, and verify the pending count separately. Reconcile with Mongo using each existing log document's _id; legacy retries upsert by _id before acknowledging. Never purge a legacy stream just because the new API stopped writing to it.

This release stops consulting old raw-token blacklist keys. Mongo revocation remains authoritative. For environments that ran the old code, treat archived debug logs and Redis backups as sensitive, restrict their access, and follow the normal credential incident process if those artifacts were shared. Do not print old cache keys during cleanup.

In staging, exercise correct/wrong Redis ACL credentials, certificate validation, Mongo-backed requests during Redis failure and reconnect, a rolling restart while audit writes are pending, and realistic load with a cold cache. Monitor cmms_redis_ready, cmms_redis_cache_operations_total and cmms_audit_writes_total on the allowlisted metrics endpoint. Set a Redis memory budget and keep cache eviction separate from any durable queue workload.

## Quality Gates & Verification

Use Node 24 (see .nvmrc) and a clean checkout:

~~~powershell
npm ci --include=dev
npm run typecheck
npm test
npm run build
~~~

These checks do not start the API. See [deployment checks](docs/ai/DEPLOYMENT.md) before staging.
