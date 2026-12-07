# Livestreams from user-added YouTube channels

The synchronization worker runs an independent, serial live-monitor loop alongside archive imports. It only polls existing YouTube creators with a `worker_state` `user-import:<creator UUID>` marker. It never creates channels and does not enable global discovery or Snapchat.

Every 30 seconds it checks up to 12 due channels, with three concurrent public metadata fetches. Each channel is normally due every five minutes. The public `/channel/<channel ID>/live` page supplies candidate video IDs; inert inline JSON is parsed, never executed. Bot-restricted watch pages can retain a current watch endpoint even without player metadata. These IDs are hints only.

Before admission, an official `videos.list` request verifies exact channel ownership, public/embeddable/non-age-restricted status and current live status. Upcoming broadcasts are excluded. Permanent source and watch-key removals continue to apply. Metadata calls batch up to 50 candidates, at most once per two minutes. Network/provider failures preserve existing library entries and retry. An ended public stream becomes a replay; missing/private/unplayable streams leave Live and receive an unplayable status.

`youtubeLiveBudget` caps metadata checks at 720 per Pacific calendar day, with a combined ceiling of the configured import allowance plus 720. Live calls are also recorded in `youtube_calls`, so subsequent archive imports account for them. This bounded allowance prevents a large pending archive from starving live detection; provider quota failures still apply. No existing counters are reset. Public channel page reads do not download video/audio media.

Optional kill switch: `USER_CHANNEL_LIVE_ENABLED=false`. Requires `YOUTUBE_API_KEY`. Existing automatic discovery and Snapchat switches stay disabled. Pending creators without a resolved channel ID become eligible after identity resolution. More than 120 registered channels, network failures, or provider quota limits can extend the normal five-minute detection interval. Status changes normally follow within two minutes, subject to batch size and provider availability.

No mobile playback, gesture, audio-ownership or video-renderer changes are included. Previously seen broadcasts remain subject to existing viewer history filtering. App Store publishing remains on hold.

Validation: API suite 180/180. Includes live admission, channel identity, foreign/private/upcoming rejection, stream end/deletion, API failure preservation, non-user exclusion, permanent removal and bounded allowance accounting. A real registered channel (One Islam Productions, UCTX8ZbNDi_HBoyjTWRw9fAg) supplied candidate Xqycaqp0yWU; the official API confirmed a public embeddable live stream in an isolated production database snapshot before deployment.
