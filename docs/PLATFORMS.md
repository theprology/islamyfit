# Platform readiness

No live social credentials were available during implementation. “Implemented” means executable adapter/player code exists with local/mock checks; it does not mean the provider approved the app or that mobile playback has passed on physical devices.

| Platform | This version | Remaining before use |
|---|---|---|
| YouTube | Handle/channel URL resolution, uploads pagination, embeddability checks, keyword channel discovery, polling, iframe player | API key, quota review, live device tests |
| TikTok | Creator URL intake, creator OAuth/state/callback, encrypted tokens/refresh, video-list pagination, player | App approval, exact redirect/scopes, creator authorization, live tests |
| Instagram | Professional-account Business Discovery, VIDEO media pagination, embed | Approved Meta access/account, live endpoint and WebView tests |
| Facebook | Page resolution, video-list pagination, embedded player | Page permissions/public-content approval; live tests |
| X | Username lookup, video-post pagination, original post embed | Paid read access/budget; live API and WebView tests |
| Twitch | Username lookup, channel VOD pagination, parent-aware player | Token/refresh operation, actual host, live tests |
| Vimeo | Accessible public user-video pagination, public-embed filter, player | Token, account-link resolution checks, live tests |
| Dailymotion | Legacy data API profile/uploads pagination and configured player | Access token/player ID; confirm legacy access, or migrate to current v2 as required by the account |
| Threads | Exact profile lookup, VIDEO post pagination, original post embed | Advanced profile-discovery permissions, eligible public accounts (documented minimum 100 followers), live tests |
| Snapchat | Profile suggestion saved; **import/player unavailable** | Allowlisting and a confirmed approved content + embedded playback route; cannot promise activation with keys alone |
| Reddit | User/community video-post pagination, original post widget | Approved data use, token/user-agent, live widget tests |
| Telegram | Owner-authorized public-channel metadata, new video-post ingestion with durable bot update offset, post widget | Bot token; owner must add bot; historical messages are not imported; no competing webhook/poller |
| Bluesky | Public profile lookup, native video-post pagination, original post embed | Explicit enable flag, live access/embedding tests |
| PeerTube | Account/channel pagination and original iframe player on trusted configured hosts | Operator public-host allowlist; those servers must be trusted; live instance tests |

Unavailable sources never claim to be connected or contribute fabricated videos. All thirteen implemented integrations are unverified against live provider accounts. A universal “any profile anywhere on the internet” import is not implemented. In particular, Telegram bot access does not expose historical channel archives, and Snapchat is not enabled.

## Official references checked

- YouTube [channel handles](https://developers.google.com/youtube/data/reference/rest/v3/channels/list), [upload listing](https://developers.google.com/youtube/data/guides/implementation/videos), [player](https://developers.google.com/youtube/iframe_api_reference), and [developer policies](https://developers.google.com/youtube/terms/developer-policies).
- TikTok [Display API](https://developers.tiktok.com/docs/en/display-api-overview), [authorization](https://developers.tiktok.com/docs/en/display-api-get-started/), [video list](https://developers.tiktok.com/docs/en/tiktok-api-v2-video-list), and [profile-card limits](https://developers.tiktok.com/docs/en/embed-creator-profiles).
- Meta [Instagram Business Discovery](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-facebook-login/business-discovery), [media reference](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/business_discovery), [Page Public Content Access](https://developers.facebook.com/documentation/development/features-reference/page-public-content-access), and [Facebook player](https://developers.facebook.com/docs/plugins/embedded-video-player/).
- X [user posts](https://docs.x.com/x-api/users/get-posts), [pricing](https://docs.x.com/x-api/getting-started/pricing), and [post embeds](https://help.x.com/en/using-x/how-to-embed-a-post).
- Twitch [API](https://dev.twitch.tv/docs/api/reference/), [embedding](https://dev.twitch.tv/docs/embed).
- Vimeo [developer tools](https://help.vimeo.com/hc/en-us/articles/12427681730577-Overview-Developer-Tools/), [embedding](https://developer.vimeo.com/api/oembed/videos).
- Dailymotion [current API/SDK documentation](https://developers.dailymotion.com/docs/welcome), [authorized profile IDs](https://developers.dailymotion.com/docs/collect-profile-ids), [player](https://developers.dailymotion.com/docs/iframe-web).
- Threads [keyword search](https://developers.facebook.com/documentation/threads/keyword-search), Snap [access requirements](https://developers.snap.com/marketing-api/Public-Profile-API/GetStarted), Reddit [developer access](https://support.reddithelp.com/hc/en-us/articles/14945211791892-Developer-Platform-Accessing-Reddit-Data), Telegram [post widgets](https://core.telegram.org/widgets/post), PeerTube [REST API](https://docs.joinpeertube.org/api-rest-reference.html).

- Bluesky [official embed implementation](https://embed.bsky.app/static/embed.js), Threads [profile discovery](https://developers.facebook.com/documentation/threads/threads-profiles) and [post endpoints](https://developers.facebook.com/documentation/threads/reference/user), Dailymotion [legacy user connections](https://developers.dailymotion.com/v0/reference/user-connections), Telegram [Bot API](https://core.telegram.org/bots/api).
