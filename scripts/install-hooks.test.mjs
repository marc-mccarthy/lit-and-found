import assert from 'node:assert/strict';
import { test } from 'node:test';

import { hooksCommand } from './install-hooks.mjs';

test('hooks are installed in a git checkout and skipped in the deploy\'s copy of the last commit', () => {
  assert.deepEqual(hooksCommand(true), ['pnpm', ['exec', 'lefthook', 'install']]);
  assert.equal(hooksCommand(false), null);
});
