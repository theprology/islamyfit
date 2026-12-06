# iPhone swipe playback handoff

The next YouTube video should play immediately after one manual swipe, without a tap or skip. Confirm the installed build and validate consecutive real swipes on iPhone 13 before updating the App Store.

The drag-end handler in `apps/mobile/src/app/index.tsx` selects the next reel. The app mounts one upcoming iOS YouTube WebView. `apps/mobile/src/components/Player.tsx` activates it through `window.noorPlay`. The YouTube embed and startup recovery are in `services/api/src/youtube-player.js`.

On the last three measured build 50 swipes, the player was ready 3.6–7.8 seconds early, with 0% of the media buffered at activation. YouTube reported playback 1.8–2.4 seconds after the play request. Earlier iframe creation, connection warmup, paused seek, direct load on activation, and removing automatic retries failed to make playback immediate. The test variants were isolated. No App Store update was submitted for them.

This snapshot contains current mobile and API source, including local changes. It excludes generated apps, signing assets, environment secrets, recordings, and temporary test pages.
