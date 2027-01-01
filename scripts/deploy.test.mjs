import assert from 'node:assert/strict';
import { test } from 'node:test';

import { deploySteps, runSteps, stepEnv, workerSecrets } from './deploy.mjs';

const PUBLIC = { EXPO_PUBLIC_SUPABASE_URL: 'https://db.example', EXPO_PUBLIC_SUPABASE_KEY: 'pk', EXPO_PUBLIC_ROOT_DOMAIN: 'example.org', WORKER_NAME: 'lights' };
const VARS = ['--var', 'SUPABASE_URL:https://db.example', '--var', 'SUPABASE_KEY:pk'];

test('deploySteps builds, checks and deploys PROD to the Worker the env file names, with its public settings', () => {
  assert.deepEqual(deploySteps('prod', PUBLIC), [
    ['pnpm', ['install', '--frozen-lockfile', '--prefer-offline']],
    ['pnpm', ['build:web', '--clear']],
    ['node', ['scripts/check-bundle.mjs', 'dist']],
    ['pnpm', ['exec', 'wrangler', 'deploy', '--name', 'lights', ...VARS, '--var', 'SITE_ORIGIN:https://lit-and-found.example.org', '--secrets-file', 'worker-secrets.json']],
  ]);
});

test('deploySteps deploys DEV to its own Worker, which also answers the app run on this Mac', () => {
  assert.deepEqual(deploySteps('dev', { ...PUBLIC, WORKER_NAME: 'lights-dev' }, 'kept.json').at(-1), [
    'pnpm',
    ['exec', 'wrangler', 'deploy', '--name', 'lights-dev', ...VARS, '--var', 'SITE_ORIGIN:https://dev.lit-and-found.example.org', '--var', 'DEV_ORIGIN:http://localhost:8081', '--secrets-file', 'kept.json'],
  ]);
});

test('workerSecrets hands the Worker the place search key and refuses to deploy without it', () => {
  assert.deepEqual(workerSecrets('prod', { GEOAPIFY_KEY: 'k1', CLOUDFLARE_API_TOKEN: 'cf' }), { GEOAPIFY_KEY: 'k1' });
  assert.throws(() => workerSecrets('prod', {}), { message: 'deploy needs GEOAPIFY_KEY' });
  assert.throws(() => workerSecrets('prod', { GEOAPIFY_KEY: '' }), { message: 'deploy needs GEOAPIFY_KEY' });
});

test('workerSecrets hands only DEV the password its pages ask for, and refuses a DEV deploy without it', () => {
  const env = { GEOAPIFY_KEY: 'k1', DEV_DOMAIN_PASSWORD: 'open sesame' };
  assert.deepEqual(workerSecrets('dev', env), { GEOAPIFY_KEY: 'k1', DEV_DOMAIN_PASSWORD: 'open sesame' });
  assert.deepEqual(workerSecrets('prod', env), { GEOAPIFY_KEY: 'k1' });
  assert.throws(() => workerSecrets('dev', { GEOAPIFY_KEY: 'k1' }), { message: 'deploy needs DEV_DOMAIN_PASSWORD' });
  assert.throws(() => workerSecrets('dev', {}), { message: 'deploy needs GEOAPIFY_KEY and DEV_DOMAIN_PASSWORD' });
});

test('deploySteps refuses to deploy without the public database settings', () => {
  assert.throws(() => deploySteps('prod', { EXPO_PUBLIC_SUPABASE_URL: 'u' }), /EXPO_PUBLIC_SUPABASE_KEY/);
});

test('deploySteps refuses to deploy without the root domain the site lives on', () => {
  const { EXPO_PUBLIC_ROOT_DOMAIN: _, ...rest } = PUBLIC;
  assert.throws(() => deploySteps('prod', rest), /EXPO_PUBLIC_ROOT_DOMAIN/);
});

test('deploySteps names every public setting that is missing', () => {
  assert.throws(() => deploySteps('prod', {}), { message: 'deploy needs EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_KEY and EXPO_PUBLIC_ROOT_DOMAIN' });
});

test('runSteps runs each step in the copy and writes the secrets file only for the deploy, readable by the owner alone', () => {
  const done = [];
  const run = (command, args, options) => done.push({ command, args, options });
  const write = (path, text, options) => done.push({ path, text, options });
  const env = { PATH: '/bin', GEOAPIFY_KEY: 'geo', CLOUDFLARE_API_TOKEN: 'cf' };
  runSteps([['pnpm', ['install']], ['pnpm', ['build']], ['pnpm', ['deploy']]], '/copy', { GEOAPIFY_KEY: 'geo' }, env, run, write);
  assert.deepEqual(done, [
    { command: 'pnpm', args: ['install'], options: { cwd: '/copy', stdio: 'inherit', env: { PATH: '/bin' } } },
    { command: 'pnpm', args: ['build'], options: { cwd: '/copy', stdio: 'inherit', env: { PATH: '/bin' } } },
    { path: '/copy/worker-secrets.json', text: '{"GEOAPIFY_KEY":"geo"}', options: { mode: 0o600 } },
    { command: 'pnpm', args: ['deploy'], options: { cwd: '/copy', stdio: 'inherit', env: { PATH: '/bin', CLOUDFLARE_API_TOKEN: 'cf' } } },
  ]);
});

test('deploySteps refuses to deploy without the Worker\'s name', () => {
  const { WORKER_NAME: _, ...rest } = PUBLIC;
  assert.throws(() => deploySteps('prod', rest), { message: 'deploy needs WORKER_NAME' });
});

test('deploySteps refuses any other target', () => {
  assert.throws(() => deploySteps('staging', PUBLIC), /dev or prod/);
});

test('stepEnv keeps every secret away from install, build and check, and gives wrangler only Cloudflare', () => {
  const env = {
    PATH: '/bin',
    EXPO_PUBLIC_SUPABASE_URL: 'u',
    OP_SERVICE_ACCOUNT_TOKEN: 'op',
    CLOUDFLARE_API_TOKEN: 'cf',
    CLOUDFLARE_ACCOUNT_ID: 'acct',
    SUPABASE_ACCESS_TOKEN: 'sb',
    SUPABASE_DB_URL: 'db',
    GEOAPIFY_KEY: 'geo',
    DEV_DOMAIN_PASSWORD: 'pw',
  };
  assert.deepEqual(stepEnv(env, false), { PATH: '/bin', EXPO_PUBLIC_SUPABASE_URL: 'u' });
  assert.deepEqual(stepEnv(env, true), { PATH: '/bin', EXPO_PUBLIC_SUPABASE_URL: 'u', CLOUDFLARE_API_TOKEN: 'cf', CLOUDFLARE_ACCOUNT_ID: 'acct' });
});
