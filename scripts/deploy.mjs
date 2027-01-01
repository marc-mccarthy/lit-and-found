import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { siteHost } from './projects.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOCAL_APP = 'http://localhost:8081';
const SECRETS_FILE = 'worker-secrets.json';

// The Worker reads display, city and tour rows for page heads with the app's own public settings, and files every page,
// the sitemap and robots.txt under the site's own host on the root domain.
function workerVars(target, env) {
  const vars = { SUPABASE_URL: env.EXPO_PUBLIC_SUPABASE_URL, SUPABASE_KEY: env.EXPO_PUBLIC_SUPABASE_KEY, ROOT_DOMAIN: env.EXPO_PUBLIC_ROOT_DOMAIN };
  const missing = Object.entries(vars).filter(([, value]) => !value).map(([key]) => key);
  if (missing.length) throw new Error(`deploy needs EXPO_PUBLIC_${missing.join(' and EXPO_PUBLIC_')}`);
  if (!env.WORKER_NAME) throw new Error('deploy needs WORKER_NAME');
  const { ROOT_DOMAIN: root, ...db } = vars;
  // DEV also answers the app run on this Mac, which has no Worker of its own.
  const local = target === 'dev' ? ['--var', `DEV_ORIGIN:${LOCAL_APP}`] : [];
  return [...Object.entries(db).flatMap(([key, value]) => ['--var', `${key}:${value}`]), '--var', `SITE_ORIGIN:https://${siteHost(target, root)}`, ...local];
}

/**
 * What the Worker keeps secret: the place search key, which the site and the apps never carry, and on DEV alone the
 * password its pages ask for (worker/gate.mjs). PROD is never handed one, so it never asks.
 */
export function workerSecrets(target, env = process.env) {
  const names = target === 'dev' ? ['GEOAPIFY_KEY', 'DEV_DOMAIN_PASSWORD'] : ['GEOAPIFY_KEY'];
  const absent = names.filter((name) => !env[name]);
  if (absent.length) throw new Error(`deploy needs ${absent.join(' and ')}`);
  return Object.fromEntries(names.map((name) => [name, env[name]]));
}

export function deploySteps(target, env = process.env, secretsFile = SECRETS_FILE) {
  if (target !== 'dev' && target !== 'prod') throw new Error(`target must be dev or prod, not ${target}`);
  return [
    ['pnpm', ['install', '--frozen-lockfile', '--prefer-offline']],
    ['pnpm', ['build:web', '--clear']],
    ['node', ['scripts/check-bundle.mjs', 'dist']],
    ['pnpm', ['exec', 'wrangler', 'deploy', '--name', env.WORKER_NAME, ...workerVars(target, env), '--secrets-file', secretsFile]],
  ];
}

const SECRETS = ['OP_SERVICE_ACCOUNT_TOKEN', 'SUPABASE_ACCESS_TOKEN', 'SUPABASE_DB_URL', 'GEOAPIFY_KEY', 'DEV_DOMAIN_PASSWORD'];
const CLOUDFLARE = ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'];

// Install scripts and the build run third-party code, so only wrangler gets the Cloudflare token.
export function stepEnv(env, isDeploy) {
  const drop = isDeploy ? SECRETS : [...SECRETS, ...CLOUDFLARE];
  return Object.fromEntries(Object.entries(env).filter(([key]) => !drop.includes(key)));
}

/** Runs the steps in the copy; the secrets file exists only for the last one, after the install and the build have run. */
export function runSteps(steps, dir, secrets, env, run = execFileSync, write = writeFileSync) {
  steps.forEach(([command, args], i) => {
    const isDeploy = i === steps.length - 1;
    if (isDeploy) write(join(dir, SECRETS_FILE), JSON.stringify(secrets), { mode: 0o600 });
    run(command, args, { cwd: dir, stdio: 'inherit', env: stepEnv(env, isDeploy) });
  });
}

// Other sessions edit the working tree, so a deploy builds only what is committed.
function cleanCopy() {
  const dir = mkdtempSync(join(tmpdir(), 'glowsota-deploy-'));
  execFileSync('sh', ['-c', `git -C "${ROOT}" archive HEAD | tar -x -C "${dir}"`], { stdio: 'inherit' });
  return dir;
}

if (import.meta.main) {
  const steps = deploySteps(process.argv[2]);
  const secrets = workerSecrets(process.argv[2]);
  const dir = cleanCopy();
  try {
    console.log(`deploy: ${process.argv[2]} from ${execFileSync('git', ['-C', ROOT, 'rev-parse', '--short', 'HEAD']).toString().trim()}`);
    runSteps(steps, dir, secrets, process.env);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
