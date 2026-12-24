import { readFileSync } from 'node:fs';

export const BUCKET = 'lit-and-found-backups';
export const KEEP = { 'nightly-': 3, 'weekly-': 1 };

const API = 'https://api.cloudflare.com/client/v4/accounts';
const SUNDAY = 0;

// The time follows the kind, so sorting the names of one kind sorts them by age; the run id settles a tie.
export function backupKeys(now, runId) {
  const name = `${now.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z-${runId}.tar.gz`;
  return now.getUTCDay() === SUNDAY ? [`nightly-${name}`, `weekly-${name}`] : [`nightly-${name}`];
}

export function keysToDelete(keys) {
  return Object.entries(KEEP).flatMap(([kind, keep]) => keys.filter((key) => key.startsWith(kind)).toSorted().slice(0, -keep));
}

export const objectsUrl = (account) => `${API}/${account}/r2/buckets/${BUCKET}/objects`;

export async function send(fetch, method, url, headers, body, name = url) {
  const response = await fetch(url, { method, headers, body });
  if (!response.ok) throw new Error(`${method} ${name} returned ${response.status}`);
  return response;
}

const call = async (fetch, token, method, url, body, name) => (await send(fetch, method, url, { Authorization: `Bearer ${token}` }, body, name)).json();

export async function listObjects(fetch, token, objects, prefix) {
  const found = [];
  let cursor;
  do {
    const address = `${objects}?per_page=1000&prefix=${prefix}`;
    // A cursor can hold a file path, and this repo's logs are public.
    const page = await call(fetch, token, 'GET', `${address}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, undefined, address);
    found.push(...page.result);
    cursor = page.result_info?.is_truncated && page.result_info.cursor;
  } while (cursor);
  return found;
}

export async function storeBackup(bytes, added, env, fetch = globalThis.fetch) {
  const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } = env;
  if (!account || !token) throw new Error('backup needs CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN');
  const objects = objectsUrl(account);
  for (const key of added) await call(fetch, token, 'PUT', `${objects}/${key}`, bytes);
  const keys = [];
  // The bucket also holds the photo copies, so each kind is listed by its own prefix.
  for (const kind of Object.keys(KEEP)) keys.push(...(await listObjects(fetch, token, objects, kind)).map((object) => object.key));
  const old = keysToDelete(keys);
  const lost = added.filter((key) => !keys.includes(key) || old.includes(key));
  if (lost.length) throw new Error(`${lost.join(' and ')} would not be kept; nothing was deleted`);
  for (const key of old) await call(fetch, token, 'DELETE', `${objects}/${key}`);
  return old;
}

if (import.meta.main) {
  const added = backupKeys(new Date(), process.env.GITHUB_RUN_ID);
  const old = await storeBackup(readFileSync(process.argv[2]), added, process.env);
  console.log(`backup: stored ${added.join(' and ')} in ${BUCKET} and deleted ${old.length} older`);
}
