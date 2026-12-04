const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const root = path.resolve(__dirname, '..');
const tests = [];
function collect(directory) {
  if (!fs.existsSync(directory)) return;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) collect(file);
    else if (/\.test\.(ts|cjs)$/.test(entry.name) && !/\.vitest\.test\.ts$/.test(entry.name)) tests.push(file);
  }
}
collect(path.join(root, 'src'));
collect(path.join(root, 'test'));
const authOnly = process.argv.includes('--auth');
const authFiles = /^(?:src\/(?:modules\/auth|core\/(?:auth|config|mailer))\/|src\/common\/middlewares\/csrf\.middleware\.test\.ts$|src\/modules\/company\/models\/account\.model\.test\.ts$)/;
const selectedTests = authOnly ? tests.filter(file => authFiles.test(path.relative(root, file).split(path.sep).join('/'))) : tests;
if (!selectedTests.length) throw new Error('No regression tests found');
const env = { ...process.env, NODE_ENV: 'test', REDIS_ENABLED: 'false', TZ: 'UTC',
  AUTH_ISSUER: 'cmms-regression', AUTH_AUDIENCE: 'cmms-regression', AUTH_ALGORITHM: 'HS256' };
for (const key of ['AUTH_SECRET', 'EXTERNAL_AUTH_SECRET', 'REFRESH_TOKEN_SECRET']) env[key] = randomBytes(48).toString('hex');
// Keep TypeScript test workers within laptop and CI memory budgets.
const concurrency = Number(process.env.CMMS_TEST_CONCURRENCY || 2);
if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error('CMMS_TEST_CONCURRENCY must be a positive integer');
const result = spawnSync(process.execPath, ['--require', 'tsconfig-paths/register', '--require', 'ts-node/register/transpile-only', '--test', '--test-concurrency', String(concurrency), ...selectedTests], { cwd: root, env, stdio: 'inherit' });
if (result.error) throw result.error;
process.exit(result.status ?? 1);
