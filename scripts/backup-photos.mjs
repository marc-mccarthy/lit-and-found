import { BUCKET, listObjects, objectsUrl, send } from './backup.mjs';

export const SOURCES = ['photos', 'claims'];
export const RECORD = 'missing-files.json';
export const KEEP_MISSING_DAYS = 30;

const DAY = 24 * 60 * 60 * 1000;
const KEYS = 'https://api.supabase.com/v1/projects';
export const NEEDS = ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN', 'EXPO_PUBLIC_SUPABASE_URL', 'SUPABASE_ACCESS_TOKEN', 'SUPABASE_PROJECT_REF'];

const path = (key) => key.split('/').map(encodeURIComponent).join('/');
// This repo's run logs are public, so an error names the bucket and never the file.
const label = (key) => `a file in ${key.split('/')[0]}`;

const isStale = (file, copied) => !copied || copied.size !== file.size || Date.parse(copied.last_modified) < Date.parse(file.updated_at);

export function keysToCopy(source, copy) {
  const copies = new Map(copy.map((object) => [object.key, object]));
  return source.filter((file) => isStale(file, copies.get(file.key))).map((file) => file.key);
}

export function missingSince(source, copy, record, now) {
  const present = new Set(source.map((file) => file.key));
  return Object.fromEntries(copy.filter((object) => !present.has(object.key)).map((object) => [object.key, record[object.key] ?? now.toISOString()]));
}

export function keysToRemove(record, now) {
  return Object.keys(record).filter((key) => now - Date.parse(record[key]) >= KEEP_MISSING_DAYS * DAY);
}

// An empty answer from the source is not proof that every file was deleted, so that bucket's copy and record stay as they are.
export function planBucket(source, copy, record, now) {
  if (!source.length && copy.length) {
    const kept = copy.filter((object) => Object.hasOwn(record, object.key)).map((object) => [object.key, record[object.key]]);
    return { upload: [], remove: [], record: Object.fromEntries(kept), skipped: true };
  }
  const missing = missingSince(source, copy, record, now);
  return { upload: keysToCopy(source, copy), remove: keysToRemove(missing, now), record: missing, skipped: false };
}

async function secretKey(fetch, env) {
  const headers = { Authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}` };
  const keys = await (await send(fetch, 'GET', `${KEYS}/${env.SUPABASE_PROJECT_REF}/api-keys?reveal=true`, headers)).json();
  const key = keys.find((found) => found.type === 'secret' && found.name === 'default')?.api_key;
  if (!key) throw new Error('the Supabase project has no secret key named default');
  return key;
}

async function listSource(fetch, url, apikey, bucket) {
  const files = [];
  let cursor;
  do {
    const body = JSON.stringify({ limit: 1000, cursor });
    const page = await (await send(fetch, 'POST', `${url}/storage/v1/object/list-v2/${bucket}`, { apikey, 'Content-Type': 'application/json' }, body)).json();
    if (page.objects.some((file) => file.name.split('/').some((part) => part === '.' || part === '..'))) throw new Error(`a file in ${bucket} has a path that cannot be copied`);
    files.push(...page.objects.map((file) => ({ key: `${bucket}/${file.name}`, size: file.metadata?.size, updated_at: file.updated_at })));
    cursor = page.hasNext && page.nextCursor;
  } while (cursor);
  return files;
}

async function readRecord(fetch, token, objects, auth) {
  const stored = await listObjects(fetch, token, objects, RECORD);
  return stored.length ? (await send(fetch, 'GET', `${objects}/${RECORD}`, auth)).json() : {};
}

export async function backupPhotos(env, now, fetch = globalThis.fetch) {
  if (NEEDS.some((name) => !env[name])) throw new Error(`backup-photos needs ${NEEDS.join(', ')}`);
  const { CLOUDFLARE_API_TOKEN: token, EXPO_PUBLIC_SUPABASE_URL: url } = env;
  const objects = objectsUrl(env.CLOUDFLARE_ACCOUNT_ID);
  const auth = { Authorization: `Bearer ${token}` };
  const apikey = await secretKey(fetch, env);
  const record = await readRecord(fetch, token, objects, auth);
  const plans = [];
  for (const bucket of SOURCES) {
    const source = await listSource(fetch, url, apikey, bucket);
    plans.push({ bucket, ...planBucket(source, await listObjects(fetch, token, objects, `${bucket}/`), record, now) });
  }
  const copied = plans.flatMap((plan) => plan.upload);
  const removed = plans.flatMap((plan) => plan.remove);
  for (const key of copied) {
    const file = await send(fetch, 'GET', `${url}/storage/v1/object/${path(key)}`, { apikey }, undefined, label(key));
    await send(fetch, 'PUT', `${objects}/${path(key)}`, auth, await file.arrayBuffer(), label(key));
  }
  await send(fetch, 'PUT', `${objects}/${RECORD}`, auth, JSON.stringify(Object.assign({}, ...plans.map((plan) => plan.record))));
  for (const key of removed) await send(fetch, 'DELETE', `${objects}/${path(key)}`, auth, undefined, label(key));
  return { copied, removed, skipped: plans.filter((plan) => plan.skipped).map((plan) => plan.bucket) };
}

if (import.meta.main) {
  const done = await backupPhotos(process.env, new Date());
  for (const bucket of done.skipped) console.warn(`backup-photos: ${bucket} listed no files while its copy holds some, so its copy was left as it is`);
  console.log(`backup-photos: copied ${done.copied.length} and removed ${done.removed.length} in ${BUCKET}`);
}
