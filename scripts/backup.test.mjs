import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { BUCKET, KEEP, backupKeys, keysToDelete, storeBackup } from './backup.mjs';

const ENV = { CLOUDFLARE_ACCOUNT_ID: 'acct', CLOUDFLARE_API_TOKEN: 'cf' };
const OBJECTS = 'https://api.cloudflare.com/client/v4/accounts/acct/r2/buckets/lit-and-found-backups/objects';
const NIGHT = (n) => `nightly-2026120${n}T091700Z-${n}.tar.gz`;
const WEEK = (n) => `weekly-2026120${n}T091700Z-${n}.tar.gz`;

function bucket(keys, failing) {
  const calls = [];
  const fetch = async (url, { method, headers, body }) => {
    calls.push({ method, url, headers, body });
    if (method === failing) return { ok: false, status: 403, json: async () => ({}) };
    if (method === 'PUT') keys.push(url.slice(OBJECTS.length + 1));
    if (method === 'DELETE') keys.splice(keys.indexOf(url.slice(OBJECTS.length + 1)), 1);
    return { ok: true, status: 200, json: async () => ({ result: keys.map((key) => ({ key, size: 1 })) }) };
  };
  return { calls, fetch, keys };
}

const call = (method, url, body) => ({ method, url, headers: { Authorization: 'Bearer cf' }, body });

test('three nightly backups and one weekly backup are kept, in the bucket named for the app', () => {
  assert.deepEqual(KEEP, { 'nightly-': 3, 'weekly-': 1 });
  assert.equal(BUCKET, 'lit-and-found-backups');
});

test('backupKeys names a nightly backup by the UTC time to the second, then the run id', () => {
  assert.deepEqual(backupKeys(new Date('2026-12-24T09:17:05.123Z'), '17684551811'), ['nightly-20261224T091705Z-17684551811.tar.gz']);
});

test('backupKeys adds a weekly copy on Sunday in UTC, and on no other day', () => {
  assert.deepEqual(backupKeys(new Date('2026-12-20T09:17:05Z'), '7'), ['nightly-20261220T091705Z-7.tar.gz', 'weekly-20261220T091705Z-7.tar.gz']);
  for (const day of [14, 15, 16, 17, 18, 19, 21]) assert.equal(backupKeys(new Date(`2026-12-${day}T09:17:05Z`), '7').length, 1, `${day}`);
  assert.equal(backupKeys(new Date('2026-12-19T23:30:00-06:00'), '7').length, 2);
});

test('keysToDelete keeps the newest three nightly backups and lists the rest oldest first, whatever order they came in', () => {
  assert.deepEqual(keysToDelete([NIGHT(4), NIGHT(1), NIGHT(5), NIGHT(3), NIGHT(2)]), [NIGHT(1), NIGHT(2)]);
  assert.deepEqual(keysToDelete([NIGHT(2), NIGHT(4), NIGHT(1), NIGHT(3)]), [NIGHT(1)]);
});

test('keysToDelete deletes nothing while there are three nightly backups or fewer, with or without a weekly one', () => {
  for (const keys of [[], [NIGHT(1)], [NIGHT(2), NIGHT(1)], [NIGHT(3), NIGHT(1), NIGHT(2)]]) {
    assert.deepEqual(keysToDelete(keys), []);
    assert.deepEqual(keysToDelete([...keys, WEEK(1)]), []);
  }
});

test('keysToDelete orders backups made in the same second by run id', () => {
  const same = (run) => `nightly-20261224T091700Z-${run}.tar.gz`;
  assert.deepEqual(keysToDelete([same(14), same(11), same(13), same(12), same(15)]), [same(11), same(12)]);
});

test('keysToDelete keeps only the newest weekly backup', () => {
  assert.deepEqual(keysToDelete([WEEK(8), WEEK(1)]), [WEEK(1)]);
  assert.deepEqual(keysToDelete([WEEK(1), WEEK(8), NIGHT(8)]), [WEEK(1)]);
});

test('keysToDelete never deletes the weekly backup to make room for nightly ones, however old it is', () => {
  assert.deepEqual(keysToDelete([WEEK(1), NIGHT(5), NIGHT(6), NIGHT(7), NIGHT(8), NIGHT(9)]), [NIGHT(5), NIGHT(6)]);
});

test('keysToDelete never deletes a file that is not a backup of either kind', () => {
  assert.deepEqual(keysToDelete(['a', 'b', 'c', 'd', 'my-nightly-1', 'my-weekly-1', 'my-weekly-2']), []);
});

test('keysToDelete leaves the list it was given as it was', () => {
  const keys = [NIGHT(2), NIGHT(1)];
  keysToDelete(keys);
  assert.deepEqual(keys, [NIGHT(2), NIGHT(1)]);
});

test('storeBackup uploads the dump, then deletes the oldest nightly first until three are left', async () => {
  const { calls, fetch, keys } = bucket([NIGHT(3), NIGHT(1), WEEK(1), NIGHT(4), NIGHT(2)]);
  assert.deepEqual(await storeBackup('bytes', [NIGHT(5)], ENV, fetch), [NIGHT(1), NIGHT(2)]);
  assert.deepEqual(keys.toSorted(), [NIGHT(3), NIGHT(4), NIGHT(5), WEEK(1)]);
  assert.deepEqual(calls, [
    call('PUT', `${OBJECTS}/${NIGHT(5)}`, 'bytes'),
    call('GET', `${OBJECTS}?per_page=1000`),
    call('DELETE', `${OBJECTS}/${NIGHT(1)}`),
    call('DELETE', `${OBJECTS}/${NIGHT(2)}`),
  ]);
});

test('storeBackup on a Sunday uploads both copies, and the new weekly one replaces the old one', async () => {
  const { calls, fetch, keys } = bucket([WEEK(1), NIGHT(5), NIGHT(6), NIGHT(7)]);
  assert.deepEqual(await storeBackup('bytes', [NIGHT(8), WEEK(8)], ENV, fetch), [NIGHT(5), WEEK(1)]);
  assert.deepEqual(keys.toSorted(), [NIGHT(6), NIGHT(7), NIGHT(8), WEEK(8)]);
  assert.deepEqual(calls.slice(0, 2), [call('PUT', `${OBJECTS}/${NIGHT(8)}`, 'bytes'), call('PUT', `${OBJECTS}/${WEEK(8)}`, 'bytes')]);
});

test('storeBackup stores the first weekly copy when there is none yet, and deletes nothing', async () => {
  const { fetch, keys } = bucket([NIGHT(7)]);
  assert.deepEqual(await storeBackup('bytes', [NIGHT(8), WEEK(8)], ENV, fetch), []);
  assert.deepEqual(keys, [NIGHT(7), NIGHT(8), WEEK(8)]);
});

test('storeBackup deletes nothing while the bucket holds fewer than three', async () => {
  const { calls, fetch, keys } = bucket([NIGHT(1)]);
  assert.deepEqual(await storeBackup('bytes', [NIGHT(2)], ENV, fetch), []);
  assert.deepEqual(keys, [NIGHT(1), NIGHT(2)]);
  assert.deepEqual(calls.map((made) => made.method), ['PUT', 'GET']);
});

test('storeBackup deletes nothing when the upload fails', async () => {
  const { calls, fetch } = bucket([NIGHT(1), NIGHT(2), NIGHT(3)], 'PUT');
  await assert.rejects(storeBackup('bytes', [NIGHT(4)], ENV, fetch), new Error(`PUT ${OBJECTS}/${NIGHT(4)} returned 403`));
  assert.deepEqual(calls.map((made) => made.method), ['PUT']);
});

test('storeBackup fails when a delete is refused', async () => {
  const { fetch } = bucket([NIGHT(1), NIGHT(2), NIGHT(3)], 'DELETE');
  await assert.rejects(storeBackup('bytes', [NIGHT(4)], ENV, fetch), new Error(`DELETE ${OBJECTS}/${NIGHT(1)} returned 403`));
});

test('storeBackup deletes nothing when a new backup is missing from the bucket', async () => {
  const calls = [];
  const fetch = async (url, { method }) => {
    calls.push(method);
    return { ok: true, status: 200, json: async () => ({ result: [1, 2, 3, 4, 8].map((n) => ({ key: NIGHT(n) })) }) };
  };
  await assert.rejects(storeBackup('bytes', [NIGHT(8), WEEK(8)], ENV, fetch), new Error(`${WEEK(8)} would not be kept; nothing was deleted`));
  assert.deepEqual(calls, ['PUT', 'PUT', 'GET']);
});

test('storeBackup deletes nothing when a new backup would be one of those deleted', async () => {
  const { calls, fetch, keys } = bucket([NIGHT(2), NIGHT(3), NIGHT(4), WEEK(4)]);
  await assert.rejects(storeBackup('bytes', [NIGHT(1), WEEK(1)], ENV, fetch), new Error(`${NIGHT(1)} and ${WEEK(1)} would not be kept; nothing was deleted`));
  assert.deepEqual(keys, [NIGHT(2), NIGHT(3), NIGHT(4), WEEK(4), NIGHT(1), WEEK(1)]);
  assert.deepEqual(calls.map((made) => made.method), ['PUT', 'PUT', 'GET']);
});

test('storeBackup refuses to run without the account or the token, and calls nothing', async () => {
  for (const env of [{}, { CLOUDFLARE_ACCOUNT_ID: 'acct' }, { CLOUDFLARE_API_TOKEN: 'cf' }]) {
    const { calls, fetch } = bucket([]);
    await assert.rejects(storeBackup('bytes', [NIGHT(1)], env, fetch), new Error('backup needs CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN'));
    assert.deepEqual(calls, []);
  }
});

test('run as a command, it reads the file it is given and stops before any upload without the Cloudflare settings', () => {
  const script = fileURLToPath(new URL('./backup.mjs', import.meta.url));
  const env = { ...process.env, CLOUDFLARE_ACCOUNT_ID: '', CLOUDFLARE_API_TOKEN: '' };
  const run = spawnSync(process.execPath, [script, script], { env, encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /backup needs CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN/);
  assert.match(spawnSync(process.execPath, [script, `${script}.missing`], { env, encoding: 'utf8' }).stderr, /ENOENT/);
});

test('the backup workflow stores the dump through this script and never as a workflow artifact', () => {
  const workflow = readFileSync(new URL('../.github/workflows/backup.yml', import.meta.url), 'utf8');
  assert.doesNotMatch(workflow, /upload-artifact/);
  assert.match(workflow, /-u SUPABASE_ACCESS_TOKEN -u SUPABASE_DB_URL node scripts\/backup\.mjs backup\.tar\.gz$/m);
});
