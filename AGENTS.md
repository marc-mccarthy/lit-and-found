# Lit & Found

Created: 2026-12-09 · Last updated: 2027-01-01

## Commands

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm test:app                          # Jest unit tests
pnpm test:app src/lib/<file>.test.ts   # one Jest file
pnpm test:node                         # scripts, the Worker and the README feature list
node --test scripts/<file>.test.mjs    # one node test file
pnpm test:db                           # database tests; needs a local PostgreSQL 16 or newer with PostGIS, and GDAL
pnpm test:e2e                          # Playwright; runs in CI
pnpm exec playwright test e2e/<file>.spec.ts  # one Playwright file
pnpm smoke:dev                         # check the live site (or smoke:prod)
pnpm exec expo install <package>       # in place of pnpm add: it picks the version that fits the SDK
pnpx eas-cli@latest <command>          # EAS; there is no global eas
```

## Conventions

- Privacy never weakens: check-in locations are never stored, profiles never show an email, and
  removing a home stays one tap.
- Every table has row level security. A new function is `security definer` with `set search_path`
  and checks `auth.uid()` and `is_moderator()` as the existing ones do.
- A migration is frozen once it reaches DEV: fix forward with a new file.
- The database migrates before the web deploy, and the offline service worker can keep a phone on
  the previous release for a session. So a migration never drops, renames or changes the arguments
  of a function the previous release calls: add the new one first and remove the old one a release
  later.
- Always name the Supabase project (`--remote=<ref>` or an explicit database URL). The local link
  points at DEV; never rely on it for PROD.
- `README.md` has one entry per feature under `## Features`, with its control names, rules and
  expected results. Add or change the entry with the feature.

## Owner decisions (settled; never re-ask)

- Every display shows where it came from: imported from the guide (`displays.source`), demo data
  (`is_demo`), or posted by a user (neither).
- While PROD has no users but the owner, PROD and DEV hold the same guide places and the same demo
  data (owner, 2026-12-31). `is_demo` tells fake from real; `seed-demo.mjs --remove` takes the fake off.
- Partnering with GiveMeTheMike waits until DEV and PROD work well on all three platforms; the
  owner then sends `docs/givemethemike-partner-message.md`.
- Platforms: web first, then the iPhone and Android store apps. Build every feature for all three.
- DEV and PROD pipelines stay professional and as simple as possible while robust.

## Gotchas

- A season runs July 1 to June 30. SQL, and the data of a database test, use `season_year()`, never
  the calendar year: tests that used the year broke on 1 January.
- Load guide places and demo data with the code of the newest branch: an older `load-places.mjs`
  takes newer places off the map. To keep PROD and DEV the same, run `seed-demo.mjs` on both within
  one clock hour (README "Guide places" and "Demo data").
- Expo changes its APIs in every SDK release. Before writing code that touches an Expo, EAS or
  React Native API, read the major version of `expo` in `package.json` and the matching docs at
  `https://docs.expo.dev/versions/v<major>.0.0/`. `https://docs.expo.dev/llms.txt` indexes the rest.
- `ios/` and `android/` are generated and git-ignored. Never edit them by hand: set native
  behaviour in `app.json`, `app.config.ts` and config plugins.
- Expo Go holds only its bundled native modules. After adding a library with native code, the app
  needs a development build: `pnpm exec expo run:ios` or `run:android`, or an EAS build with the
  `development` profile.
- `pnpm typecheck` needs the git-ignored `expo-env.d.ts`, which `expo start` writes. CI writes it
  by hand.
- Each migration file runs in its own session on Supabase, so one that names a PostGIS type starts
  with `set search_path = public, extensions;`.
- `displays`, `photos` and `comments` grant select column by column (`0030_hide_posters.sql`), so
  the poster's id never reaches the API: a new column there needs its own `grant select`, and a
  function that reads `owner_id`, `created_by` or `user_id` runs as `security definer`.
- `pnpm test:node` fails when a screen, database call, scheduled job, Worker path or control name
  in the code is not in the README feature list, and `e2e/a11y.spec.ts` fails when a page draws a
  control the list does not name.
- `app.dev.env` and `app.prod.env` also hold the database URL and the deploy credentials. A
  `package.json` script that runs anything but `scripts/deploy.mjs` under `op run` drops them with
  `env -u`, as the others do; `scripts/env-files.test.mjs` fails when one does not.
