# Research and decisions

Created: 2027-01-01 · Last updated: 2027-01-01

Why Lit & Found is built the way it is, and the research behind it. What the app does is in
[README.md](../README.md), how it looks is in [design.md](design.md), and ideas not built are in
[feature-ideas.md](feature-ideas.md). Prices, limits and rules from other companies were read on
2026-12-09 unless a line says otherwise: check them again before relying on one.

## The idea

A live map of holiday light displays: open it, tap a glowing pin, see photos and the address, and know
whether it is lit tonight. It starts with Christmas in the Twin Cities; Halloween, Easter and the
Fourth of July are seasons on the same map.

Three things no competitor showed together: a live "lit tonight" from people who are there, hot
streets that answer "which roads should I drive down", and Minnesota first.

| Other option | What it does well | What it lacks |
| --- | --- | --- |
| [Minnesota Holiday Lights Guide](https://givemethemike.com/mn-holiday-lights-guide) (Mike Marcotte) | The best list in the state, a route builder, 10 years of trust | One editor; no user photos, comments or live status. A partner, not a target |
| [ChristmasPrism](https://apps.apple.com/us/app/christmasprism/id1540103741) | National, user photos, owner hours, routes, Santa tracking, contests | Says itself that it does not confirm a display is on tonight; thin in any one metro |
| [LightScout](https://hostedos.com/about_us) | Halloween and Christmas, a feed, photos and video | No local depth or live status |

**Name.** Lit & Found works for any holiday and any town. "Twinkle Cities" was picked as a name for its
Christmas season and is not used in the app. Backup names: Ten Thousand Lights, Uff Da Lights.

## Why each part was chosen

| Part | In use | Best alternative | Why |
| --- | --- | --- | --- |
| Apps and web | Expo and React Native, one codebase | Flutter | One TypeScript codebase for all three; Flutter's web search results are weaker |
| Website hosting | Cloudflare Worker | EAS Hosting, which the first design picked | The Worker fills in each page's title and preview; the page itself is drawn in the browser |
| Map | MapLibre | Mapbox | The same renderer everywhere and no fee per view |
| Map tiles | OpenFreeMap | MapTiler or Stadia | Free, commercial use allowed. It has no uptime promise, so the style file is ours and another host is one change |
| Database | Supabase (Postgres and PostGIS) | AWS built by hand | Real map queries, with sign-in and storage included. It is plain Postgres, so it can move |
| Addresses | MetroGIS address points, loaded into our database | Geocodio | Public domain and free to keep forever |
| Place search | Geoapify, through the Worker | Photon, used before it | The key never ships in the site or the apps |
| Alerts | Expo's push service | | One service for both phones, free to send |
| Screening posts | OpenAI's moderation endpoint | | Free, and reads text and pictures |

Firestore and Convex were rejected because neither answers "what is in this map view" well. A web-only
app was rejected because on an iPhone it has no install button and no store listing.

**Storing addresses.** Every pin is a stored point shown on our own map, so a geocoder's terms decide.
Google lets a result be kept 30 days and only on a Google map. Mapbox's free tier allows no storing.
Geocodio allows storing US results. MetroGIS data is public domain.

## What was measured

Tested on PostgreSQL with 1.3 million addresses or 50,000 displays. `scripts/scale-check.sh` has
today's numbers.

- Address search by the start of the text takes under 1 ms. Searching anywhere in the text takes 0.4
  to 0.9 s, so that is only a fallback near the person.
- The address table takes about 410 MB with its indexes. Supabase's free plan allows 500 MB a project.
- The map reads files that are rebuilt each minute, so a busy night of map views never slows posting.
  Supabase Realtime was left out because its database changes run on one thread.
- Pins are fine as one file up to about 50,000. Past that, switch to vector tiles (`ST_AsMVT`).

## Choices about people and homes

- One lasting row per house and holiday, so stars, followers and the page's address survive each year.
- One person cannot mark a display dark: it takes the owner, a trusted person or two people.
- A homeowner's removal always wins, and a removed address cannot be posted again.
- The app never says whether anyone is home or who owns it, only lit or dark.
- Tonight's route starts with the best stops, because young children fall asleep early.
- Video is left out: it multiplies storage, traffic and screening.

## What the stores and the law ask for

| Rule | What it asks |
| --- | --- |
| Apple 1.2, user posts | Filter, report and block, act on reports within 24 hours, published contact details, and terms with no tolerance for abuse |
| Apple 5.1.1(v), accounts | Deleting the account inside the app deletes its data |
| Apple 4.8, sign-in | Adding Google sign-in means adding Sign in with Apple, at equal size |
| Apple 5.1.1, data | Browsing without an account; location only while in use, with a plain reason |
| Google Play, user posts | People accept the terms before posting; reporting and blocking in the app |
| Google Play, accounts | Deletion in the app and from a web page; the address goes in the Data safety form |
| Google Play, new accounts | An organization account skips the 12-tester, 14-day test |

- **Sign in with Apple, if it is added:** Supabase keeps no Apple token to revoke
  ([issue 1308](https://github.com/supabase/auth/issues/1308)), so deletion must show Apple's sheet
  again and revoke the new token.
- **Minnesota Consumer Data Privacy Act:** applies from 100,000 people's data a year, or 25,000 when
  over a quarter of revenue comes from selling data. Deletion on request and never selling data keep
  the app ready for it.
- **Photo takedowns:** a registered DMCA agent gives safe harbor when someone says a photo is theirs.

What is still missing before a store launch is in [TODO.md](../TODO.md).

## Costs at a busy peak

An estimate for a December with 50,000 people: about 9 GB of new photos and 345 GB of picture traffic,
which needs Supabase's paid plan with more compute (about $80 that month). Over-the-air updates to
50,000 phones were $199 a month at Expo. Map tiles, alerts and screening stay free. Routes and weather
do not: see [TODO.md](../TODO.md).

## The main risks

- **An empty map** loses people for a year. Ask cities that run contests (Fridley, Ramsey, Richfield,
  North Suburban) for their maps, and find owners through neighborhood groups.
- **Homeowners who object:** instant removal, a permanent block on the address, no signs of who is home.
- **Screening in December:** clear the queue morning and evening, and find two or three trusted
  moderators by November.
- **Six weeks of use a year:** the other holidays share the map.
- **Search results:** if Google does not list the display and city pages well, a small separate site for
  those pages is the fallback.

## Sources

- [Expo pricing](https://expo.dev/pricing), [Supabase pricing](https://supabase.com/pricing),
  [Supabase free project pausing](https://supabase.com/kb/faqs/platform/free-project-pausing)
- [OpenFreeMap](https://openfreemap.org),
  [Google Maps links and waypoints](https://developers.google.com/maps/documentation/urls/get-started)
- [Google geocoding terms](https://cloud.google.com/maps-platform/terms/maps-service-terms/index-20230509),
  [Geocodio's comparison of storage terms](https://www.geocod.io/geocoding-terms-of-use-comparison),
  [Mapbox temporary and permanent geocoding](https://docs.mapbox.com/help/ja/dive-deeper/understand-temporary-vs-permanent-geocoding)
- [Metro Address Points](https://gisdata.mn.gov/dataset/us-mn-state-metrogis-loc-address-points) and
  [other MetroGIS data](https://gisdata.mn.gov/organization/us-mn-state-metrogis)
- [Apple guideline 1.2](https://safeguard.sh/resources/blog/apple-ugc-guideline-1-2-report-block-filter-for-marketplace-apps),
  [5.1.1(v)](https://www.appsubmitter.io/app-rejection-guides/app-store-guideline-5-1-1-v-account-deletion) and
  [4.8](https://www.appsubmitter.io/app-rejection-guides/app-store-guideline-4-8-login-services) explained
- [Google Play policy](https://support.google.com/googleplay/android-developer/answer/18265346?hl=en) and
  [its testing rule](https://cadrant.ai/blog/google-play-closed-testing)
- [Minnesota Consumer Data Privacy Act](https://etalondata.com/minnesota-privacy-law)
