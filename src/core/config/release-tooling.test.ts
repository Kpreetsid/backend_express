import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(__dirname, '../../..');
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

test('development inspector is loopback-only and production start is inspector-free', () => {
  assert.match(packageJson.scripts.dev, /--inspect=127\.0\.0\.1:9229/);
  assert.doesNotMatch(packageJson.scripts.dev, /--inspect=0\.0\.0\.0/);
  assert.doesNotMatch(packageJson.scripts.start, /--inspect/);
});

test('build does not depend on on-demand npx package execution', () => {
  assert.equal(packageJson.scripts.build, 'node scripts/build.cjs');
  assert.doesNotMatch(packageJson.scripts.build, /npx/);
});

const repoFile = (name: string) => fs.readFileSync(path.join(root, name), 'utf8');

test('CodeDeploy and PWA validation use Node 24 and the repository lockfile', () => {
    assert.equal(repoFile('.nvmrc').trim(), '24');
    assert.match(repoFile('scripts/install_dependencies.sh'), /setup_24\.x/);
    assert.match(repoFile('scripts/install_npm_packages.sh'), /npm ci --include=dev/);
    assert.doesNotMatch(repoFile('appspec.yml'), /cleanup\.sh/);
    assert.match(repoFile('.github/workflows/cmms-pwa-validation.yml'), /node-version-file: '\.nvmrc'/);
});

test('PWA validation checks build, tests and the deployment bundle without deploying', () => {
    const workflow = repoFile('.github/workflows/cmms-pwa-validation.yml');
    for (const check of [/feature\/pwa/, /npm ci/, /npm test/, /npm run build/, /scripts\/package-deployment\.sh/]) {
        assert.match(workflow, check);
    }
    assert.match(workflow, /contents: read/);
    assert.doesNotMatch(workflow, /id-token:\s*write|aws deploy|aws s3/);
    assert.match(repoFile('.github/workflows/main.yml'), /scripts\/package-deployment\.sh/);
});

test('deployed process starts the built entrypoint and requires a local HTTP startup response', () => {
    assert.match(repoFile('scripts/start_app.sh'), /pm2 start dist\/server\.js/);
    const startup = repoFile('scripts/validate_service.sh');
    assert.match(startup, /127\.0\.0\.1/);
    assert.match(startup, /\[::1\]/);
    assert.match(startup, /\/health\/startup/);
});
