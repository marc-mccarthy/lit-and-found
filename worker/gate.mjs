// DEV asks for one password before it shows anything; PROD has none set, so it never asks. The browser's own
// password box does the asking (HTTP Basic), and any user name is taken.
const ASK = { 'WWW-Authenticate': 'Basic realm="Lit & Found DEV", charset="UTF-8"', 'Cache-Control': 'no-store' };

async function digest(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

// Compared as digests, every byte, so the time taken says nothing about how much of a guess was right.
async function same(a, b) {
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  let different = 0;
  for (let i = 0; i < x.length; i += 1) different |= x[i] ^ y[i];
  return different === 0;
}

/** The password in a Basic `Authorization` header, or null when the header is not one. */
export function givenPassword(header) {
  const [scheme, encoded, more] = (header ?? '').split(' ');
  if (scheme.toLowerCase() !== 'basic' || !encoded || more !== undefined) return null;
  let text;
  try {
    text = atob(encoded);
  } catch {
    // Not base64, so not a password anyone typed.
    return null;
  }
  const colon = text.indexOf(':');
  return colon < 0 ? null : text.slice(colon + 1);
}

/** Null to let the request on, or the answer that makes the browser ask for the password. */
export async function gate(request, env) {
  if (!env.DEV_DOMAIN_PASSWORD) return null;
  const given = givenPassword(request.headers.get('Authorization'));
  if (given !== null && (await same(given, env.DEV_DOMAIN_PASSWORD))) return null;
  return new Response('This is the DEV site. Enter its password.', { status: 401, headers: ASK });
}
