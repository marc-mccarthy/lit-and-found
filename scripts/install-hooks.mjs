import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

// The deploy installs in a copy of the last commit, which is not a git checkout and has no hooks to install.
export const hooksCommand = (isCheckout) => (isCheckout ? ['pnpm', ['exec', 'lefthook', 'install']] : null);

if (import.meta.main) {
  const command = hooksCommand(existsSync('.git'));
  if (command) execFileSync(...command, { stdio: 'inherit' });
}
