# Islamyfit

A working iPhone/Android app and backend for a community-sourced Islamic video feed. **Islamyfit is a provisional name.** Viewers do not register. There is no AI dependency, subscription, or classification bill.

**Status:** local demo and credential-ready adapters, not a deployed service or store release. Four original illustrated motion previews demonstrate the feed; they are not social-media videos or religious instruction. Thirteen source adapters are implemented, but require live credentials/permission testing. Snapchat remains explicitly unavailable pending an approved content/playback route. Several implemented sources require creator authorization or operator configuration as well as credentials. See [platform readiness](docs/PLATFORMS.md).

## What works now

- Full-screen Reels-style viewing with a right-side reaction rail, overlaid creator/caption details, touch/wheel/keyboard navigation, and daily mixing within newest-content pages, source branding, one active embedded player at a time, and next/refresh controls.
- Like, love, and inspired reactions stored per anonymous installation; repeat taps replace/toggle a reaction rather than inflate counts.
- Paste a creator/page URL into a globally shared directory. Known hosts, canonicalization, duplicate detection, clear connection states, and no viewer signup.
- Scheduled new-upload checks and progressive historical backfill for connected sources, with database leases, durable cursors, retries, and backoff.
- Optional YouTube channel discovery using operator-configured topics, without AI. Search candidates are not a guarantee of Islamic relevance.
- Confirmed “Non-Islamic” feedback excludes a video globally and creates a durable source-ID tombstone. Imports cannot restore it. Already-open viewers check every 15 seconds. No reviewer or AI override.
- Original platform players; no downloaded/rehosted social video files.
- Optional HTTPS support-provider link, disabled until configured. Islamyfit does not process payments itself.
- Anonymous token hashing; native secure storage; encrypted TikTok creator tokens; operator-only actions; input validation and request limits.

## Run the local preview

Requires **Node 24+**, npm, and three terminals. From this directory:

```sh
npm ci
npm run setup
npm run preflight
npm run api
```

In terminal two:

```sh
npm run worker
```

In terminal three:

```sh
npm run web
```

Open **http://localhost:8081**. The API listens on port 4100. No platform keys are needed for demo browsing, reactions, shared creator submissions, or removal testing. Submitted profiles remain pending rather than inventing imported videos.

For a compiled web preview:

```sh
npm run export:web
npm run preview
```

Open http://localhost:8082. Web preview is a convenience for reviewing the mobile product, not a replacement for the native apps.

## Open on iPhone and Android

```sh
npm run mobile
```

Use an Expo Go version compatible with SDK 58, or a development build. The real phone must reach your backend: edit `apps/mobile/.env` (created by `npm run setup`), change `EXPO_PUBLIC_API_URL` to a reachable HTTPS API origin (or a permitted local development address), and restart Expo. `localhost` on a phone means that phone, not your computer. Also set `PUBLIC_BASE_URL` to the externally reachable backend origin so provider embeds have a consistent identity. HTTPS is required for production and recommended for device testing.

The native app uses Expo Router, SecureStore, and React Native WebView. An API-origin change requires rebuilding/exporting the app. **Never put private platform keys in `EXPO_PUBLIC_*` variables.**

For signed preview builds, configure your own bundle IDs and EAS project, install `expo-dev-client` if using the development profile, then run from `apps/mobile`:

```sh
npx eas-cli@latest build --platform all --profile preview
```

Apple/Google developer accounts, signing, device testing, and store submissions are not performed by this project. Placeholder identifiers are `app.noor.community`; replace them before registration.

## Connect platform accounts later

Start with [the YouTube connection walkthrough](docs/CONNECT-YOUTUBE.md), then see [credential setup](docs/SETUP.md) for the other providers. Keep secrets in the root `.env` or deployment secret manager. After changing credentials, restart both API and worker. The mobile bundle receives only the backend URL.

Implemented source connections: **YouTube, TikTok, Instagram, Facebook Pages, X, Twitch, Vimeo, Dailymotion (legacy data API), Threads, Reddit, Bluesky, PeerTube, and Telegram (new channel posts only)**. TikTok needs creator authorization as well as app registration. Meta requires eligible account types and approvals. API error states are visible in the creator directory.

The configuration screen saying “configured” means values exist, not that permissions or playback have been verified. [The readiness matrix](docs/PLATFORMS.md) separates implemented adapters from unavailable integrations.

To disable the original illustrated previews, set `DEMO_MODE=false` and restart the API. The live feed will be empty until real imports succeed. Missing credentials never silently fall back to demo content in live mode.

## Validation

```sh
npm run check
npm run test:e2e
npm run export:native -w mobile
```

Optional local container verification (requires a running Docker engine):

```sh
docker build -t noor:local-audit .
node scripts/container-check.mjs
```

The container check uses fixture-only settings and port 4198, verifies shared storage/restart persistence, then removes its temporary containers and volume.

`check` runs backend integration/unit tests, TypeScript, and mobile lint. E2E exports a separate test bundle, launches isolated in-memory API and preview servers on ports 4199/8082, and uses installed Google Chrome through Playwright. It exercises the full anonymous viewer journey, persisted reactions, shared creator additions, removals across viewers, invalid URLs, offline errors, and screen sizes from 320 to 1440 pixels. It does not contact live social APIs.

Native export validates JavaScript/assets for iOS and Android; it does not produce signed IPA/APK files or prove real-device provider playback. See [verification and release notes](docs/VALIDATION.md).

## Deployment

A Dockerfile and Compose API/worker pair share one SQLite volume. Configure a real HTTPS `PUBLIC_BASE_URL`, a random `ADMIN_TOKEN` of at least 32 characters, an encryption key for creator connections, and a reverse proxy before starting:

```sh
docker compose up --build -d
```

Compose binds API port 4100 to the server's loopback interface; publish it through the HTTPS reverse proxy. Mount the volume on local disk, not a network filesystem. Start with one API and one worker. SQLite is appropriate for this initial single-host release; multi-host scaling requires a database/job-queue migration.

Use `GET /health` for health checks and `npm run operator -- status` for synchronization status. Back up the SQLite database consistently using SQLite's backup mechanism and keep the credential encryption key separately. No deployment, paid API usage, account registration, or payment processing has been initiated.
