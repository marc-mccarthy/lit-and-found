import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { findPull, gateVerdict, guard } from './deploy-guard.mjs';

const SHA = 'aaaaaaa1111111111111111111111111111111aa';
const HEAD = 'bbbbbbb2222222222222222222222222222222bb';
const REPO = 'owner/lights';
const pull = (more = {}) => ({
  number: 7, merged_at: '2026-12-29T10:00:00Z', merge_commit_sha: SHA,
  base: { ref: 'develop', repo: { full_name: REPO } }, head: { ref: 'feat/x', sha: HEAD, repo: { full_name: REPO } }, ...more,
});
const toMain = (head = {}) => pull({ base: { ref: 'main', repo: { full_name: REPO } }, head: { ref: 'develop', sha: HEAD, repo: { full_name: REPO }, ...head } });
const run = (more = {}) => ({ name: 'gate', status: 'completed', conclusion: 'success', started_at: '2026-12-29T09:00:00Z', ...more });
const ENV = { GITHUB_REPOSITORY: REPO, GITHUB_SHA: SHA, GITHUB_REF_NAME: 'develop', GITHUB_TOKEN: 'tok' };

test('findPull takes the merged pull request into this branch whose merge commit this is', () => {
  const merged = pull();
  assert.deepEqual(findPull({ sha: SHA, branch: 'develop', pulls: [pull({ merge_commit_sha: 'other' }), merged] }), { ok: true, pull: merged });
});

test('findPull refuses a commit that no merged pull request into this branch made', () => {
  const reason = 'aaaaaaa is not the merge commit of a pull request into develop';
  for (const pulls of [[], [pull({ merged_at: null })], [pull({ merge_commit_sha: HEAD })], [toMain()]]) {
    assert.deepEqual(findPull({ sha: SHA, branch: 'develop', pulls }), { ok: false, reason });
  }
});

test('findPull lets only this repo\'s develop into main', () => {
  const fromDevelop = toMain();
  assert.deepEqual(findPull({ sha: SHA, branch: 'main', pulls: [fromDevelop] }), { ok: true, pull: fromDevelop });
  assert.deepEqual(findPull({ sha: SHA, branch: 'main', pulls: [toMain({ ref: 'feat/x' })] }), { ok: false, reason: "pull request #7 into main comes from feat/x, not from this repo's develop" });
  for (const repo of [{ full_name: 'fork/lights' }, null]) {
    assert.deepEqual(findPull({ sha: SHA, branch: 'main', pulls: [toMain({ repo })] }), { ok: false, reason: "pull request #7 into main comes from develop, not from this repo's develop" });
  }
  const fromFork = pull({ head: { ref: 'feat/x', sha: HEAD, repo: { full_name: 'fork/lights' } } });
  assert.equal(findPull({ sha: SHA, branch: 'develop', pulls: [fromFork] }).ok, true);
});

test('gateVerdict passes only when the newest gate run finished with success', () => {
  assert.deepEqual(gateVerdict([run()], HEAD), { ok: true });
  assert.deepEqual(gateVerdict([run({ conclusion: 'failure', started_at: '2026-12-29T08:00:00Z' }), run()], HEAD), { ok: true });
  assert.deepEqual(gateVerdict([run(), run({ conclusion: 'failure', started_at: '2026-12-29T09:30:00Z' })], HEAD), { ok: false, reason: 'the gate check on bbbbbbb is failure, not success' });
  assert.deepEqual(gateVerdict([run({ status: 'in_progress', conclusion: null })], HEAD), { ok: false, reason: 'the gate check on bbbbbbb is in_progress, not success' });
  assert.deepEqual(gateVerdict([run({ status: 'queued' })], HEAD), { ok: false, reason: 'the gate check on bbbbbbb is success, not success' });
});

test('gateVerdict refuses when no gate check ran, whatever else did', () => {
  for (const runs of [[], [run({ name: 'test' })]]) assert.deepEqual(gateVerdict(runs, HEAD), { ok: false, reason: 'no gate check ran on bbbbbbb' });
});

/** GitHub, answering by path and recording each request. */
function github(answers) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, headers: init.headers });
    const path = Object.keys(answers).find((key) => url.includes(key));
    const answer = answers[path];
    return typeof answer === 'number' ? { ok: false, status: answer } : { ok: true, status: 200, json: async () => answer };
  };
  return { calls, fetch };
}

test('guard asks GitHub for the pull request of the commit, then for the gate check on its head', async () => {
  const { calls, fetch } = github({ '/pulls': [pull()], '/check-runs': { check_runs: [run()] } });
  assert.deepEqual(await guard({ env: ENV, fetch }), { ok: true, message: 'pull request #7 into develop, gate passed on bbbbbbb' });
  const headers = { authorization: 'Bearer tok', accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' };
  assert.deepEqual(calls, [
    { url: `https://api.github.com/repos/${REPO}/commits/${SHA}/pulls?per_page=100`, headers },
    { url: `https://api.github.com/repos/${REPO}/commits/${HEAD}/check-runs?check_name=gate&per_page=100`, headers },
  ]);
});

test('guard uses the API address the runner names', async () => {
  const { calls, fetch } = github({ '/pulls': [pull()], '/check-runs': { check_runs: [run()] } });
  await guard({ env: { ...ENV, GITHUB_API_URL: 'https://ghe.example/api/v3' }, fetch });
  assert.equal(calls[0].url, `https://ghe.example/api/v3/repos/${REPO}/commits/${SHA}/pulls?per_page=100`);
});

test('guard refuses a direct push before it asks about any check, and a pull request whose gate did not pass', async () => {
  const direct = github({ '/pulls': [] });
  assert.deepEqual(await guard({ env: ENV, fetch: direct.fetch }), { ok: false, reason: 'aaaaaaa is not the merge commit of a pull request into develop' });
  assert.equal(direct.calls.length, 1);
  const failed = github({ '/pulls': [pull()], '/check-runs': { check_runs: [run({ conclusion: 'failure' })] } });
  assert.deepEqual(await guard({ env: ENV, fetch: failed.fetch }), { ok: false, reason: 'the gate check on bbbbbbb is failure, not success' });
});

test('guard names every setting that is missing and calls nothing', async () => {
  const { calls, fetch } = github({});
  assert.deepEqual(await guard({ env: {}, fetch }), { ok: false, reason: 'not set: GITHUB_REPOSITORY, GITHUB_SHA, GITHUB_REF_NAME, GITHUB_TOKEN' });
  assert.deepEqual(await guard({ env: { ...ENV, GITHUB_TOKEN: '' }, fetch }), { ok: false, reason: 'not set: GITHUB_TOKEN' });
  assert.deepEqual(calls, []);
});

test('guard fails loudly when GitHub does not answer', async () => {
  await assert.rejects(guard({ env: ENV, fetch: github({ '/pulls': 403 }).fetch }), new Error(`GET commits/${SHA}/pulls?per_page=100 answered 403`));
});

test('run as a command, it stops the deploy with the reason, and says which pull request it passed', () => {
  const script = fileURLToPath(new URL('./deploy-guard.mjs', import.meta.url));
  const cli = (pulls) => {
    const fake = `globalThis.fetch = async (url) => ({ ok: true, status: 200, json: async () => (url.includes('/pulls') ? ${JSON.stringify(pulls)} : ${JSON.stringify({ check_runs: [run()] })}) });`;
    return spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(fake)}`, script], { env: { ...process.env, ...ENV, GITHUB_API_URL: '' }, encoding: 'utf8' });
  };
  const refused = cli([]);
  assert.equal(refused.status, 1);
  assert.equal(refused.stderr, '::error::deploy-guard.mjs: refusing to deploy: aaaaaaa is not the merge commit of a pull request into develop\n');
  const passed = cli([pull()]);
  assert.equal(passed.status, 0);
  assert.equal(passed.stderr, 'deploy-guard.mjs: pull request #7 into develop, gate passed on bbbbbbb\n');
});

test('the deploy waits for the guard, which may read pull requests and checks and nothing more', () => {
  const workflow = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');
  assert.match(workflow, /\n  deploy:\n    name: Deploy\n    needs: guard\n/);
  assert.match(workflow, /\n    permissions:\n      contents: read\n      pull-requests: read\n      checks: read\n/);
  assert.match(workflow, /GITHUB_TOKEN: \$\{\{ github\.token \}\}\n        run: node scripts\/deploy-guard\.mjs\n/);
});
