# iPhone swipe playback handoff

The next YouTube video should play immediately after one manual swipe, without a tap or skip. Confirm the installed build and validate consecutive real swipes on iPhone 13 before updating the App Store.

The drag-end handler in `apps/mobile/src/app/index.tsx` selects the next reel. The app mounts one upcoming iOS YouTube WebView. `apps/mobile/src/components/Player.tsx` activates it through `window.noorPlay`. The YouTube embed and startup recovery are in `services/api/src/youtube-player.js`.

On the last three measured build 50 swipes, the player was ready 3.6–7.8 seconds early, with 0% of the media buffered at activation. YouTube reported playback 1.8–2.4 seconds after the play request. Earlier iframe creation, connection warmup, paused seek, direct load on activation, and removing automatic retries failed to make playback immediate. The test variants were isolated. No App Store update was submitted for them.

This snapshot contains current mobile and API source, including local changes. It excludes generated apps, signing assets, environment secrets, recordings, and temporary test pages.

## December 6 follow-up: media preparation and the mid-video stall

Native iOS preparation now requests the actual upcoming clip with muted play, pauses it, and rewinds without replacing the loaded video. `Player.tsx` opts into this through `window.noorPrepareYoutubeMedia`; the feed prepares at most two upcoming iOS YouTube clips, with the second gated on foreground playback. Preparation events do not mark a video viewed or advance the feed. Activation always issues play for a prepared player, including when the cached state still says PLAYING while a pause command is in flight.

An isolated physical build 53 reproduced an indefinite mid-video spinner. Build 54 diagnostics showed an unpaused, visible video at 19.9935 seconds, readyState 2, with buffered range [0, 19.9935] and no media error. A directly loaded foreground clip continued buffering beyond 50 seconds. Changing the preparation seek from `seekTo(0, false)` to `seekTo(0, true)` restored continuing downloads on this iPhone; an intermediate activation-time seek also worked but was moved into preparation to avoid another seek during swipe activation.

Build 58 was installed and its installed version 1.0.1 (58) verified on the physical iPhone 13. Three manual gestures through iPhone Mirroring selected adjacent indices 0, 1, 2, 3, without Play taps, auto-advance, or skipping during the sequence. First observed moving-frame times from native drag-end commit were 324, 947, and 862 ms. Frame callbacks were sampled at roughly 70 ms and can be delayed by WebKit; these are first-observed bounds, not precise pixel-onset measurements. The selected clips played for 40.0, 47.9, and 77.5 seconds before the next swipe/final observation, with buffers growing to 60.1, 53.0, and 105.8 seconds and no active waiting events. This does not establish an all-three-immediate pass.

The remaining swipe icon was identified from the actual mobile iframe DOM: `.ytmCuedOverlayPlayButton` and `.player-control-play-pause-icon`. These are targeted in `providerChromeScript`, alongside desktop bezel animations. Captions, video, the spinner, and explicit app controls remain intact. No central play/pause flash was observed in the three build 58 transitions.

The App Store and production backend were not updated. The isolated phone candidate bundles HTML generated from the API renderer and uses the production API base URL. Diagnostic source is outside the repository under the chat's work directory; release source continues to use server embeds. Deployment requires both the backend renderer change and the mobile opt-in flag.

## Follow-up after user reports on build 58: audio ownership (build 61)

The user subsequently reported more loading, overlapping voices, and clips that stayed silent until swiping away and back. The earlier build 58 checks did not establish a fix for those paths. Its diagnostic logger also rewrote the entire growing event history for every frame; replace this with capped, batched writes when making a diagnostic build.

`exclusive-playback.ts` now serializes iOS audio handoffs. `audio-ownership.ts` runs in every frame, enforces inactive mute at media property setters, pauses retired media, and acknowledges revocation only after registered child frames acknowledge it. A new grant waits for that acknowledgement. Stale queued claims are cancelled, and a player that never becomes ready cannot block later claims. The Player component remains mounted through retirement, rather than dropping the WebView before the stop command can run. The feed keeps one next YouTube clip and one silent previous clip; the latter can be reactivated on a reverse swipe without recreating its player. This routing is scoped to iOS. Native owned startup recovery no longer uses muted playback as a fallback success.

An on-screen parking experiment in build 60 increased acknowledgement delays and left two clips without observed playback during its test. That layout was reverted. Do not reapply the parking transform or custom cell stacking from that experiment.

Build 61 was installed and verified as 1.0.1 (61) on the physical iPhone 13. Three consecutive manual forward gestures selected indices 1 -> 2 -> 3 -> 4 without Play taps, skipping, or feed auto-advance during the sequence. First observed moving-frame times were 1065, 843, and 836 ms. A reverse/forward sequence 4 -> 3 -> 4 also played. In the 319 media samples collected through that sequence, zero unowned players were both playing and unmuted, and zero owned playing samples were muted. These are media-state checks; the mirroring tools do not provide audible output to the assistant, so a user listening check was requested and remained pending when this note was written.

All 141 local tests, typecheck, and lint passed. The remaining roughly 0.8–1.1 second observed startup times are not an immediate-playback acceptance pass. App Store and production backend remain unchanged. Build 61 is another isolated inline-renderer candidate; it is not evidence that production has these changes.

## Build 64: physical audio-output verification (December 6)

Build 64 (1.0.1) was installed and its installed build number verified with devicectl on the physical iPhone 13. The iOS audio surface prepares the native playback session before ownership changes. More importantly, root noorPlay now waits for all registered provider iframes to acknowledge the current ownership grant. Previously the root could send the provider unmute/play command while the iframe property fence still rejected unmute. Stale grant acknowledgements cannot restart a revoked surface. This ordering has a focused regression test.

Unlike the earlier state-only checks, these tests captured real iPhone Mirroring audio output using the existing ScreenCaptureKit permission, without microphone or camera capture. Build 63 first-entry capture was all-zero PCM despite advancing video and unmuted DOM state. Build 64 first entry to the 93.901-second clip recorded -13.98 dBFS RMS; leaving and returning to the identical clip recorded -13.84 dBFS. A separate prepared 34.9335-second clip recorded -16.48 dBFS on first entry. These observations support the audio fix on these tested clips, not a universal guarantee.

The final clean sequence was three consecutive manual adjacent YouTube swipes, indices 2 -> 1 -> 0 -> 1 (two reverse swipes and one forward), with no Play taps, skipped indices, or automatic advancement within that sequence. All three started on their own and all three audio captures contained nonzero output, RMS -13.28, -14.53, -15.37 dBFS. First observed moving frames were 930, 882, 815 ms after drag-end commit. These are sampled frame-callback bounds, not exact pixel-onset measurements. Earlier forward first-entry swipes 0 -> 1 and 1 -> 2 took 965 and 960 ms. A separate attempted sequence was interrupted by the short clip ending and auto-advancing; it is excluded from the clean sequence. No all-three-immediate forward acceptance pass was achieved.

Across 525 media samples, none showed an unowned player both playing and unmuted. Audio captures confirm non-silent output; they alone cannot prove absence of overlapping voices. Ownership acknowledgement and media fencing provide the separate overlap checks. No active waiting events occurred in the final clean sequence, but startup latency remains visible/measurable. App Store and production backend remain unchanged. All 143 tests, typecheck, lint, and diff whitespace check pass. The installed QA candidate contains bounded diagnostics and an inline renderer; release source uses server embeds and needs the coordinated renderer/mobile release when acceptance passes.

## Further delay experiments: builds 65–70 (December 6)

The remaining delay is not solved. App Store and production backend were not changed. Build 68 was restored after rejecting builds 69 and 70, and devicectl confirmed installed version 1.0.1 (68). This is the same signed artifact tested below; restoring it is not a new acceptance pass.

Build 65 removes the configure(false)/configure(true) audio-session reset on each swipe; configure(true) remains guarded/cached by the native module, and the feed already owns the active playback session. Build 66 adds QA-only source timestamps around root/child audio ownership and native inject calls. These traces showed provider mute/pause messages delaying the acknowledgement path by about 600–800 ms even though actual media was already buffered. The initial assumption that the whole gap came from native configuration was incomplete.

Build 67 deferred upcoming WebView allocation and previous-player teardown until after foreground playback. Alone it did not eliminate the delay. Build 68 separates provider lifecycle reset from stopping actual media: root noorSuspend(true) clears playback ownership/startup state without queuing redundant YouTube mute/pause commands ahead of iframe acknowledgement. Every registered iframe still synchronously fences inactive media, mutes and pauses retired media, and acknowledges before the next player can unmute. The default noorSuspend() still mutes/pauses through the provider. API lifecycle and guard tests cover both cases.

On physical build 68, three consecutive manual forward YouTube gestures selected 0 -> 1 -> 2 -> 3, without Play taps, skips, or feed auto-advance within that sequence. First observed moving-frame times were 217, 394, 816 ms. Every selected video started automatically and actual Mirroring audio captures contained sound, RMS -13.58, -17.84, -14.34 dBFS. These are sampled frame-callback bounds, not exact visible pixel-onset values. The third swipe remains a failure of immediate playback. Do not label this an all-three pass.

Build 69 combined deferred allocation with the fenced suspension; it regressed (first observed frame 168 ms on the first swipe, no frame callback in the second/third capture windows, later media progress on the second, waiting on the third). Build 70 resumed a prepared media element directly at ownership grant; runtime behavior also regressed (first observed frame 2789 ms on the first swipe, no moving-frame evidence in the next two capture windows). Nonzero audio output alone did not establish video-frame success. The user observed lag during these tests. Both experiments were removed; their source remains only in the chat work/candidate directories. Do not reapply the direct media-element play experiment or deferred allocation layout as a validated fix.

The release source corresponds to build 68 behavior with diagnostic code removed. The installed diagnostic candidate requests a YouTube-only feed (server platform filter) so consecutive forward gestures can reach adjacent YouTube videos; release source retains the normal mixed feed. Renderer HTML is bundled inline only in QA; release still uses server embeds. Final release checks: 143 tests, typecheck, lint, diff whitespace check pass. Further work and another three-forward-swipe acceptance run are required before any App Store update.

## Verified fix: decoded frame preparation and scroll-safe handoff (builds 75–77)

The iPhone acceptance gate passed before the App Store submission. The next actual YouTube media is requested silently and its decoded first frame is held at playbackRate 0, currentTime 0, without a pause. Audio ownership restores its prior rate and unmutes only after every registered iframe in the departing surface confirms revocation. A confirmed held frame cancels the old eight-second preparation timeout; otherwise that timeout would pause the already prepared video. Unsupported holds fall back to the previous paused preparation. Provider startup retries cannot silently mute the active owner.

WebView construction and destruction are also kept out of the swipe transaction: the feed waits for both foreground playback and the native page's momentum-scroll completion before allocating the next player or retiring an older cached one. A fixed timer alone was insufficient. One upcoming YouTube player is prepared and the preceding player is retained silently for reverse navigation.

Repeated-seek decoder warmup in build 71 was unreliable and was removed. Build 72 was superseded before testing. Build 73 proved this physical iPhone supports playbackRate 0 with paused false, but the old preparation watchdog could still undo that hold. Build 74 added native scroll completion gating; build 75 completed the held-frame acknowledgement/watchdog cancellation and unsupported-device fallback. Neither repeated seeking nor direct media-element play on activation is in the release.

Build 75 was verified installed on the physical iPhone 13. Two consecutive three-forward-swipe sequences selected adjacent indices 0 -> 1 -> 2 -> 3 -> 4 -> 5 -> 6 without Play taps, skipped indices, or feed auto-advance during those sequences. First observed moving-frame times were 131, 131, 170, 157, 186, 229 ms after native drag-end commit. All six captured actual Mirroring audio output and had no active waiting events during the swipe windows. Afterward, a 12.0735-second clip ended and advanced automatically, verifying that Auto-play Next still works. The diagnostic build used a YouTube-only feed and an isolated inline renderer.

The matching YouTube renderer and player-loading module were then deployed to the actual API. The previous image was preserved for rollback. An initial startup health window was too short, so it rolled back; the candidate then passed an isolated server check and was activated with a longer startup allowance. The deployed API and public /health were verified healthy, and public embed HTML contained noorPreparedHeld/noorHoldYoutubeFrame. Other API source, database schemas, workers and web assets were not changed.

Build 76 used the normal all-platform feed and real HTTPS server embed pages, with bounded diagnostics only. Three consecutive manual forward YouTube swipes selected indices 1 -> 2 -> 3 -> 4 with no taps, skips or automatic feed advance during the sequence. First observed moving-frame times were 126, 135, 164 ms. All were earlier than the corresponding page-settled events. Each started on its own, all three real audio-output captures contained sound (RMS -13.19, -14.71, -19.52 dBFS), and no active waiting event occurred in the three swipe windows. An initial automatic 0 -> 1 advance occurred before the manual sequence and is excluded. The callbacks were sampled about every 70 ms, so these are first-observed bounds, not exact pixel-onset measurements.

Release version 1.0.1, build 77 removes the QA logger, frame observer, WebView debugging option and feed-order/filter instrumentation. It retains the normal feed and server embed path. Installed build 77 was verified on the same physical phone. A final three-forward-swipe UI/audio check reached three adjacent YouTube clips (OnePath Network, Reverted Muslims, Say Subhanallah), each starting without Play taps or an observed loading delay; actual audio-output captures contained sound in all three (RMS -14.22, -18.02, -16.01 dBFS). These final UI checks do not provide new numeric frame timings; the quantified production-path timings above are from build 76. The iPhone and App Store exports of build 77 have identical main.jsbundle SHA-256 7849ffce38efec75757257dd032a9b00dc4b24f8928bf2401f6cbe135a17034f.

All 146 tests, TypeScript, mobile lint and diff whitespace checks passed. Only after the physical-device passes, App Store version 1.0.1 was linked to build 77 and submitted. The verified submission state is WAITING_FOR_REVIEW; it is not a claim that Apple has approved or publicly released it. Public version 1.0/build 40 remains the existing store version until approval/release.

## Publication hold requested by the user

After the build 77 review submission, the user asked to wait because additional issues still need fixing. Review cancellation completed: version 1.0.1 is DEVELOPER_REJECTED and the review submission is COMPLETE. Version 1.0.1 was switched to releaseType MANUAL and that setting was verified. Do not resume publication based on the earlier swipe-test pass while this hold remains in force. The physical phone still has build 77; the server renderer is deployed. This hold concerns App Store publication, not a claim that the backend was rolled back.


## Feed correctness follow-up (build 82, publication remains held)

Playback is frozen: Player.tsx, audio-ownership.ts, exclusive-playback.ts,
provider-chrome.ts, youtube-player.js and player-loading.js are byte-identical
to the verified playback build. Do not undo prepared-frame playback.

The user demonstrated Reviver of islam's AI Muslimah clip showing
Sahih al-Bukhari 1412. Phone viewing history and its thumbnail identify
YouTube WT2c_NLJaVQ, video f091112b-e039-435c-bca1-3b0a3699180e.
It had no tombstone; it has now been reported with user authorization and
verified unavailable through the public API. Previously reported 8hC1Q9Xxe1c
shows the same teal character but Bukhari 5645, a different upload. Identical
titles/characters alone do not establish duplicate video content.

Feed changes: v3 full-library creator-balanced independent seeded shuffles,
no Shorts/community-only front tier; anonymous server-side stable seen keys
plus durable device history; record seen on actual playback without the old
two-second threshold; reject late page responses containing seen or blocked
identities; two-second global removal deltas prune cached cards while
preserving the current selection; stale-card reports accept the stable watch
key after metadata replacement, and imports/shared links honor those bans.
Privacy copy reflects anonymous server-side viewing history and deletion.

All 153 API/unit tests, mobile TypeScript and lint pass. A copy of the live
37,200-video database passed six pages/180 unique clips with growing history,
global bans, persistent viewer history and independent ordering. This is not
proof of exact video duration: title labels were used only to check that
non-Shorts-labelled videos are present; the old hard Shorts tier is removed.
App Store publication remains explicitly on hold.

Builds 79–81 explored preserving Home across About navigation after a
stop-acknowledgement error was observed with the original replace navigation.
The navigation experiment did not meet acceptance (scrolling failed after
return) and was fully reverted. Build 82 retains the original Shell and focus
behavior, as well as every frozen playback file. The separate About/Home
stop-acknowledgement issue remains a known limitation; do not describe this
feed fix as resolving that lifecycle issue or as App Store-ready.

Final installed candidate: iOS 1.0.1 build 82, verified with devicectl.
Three consecutive manual forward swipes (no Play taps, reverse navigation,
video skips or automatic advancement in the sequence): Sans Concessions ->
Noori -> Digital Mimbar -> Islamic Life Media. Each destination started
automatically and continued moving; four-second iPhone Mirroring audio-only
captures measured -14.39, -16.75 and -15.61 dBFS RMS respectively. Exact
swipe-to-first-moving-frame times were NOT instrumented on build 82; do not
reuse build 76's 126/135/164 ms as build 82 measurements or claim a new
zero-delay timing pass. Incoming previews were black during part of swipes
2 and 3, before the video was fully selected; this check does not establish
when their first moving frames appeared. Publication remains held.

The phone's 212 saved stable viewing keys all matched one anonymous server
history; a fresh 30-item feed for that same identity, without resending the
client history, contained zero seen keys. All 45 reported source entries were
verified unavailable. Matching web feed/privacy assets were deployed with
previous assets and a full directory backup retained.


## About/Home screen replacement fix — physical build 83

The user authorized fixing About/Home while preserving the working swipe
path and keeping the App Store held. Shell still uses route replacement;
the failed Home-retention experiments were not reapplied. Before replacing
Home, the feed becomes inactive and a new navigation-only stopForNavigation
method cancels pending foreground claims and awaits the existing owner's
revocation acknowledgement while the WebView is still mounted. Only then
may Shell replace the screen. Failed acknowledgements keep Home mounted
and allow retry. Same-page and duplicate navigation taps do not replace it.

The existing exclusive playback claim/release/queue methods are byte-for-byte
unchanged. Player.tsx, audio-ownership.ts, provider-chrome.ts, youtube-player.js
and player-loading.js are unchanged, as are the feed's native swipe, activation,
preload and scroll-settle sections. The only addition to exclusive-playback.ts
is the new navigation-only method. No backend, web or App Store deployment
was made for this navigation fix.

All 156 tests, TypeScript and mobile lint passed. New tests cover waiting for
a mounted player's acknowledgement, cancelling never-ready/preparing claims
and failing closed/retrying when silence is not acknowledged. Installed
version 1.0.1 build 83 was verified on the physical iPhone 13 using devicectl.

Three Home -> About -> Home cycles passed, using the bottom Home tab twice
and the header Back to videos button once. Each return started a fresh video
automatically without a Play tap and without the previous-stop error; moving
frames were observed on each. About audio captures had exactly zero nonzero
PCM samples in all three cycles. Returned Home clips measured -17.36, -23.70
and -13.79 dBFS RMS. These observations verify the tested navigation paths,
not every provider or every possible device state.

The initial swipe regression sequence was interrupted by automatic advance
and is excluded. A later continuous-recording sequence was three consecutive
manual adjacent swipes: Faris Al Hammadi -> Deen Dawah -> Islamic Guidance ->
Tadabbur Daily. No Play taps, reverse navigation, skipped clips or auto-advance
occurred within that sequence. The first two destinations played with sound
(-16.78 and -13.22 dBFS in sampled destination windows). The third still
showed a loading screen at a timestamped observation 3.881 seconds after
the gesture, and its sampled audio window was silent. It later recovered
without interaction; a later output capture measured -14.85 dBFS. Exact
first-moving-frame timings were not instrumented. This is NOT an all-three
immediate-playback pass. Do not attribute earlier build 76 timings to 83.

App Store version 1.0.1 remains DEVELOPER_REJECTED with MANUAL release,
verified read-only during this task. Do not upload, resubmit or release this
build while the user's publication hold remains in force.


## User-directed catalog reset: user-submitted sources only

The user explicitly requested removing automatically added channels and all
Snapchat imports, then clarified to preserve the 20 user-submitted channels.
Automatic discovery workers were stopped before preparing the cleanup. An
online database backup and a fresh stopped-service cutover backup were kept
on the server. All other 1,188 channels were removed, with 20,916 video rows
and 157,361 queued automatic imports. The 20 user channels, all 16,300 of
their video rows (verified by stable row/source digests), 46 bans and 264
server watched keys were preserved. No new bans were created for ordinary
automatic-catalog removal: a user can explicitly submit a former automatic
channel again, while genuinely reported videos remain banned.

Production policy now pins USER_IMPORTS_ONLY=true, DISCOVERY_ENABLED=false,
DISABLE_SNAPCHAT_IMPORTS=true and ENABLE_SNAPCHAT_PUBLIC=false. Discovery
functions and sync selection enforce user-only mode even if old discovery
flags are re-enabled. Snapchat submissions are rejected before import and
Snapchat is omitted from supported import sources. The removed catalog was
not restored during activation.

New and existing user-submitted channels retain checkpointed full public
history importing and new-upload polling. Their complete imported archive
is preserved past the previous 30-day expiry in maintenance, feed and embed
visibility. Provider-deleted/private/non-embeddable videos and report bans
still apply. Completed-channel refreshes no longer consume the request
reserve intended for new submissions and unfinished histories. Live audit
showed all 20 preserved channels' accessible history complete. Imports may
pause/resume under provider access and request allowances; this is not a
promise of instant unlimited import.

All 162 tests, mobile TypeScript/lint, and web export passed. Cleanup was
first tested on a database copy, including idempotency, feed eligibility and
preservation checks. Live checks confirmed zero automatic channels, zero
Snapchat channels, a working user-channel feed and HTTP 400 rejection of
Snapchat additions. Public web copy/privacy text was updated. API and
screening image: abb8f3d9111d96bbd7a89ba2d8d7eb5139d952a5fce71c9230a5ef2fe6c33c22.
Worker image with the completed-refresh quota-reserve refinement:
40498757390bbaeec4905da00d1652706704e5daf4cf0777738e55e34bd6b90c.
API additions always use firstPageOnly=true; their request allowance behavior
is unchanged by the worker-only refinement. Current image tag points to
the latter for future coordinated restarts.

No player, audio ownership, native feed gesture or renderer code changed
from build 83. Physical iPhone build 83 was not replaced during this server
policy change. The last three-swipe immediate-playback gate remains failed
on its third swipe as documented above; do not claim this catalog cleanup
fixes that delay. App Store publication remains on hold.


## Creator submission limit correction

The user hit the old shared-IP creator limit of 15 submissions/hour while
adding channels. The API now validates the guest identity before applying
a 300/hour per-guest creator limiter, with a separate 600/hour per-network
backstop and the existing 60/minute write limiter. Failed submissions are
not counted against the guest hourly allowance. The hourly user-limit error
includes retry minutes and retryAfterSeconds. Limits can be configured with
CREATOR_SUBMISSIONS_PER_HOUR / CREATOR_SUBMISSIONS_PER_IP_HOUR.

The API-only image 047b704540e0db8866a17de01260b74f45808055f0a50f3058b73e6c14fd9cd8
was deployed; the in-memory old hourly block cleared. No creator/video data
was deleted, no native or playback code changed, and the user-only/Snapchat
policy is preserved. All 166 tests, TypeScript and lint pass. New tests cover
16 newly submitted fixture channels, independent guests on one network,
failed/unauthorized requests, retry information and the network backstop.
Live validation used 16 successful repeat submissions of an existing
user-added channel, with created=false every time; no test channels were
added. The App Store was checked read-only and remains DEVELOPER_REJECTED
with MANUAL release. No App Store upload, submission or release occurred.


## Shared-video creator recognition and duplicate-result message

The user submitted a second video from an already-added creator and received
a new-creator-style message. The live catalog did not show duplicate known
YouTube identities or username/channel-ID aliases during the audit. The
waiting_quota response branch was overriding the existing-creator message
with generic Creator saved wording. Duplicate messages were also missing
when platform authorization was required or an existing source was updated.

The API now prioritizes created=false and always explicitly says This creator
is already added, while explaining quota/access/history status. YouTube video
resolution retains the official channel ID and channel title from the same
existing metadata response. addCreator matches that stable ID against an
existing username-based record, initializes known channel IDs immediately
even while import quota is paused, and fills placeholder names without
replacing the creator or resetting its history checkpoint. Display names
alone never identify a creator. New ordinary channel discovery remains off.

All 172 tests, TypeScript/lint and web export passed. Six focused regression
tests cover two distinct YouTube videos with a quota-paused import, an
existing @username alias, legacy missing channel IDs, full 130-video history
continuation including both shared clips, different accounts with the same
display name, and an existing TikTok username awaiting authorization. The
full-history fixture was strengthened and its six tests rerun successfully.

Live validation submitted two different real video links from Diyanet Center
of America, whose existing record was @diyanetamerica. Both returned HTTP 200,
created=false, the same original creator ID, and This creator is already
added. New uploads are checked automatically. No test channel was created.
The post-deployment audit still found no duplicate known identities/aliases,
zero automatic channels and zero Snapchat channels.

API image: 1ec61ab1b17af8050903f9a6e0f7ec9e03cf7649afe054666a86082f0d2b8cac.
The backend message fix applies immediately to the installed phone because
its existing Add creator screen displays the server message. The web dialog
heading also distinguishes Creator already added from Creator added. That
heading change is staged in native source for a future candidate; the phone
still has build 83. No native install or App Store update was performed.
All swipe/player/ownership/renderer files are unchanged. Store state was
verified read-only as DEVELOPER_REJECTED with MANUAL release; hold persists.
