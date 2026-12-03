#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 1 ]]; then
    echo "Usage: bash scripts/package-deployment.sh <archive.tar.gz>" >&2
    exit 2
fi

# Package from the repository root; allowlist inputs to exclude .env, logs and uploads.
tar -czf "$1" -- appspec.yml .nvmrc package.json package-lock.json tsconfig.json scripts src
