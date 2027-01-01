import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const lines = (path) => read(path).split('\n').filter(Boolean);
const SECRETS = ['SUPABASE_DB_URL', 'SUPABASE_ACCESS_TOKEN', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'GEOAPIFY_KEY', 'DEV_DOMAIN_PASSWORD'];

test('each env file holds only references to its own 1Password item, with no public prefix on a field', () => {
  for (const [file, item] of [['app.dev.env', 'Lit and Found Dev'], ['app.prod.env', 'Lit and Found Prod']]) {
    for (const line of lines(file)) {
      const field = line.match(/^[A-Z0-9_]+="op:\/\/Lit and Found\/([^/]+)\/([A-Z0-9_]+)"$/);
      assert.ok(field, `${file}: ${line}`);
      assert.equal(field[1], item);
      assert.doesNotMatch(field[2], /^EXPO_PUBLIC_/);
    }
  }
});

test('both env files hold the same settings in the same order, the deploy and database ones included', () => {
  const names = (file) => lines(file).map((line) => line.split('=')[0]);
  assert.deepEqual(names('app.dev.env'), names('app.prod.env'));
  for (const name of [...SECRETS, 'EXPO_PUBLIC_ROOT_DOMAIN']) assert.ok(names('app.prod.env').includes(name), name);
});

test('every op run reads one app env file', () => {
  const workflows = readdirSync(new URL('../.github/workflows/', import.meta.url)).map((name) => `.github/workflows/${name}`);
  const files = [...read('package.json').matchAll(/--env-file=(\S+)/g), ...workflows.flatMap((path) => [...read(path).matchAll(/--env-file=(\S+)/g)])];
  assert.ok(files.length > 0);
  for (const [, file] of files) assert.match(file, /^app\.(dev|prod|\$TARGET)\.env$/);
  for (const text of [read('package.json'), ...workflows.map(read)]) assert.doesNotMatch(text, /op run[^\n]*--env-file=\S+ --env-file=/);
});

test('only the deploy script, which strips them itself, runs with the deploy and database secrets', () => {
  const scripts = Object.entries(JSON.parse(read('package.json')).scripts).filter(([, command]) => command.includes('op run'));
  assert.ok(scripts.length > 0);
  for (const [name, command] of scripts) {
    const run = command.split(' -- ')[1];
    if (run.startsWith('node scripts/deploy.mjs ')) continue;
    // The live check sends DEV's password and needs nothing else.
    if (name.startsWith('smoke:')) {
      assert.ok(run.startsWith(`env ${SECRETS.filter((secret) => secret !== 'DEV_DOMAIN_PASSWORD').map((secret) => `-u ${secret}`).join(' ')} node scripts/smoke.mjs `), name);
      continue;
    }
    // Reading the Worker's logs needs the Cloudflare token and nothing else.
    if (name.startsWith('logs:')) {
      assert.ok(run.startsWith(`env ${SECRETS.filter((secret) => !secret.startsWith('CLOUDFLARE_')).map((secret) => `-u ${secret}`).join(' ')} sh -c 'pnpm exec wrangler tail "$WORKER_NAME" `), name);
      continue;
    }
    assert.ok(run.startsWith(`env ${SECRETS.map((secret) => `-u ${secret}`).join(' ')} `), name);
  }
});
