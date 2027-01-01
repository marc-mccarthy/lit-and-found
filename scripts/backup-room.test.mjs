import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { MAX_BUCKET_BYTES, bucketBytes, roomProblem } from './backup-room.mjs';

const ENV = { CLOUDFLARE_ACCOUNT_ID: 'acct', CLOUDFLARE_API_TOKEN: 'cf' };
const LIST = 'https://api.cloudflare.com/client/v4/accounts/acct/r2/buckets/lit-and-found-backups/objects?per_page=1000&prefix=';

test('the bucket may hold 8 GB, under the 10 GB that R2 stores free', () => {
  assert.equal(MAX_BUCKET_BYTES, 8 * 1024 * 1024 * 1024);
});

test('bucketBytes adds up every file in the bucket, dumps and photo copies alike, across pages', async () => {
  const calls = [];
  const fetch = async (url, options) => {
    calls.push({ url, ...options });
    const first = { result: [{ key: 'nightly-1.tar.gz', size: 60000 }, { key: 'photos/u/1.jpg', size: 500 }], result_info: { is_truncated: true, cursor: 'c' } };
    return { ok: true, status: 200, json: async () => (url.includes('cursor=c') ? { result: [{ key: 'missing-files.json', size: 2 }] } : first) };
  };
  assert.equal(await bucketBytes(ENV, fetch), 60502);
  assert.deepEqual(calls.map((call) => [call.method, call.url, call.headers]), [
    ['GET', LIST, { Authorization: 'Bearer cf' }],
    ['GET', `${LIST}&cursor=c`, { Authorization: 'Bearer cf' }],
  ]);
});

test('bucketBytes is 0 for an empty bucket, and fails when the listing fails', async () => {
  assert.equal(await bucketBytes(ENV, async () => ({ ok: true, status: 200, json: async () => ({ result: [] }) })), 0);
  await assert.rejects(bucketBytes(ENV, async () => ({ ok: false, status: 403 })), new Error(`GET ${LIST} returned 403`));
});

test('bucketBytes refuses to run without the account or the token, and calls nothing', async () => {
  for (const env of [{}, { CLOUDFLARE_ACCOUNT_ID: 'acct' }, { CLOUDFLARE_API_TOKEN: 'cf' }]) {
    let called = 0;
    await assert.rejects(bucketBytes(env, async () => (called += 1)), new Error('backup-room needs CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN'));
    assert.equal(called, 0);
  }
});

test('roomProblem stops uploads only once the bucket is over the limit', () => {
  assert.equal(roomProblem(0), null);
  assert.equal(roomProblem(MAX_BUCKET_BYTES), null);
  assert.equal(roomProblem(MAX_BUCKET_BYTES + 1), `lit-and-found-backups holds ${MAX_BUCKET_BYTES + 1} bytes, over the ${MAX_BUCKET_BYTES} allowed; nothing was uploaded`);
  assert.equal(roomProblem(11, 10), 'lit-and-found-backups holds 11 bytes, over the 10 allowed; nothing was uploaded');
  assert.equal(roomProblem(10, 10), null);
});

test('the backup workflow checks the room before it uploads anything', () => {
  const workflow = readFileSync(new URL('../.github/workflows/backup.yml', import.meta.url), 'utf8');
  const room = workflow.indexOf('node scripts/backup-room.mjs');
  assert.ok(room > 0);
  assert.ok(room < workflow.indexOf('node scripts/backup.mjs backup.tar.gz'));
  assert.ok(room < workflow.indexOf('node scripts/backup-photos.mjs'));
  assert.match(workflow, /^ +run: op run --env-file=app\.prod\.env -- env -u OP_SERVICE_ACCOUNT_TOKEN -u SUPABASE_ACCESS_TOKEN -u SUPABASE_DB_URL -u GEOAPIFY_KEY -u DEV_DOMAIN_PASSWORD node scripts\/backup-room\.mjs$/m);
});

test('run as a command, it says how much the bucket holds, and fails over the limit or without the settings', () => {
  const script = fileURLToPath(new URL('./backup-room.mjs', import.meta.url));
  const run = (size, env = ENV) => {
    const fake = `globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ result: [{ key: 'a', size: ${size} }] }) });`;
    return spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(fake)}`, script], { env: { ...process.env, ...env }, encoding: 'utf8' });
  };
  const room = run(MAX_BUCKET_BYTES);
  assert.equal(room.stderr, '');
  assert.equal(room.stdout, `backup-room: lit-and-found-backups holds ${MAX_BUCKET_BYTES} of the ${MAX_BUCKET_BYTES} bytes allowed\n`);
  assert.equal(room.status, 0);
  const full = run(MAX_BUCKET_BYTES + 1);
  assert.equal(full.status, 1);
  assert.equal(full.stdout, '');
  assert.match(full.stderr, new RegExp(`lit-and-found-backups holds ${MAX_BUCKET_BYTES + 1} bytes, over the ${MAX_BUCKET_BYTES} allowed; nothing was uploaded`));
  const unset = run(1, { CLOUDFLARE_ACCOUNT_ID: '', CLOUDFLARE_API_TOKEN: '' });
  assert.equal(unset.status, 1);
  assert.match(unset.stderr, /backup-room needs CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN/);
});
