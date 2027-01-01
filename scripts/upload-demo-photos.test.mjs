import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DEV_REF, PROD_REF } from './projects.mjs';

const SCRIPT = fileURLToPath(new URL('./upload-demo-photos.sh', import.meta.url));

test('the photo pool goes to DEV and then PROD, every picture and thumbnail', () => {
  const dir = mkdtempSync(join(tmpdir(), 'demo-photos-'));
  try {
    const bin = join(dir, 'bin');
    const src = join(dir, 'src');
    mkdirSync(bin);
    mkdirSync(src);
    for (let i = 1; i <= 48; i++) writeFileSync(join(src, `night-${String(i).padStart(2, '0')}.png`), 'x');
    writeFileSync(join(bin, 'sips'), `#!/usr/bin/env bash
case "$*" in
  "-g pixelWidth "*) echo "pixelWidth: 1600" ;;
  "-g pixelHeight "*) echo "pixelHeight: 1200" ;;
  *) while [ "$1" != --out ]; do shift; done; echo jpeg > "$2" ;;
esac
`, { mode: 0o755 });
    writeFileSync(join(bin, 'supabase'), `#!/usr/bin/env bash
from=
for a in "$@"; do [ -d "$a" ] && from=$a; done
echo "$(ls "$from" | wc -l | tr -d ' ') files: $*" | sed "s|$from|<out>|" >> "${dir}/calls"
`, { mode: 0o755 });
    const out = execFileSync('bash', [SCRIPT, src], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
    const call = (ref) => `96 files: storage cp --experimental --recursive --jobs 8 --content-type image/jpeg --cache-control max-age=31536000 --yes <out> ss:///photos/demo --remote=${ref}\n`;
    assert.equal(readFileSync(join(dir, 'calls'), 'utf8'), call(DEV_REF) + call(PROD_REF));
    assert.equal(out, [DEV_REF, PROD_REF].map((ref) => `Uploaded 48 demo photos and thumbnails to photos/demo on ${ref}.\n`).join(''));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
