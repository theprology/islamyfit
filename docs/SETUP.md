# Credential and operating setup

## Server configuration

Root `.env` is read by `npm run api`, `npm run worker`, and the operator CLI. Values are server-only. Keep it out of source control. Do not send production secrets in chat or embed them in client code.

| Variable | Purpose |
|---|---|
| `PUBLIC_BASE_URL` | Reachable API HTTPS origin; also the embed origin and TikTok callback origin |
| `ADMIN_TOKEN` | Random operator bearer token, at least 32 characters in production |
| `CREDENTIAL_ENCRYPTION_KEY` | Exactly 64 hexadecimal characters (32 random bytes), used for AES-256-GCM creator-token encryption |
| `DEMO_MODE` | `true` for original illustrated previews; `false` excludes them from feed and player routes |
| `CORS_ORIGINS` | Exact comma-separated web front-end origins; native requests have no browser Origin |
| `SYNC_INTERVAL_SECONDS` | Successful-source check interval; default 900, minimum 60; raise it to stay within provider quotas |
| `DONATION_URL` | Optional HTTPS payment/support page; no account, amount, or payment destination is fabricated |
| `TRUST_PROXY_HOPS` | Set only to the actual number of trusted proxy hops |

Run `npm run setup` from the project root. It creates private server and public mobile configuration files, generates missing operator/encryption keys directly into the private file, and never displays their values. Re-running preserves existing nonempty keys and configured values; it does not rotate credentials or enable any provider. Root `.env` permissions are set to owner-only (`0600`).

Run `npm run preflight` to inspect missing configuration without making provider requests. `npm run preflight -- --json` emits a redacted machine-readable report; `npm run preflight -- --live` additionally checks HTTPS origins, live mode, and whether at least one source has required settings. A passing presence check does not prove permissions or playback work. TikTok app credentials and per-creator authorization remain separate steps.

Start with [the YouTube walkthrough](CONNECT-YOUTUBE.md). Keep all provider credentials in the root `.env`; the mobile file accepts only the public API origin. Never reuse the operator token as the encryption key. Changing an existing encryption key requires migrating encrypted credentials or reconnecting affected creators.

## Provider configuration

1. **YouTube:** enable YouTube Data API v3; configure `YOUTUBE_API_KEY`, with suitable API/server restrictions. Public channel reads do not require viewer OAuth. Import uses handle resolution → uploads playlist → video detail/embedding checks. New uploads are polled; a push-subscription endpoint is not implemented. The worker paginates historical uploads progressively rather than importing an entire archive in one request.
2. **Instagram:** configure a User token in `INSTAGRAM_ACCESS_TOKEN`, `INSTAGRAM_ACCOUNT_ID`, and an explicitly selected `META_GRAPH_VERSION`. The queried account must be eligible for Business Discovery. Arrange the appropriate Meta app review/permissions; a token's existence is not sufficient. The adapter imports VIDEO media references, not video downloads.
3. **Facebook:** configure `META_ACCESS_TOKEN` and `META_GRAPH_VERSION`. Use approved Page Public Content Access or the applicable authorized Page permissions. Set `FACEBOOK_CONTENT_MODE=public_feed` (default) for the PPCA Page-feed route, or explicitly `authorized_videos` only for Pages whose owner has granted access. Public-feed imports extract eligible video attachments and remain subject to API/video restrictions; personal profiles/groups are not supported.
4. **TikTok:** configure `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`, and `CREDENTIAL_ENCRYPTION_KEY`. Register exact redirect URI `<PUBLIC_BASE_URL>/oauth/tiktok/callback`. Request the supported/approved `user.info.basic`, `user.info.profile`, and `video.list` scopes. Add the creator profile first; obtain its ID from `/api/creators`. Run `npm run operator -- connect-tiktok <creator-id>`, then give the resulting authorization URL to that creator yourself. No messages are sent by this app. State is one-use, lasts ten minutes, and the callback verifies the authorized username matches the submitted profile. Tokens are encrypted in the database and refreshed automatically. Denied/expired grants show an authorization-needed state.
5. **Twitch:** configure `TWITCH_CLIENT_ID` and `TWITCH_ACCESS_TOKEN`. Use an appropriate API access token, keep it refreshed through your app's credential process, and use a real `PUBLIC_BASE_URL` hostname for player `parent` validation. The adapter imports VODs; clips/live-stream synchronization is not implemented.
6. **X:** configure `X_BEARER_TOKEN` only after enabling an API-side budget/spending limit. Reads are paid. The adapter requests user posts with video attachments; it does not promise an unlimited historical archive. Playback uses the original embedded post. It is not an unbranded video-only player.
7. **Vimeo:** configure `VIMEO_ACCESS_TOKEN`. The adapter lists accessible public user videos and includes only public embedding permission. Vanity-profile resolution and domain-restricted embeds require live validation; numeric user IDs are the most reliable input.

8. **Dailymotion:** configure `DAILYMOTION_ACCESS_TOKEN` and `DAILYMOTION_PLAYER_ID`. This adapter uses the still-documented legacy `/user/.../videos` data API and the configured `geo.dailymotion.com` player. Validate legacy access with the registered account; if v2 is mandatory for that account, map the authorized profile IDs and migrate the endpoint before release. We do not claim that v2 lets us enumerate any arbitrary creator.
9. **Threads:** configure `THREADS_ACCESS_TOKEN` with `threads_basic` and advanced `threads_profile_discovery` access. Exact profile discovery is limited to eligible public profiles; current documentation specifies at least 100 followers. The adapter reads `/profile_lookup` and `/profile_posts`, includes VIDEO posts, and displays the original post embed. Owners can disable embedding.
10. **Reddit:** arrange approval for this app's data use. Configure `REDDIT_ACCESS_TOKEN` and a descriptive `REDDIT_USER_AGENT` with the registered app/contact information. The adapter paginates public user submissions or subreddit new posts, excludes marked adult/removed posts, and includes Reddit-native video posts. Access tokens must be refreshed by the operator.
11. **Bluesky:** set `ENABLE_BLUESKY=true` only when ready for live access. No app API key is required by this public AppView path. Pasted `bsky.app/profile/...` links resolve to the profile's DID; only native video posts authored by that profile are imported, not arbitrary external video links or reposts.
12. **PeerTube:** configure exact trusted public domains in `PEERTUBE_ALLOWED_HOSTS`, without scheme, path, or port. Submit `https://<host>/a/<account>` or `/c/<channel>` links. The API host must be explicitly approved; arbitrary internet URLs are rejected. The allowlist is an operator trust boundary: do not add untrusted domains, private infrastructure, or hosts that resolve to private addresses. This is not an unrestricted public-instance crawler.
13. **Telegram:** configure `TELEGRAM_BOT_TOKEN`; the owner of each submitted public channel must add the bot. The worker checks channel membership and polls `getUpdates` with a durable offset, importing new video/animation channel posts and edits only from submitted channels. Do not configure a webhook or another poller for this bot. The Bot API does not provide a historical channel archive. The widget displays each original public message.

Snapchat is intentionally unavailable until the registered app has an approved content and playback route. A pasted Snapchat profile is saved with an unavailable status; no fake import is performed.

Static access tokens (Meta, Twitch, X, Vimeo, Dailymotion, Threads, Reddit) are operator-provided. This release does not implement self-service OAuth and refresh for all of them. Update/restart when tokens expire. TikTok has a complete creator OAuth callback/refresh path, still requiring live review and permission tests.

After installing credentials, restart the API and worker and force a saved creator's synchronization with:

```sh
npm run operator -- sync <creator-id>
npm run operator -- status
```

Missing credentials normally cause backoff, so a forced sync is useful immediately after setup. Never put `ADMIN_TOKEN` into the mobile app.

## Automatic discovery and content rules

Community submissions work without automatic discovery: pasting an allowed profile saves it globally. Its accessible videos are imported when a working connection is available. There is no human review queue, AI classifier, or inferred religion assignment.

Optional YouTube topic discovery is enabled with `DISCOVERY_ENABLED=true` and `DISCOVERY_QUERIES`. The worker searches each configured topic every six hours, saves candidate channels using the same deduplication rules as viewer submissions, then synchronizes them. This consumes search quota. Titles/keywords can match unrelated channels; it is not proof of Islamic relevance. Discovery does not cover all websites or identify every Muslim person.

A confirmed report blocks the provider + video ID for every viewer. There is no automated override. Limits reduce repeated requests but cannot prove one anonymous installation equals one person. This preserves the requested one-confirmed-report removal behavior.

Tombstones prevent the same provider ID from returning. Reuploads under different IDs or cross-platform copies are different videos; no perceptual/AI fingerprint system is included.

## Donation support

Set `DONATION_URL` to the owner's chosen HTTPS support page. The app opens that destination externally and does not handle card details. Keep watching free. Before store release, verify that the chosen contribution flow meets the store rules applicable to the owner's entity, region, and payment type. No nonprofit status or tax deduction is asserted.

## Costs and synchronization

No AI calls exist. Operating costs can include API usage, a small server/disk/backups, developer accounts, and payment-provider fees. Embeds load video from the provider rather than your server. Provider ads, cookies, login/region/age restrictions, autoplay rules, and deleted videos still apply.

Each source check reads a newest page and, while available, an older backfill page. Backfills restart after reaching the end to refresh metadata over time. Provider history limits still apply; new content is eventual, not guaranteed instantaneous. Large channel counts require higher intervals/approved quotas; this is not a promise of unlimited free aggregation.

Metadata older than 30 days without refresh is excluded from the feed and purged by the worker (including associated reactions). Minimal exclusion identities remain so reported sources stay blocked. Provider-specific retention/contract requirements still need to be checked during account approval.


### User-submitted sources only

The current production policy keeps `USER_IMPORTS_ONLY=true`,
`DISCOVERY_ENABLED=false`, `DISABLE_SNAPCHAT_IMPORTS=true`, and
`ENABLE_SNAPCHAT_PUBLIC=false`. Discovery, live discovery and Snapchat
discovery cannot run under user-only mode even if old flags are enabled.
Only explicitly user-submitted channels synchronize. Their full accessible
public history resumes across bounded worker runs and provider quota pauses;
their imported archive is exempt from the old 30-day metadata expiry.
Keep report bans and stable watched keys when clearing an automatic catalog.
