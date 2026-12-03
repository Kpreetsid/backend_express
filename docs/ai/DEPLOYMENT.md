# CMMS API build and deployment

Use Node 24 (see .nvmrc). From a fresh checkout, run npm ci --include=dev, npm run typecheck, npm test, then npm run build. Build compiles TypeScript, rewrites import aliases and copies public templates; it does not start the server. Use isolated configuration for tests, not a production .env.

The feature/pwa validation workflow runs these checks plus a deployment archive check. It is read-only and cannot deploy. The separate staging-only deployment workflow packages the same allowlist: AppSpec, npm manifests, TypeScript config, scripts and source. Secrets, logs and customer uploads are not packaged.

On the Linux staging host, the install hook selects Node 24, installs the pinned dependency tree and builds once. PM2 starts dist/server.js. Deployment validation requires an online process and a loopback /health/startup HTTP 200 on the configured server port. This is not a full readiness or integration test. Confirm protected /health/ready, real MongoDB/Redis, SMTP, the processor API and proxy configuration on authorized staging before promotion.

Before the first staging rollout, confirm that the Ubuntu host can install Node 24, has curl and can reach the service on loopback. Treat the host runtime as shared infrastructure and verify PM2 and other workloads before upgrading it. Keep a previous compatible artifact for rollback. Local verification does not deploy, restart PM2, install host packages or touch live data.
