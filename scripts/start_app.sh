#!/usr/bin/env bash
set -euo pipefail

cd /home/ubuntu/express_cmms
export NODE_ENV=production

test -f dist/server.js
pm2 start dist/server.js --name cmms_express
pm2 save
