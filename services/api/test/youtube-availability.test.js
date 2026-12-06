import test from "node:test";
import assert from "node:assert/strict";
import { openStore, saveVideo, visibleVideo } from "../src/store.js";
import { feedPage } from "../src/feed.js";
import { checkYouTubeAvailability } from "../src/youtube-availability.js";
const cfg = {
  demo: false,
  aiFiltering: false,
  env: { YOUTUBE_API_KEY: "test" },
};
test("official status checks exclude deleted, private, age-restricted and non-embeddable videos; successful rechecks restore eligible videos", async () => {
  const db = openStore(":memory:");
  for (const remoteId of [
    "good",
    "deleted",
    "private",
    "restricted",
    "noembed",
    "upcoming",
  ])
    saveVideo(db, {
      platform: "youtube",
      remoteId,
      title: remoteId,
      url: `https://www.youtube.com/watch?v=${remoteId}`,
    });
  const status = { embeddable: true, privacyStatus: "public" };
  const fetchJson = async () => ({
    items: [
      { id: "good", status },
      { id: "private", status: { ...status, privacyStatus: "private" } },
      {
        id: "restricted",
        status,
        contentDetails: { contentRating: { ytRating: "ytAgeRestricted" } },
      },
      { id: "noembed", status: { ...status, embeddable: false } },
      { id: "upcoming", status, snippet: { liveBroadcastContent: "upcoming" } },
    ],
  });
  assert.deepEqual(await checkYouTubeAvailability(db, cfg, { fetchJson }), {
    checked: 6,
    unavailable: 5,
  });
  let page = feedPage(db, cfg, { limit: 30 });
  assert.deepEqual(
    page.page.map((v) => v.remote_id),
    ["good"],
  );
  const deleted = db
    .prepare("SELECT * FROM videos WHERE remote_id='deleted'")
    .get();
  assert.equal(visibleVideo(db, deleted.id), undefined);
  // Reimporting the same item cannot override a provider-confirmed exclusion.
  saveVideo(db, {
    platform: "youtube",
    remoteId: "deleted",
    title: "deleted",
    url: "https://www.youtube.com/watch?v=deleted",
  });
  assert.equal(visibleVideo(db, deleted.id), undefined);
  const later = Date.now() + 86401000;
  await checkYouTubeAvailability(db, cfg, {
    now: later,
    fetchJson: async () => ({
      items: ["good", "deleted"].map((id) => ({ id, status })),
    }),
  });
  assert.ok(visibleVideo(db, deleted.id));
  db.close();
});
test("failed provider responses never exclude the library", async () => {
  const db = openStore(":memory:");
  saveVideo(db, {
    platform: "youtube",
    remoteId: "good",
    title: "good",
    url: "https://www.youtube.com/watch?v=good",
  });
  await assert.rejects(
    checkYouTubeAvailability(db, cfg, {
      fetchJson: async () => ({ error: { code: 403 } }),
    }),
  );
  assert.equal(db.prepare("SELECT count(*) n FROM playback_checks").get().n, 0);
  assert.equal(feedPage(db, cfg, { limit: 30 }).page.length, 1);
  db.close();
});
