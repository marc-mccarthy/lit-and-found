import { BUCKET, listObjects, objectsUrl } from './backup.mjs';

// R2 stores 10 GB free. A night adds at most a database dump or two and Supabase's 1 GB of files, so stopping
// at 8 GB keeps the bucket under the free amount.
export const MAX_BUCKET_BYTES = 8 * 1024 ** 3;

export async function bucketBytes(env, fetch = globalThis.fetch) {
  const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } = env;
  if (!account || !token) throw new Error('backup-room needs CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN');
  return (await listObjects(fetch, token, objectsUrl(account), '')).reduce((sum, object) => sum + object.size, 0);
}

/** Why nothing more may be uploaded, or null while there is room. */
export function roomProblem(held, limit = MAX_BUCKET_BYTES) {
  return held > limit ? `${BUCKET} holds ${held} bytes, over the ${limit} allowed; nothing was uploaded` : null;
}

if (import.meta.main) {
  const held = await bucketBytes(process.env);
  const problem = roomProblem(held);
  if (problem) throw new Error(problem);
  console.log(`backup-room: ${BUCKET} holds ${held} of the ${MAX_BUCKET_BYTES} bytes allowed`);
}
