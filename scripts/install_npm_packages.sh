#!/usr/bin/env bash
set -euo pipefail

cd /home/ubuntu/express_cmms
export npm_config_cache=/home/ubuntu/.npm

# Keep the dependency tree locked. The host builds the artifact using dev tooling.
npm ci --include=dev --no-audit --no-fund
npm run build
