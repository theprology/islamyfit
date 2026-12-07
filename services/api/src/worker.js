import { checkUserChannelLive } from "./user-channel-live.js";
import { refreshCreatorCountries } from "./country-metadata.js";
import { checkSnapchatAvailability } from "./snapchat-availability.js";
import { discoverSnapchatPublic } from "./snapchat-discovery.js";
import { config } from "./config.js";
import { openStore, quarantineUnchecked, publishQueuedCommunityVideos } from "./store.js";
import { tick } from "./sync.js";
import { discoverLive } from "./live-discovery.js";
import { discover } from "./discovery.js";
import { expireMetadata } from "./maintenance.js";
import { pollTelegram } from "./telegram.js";
import { rescheduleYoutubeQuota } from "./youtube-budget.js";
import { checkYouTubeAvailability } from "./youtube-availability.js";
const cfg = config(),
  db = openStore(cfg.dbPath);
quarantineUnchecked(db, cfg);
rescheduleYoutubeQuota(db, cfg);
let stopping = false;
let nextPlaybackCheck = 0;
let nextCountryCheck = 0;
process.on("SIGTERM", () => {
  stopping = true;
});
process.on("SIGINT", () => {
  stopping = true;
});
// Independent of long-running archive imports; only one live tick in flight.
const liveLoop = (async () => {
  while (!stopping) {
    try {
      const result = await checkUserChannelLive(db, cfg);
      if (result.channels || result.checked) console.log(JSON.stringify({ userChannelLive: result }));
    } catch { console.error("User channel live checks will retry."); }
    for (let i = 0; i < 30 && !stopping; i++) await new Promise(r => setTimeout(r, 1000));
  }
})();
console.log("Islamyfit synchronization worker started.");
while (!stopping) {
  try {
    expireMetadata(db);
    publishQueuedCommunityVideos(db, cfg);
    if (Date.now() >= nextCountryCheck) {
      nextCountryCheck = Date.now() + 3600000;
      try {
        await refreshCreatorCountries(db, cfg);
      } catch {}
    }
    if (Date.now() >= nextPlaybackCheck) {
      nextPlaybackCheck = Date.now() + 60000;
      try {
        const result = await checkYouTubeAvailability(db, cfg);
        if (result.checked)
          console.log(
            JSON.stringify({
              playbackChecked: result.checked,
              unavailable: result.unavailable,
            }),
          );
      } catch (error) {
        // Preserve the library on network/quota failures and respect import limits.
        nextPlaybackCheck = Number.isFinite(error.retryAt)
          ? Math.max(Date.now() + 60000, error.retryAt)
          : Date.now() + 3600000;
      }
    }
    try {
      await discoverLive(db, cfg);
    } catch {
      console.error("Live discovery will retry on its next scheduled run.");
    }
    await discover(db, cfg);
    const snapchatDiscovery = await discoverSnapchatPublic(db, cfg);
    if (!snapchatDiscovery.skipped)
      console.log(JSON.stringify({ snapchatDiscovery }));
    const results = await tick(db, cfg);
    await checkSnapchatAvailability(db, cfg);
    try {
      await pollTelegram(db, cfg);
    } catch {
      console.error(
        "Telegram polling failed; check bot authorization and webhook conflicts.",
      );
    }
    if (results.length)
      console.log(
        JSON.stringify({
          at: new Date().toISOString(),
          jobs: results.length,
          failed: results.filter((r) => r.error).length,
        }),
      );
  } catch {
    console.error("Worker tick failed; retrying.");
  }
  for (let i = 0; i < 30 && !stopping; i++)
    await new Promise((r) => setTimeout(r, 1000));
}
await liveLoop;
db.close();
