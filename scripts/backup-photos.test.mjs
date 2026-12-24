import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { KEEP_MISSING_DAYS, NEEDS, RECORD, SOURCES, backupPhotos, keysToCopy, keysToRemove, missingSince, planBucket } from './backup-photos.mjs';

const SUPABASE = 'https://ref.supabase.co';
const ENV = { CLOUDFLARE_ACCOUNT_ID: 'acct', CLOUDFLARE_API_TOKEN: 'cf', EXPO_PUBLIC_SUPABASE_URL: SUPABASE, SUPABASE_ACCESS_TOKEN: 'pat', SUPABASE_PROJECT_REF: 'ref' };
const OBJECTS = 'https://api.cloudflare.com/client/v4/accounts/acct/r2/buckets/lit-and-found-backups/objects';
const KEYS = 'https://api.supabase.com/v1/projects/ref/api-keys?reveal=true';
const SECRETS = [
  { type: 'legacy', name: 'default', api_key: 'legacy' },
  { type: 'secret', name: 'map_files', api_key: 'other' },
  { type: 'publishable', name: 'default', api_key: 'public' },
  { type: 'secret', name: 'default', api_key: 'secret' },
];
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = new Date('2026-12-24T09:17:00.000Z');
const T1 = '2026-12-01T00:00:00.000Z';
const T2 = '2026-12-02T00:00:00.000Z';
const T3 = '2026-12-03T00:00:00.000Z';
const ago = (ms) => new Date(NOW - ms).toISOString();

const file = (name, size = 10, updated_at = T1) => ({ name, updated_at, metadata: { size } });
const copyOf = (key, size = 10, last_modified = T2) => ({ key, size, last_modified });
const bytes = (key) => new TextEncoder().encode(`bytes of ${key}`).buffer;
const fail = (status) => ({ ok: false, status });
const ok = (body) => ({ ok: true, status: 200, json: async () => body, arrayBuffer: async () => body });

function page(all, from, size) {
  const start = Number(from ?? 0);
  return { items: all.slice(start, start + size), next: start + size < all.length ? String(start + size) : undefined };
}

function world({ photos = [], claims = [], copy = [], record, secrets = SECRETS, pageSize = 1000, failing = () => 0 } = {}) {
  const calls = [];
  const state = { photos, claims, copy: [...copy], record };
  const fetch = async (url, { method, headers, body }) => {
    calls.push({ method, url, headers, body });
    const refused = failing(method, url);
    if (refused) return fail(refused);
    const at = new URL(url);
    if (url === KEYS) return ok(secrets);
    if (url.startsWith(`${SUPABASE}/storage/v1/object/list-v2/`)) {
      const { items, next } = page(state[url.split('/').pop()], JSON.parse(body).cursor, pageSize);
      return ok({ objects: items, folders: [], hasNext: Boolean(next), nextCursor: next });
    }
    if (url.startsWith(`${SUPABASE}/storage/v1/object/`)) return ok(bytes(decodeURIComponent(url.slice(`${SUPABASE}/storage/v1/object/`.length))));
    const key = decodeURIComponent(at.pathname.slice(new URL(OBJECTS).pathname.length + 1));
    if (method === 'GET' && !key) {
      const stored = [...state.copy, ...(state.record === undefined ? [] : [{ key: RECORD }])].filter((object) => object.key.startsWith(at.searchParams.get('prefix')));
      const { items, next } = page(stored, at.searchParams.get('cursor'), pageSize);
      return ok({ result: items, result_info: { is_truncated: Boolean(next), cursor: next } });
    }
    if (method === 'GET') return ok(JSON.parse(state.record));
    if (method === 'DELETE') state.copy = state.copy.filter((object) => object.key !== key);
    else if (key === RECORD) state.record = body;
    else state.copy = [...state.copy.filter((object) => object.key !== key), { key, size: body.byteLength, last_modified: NOW.toISOString() }];
    return ok({});
  };
  const made = (method, start = '') => calls.filter((call) => call.method === method && call.url.startsWith(start)).map((call) => call.url);
  return { calls, fetch, state, made, keys: () => state.copy.map((object) => object.key).toSorted(), record: () => JSON.parse(state.record) };
}

const cf = { Authorization: 'Bearer cf' };
const listCopy = (prefix) => ({ method: 'GET', url: `${OBJECTS}?per_page=1000&prefix=${prefix}`, headers: cf, body: undefined });
const listSource = (bucket, cursor) => ({ method: 'POST', url: `${SUPABASE}/storage/v1/object/list-v2/${bucket}`, headers: { apikey: 'secret', 'Content-Type': 'application/json' }, body: JSON.stringify({ limit: 1000, cursor }) });

test('the photos and claims buckets are copied, a missing file is kept 30 days, and the record has a name no backup or copy uses', () => {
  assert.deepEqual(SOURCES, ['photos', 'claims']);
  assert.equal(KEEP_MISSING_DAYS, 30);
  assert.equal(RECORD, 'missing-files.json');
});

test('keysToCopy picks a file the copy does not hold yet', () => {
  assert.deepEqual(keysToCopy([{ key: 'photos/a', size: 1, updated_at: T1 }, { key: 'photos/b', size: 1, updated_at: T1 }], [copyOf('photos/a', 1)]), ['photos/b']);
  assert.deepEqual(keysToCopy([{ key: 'photos/a', size: 1, updated_at: T1 }], []), ['photos/a']);
});

test('keysToCopy picks a file whose size differs from its copy, in either direction', () => {
  for (const size of [9, 11]) assert.deepEqual(keysToCopy([{ key: 'photos/a', size, updated_at: T1 }], [copyOf('photos/a', 10)]), ['photos/a']);
});

test('keysToCopy picks a file that changed after its copy was stored, and not one stored at that moment or later', () => {
  assert.deepEqual(keysToCopy([{ key: 'photos/a', size: 10, updated_at: T3 }], [copyOf('photos/a', 10, T2)]), ['photos/a']);
  assert.deepEqual(keysToCopy([{ key: 'photos/a', size: 10, updated_at: T2 }], [copyOf('photos/a', 10, T2)]), []);
  assert.deepEqual(keysToCopy([{ key: 'photos/a', size: 10, updated_at: T1 }], [copyOf('photos/a', 10, T2)]), []);
  assert.deepEqual(keysToCopy([{ key: 'photos/a', size: 10, updated_at: '2026-12-02T00:00:00.001+00:00' }], [copyOf('photos/a', 10, '2026-12-02T00:00:00Z')]), ['photos/a']);
});

test('keysToCopy matches a file to the copy with the same key only', () => {
  assert.deepEqual(keysToCopy([{ key: 'photos/a', size: 10, updated_at: T1 }], [copyOf('claims/a'), copyOf('photos/a/b')]), ['photos/a']);
});

test('missingSince records now for a copy whose file is gone, and keeps the first time for one already recorded', () => {
  const copy = [copyOf('photos/here'), copyOf('photos/new'), copyOf('photos/old')];
  assert.deepEqual(missingSince([{ key: 'photos/here' }], copy, { 'photos/old': T1 }, NOW), { 'photos/new': NOW.toISOString(), 'photos/old': T1 });
});

test('missingSince clears the record of a file that is back at the source, and of a copy that no longer exists', () => {
  assert.deepEqual(missingSince([{ key: 'photos/back' }], [copyOf('photos/back')], { 'photos/back': T1, 'photos/removed': T1 }, NOW), {});
});

test('keysToRemove keeps a file missing 29 days and 23 hours, and removes it at 30 full days', () => {
  const record = { early: ago(30 * DAY - HOUR), close: ago(30 * DAY - 1), due: ago(30 * DAY), late: ago(31 * DAY), fresh: NOW.toISOString() };
  assert.deepEqual(keysToRemove(record, NOW), ['due', 'late']);
  assert.deepEqual(keysToRemove({}, NOW), []);
});

test('keysToRemove never removes a file whose record cannot be read as a time', () => {
  assert.deepEqual(keysToRemove({ a: 'never', b: null }, NOW), []);
});

test('planBucket copies, records and removes in one answer', () => {
  const source = [{ key: 'photos/new', size: 1, updated_at: T1 }, { key: 'photos/same', size: 10, updated_at: T1 }];
  const copy = [copyOf('photos/same'), copyOf('photos/gone'), copyOf('photos/long-gone')];
  assert.deepEqual(planBucket(source, copy, { 'photos/long-gone': ago(30 * DAY) }, NOW), {
    upload: ['photos/new'],
    remove: ['photos/long-gone'],
    record: { 'photos/gone': NOW.toISOString(), 'photos/long-gone': ago(30 * DAY) },
    skipped: false,
  });
});

test('planBucket removes and records nothing when the source lists no files while the copy holds some', () => {
  const record = { 'claims/a': ago(40 * DAY), 'photos/other': T1 };
  assert.deepEqual(planBucket([], [copyOf('claims/a'), copyOf('claims/b')], record, NOW), { upload: [], remove: [], record: { 'claims/a': ago(40 * DAY) }, skipped: true });
});

test('planBucket has nothing to do, and skips nothing, when both the source and the copy are empty', () => {
  assert.deepEqual(planBucket([], [], { 'photos/other': T1 }, NOW), { upload: [], remove: [], record: {}, skipped: false });
});

test('backupPhotos copies a new file from each bucket under the name of its bucket, then stores the record', async () => {
  const { calls, fetch, keys, record } = world({ photos: [file('u/f/1.jpg')], claims: [file('u/2.jpg')] });
  assert.deepEqual(await backupPhotos(ENV, NOW, fetch), { copied: ['photos/u/f/1.jpg', 'claims/u/2.jpg'], removed: [], skipped: [] });
  assert.deepEqual(keys(), ['claims/u/2.jpg', 'photos/u/f/1.jpg']);
  assert.deepEqual(record(), {});
  assert.deepEqual(calls, [
    { method: 'GET', url: KEYS, headers: { Authorization: 'Bearer pat' }, body: undefined },
    listCopy(RECORD),
    listSource('photos'),
    listCopy('photos/'),
    listSource('claims'),
    listCopy('claims/'),
    { method: 'GET', url: `${SUPABASE}/storage/v1/object/photos/u/f/1.jpg`, headers: { apikey: 'secret' }, body: undefined },
    { method: 'PUT', url: `${OBJECTS}/photos/u/f/1.jpg`, headers: cf, body: bytes('photos/u/f/1.jpg') },
    { method: 'GET', url: `${SUPABASE}/storage/v1/object/claims/u/2.jpg`, headers: { apikey: 'secret' }, body: undefined },
    { method: 'PUT', url: `${OBJECTS}/claims/u/2.jpg`, headers: cf, body: bytes('claims/u/2.jpg') },
    { method: 'PUT', url: `${OBJECTS}/${RECORD}`, headers: cf, body: '{}' },
  ]);
});

test('backupPhotos does not upload a file again when its copy is unchanged', async () => {
  const { fetch, made } = world({ photos: [file('a.jpg')], claims: [file('b.jpg')], copy: [copyOf('photos/a.jpg'), copyOf('claims/b.jpg')] });
  assert.deepEqual(await backupPhotos(ENV, NOW, fetch), { copied: [], removed: [], skipped: [] });
  assert.deepEqual(made('PUT'), [`${OBJECTS}/${RECORD}`]);
  assert.deepEqual(made('GET', `${SUPABASE}/storage/v1/object/`), []);
});

test('backupPhotos uploads a changed file again, by size or by time, and a second run finds nothing to do', async () => {
  const { fetch, state } = world({ photos: [file('size.jpg', 20), file('time.jpg', 10, T3), file('same.jpg')], copy: [copyOf('photos/size.jpg'), copyOf('photos/time.jpg'), copyOf('photos/same.jpg')] });
  assert.deepEqual((await backupPhotos(ENV, NOW, fetch)).copied, ['photos/size.jpg', 'photos/time.jpg']);
  state.photos = state.photos.map((photo) => file(photo.name, state.copy.find((object) => object.key === `photos/${photo.name}`).size, photo.updated_at));
  assert.deepEqual((await backupPhotos(ENV, NOW, fetch)).copied, []);
});

test('backupPhotos keeps a file that left the source until 30 full days after the run that first missed it', async () => {
  const { fetch, keys, record, made } = world({ photos: [file('kept.jpg')], claims: [file('kept.jpg')], copy: [copyOf('photos/kept.jpg'), copyOf('photos/gone.jpg'), copyOf('claims/kept.jpg'), copyOf('claims/gone.jpg')] });
  const missing = { 'photos/gone.jpg': NOW.toISOString(), 'claims/gone.jpg': NOW.toISOString() };
  assert.deepEqual(await backupPhotos(ENV, NOW, fetch), { copied: [], removed: [], skipped: [] });
  assert.deepEqual(record(), missing);
  assert.deepEqual((await backupPhotos(ENV, new Date(NOW.getTime() + 30 * DAY - HOUR), fetch)).removed, []);
  assert.deepEqual(record(), missing);
  assert.deepEqual(keys(), ['claims/gone.jpg', 'claims/kept.jpg', 'photos/gone.jpg', 'photos/kept.jpg']);
  assert.deepEqual(made('DELETE'), []);
  assert.deepEqual((await backupPhotos(ENV, new Date(NOW.getTime() + 30 * DAY), fetch)).removed, ['photos/gone.jpg', 'claims/gone.jpg']);
  assert.deepEqual(keys(), ['claims/kept.jpg', 'photos/kept.jpg']);
  assert.deepEqual(made('DELETE'), [`${OBJECTS}/photos/gone.jpg`, `${OBJECTS}/claims/gone.jpg`]);
  assert.deepEqual((await backupPhotos(ENV, new Date(NOW.getTime() + 31 * DAY), fetch)).removed, []);
  assert.deepEqual(record(), {});
});

test('backupPhotos reads the stored record with the Cloudflare token and writes it back before it removes anything', async () => {
  const { calls, fetch } = world({ photos: [file('kept.jpg')], copy: [copyOf('photos/kept.jpg'), copyOf('photos/gone.jpg')], record: JSON.stringify({ 'photos/gone.jpg': ago(30 * DAY) }) });
  assert.deepEqual((await backupPhotos(ENV, NOW, fetch)).removed, ['photos/gone.jpg']);
  assert.deepEqual(calls[2], { method: 'GET', url: `${OBJECTS}/${RECORD}`, headers: cf, body: undefined });
  assert.deepEqual(calls.slice(-2), [
    { method: 'PUT', url: `${OBJECTS}/${RECORD}`, headers: cf, body: JSON.stringify({ 'photos/gone.jpg': ago(30 * DAY) }) },
    { method: 'DELETE', url: `${OBJECTS}/photos/gone.jpg`, headers: cf, body: undefined },
  ]);
});

test('backupPhotos clears the record of a file that is back at the source, and never removes it', async () => {
  const { fetch, keys, record, made } = world({ photos: [file('back.jpg')], copy: [copyOf('photos/back.jpg')], record: JSON.stringify({ 'photos/back.jpg': ago(40 * DAY) }) });
  assert.deepEqual(await backupPhotos(ENV, NOW, fetch), { copied: [], removed: [], skipped: [] });
  assert.deepEqual(record(), {});
  assert.deepEqual(keys(), ['photos/back.jpg']);
  assert.deepEqual(made('DELETE'), []);
});

test('backupPhotos changes nothing when listing a source bucket fails', async () => {
  for (const bucket of SOURCES) {
    const old = JSON.stringify({ 'photos/gone.jpg': ago(40 * DAY), 'claims/gone.jpg': ago(40 * DAY) });
    const failing = (method, url) => (url.endsWith(`/list-v2/${bucket}`) ? 500 : 0);
    const { fetch, state, made } = world({ photos: [file('new.jpg')], claims: [file('new.jpg')], copy: [copyOf('photos/gone.jpg'), copyOf('claims/gone.jpg')], record: old, failing });
    await assert.rejects(backupPhotos(ENV, NOW, fetch), new Error(`POST ${SUPABASE}/storage/v1/object/list-v2/${bucket} returned 500`));
    assert.deepEqual([made('PUT'), made('DELETE')], [[], []]);
    assert.equal(state.record, old);
  }
});

test('backupPhotos changes nothing when a file name holds a dot segment, without naming the file', async () => {
  for (const name of ['u/../../nightly-x.tar.gz', '../missing-files.json', './a.jpg', 'u/./a.jpg']) {
    const { fetch, made } = world({ photos: [file(name)], claims: [], copy: [], record: '{}' });
    await assert.rejects(backupPhotos(ENV, NOW, fetch), new Error('a file in photos has a path that cannot be copied'));
    assert.deepEqual([made('PUT'), made('DELETE')], [[], []]);
  }
  const { fetch, made } = world({ photos: [file('u/a..b/.hidden.jpg')], claims: [], copy: [], record: '{}' });
  await backupPhotos(ENV, NOW, fetch);
  assert.equal(made('PUT').length > 0, true);
});

test('backupPhotos changes nothing when a later page of a source list fails', async () => {
  let asked = 0;
  const failing = (method, url) => (url.endsWith('/list-v2/photos') && ++asked % 2 === 0 ? 502 : 0);
  const { fetch, made } = world({ photos: [file('1.jpg'), file('2.jpg')], copy: [copyOf('photos/1.jpg'), copyOf('photos/gone.jpg')], record: JSON.stringify({ 'photos/gone.jpg': ago(40 * DAY) }), pageSize: 1, failing });
  await assert.rejects(backupPhotos(ENV, NOW, fetch), /list-v2\/photos returned 502/);
  assert.deepEqual([made('PUT'), made('DELETE')], [[], []]);
});

test('backupPhotos leaves a bucket as it is when its source lists no files while its copy holds some, and still backs up the other', async () => {
  const old = { 'claims/a.jpg': ago(40 * DAY) };
  const { fetch, keys, record, made } = world({ photos: [file('new.jpg')], claims: [], copy: [copyOf('claims/a.jpg'), copyOf('claims/b.jpg')], record: JSON.stringify(old) });
  assert.deepEqual(await backupPhotos(ENV, NOW, fetch), { copied: ['photos/new.jpg'], removed: [], skipped: ['claims'] });
  assert.deepEqual(keys(), ['claims/a.jpg', 'claims/b.jpg', 'photos/new.jpg']);
  assert.deepEqual(record(), old);
  assert.deepEqual(made('DELETE'), []);
});

test('backupPhotos skips neither bucket on the first run, when the source and the copy are both empty', async () => {
  const { fetch } = world();
  assert.deepEqual(await backupPhotos(ENV, NOW, fetch), { copied: [], removed: [], skipped: [] });
});

test('backupPhotos fails and removes nothing when an upload is refused, without naming the file', async () => {
  const old = JSON.stringify({ 'photos/gone.jpg': ago(40 * DAY) });
  const failing = (method, url) => (method === 'PUT' && url.endsWith('/claims/u/b.jpg') ? 403 : 0);
  const { fetch, state, keys, made } = world({ photos: [file('a.jpg')], claims: [file('u/b.jpg')], copy: [copyOf('photos/gone.jpg')], record: old, failing });
  await assert.rejects(backupPhotos(ENV, NOW, fetch), new Error('PUT a file in claims returned 403'));
  assert.deepEqual(made('DELETE'), []);
  assert.deepEqual(keys(), ['photos/a.jpg', 'photos/gone.jpg']);
  assert.equal(state.record, old);
});

test('backupPhotos fails and removes nothing when a file cannot be read from the source, without naming the file', async () => {
  const failing = (method, url) => (url === `${SUPABASE}/storage/v1/object/photos/u/a.jpg` ? 404 : 0);
  const { fetch, made } = world({ photos: [file('u/a.jpg')], copy: [copyOf('photos/gone.jpg')], record: JSON.stringify({ 'photos/gone.jpg': ago(40 * DAY) }), failing });
  await assert.rejects(backupPhotos(ENV, NOW, fetch), new Error('GET a file in photos returned 404'));
  assert.deepEqual([made('PUT'), made('DELETE')], [[], []]);
});

test('backupPhotos fails when a removal is refused, without naming the file', async () => {
  const failing = (method) => (method === 'DELETE' ? 403 : 0);
  const { fetch } = world({ claims: [file('kept.jpg')], copy: [copyOf('claims/kept.jpg'), copyOf('claims/u/gone.jpg')], record: JSON.stringify({ 'claims/u/gone.jpg': ago(40 * DAY) }), failing });
  await assert.rejects(backupPhotos(ENV, NOW, fetch), new Error('DELETE a file in claims returned 403'));
});

test('backupPhotos removes nothing when the record cannot be stored', async () => {
  const failing = (method, url) => (method === 'PUT' && url.endsWith(RECORD) ? 500 : 0);
  const { fetch, made } = world({ photos: [file('kept.jpg')], copy: [copyOf('photos/kept.jpg'), copyOf('photos/gone.jpg')], record: JSON.stringify({ 'photos/gone.jpg': ago(40 * DAY) }), failing });
  await assert.rejects(backupPhotos(ENV, NOW, fetch), new Error(`PUT ${OBJECTS}/${RECORD} returned 500`));
  assert.deepEqual(made('DELETE'), []);
});

test('backupPhotos changes nothing when the record or a list of the copy cannot be read', async () => {
  for (const [broken, message] of [[`${OBJECTS}/${RECORD}`, `GET ${OBJECTS}/${RECORD} returned 500`], [`${OBJECTS}?per_page=1000&prefix=claims/`, `GET ${OBJECTS}?per_page=1000&prefix=claims/ returned 500`]]) {
    const failing = (method, url) => (method === 'GET' && url === broken ? 500 : 0);
    const { fetch, made } = world({ photos: [file('new.jpg')], claims: [file('new.jpg')], copy: [copyOf('photos/gone.jpg')], record: JSON.stringify({ 'photos/gone.jpg': ago(40 * DAY) }), failing });
    await assert.rejects(backupPhotos(ENV, NOW, fetch), new Error(message));
    assert.deepEqual([made('PUT'), made('DELETE')], [[], []]);
  }
});

test('backupPhotos reads every page of a source bucket that holds more files than one page', async () => {
  const names = ['1.jpg', '2.jpg', '3.jpg', '4.jpg', '5.jpg'];
  const { calls, fetch, keys } = world({ photos: names.map((name) => file(name)), copy: [copyOf('photos/4.jpg'), copyOf('photos/5.jpg')], record: JSON.stringify({ 'photos/5.jpg': ago(40 * DAY) }), pageSize: 2 });
  assert.deepEqual(await backupPhotos(ENV, NOW, fetch), { copied: ['photos/1.jpg', 'photos/2.jpg', 'photos/3.jpg'], removed: [], skipped: [] });
  assert.deepEqual(keys(), names.map((name) => `photos/${name}`));
  assert.deepEqual(calls.filter((call) => call.url.endsWith('/list-v2/photos')), [listSource('photos'), listSource('photos', '2'), listSource('photos', '4')]);
});

test('backupPhotos stops reading a source bucket when a page says no more follow, whatever cursor it carries', async () => {
  const fetch = async (url, options) => {
    const real = await world({ photos: [file('1.jpg'), file('2.jpg')], pageSize: 1 }).fetch(url, options);
    if (!url.endsWith('/list-v2/photos')) return real;
    const body = await real.json();
    return ok({ ...body, hasNext: false, nextCursor: '1' });
  };
  assert.deepEqual((await backupPhotos(ENV, NOW, fetch)).copied, ['photos/1.jpg']);
});

test('backupPhotos reads every page of the copy when it holds more files than one page', async () => {
  const names = ['1.jpg', '2.jpg', '3.jpg', '4.jpg', '5.jpg'];
  const { fetch, record, made } = world({ photos: names.slice(0, 4).map((name) => file(name)), copy: names.map((name) => copyOf(`photos/${name}`)), pageSize: 2 });
  assert.deepEqual(await backupPhotos(ENV, NOW, fetch), { copied: [], removed: [], skipped: [] });
  assert.deepEqual(record(), { 'photos/5.jpg': NOW.toISOString() });
  assert.deepEqual(made('GET', `${OBJECTS}?per_page=1000&prefix=photos/`).length, 3);
});

test('backupPhotos treats a file whose size the source does not know as changed', async () => {
  const { fetch } = world({ photos: [{ name: 'a.jpg', updated_at: T1, metadata: null }], copy: [copyOf('photos/a.jpg')] });
  assert.deepEqual((await backupPhotos(ENV, NOW, fetch)).copied, ['photos/a.jpg']);
});

test('backupPhotos escapes each part of a file path and keeps the slashes between them', async () => {
  const { fetch, made, keys } = world({ photos: [file('u 1/a#b?.jpg')] });
  await backupPhotos(ENV, NOW, fetch);
  assert.deepEqual(made('GET', `${SUPABASE}/storage/v1/object/`), [`${SUPABASE}/storage/v1/object/photos/u%201/a%23b%3F.jpg`]);
  assert.deepEqual(made('PUT').slice(0, 1), [`${OBJECTS}/photos/u%201/a%23b%3F.jpg`]);
  assert.deepEqual(keys(), ['photos/u 1/a#b?.jpg']);
});

test('backupPhotos escapes the path of a file it removes', async () => {
  const { fetch, made } = world({ photos: [file('kept.jpg')], copy: [copyOf('photos/kept.jpg'), copyOf('photos/u 1/a#b.jpg')], record: JSON.stringify({ 'photos/u 1/a#b.jpg': ago(30 * DAY) }) });
  await backupPhotos(ENV, NOW, fetch);
  assert.deepEqual(made('DELETE'), [`${OBJECTS}/photos/u%201/a%23b.jpg`]);
});

test('backupPhotos reads storage with the secret key named default, and stops when the project has none', async () => {
  for (const secrets of [[], SECRETS.slice(0, 3), [{ type: 'secret', name: 'default' }], [{ type: 'legacy', name: 'default', api_key: 'legacy' }], [{ type: 'secret', name: 'other', api_key: 'other' }]]) {
    const { calls, fetch } = world({ photos: [file('a.jpg')], secrets });
    await assert.rejects(backupPhotos(ENV, NOW, fetch), new Error('the Supabase project has no secret key named default'));
    assert.equal(calls.length, 1);
  }
});

test('backupPhotos stops when the keys cannot be read', async () => {
  const { calls, fetch } = world({ failing: (method, url) => (url === KEYS ? 403 : 0) });
  await assert.rejects(backupPhotos(ENV, NOW, fetch), new Error(`GET ${KEYS} returned 403`));
  assert.equal(calls.length, 1);
});

test('backupPhotos refuses to run without any one of its settings, and calls nothing', async () => {
  assert.deepEqual(NEEDS, Object.keys(ENV));
  for (const name of NEEDS) {
    const { calls, fetch } = world();
    await assert.rejects(backupPhotos({ ...ENV, [name]: '' }, NOW, fetch), new Error('backup-photos needs CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN, EXPO_PUBLIC_SUPABASE_URL, SUPABASE_ACCESS_TOKEN, SUPABASE_PROJECT_REF'));
    assert.deepEqual(calls, []);
  }
});

const SCRIPT = fileURLToPath(new URL('./backup-photos.mjs', import.meta.url));

test('run as a command, it stops before any request without its settings', () => {
  const run = spawnSync(process.execPath, [SCRIPT], { env: { ...process.env, ...ENV, SUPABASE_ACCESS_TOKEN: '' }, encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /backup-photos needs CLOUDFLARE_ACCOUNT_ID/);
});

function runWith(answers) {
  const fake = `globalThis.fetch = async (url, { method }) => {
    const [, body] = ${JSON.stringify(answers)}.find(([part]) => (method + ' ' + url).includes(part));
    return { ok: true, status: 200, json: async () => body };
  };`;
  return spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(fake)}`, SCRIPT], { env: { ...process.env, ...ENV }, encoding: 'utf8' });
}

test('run as a command, it reports how many files it copied and removed, and never their names', () => {
  const run = runWith([
    ['api-keys', SECRETS],
    ['list-v2/photos', { objects: [file('kept.jpg')], hasNext: false }],
    ['list-v2/claims', { objects: [file('kept.jpg')], hasNext: false }],
    [`prefix=${RECORD}`, { result: [{ key: RECORD }] }],
    [`GET ${OBJECTS}/${RECORD}`, { 'photos/gone.jpg': '2026-01-01T00:00:00.000Z' }],
    ['prefix=photos/', { result: [copyOf('photos/kept.jpg', 10, '2099-01-01T00:00:00Z'), copyOf('photos/gone.jpg')] }],
    ['prefix=claims/', { result: [copyOf('claims/kept.jpg', 10, '2099-01-01T00:00:00Z')] }],
    ['', {}],
  ]);
  assert.equal(run.stderr, '');
  assert.equal(run.stdout, 'backup-photos: copied 0 and removed 1 in lit-and-found-backups\n');
  assert.equal(run.status, 0);
});

test('run as a command, it warns about each bucket it left alone', () => {
  const run = runWith([
    ['api-keys', SECRETS],
    ['list-v2/', { objects: [], hasNext: false }],
    [`prefix=${RECORD}`, { result: [] }],
    ['prefix=photos/', { result: [copyOf('photos/a.jpg')] }],
    ['prefix=claims/', { result: [copyOf('claims/a.jpg')] }],
    ['', {}],
  ]);
  assert.equal(run.stderr, 'backup-photos: photos listed no files while its copy holds some, so its copy was left as it is\nbackup-photos: claims listed no files while its copy holds some, so its copy was left as it is\n');
  assert.equal(run.stdout, 'backup-photos: copied 0 and removed 0 in lit-and-found-backups\n');
  assert.equal(run.status, 0);
});

test('the backup workflow copies the photos after the database, with only the settings this script needs', () => {
  const workflow = readFileSync(new URL('../.github/workflows/backup.yml', import.meta.url), 'utf8');
  const names = readFileSync(new URL('../app.prod.env', import.meta.url), 'utf8').split('\n').filter(Boolean).map((line) => line.split('=')[0]);
  const step = workflow.match(/^ +run: op run --env-file=app\.prod\.env -- env (.+) node scripts\/backup-photos\.mjs$/m);
  assert.ok(step);
  assert.deepEqual(step[1].split(' -u ').join(' ').replace(/^-u /, '').split(' ').toSorted(), ['OP_SERVICE_ACCOUNT_TOKEN', ...names.filter((name) => !NEEDS.includes(name))].toSorted());
  for (const name of NEEDS) assert.ok(names.includes(name), name);
  assert.ok(workflow.indexOf('scripts/backup-photos.mjs') > workflow.indexOf('scripts/backup.mjs backup.tar.gz'));
});
