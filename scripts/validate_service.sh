#!/usr/bin/env bash
set -euo pipefail

cd /home/ubuntu/express_cmms

# Use the same environment/default port as server.ts. Do not source or print .env.
port="$(node -e 'require("dotenv").config({quiet:true}); const p = process.env.SERVER_PORT || "3000"; if (!/^\d+$/.test(p) || Number(p) < 1 || Number(p) > 65535) process.exit(1); process.stdout.write(p)')"

for _ in {1..15}; do
    pid="$(pm2 pid cmms_express 2>/dev/null || true)"
    if [[ "$pid" =~ ^[1-9][0-9]*$ ]]; then
        for host in 127.0.0.1 '[::1]'; do
            code="$(curl -sS --noproxy '*' --max-time 1 --output /dev/null --write-out '%{http_code}' "http://$host:$port/health/startup" 2>/dev/null || true)"
            if [[ "$code" == 200 ]]; then
                echo "CMMS API startup verified"
                exit 0
            fi
        done
    fi
    sleep 1
done

echo "CMMS API did not return HTTP 200 for its local startup check" >&2
exit 1
