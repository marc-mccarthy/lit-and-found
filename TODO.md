# TODO

Created: 2026-12-18 · Last updated: 2026-12-28

Everything still open for Lit & Found, checked one by one on 2026-12-18 against the code, DEV, PROD
and the live sites. `## Later` is work an agent can do in the owner's session; items marked "owner's OK first"
write to PROD, change live settings or merge, so the agent asks before that step.
`## Owner checklist` needs the owner's accounts, money or choice. Each item says how it
was checked. Delete an item in the same commit that finishes it.

## Later

- [ ] Review and ship `ci/develop-flow`: 20 commits ahead of `origin/main` and never pushed
  (`git rev-list --count origin/main..ci/develop-flow`), with no code review; one was started on
  2026-12-24 and never reported. The remote has no `develop` branch (`git branch -r`), so a merge
  goes to `main` and deploys PROD. Owner's OK first on creating `develop` or merging to `main`.

### Repo and pipeline

- [ ] Format on commit is the one part of the standard's git hooks this repo lacks: it has no
  formatter of its own. `pnpm exec prettier --check package.json` fails with "Cannot find package
  '@nice-move/prettier-plugin-package-json'", because Prettier comes in only as another package's
  dependency and reads `~/.prettierrc.yml`, which names a plugin this repo does not have. Needs the
  owner's pick: add Prettier with the repo's own config and reformat every file once (a very large
  diff: the code is written with long lines), or leave formatting out. Checked 2026-12-28.
- [ ] Script names not yet the standard's: `test:app`, `test:node` and `test:db` have no `test`
  that runs them, and `build:web`, `build:dev`, `build:prod`, `test:mutate:node` and `eas:env` are
  not standard names (`package.json`). The bare `ios`, `android` and `web` are under "Phone app
  pattern". Checked 2026-12-28.
- [ ] GitHub has no `develop` branch yet (`git ls-remote --heads origin` lists only `main`). At the
  first ship: create `develop` on GitHub from `main` (through the API, since the push hook refuses
  a push to it), open this branch's pull request into it, and after the `gate` check has passed
  once, add the ruleset that requires it. `main` still carries the old one-file `ci.yml`, which
  deploys on a push, so creating `develop` from it starts that old deploy of `main`'s code to DEV:
  expect that run. Needs the owner's "ship".
- [ ] QA sweep slice 18 (`docs/plans/qa-sweep.md`) is still pending. Checked: the plan.
- [ ] After a DEV deploy, check `/d/<a live slug>` through Cloudflare Access has the display's
  `og:title` and `/sitemap.xml` lists displays. Checked: PROD after the PR #18 deploy; DEV not.

### Phone app pattern

The standard is `~/repos/CLAUDE.md` ("Phone apps") and `~/repos/docs/new-mobile-app.md`. Re-read
both before starting: they change. Each item below was checked against the files on 2026-12-24.

- [ ] Two copies, not three. `app.config.ts:6-10` has `development`, `preview` and `production`;
  the ids are now `com.mccorlabs.litandfound`, `.dev` and `.preview` (owner's OK 2026-12-24). Drop
  the `preview` variant and id, and name the variants `dev` and `prod`. Nothing is built yet (Expo
  lists zero builds for `@mccarthy-labs/lit-and-found`), and the owner may still change the prefix
  before the store accounts exist: an id cannot change once an app is in a store.
- [ ] `eas.json` profiles are `development`, `preview`, `production`; the standard names them
  `local`, `dev`, `prod`, reading Expo's `development`, `preview` and `production` environments.
  Fill the `prod` submit profile (`eas.json:26` is `{}`).
- [ ] Settings reach a cloud build only when someone runs `pnpm eas:env` by hand
  (`scripts/eas-env.mjs`, `README.md:596`). Make the copy the first step of `deploy:dev` and
  `deploy:prod`, so a build cannot use a stale value, and rename the script: `eas:env` starts with
  the tool's name.
- [ ] Scripts: bare `ios`, `android` and `web` (`package.json:61-63`) become `local:ios`,
  `local:android` and `local:web`; they must compile and install the development build
  (`expo run:ios`), which no script does today. `deploy:dev` and `deploy:prod` deploy only the
  website; they must also run the phone builds.
- [ ] `eas-cli` runs as `pnpm dlx eas-cli@latest` (`scripts/eas-env.mjs:21`, README, AGENTS.md),
  unpinned. Make it a pinned dev dependency, run only through the deploy scripts.
- [ ] Nothing for the phone apps runs in the pipeline. Add the builds to the `deploy` job in
  `deploy.yml`: `develop` builds dev, `main` builds prod and submits it to TestFlight and the Play
  internal track. `docs/mobile-release.md` phase 10 plans a separate Expo workflow on `main` only;
  the standard keeps the deploy in `deploy.yml`.
- [ ] `EXPO_TOKEN` is planned in a vault named `McCarthy Labs Stores`
  (`docs/mobile-release.md:183,226`), which this repo's CI token cannot read. The standard puts
  `EXPO_TOKEN` in `Lit and Found Prod` and `Lit and Found Dev`, and the raw Apple and Google keys
  in `Secrets`.
- [ ] `AGENTS.md:114` and `docs/mobile-release.md:382` describe over-the-air updates, but
  `expo-updates` is not installed and the standard does not use them yet. Remove the mentions.
- [ ] A bare `pnpm expo run:ios` (`docs/mobile-release.md:340`) builds the production id with no
  backend check, because an unset `APP_VARIANT` is treated as the web build
  (`app.config.ts:13,30`). The `local:ios` and `local:android` scripts fix the command; the docs
  must name them.
- [ ] Before the first upload: set `ios.config.usesNonExemptEncryption` and the privacy manifest
  in the app config. Checked: `app.json` and `app.config.ts` have neither. The photo, camera and
  location permission texts are already set (`app.json:35-36,51`).
- [ ] Rewrite `docs/mobile-release.md` to match the standard once the items above are done; it
  still says Xcode 27.2 (`:74`) where this file says 27.3, and uses `mccarthylabs.com` (`:14`)
  where the apps live under `mccorlabs.com`.

### Website and Worker

- [ ] `app.config.ts:20` (`if (!url) return null`): a set variant with no
  `EXPO_PUBLIC_SUPABASE_URL` passes the project check, and a future PROD custom domain would slip
  past the ref match. Refuse it once EAS env vars exist (whether they are set was not checked).
  Checked: the code.

### Phone apps (confirm on a phone or emulator first)

- [ ] iPhone has never run. Xcode 27.3 is installed at `/Applications/Xcode.app`, so build for the
  simulator and go through every feature as was done on the Android emulator.
- [ ] Native map "Show my location" (`goToMe`, `Map.tsx`) gives no message when location is refused
  or off, and waits on `phonePoint` with no time limit. Checked: the code.
- [ ] Native map has no zoom buttons (the web has + and −). Checked: the code.
- [ ] Native heat map button reports `accessibilityState.selected` where the web reports pressed.
  Checked: the code.
- [ ] A fitted route can put numbered stops under the search box and chips: `routeFitPadding` top
  is 136, which may be short on phones with no status-bar inset. Unsure; seen once on Android.
- [ ] Light hunt content scrolls under the status bar. Not checked: needs a phone.
- [ ] The add form closes on the phone's Back button without asking, losing what was typed.
  Checked: no `usePreventRemove`, `beforeRemove` or `BackHandler` in the add screen.
- [ ] iPhone: `Share.share({ title, message: url, url })` (`src/lib/display.ts:58`) may show the
  link twice in some share targets. Checked: the code; the effect needs an iPhone.
- [ ] A DEV app shares PROD-site links, so a DEV-only display opens as not found (`siteOrigin`
  returns `SITE` for every variant). DEV's site is behind Access, so per-variant links help only
  the owner. Checked: the code.

### Alerts

- [ ] Push receipts are not read (only tickets), so removed phones are forgotten late, and a ticket
  Expo refuses inside a 200 answer is not sent again. Checked: `send_pushes`.
- [ ] After an offline sign-out or an expired session the phone keeps the old account's alerts
  (`signOut`, `src/lib/push.ts`, swallows the failed unregister). Checked: the code.
- [ ] The refused card stays after allowing alerts in Settings until the switch is tapped again; a
  first "Don't allow" shows the settings card at once; a tap on an alert for the open page stacks
  a second copy. Not checked: needs a device.
- [ ] `Alerts.tsx` has no unit tests, and `app.json` sets no Android notification icon for
  `expo-notifications`. Checked: no test file; no `icon` in the plugin entry.

### Database and data

- [ ] Switch the Backup workflow back on once this branch is on `main`. It is `disabled_manually`
  on GitHub, and the copy on `main` today still uploads the dump as a workflow artifact in a public
  repo, so it must not run before then. The new one is proven from this Mac: two real backups are
  in the R2 bucket `lit-and-found-backups`, and one was restored into an empty local Supabase and
  matched PROD (README "Restore a backup"). Checked 2026-12-29: `gh workflow list --all`.
- [ ] The copy of the `claims` bucket is never cleaned up: an empty source listing deletes nothing
  (`scripts/backup-photos.mjs:31`), and `claims` is normally empty because a claim photo is deleted
  after review (`src/app/admin.tsx:108`). Proposed: a failed listing deletes nothing, an empty
  successful one runs the 30-day clocks. Needs the owner's OK: it changes a rule he approved.
- [ ] Drop the old no-argument `delete_my_account()` in a new migration (the apps have never
  shipped, and the web release before `0033` is long gone). Checked: it still exists on DEV and
  PROD.
- [ ] Supabase Redirect URLs lack the app schemes: add `litandfound://**` on PROD, and
  `litandfound-dev://**` and `litandfound-preview://**` on DEV (README step 3). Without them a
  sign-in link opens the website, not the app. Owner's OK first. Checked: PROD lists only
  `https://lit-and-found.mccorlabs.com/**`; DEV lists `http://localhost:8081/**` and
  `https://dev.lit-and-found.mccorlabs.com/**`.
- [ ] `address_points` and `street_segments` are empty on DEV and PROD: run
  `bash scripts/load-addresses.sh <database URL>` (about 1.1 million rows, needs GDAL) and
  `bash scripts/load-streets.sh <database URL>`. Public data, fine on PROD; owner's OK first for
  PROD. Checked: `count(*)` is 0 on both.
- [ ] Reseed DEV demo data (`scripts/seed-demo.mjs`) to get demo tours. It sets recent lit times in
  bulk, which alerts every registered follower once; unschedule `send-pushes` while seeding.
  Checked: DEV has 0 tours. PROD has 0 demo rows, as it must. DEV "My house" posts made between
  `0024` and `0029` still name their poster (DEV demo data only).
- [ ] Rerun `scripts/load-places.mjs` on DEV and PROD (README "Places") so the guide account is
  named Lit & Found and guide places get nightly times. Owner's OK first for PROD. Not rechecked.
- [ ] Both projects run Postgres 17.12, but `scripts/scale-check.sh` was timed on 18: rerun it on a
  local Postgres 17 and add any index it needs. Checked: `select version()` on both.
## Owner checklist

### Accounts and paid services (before inviting the public)

- [ ] Place search goes through the Worker (`worker/places.mjs`), which holds the Geoapify key and
  allows each visitor address 30 requests a minute. Two things are left:
  - After the first DEV deploy of this, check the search from the app run on this Mac
    (`pnpm deploy:local`, `http://localhost:8081`) and from a phone app. The path is already open:
    the Access application `Lit & Found Dev place search` lets anyone reach
    `dev.lit-and-found.mccorlabs.com/api/places/*`, and the rest of DEV still asks for sign-in.
    Checked 2026-12-28 with `curl`: that path answers 404 from the Worker now deployed there, which
    has no such route yet, and `/` and `/api/other` redirect to the sign-in page.
  - Once the Apple and Google developer accounts exist, make the two routes accept only the real
    apps: `@expo/app-integrity` (Apple App Attest and Google Play Integrity), checked in the
    Worker. Not before: it needs both accounts, does not run on a simulator or emulator, and is
    in alpha (Expo docs, read 2026-12-28). Until then a script can still call the routes, and only
    the per-visitor limit holds it back.
- [ ] Routes: the public OSRM server is for "reasonable, non-commercial use", at most 1 request a
  second (OSRM wiki, Demo server). Run OSRM on Minnesota data or use a paid router, and set
  `EXPO_PUBLIC_ROUTER_URL`; a foot profile there can replace the straight-line walk estimate.
- [ ] Weather: Open-Meteo's free API is non-commercial only (open-meteo.com/en/terms), and it
  counts a business website as commercial even with no revenue. Take its paid plan (the Standard
  plan's commercial endpoint is `customer-api.open-meteo.com`) or point `EXPO_PUBLIC_WEATHER_URL`
  elsewhere.
- [ ] Email: connect Resend, Postmark or SES under Authentication > Emails > SMTP on both projects.
  Checked: no SMTP host on either, and the built-in sender's limit is 2 an hour.
- [ ] Analytics and errors: make PostHog and Sentry projects; add `POSTHOG_KEY`, `SENTRY_DSN` and
  `ENVIRONMENT` to both 1Password items with their `EXPO_PUBLIC_*` lines in `app.dev.env` and
  `app.prod.env`; turn on "Discard client IP data" in PostHog and "Prevent storing of IP addresses"
  in Sentry; set a PostHog billing cap. Checked: neither is in the env files.
- [ ] For readable web stack traces, upload source maps to Sentry with each build (a Sentry auth
  token in the deploy job). Needs the Sentry project first.
- [ ] Optional: a places provider with opening hours (date night skips a closed treat), a postcard
  service such as Lob for mailed claim codes, paid CDN purging of the map files, and a narrower key
  than `map_files_key` for the map-files bucket (`0036_map_files.sql:69`).
- [ ] Google Search Console: add the site and check which page titles Google keeps; if the app's
  tab titles differ from the Worker's, the two should share one title builder.

### iPhone and Android

- [ ] Apple and Google developer accounts under the LLC, then fill `submit.production` in
  `eas.json` (now `{}`).
- [ ] Alerts: give EAS the Android FCM V1 key (with `google-services.json`) and the iOS APNs key,
  then rebuild. Until then an alerts switch says "Could not change your alerts". Checked: no
  `google-services.json` and no `googleServicesFile` in the config.
- [ ] Phone checks: go through every feature on a real iPhone and Android phone, plus these
  checks the emulator could not do:
  - [ ] In the add form on Android, a long-press drag on the dropped pin moved the map with the pin, not the pin
    (`adb shell input draganddrop`, which may not make the long press MapLibre's draggable view waits for). A tap on the
    map moves the pin. Check dragging the pin on a real phone.
  - [ ] Native location was not seen on the emulator: the headless emulator gave Google's location service no fix
    (`ERR_CURRENT_LOCATION_IS_UNAVAILABLE`, even with `geo fix`), so Near me fell back to the map center as designed.
    Check on a real phone that Near me and Tonight use the phone's location.
  - [ ] At half, a sideways swipe on the display's photo row moves the photos, not the sheet (`Sheet.tsx` drags only on
    mostly vertical moves); check on both phones.
  - [ ] A delete or block message is read only from the comment's card, which the refresh removes at once; check on
    VoiceOver (Part 4 chunk 4) that it is still read, else let the Post row's copy announce instead.
  - [ ] iPhone keyboard: the keyboard covers the app on iOS too (Expo's keyboard guide), and pan is Android only. Check on
    iOS that the add form's lower fields and the comment box stay in view while typing; if not, use
    `react-native-keyboard-controller`'s `KeyboardAwareScrollView` there.
  - [ ] Alerts (chunk 5), once push credentials exist: switch each alert on (the phone's permission question, then the
    switch on), mark a followed display lit from another account and check one alert arrives and its tap opens the
    display, from a closed app and a running one; refuse permission and check the settings card; sign out in airplane
    mode with alerts on and check it finishes within about 5 seconds; check the Android status-bar icon is not a blob.
  - [ ] Sign-in in the apps (PKCE, orchestrator request 1): ask for a link in the app, open the email on the same phone and
    check it signs in on the page you started from; open the same link on another phone and check it signs no one in.
  - [ ] Accessibility: on iPhone the Tonight card reads its line again each time it comes back after a display or the
    planner closes (`useAnnounce` speaks on mount); check with VoiceOver in Part 4 chunk 4.

### Choices

- [ ] Alerts: a cap per person per night (pick the number; today there is none).
- [ ] Alerts: quiet hours. Displays carry no time zone, so a 2 am check-in alerts at 2 am.
- [ ] Alerts on a display's nightly hours, not only on a lit check-in or the owner's switch
  (`last_lit_at` is set only by `check_in` and `set_display_tonight`).
- [ ] Sign out signs out every device (`client.auth.signOut()` in `push.ts:67` is global); switch
  to `scope: 'local'`?
- [ ] The sitemap lists user-posted homes as well as public places; public places only is
  `home_of is null` in `sitemap_entries()`.
- [ ] Idle anonymous accounts (stars and check-ins only) are never cleared; clear them after a
  time, count them for less, or leave them.
- [ ] Tag some guide places "Photo spot" at import? None are today (0 of 235 on DEV, 0 of 116 on
  PROD), so date night on PROD favors walk-throughs.
- [ ] Tests: pick a Jest `coverageThreshold` for `src/lib` (none in `package.json`; today 99.94% of
  statements, 97.34% of branches, 100% of lines).

### Art and tools (not rechecked)

- [ ] Antigravity's image backend failed with HTTP 500 on every try. When it works: the app icon,
  pin and cluster sprites, empty-state and onboarding pictures, share images, one picture per light
  hunt item, and real night photos for the DEV demo pool.
- [ ] mj-baton's default agy model `gemini-3.8-flash-high` is no longer offered, and Gemini 4
  Hydrogen runs stopped at 330 s; update baton's model and timeout.

### Each season

- [ ] Rerun `scripts/build-map-style.mjs` and commit the style; it pins OpenFreeMap's sprite
  `sprites/ofm_f384`, which may be retired.
- [ ] If a season nears 20,000 displays in one project, lower the map files' cap or split them by
  region.

## Checked and dropped

- Cover OpenAI in the privacy policy: `/about` already says listings, photos and comments are
  checked by the OpenAI moderation service.
- Let a redeploy of an earlier commit (`deploy.yml`, "Run workflow" with a commit) reach commits
  from before the env files were folded into `app.*.env` (`e3f073f`; those commits kept the deploy
  token in `deploy.env`): the owner ruled that a redeploy follows the standard deploy pattern and
  reads only `app.<target>.env`, so no exception is added.
- "This Mac has no Xcode": Xcode 27.3 is installed (the iPhone run itself is under `## Later`).
- Check the cron jobs exist (and turn on `pg_cron` by hand if a migration could not): all seven
  are scheduled on DEV and PROD.
- Restart the build loop: the loop finished (`ALL PARTS COMPLETE`) and is removed; its log,
  `docs/plans/app-build.md`, is in git history.
- Delete a test account on DEV once: done in QA sweep slice 6.
- `https://lit-and-found.undefined` share links (`src/lib/outside.ts`): no reachable case. Web
  shares use the page's own origin (`src/lib/display.ts:53`) and never send `APP_AGENT`; app builds
  refuse to build without `EXPO_PUBLIC_ROOT_DOMAIN` (`app.config.ts:32`); only a bare `expo start` with
  no env file hits it, and that run has no Supabase either.
- Tests for `scripts/build-map-style.mjs`, `scripts/copy-map-worker.js` and the rest of `deploy.mjs`
  (72%) and `eas-env.mjs` (75%): the untested lines only run real commands (`git archive`, `op`,
  `eas`, `wrangler`, a file copy). Their logic is tested (`nightStyle.test.ts`, `deploySteps`,
  `stepEnv`, `plan`, `setArgs`), and the worker copy runs before every web build and e2e run.
