import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { BUCKET, KEEP, backupKeys, keysToDelete, listObjects, objectsUrl, send, storeBackup } from './backup.mjs';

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
    const prefix = new URL(url).searchParams.get('prefix');
    return { ok: true, status: 200, json: async () => ({ result: keys.filter((key) => key.startsWith(prefix)).map((key) => ({ key, size: 1 })) }) };
  };
  return { calls, fetch, keys };
}

const LIST = (prefix) => `${OBJECTS}?per_page=1000&prefix=${prefix}`;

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
    call('GET', LIST('nightly-')),
    call('GET', LIST('weekly-')),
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
  assert.deepEqual(calls.map((made) => made.method), ['PUT', 'GET', 'GET']);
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
    const kept = url.endsWith('prefix=nightly-') ? [1, 2, 3, 4, 8] : [];
    return { ok: true, status: 200, json: async () => ({ result: kept.map((n) => ({ key: NIGHT(n) })) }) };
  };
  await assert.rejects(storeBackup('bytes', [NIGHT(8), WEEK(8)], ENV, fetch), new Error(`${WEEK(8)} would not be kept; nothing was deleted`));
  assert.deepEqual(calls, ['PUT', 'PUT', 'GET', 'GET']);
});

test('storeBackup deletes nothing when a new backup would be one of those deleted', async () => {
  const { calls, fetch, keys } = bucket([NIGHT(2), NIGHT(3), NIGHT(4), WEEK(4)]);
  await assert.rejects(storeBackup('bytes', [NIGHT(1), WEEK(1)], ENV, fetch), new Error(`${NIGHT(1)} and ${WEEK(1)} would not be kept; nothing was deleted`));
  assert.deepEqual(keys, [NIGHT(2), NIGHT(3), NIGHT(4), WEEK(4), NIGHT(1), WEEK(1)]);
  assert.deepEqual(calls.map((made) => made.method), ['PUT', 'PUT', 'GET', 'GET']);
});

test('storeBackup never lists, counts or deletes the photo copies and the other files that share the bucket', async () => {
  const others = ['claims/u/1.jpg', 'missing-files.json', 'photos/nightly-1.jpg', 'photos/u/weekly-1.jpg'];
  const { calls, fetch, keys } = bucket([...others, NIGHT(1), NIGHT(2), NIGHT(3), WEEK(1)]);
  assert.deepEqual(await storeBackup('bytes', [NIGHT(4)], ENV, fetch), [NIGHT(1)]);
  assert.deepEqual(keys.toSorted(), [...others, NIGHT(2), NIGHT(3), NIGHT(4), WEEK(1)].toSorted());
  assert.deepEqual(calls.slice(1, 3), [call('GET', LIST('nightly-')), call('GET', LIST('weekly-'))]);
});

function pages(...all) {
  const calls = [];
  const fetch = async (url, options) => {
    calls.push({ url, ...options });
    return { ok: true, status: 200, json: async () => all[calls.length - 1] };
  };
  return { calls, fetch };
}

test('listObjects follows the cursor until a page is not cut short, and returns every object in order', async () => {
  const { calls, fetch } = pages(
    { result: [{ key: 'p/1' }, { key: 'p/2' }], result_info: { is_truncated: true, cursor: 'a b/=' } },
    { result: [{ key: 'p/3' }], result_info: { is_truncated: true, cursor: 'next' } },
    { result: [{ key: 'p/4' }], result_info: { is_truncated: false, cursor: 'unused' } },
    { result: [{ key: 'p/5' }] },
  );
  assert.deepEqual(await listObjects(fetch, 'cf', OBJECTS, 'p/'), [{ key: 'p/1' }, { key: 'p/2' }, { key: 'p/3' }, { key: 'p/4' }]);
  assert.deepEqual(calls, [
    call('GET', `${OBJECTS}?per_page=1000&prefix=p/`),
    call('GET', `${OBJECTS}?per_page=1000&prefix=p/&cursor=a%20b%2F%3D`),
    call('GET', `${OBJECTS}?per_page=1000&prefix=p/&cursor=next`),
  ]);
});

test('listObjects stops after one page that has no paging details, or none left', async () => {
  for (const page of [{ result: [{ key: 'p/1' }] }, { result: [{ key: 'p/1' }], result_info: { cursor: 'unused' } }, { result: [{ key: 'p/1' }], result_info: { is_truncated: true } }]) {
    const { calls, fetch } = pages(page, { result: [{ key: 'p/2' }] });
    assert.deepEqual(await listObjects(fetch, 'cf', OBJECTS, 'p/'), [{ key: 'p/1' }]);
    assert.equal(calls.length, 1);
  }
});

test('listObjects fails when any page fails', async () => {
  const fetch = async (url) => (url.includes('cursor') ? { ok: false, status: 500 } : { ok: true, status: 200, json: async () => ({ result: [], result_info: { is_truncated: true, cursor: 'c' } }) });
  await assert.rejects(listObjects(fetch, 'cf', OBJECTS, 'p/'), new Error(`GET ${OBJECTS}?per_page=1000&prefix=p/ returned 500`));
});

test('send returns the answer as it came, and an error names the address unless it is given another name', async () => {
  const answer = { ok: true, status: 200 };
  const calls = [];
  const fetch = async (url, options) => (calls.push({ url, ...options }), url === 'https://ok' ? answer : { ok: false, status: 404 });
  assert.equal(await send(fetch, 'POST', 'https://ok', { a: 'b' }, 'body'), answer);
  assert.deepEqual(calls, [{ url: 'https://ok', method: 'POST', headers: { a: 'b' }, body: 'body' }]);
  await assert.rejects(send(fetch, 'GET', 'https://no'), new Error('GET https://no returned 404'));
  await assert.rejects(send(fetch, 'GET', 'https://no', {}, undefined, 'a file in claims'), new Error('GET a file in claims returned 404'));
});

test('objectsUrl is the address of the files in the backup bucket of one account', () => {
  assert.equal(objectsUrl('acct'), OBJECTS);
});

test('storeBackup finds its new dump on the second page of the listing', async () => {
  const deleted = [];
  const fetch = async (url, { method }) => {
    if (method === 'DELETE') deleted.push(url.slice(OBJECTS.length + 1));
    if (method !== 'GET') return { ok: true, status: 200, json: async () => ({}) };
    if (url === LIST('weekly-')) return { ok: true, status: 200, json: async () => ({ result: [] }) };
    const first = { result: [NIGHT(1), NIGHT(2), NIGHT(3)].map((key) => ({ key })), result_info: { is_truncated: true, cursor: 'c' } };
    return { ok: true, status: 200, json: async () => (url.includes('cursor=c') ? { result: [{ key: NIGHT(4) }] } : first) };
  };
  assert.deepEqual(await storeBackup('bytes', [NIGHT(4)], ENV, fetch), [NIGHT(1)]);
  assert.deepEqual(deleted, [NIGHT(1)]);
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

test('run as a command on a Sunday, it reports both files it stored and how many it deleted', () => {
  const script = fileURLToPath(new URL('./backup.mjs', import.meta.url));
  const fake = `const Real = Date;
    globalThis.Date = class extends Real { constructor() { super('2026-12-20T09:17:05Z'); } };
    globalThis.fetch = async (url) => ({ ok: true, status: 200, json: async () => ({ result: url.endsWith('prefix=nightly-') ? ${JSON.stringify([1, 2, 3, 4].map((n) => ({ key: NIGHT(n) })))}.concat({ key: 'nightly-20261220T091705Z-7.tar.gz' }) : [{ key: 'weekly-20261220T091705Z-7.tar.gz' }] }) });`;
  const env = { ...process.env, ...ENV, GITHUB_RUN_ID: '7' };
  const run = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(fake)}`, script, script], { env, encoding: 'utf8' });
  assert.equal(run.stderr, '');
  assert.equal(run.stdout, 'backup: stored nightly-20261220T091705Z-7.tar.gz and weekly-20261220T091705Z-7.tar.gz in lit-and-found-backups and deleted 2 older\n');
});

test('the backup workflow stores the dump through this script and never as a workflow artifact', () => {
  const workflow = readFileSync(new URL('../.github/workflows/backup.yml', import.meta.url), 'utf8');
  assert.doesNotMatch(workflow, /upload-artifact/);
  assert.match(workflow, /-u SUPABASE_ACCESS_TOKEN -u SUPABASE_DB_URL -u GEOAPIFY_KEY -u DEV_DOMAIN_PASSWORD node scripts\/backup\.mjs backup\.tar\.gz$/m);
});

test('the backup workflow saves the scheduled jobs, which the dump leaves out, and refuses an empty file', () => {
  const workflow = readFileSync(new URL('../.github/workflows/backup.yml', import.meta.url), 'utf8');
  assert.match(workflow, /psql "\$SUPABASE_DB_URL" [^\n]*--file scripts\/backup-jobs\.sql --output backup\/jobs\.sql'$/m);
  assert.match(workflow, /^ +test -s backup\/schema\.sql && test -s backup\/data\.sql && test -s backup\/jobs\.sql$/m);
  assert.match(workflow, /^ +tar -czf backup\.tar\.gz -C backup schema\.sql data\.sql jobs\.sql$/m);
  assert.match(readFileSync(new URL('./backup-jobs.sql', import.meta.url), 'utf8'), /select cron\.schedule\(%L, %L, %L\);', jobname, schedule, command\) from cron\.job order by jobid;/);
});
