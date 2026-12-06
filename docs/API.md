# Backend interface

JSON over HTTP(S). Viewer browse routes are public; mutations use an opaque anonymous bearer token. Tokens do not confer operator access. Error responses are `{ "error": "Human-readable explanation" }` with an appropriate non-2xx status. SQLite schema version 1 is created automatically.

| Method | Route | Behavior |
|---|---|---|
| GET | `/health` | DB health, demo/live mode, version |
| GET | `/api/config` | Public configuration and source readiness, no secrets |
| POST | `/api/sessions` | Create a random anonymous installation token; no personal fields |
| GET | `/api/feed?platform=all&limit=12&cursor=...` | Newest-first pages; opaque keyset cursor; removed/stale content excluded |
| GET | `/api/creators` | Latest 200 globally shared creator records/statuses |
| POST | `/api/creators` | Anonymous token; `{url}`; validates allowed profile hosts; saves/deduplicates; does not claim a successful import |
| PUT | `/api/videos/:id/reactions` | Anonymous token; `{kind:"like"\|"love"\|"inspired"\|null}`; one current reaction per installation/video |
| POST | `/api/videos/:id/non-islamic` | Anonymous token; `{confirmed:true}`; globally tombstones provider/video identity; idempotent |
| GET | `/api/availability?ids=id1,id2` | Batched availability for up to 100 identities; returns unavailable IDs |
| GET | `/api/videos/:id/availability` | 200 if available, 404 if removed/unavailable |
| DELETE | `/api/session` | Anonymous token; clear reactions and invalidate token; global creator suggestions/removal exclusions remain |
| GET | `/embed/:id` | Generated first-party wrapper for the source player, or 404 for removed content |
| GET | `/api/admin/status` | Operator bearer token; counts/status snapshots for diagnosis |
| POST | `/api/admin/sync/:id` | Operator token; force one source sync with a lease |
| GET | `/api/admin/discover/youtube?q=...` | Operator token; quota-consuming channel discovery; does not add results automatically |
| POST | `/api/admin/tiktok/:id/connect` | Operator token; one-use creator authorization URL |
| GET | `/oauth/tiktok/callback` | One-use state validation, code exchange, matching creator verification, encrypted token storage |

The API pages newest-first; the app mixes each page into a stable daily order. Refresh checks for newly imported uploads. There is no personalized ranking or AI filtering. A creator URL establishes a source, not a religious-accuracy endorsement.

## Data and failure handling

Creators persist independently of connections. States include `needs_configuration`, `needs_authorization`, `not_supported`, `needs_link`, `not_found`, `retrying`, `ready`, and `active`. Provider calls use 15-second timeouts; errors are sanitized. Background jobs use bounded batches, five-minute leases, and exponential backoff up to 24 hours. Newest and historical pages must agree on source identity; validated videos, cursor progress, and success state commit in one transaction. Failed batches cannot partially enter the feed. Synchronization is polling-based; no real-time delivery guarantee is made.

Video metadata is upserted by provider + remote video ID. A removal is checked before every upsert. Reactions count installations, not verified people. Rate limits are IP-based and process-local, so this deployment assumes one API instance and a correctly configured reverse proxy. Distributed abuse controls are a later scaling change.

The feed's demo records are segregated and cannot be served in live mode. The embed wrapper escapes video text, constructs provider player URLs/widgets, sets a restricted CSP, and checks availability periodically. PeerTube is the exception to fixed API hosts: it uses an explicit operator allowlist of trusted public servers. Social video bytes are not proxied or persisted.
