import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { refusedBranch } from './pre-push-guard.mjs';

const line = (remote) => `refs/heads/work 1111111 ${remote} 2222222`;

test('refusedBranch names main or develop when a push would write to it', () => {
  assert.equal(refusedBranch(`${line('refs/heads/main')}\n`), 'main');
  assert.equal(refusedBranch(`${line('refs/heads/feat/x')}\n  ${line('refs/heads/develop')}  \n`), 'develop');
  assert.equal(refusedBranch(`refs/heads/main\t1111111\trefs/heads/develop\t2222222\n`), 'develop');
  assert.equal(refusedBranch('refs/heads/work  1111111  refs/heads/main  2222222\n'), 'main');
});

test('refusedBranch lets every other push through', () => {
  for (const stdin of ['', '\n', `${line('refs/heads/feat/main')}\n`, `${line('refs/heads/maintenance')}\n`, `${line('refs/tags/main')}\n`, `refs/heads/main 1111111\n`, `${line('main')}\n`, `${line('xrefs/heads/main')}\n`, `${line('refs/notes/main')}\n`]) {
    assert.equal(refusedBranch(stdin), undefined, JSON.stringify(stdin));
  }
});

test('run as the hook, it stops a push to develop with the reason and lets a feature branch go', () => {
  const script = fileURLToPath(new URL('./pre-push-guard.mjs', import.meta.url));
  const run = (remote) => spawnSync(process.execPath, [script], { input: `${line(remote)}\n`, encoding: 'utf8' });
  const refused = run('refs/heads/develop');
  assert.equal(refused.status, 1);
  assert.equal(refused.stderr, 'pre-push-guard.mjs: refusing a push to develop; open a pull request instead\n');
  const allowed = run('refs/heads/ci/develop-flow');
  assert.equal(allowed.status, 0);
  assert.equal(allowed.stderr, '');
});

test('the push hook runs the guard with the refs git hands it', () => {
  const hooks = readFileSync(new URL('../lefthook.yml', import.meta.url), 'utf8');
  assert.match(hooks, /pre-push:\n  commands:\n    branch:\n      run: node scripts\/pre-push-guard\.mjs\n      use_stdin: true\n/);
});
