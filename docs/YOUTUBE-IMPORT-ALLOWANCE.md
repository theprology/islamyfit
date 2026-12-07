# YouTube import allowance

Islamyfit's ordinary import allowance is configured by `YOUTUBE_REQUESTS_PER_DAY`, default 3,000, capped at 9,000 requests per Pacific calendar day. Previously the hard cap was 5,000. Raising the environment variable alone could not exceed that previous cap.

Production was raised from 5,000 to 8,000, then to 9,000 at the user’s request, on December 7, 2026, to resume the seven explicitly approved channel histories. Existing usage counters were retained. A counted official channel metadata request succeeded above the old cap before deployment, establishing that YouTube was still accepting requests.

The ordinary ledger also counts live checks. Live metadata has a separate bounded allowance of 720, and the combined ceiling is ordinary configured allowance plus 720. At the production setting this is at most 9,720 counted calls per Pacific calendar day. Background polling leaves the existing 30-request reserve for new channels/unfinished histories. Every import remains subject to Google's actual project quota and provider responses. The documented default for the metadata methods used here is 10,000 units per Pacific calendar day; this does not establish an account-specific quota or include other clients using that project.

A one-off bounded job uses the existing `syncCreator` path for only the seven approved channel IDs, two channels concurrently, with persistent pagination checkpoints and leases. It does not reset import history, skip public/playable checks, revive removals, add creators, or enable automatic discovery. If allowance/provider access is exhausted, incomplete histories remain available to the normal worker for later continuation.

No mobile playback, swipe, audio-ownership, renderer or App Store changes are included. A separate experimental feed-query optimization remains outside this change and deployment.

Verification: 186 API tests passed, including allowance increase without counter reset, the configured maximum, and preservation of the background reserve.

Provider references:
- https://developers.google.com/youtube/data/determine_quota_cost
- https://developers.google.com/youtube/data/getting-started

The limiter originally counted a rolling 24 hours, which could reject requests after YouTube’s midnight Pacific reset while still counting the previous calendar day. Accounting now uses explicit Pacific day boundaries, including 23/25-hour daylight-saving transitions. No request rows are reset or fabricated; prior-day records are excluded from the current-day count. Retry times point to the next Pacific midnight when the actual app daily allowance is exhausted.

Verified channel ID, uploads playlist ID, name and country are cached for six hours during YouTube import. Cached entries must match the current stable channel identity. Each page still fetches its own playlist items and fresh official video privacy/embedding statuses, and permanent-removal checks remain in the normal publishing path. This reduces repeated history-page metadata requests from three to two after the first page.
