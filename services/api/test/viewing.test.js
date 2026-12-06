import test from "node:test";
import assert from "node:assert/strict";
import { openStore, saveVideo, visibleVideo } from "../src/store.js";
import { feedPage } from "../src/feed.js";
import { discoverLive } from "../src/live-discovery.js";
const cfg = {
  demo: false,
  aiFiltering: true,
  env: { YOUTUBE_API_KEY: "test", DISCOVERY_ENABLED: "true", AI_MODEL: "test" },
};
test("language and live feed filters retain the approval gate and bind pagination to preferences", () => {
  const db = openStore(":memory:");
  for (let i = 0; i < 5; i++) {
    const video = {
      platform: "youtube",
      remoteId: String(i),
      title: "Quran",
      url: "https://youtube.com",
      audioLanguage: i === 3 ? "ar-SA" : i === 4 ? null : "en-US",
      broadcastStatus: i === 2 ? "upcoming" : "live",
    };
    saveVideo(db, video);
    if (i !== 1)
      db.prepare(
        "INSERT INTO content_checks(source_key,fingerprint,decision,model,checked_at) VALUES(?,?,?,?,?)",
      ).run("youtube:" + i, "test", "allow", "test", Date.now());
  }
  assert.equal(
    feedPage(db, cfg, { limit: 10, language: "en", live: true }).page.length,
    1,
  );
  assert.equal(
    feedPage(db, cfg, { limit: 10, language: "ar", live: true }).page[0]
      .audio_language,
    "ar",
  );
  assert.equal(
    feedPage(db, cfg, { limit: 10, language: "unknown" }).page.length,
    1,
  );
  const upcoming = db
    .prepare("SELECT id FROM videos WHERE remote_id='2'")
    .get();
  assert.equal(visibleVideo(db, upcoming.id, true), undefined);
  const page = feedPage(db, cfg, { limit: 1, live: true });
  assert.ok(page.nextCursor);
  assert.throws(
    () =>
      feedPage(db, cfg, {
        limit: 1,
        cursor: page.nextCursor,
        language: "ar",
        live: true,
      }),
    /Invalid feed cursor/,
  );
  db.close();
});
test("live discovery shares search allowance, verifies current broadcasts and queues AI screening before import", async () => {
  const db = openStore(":memory:");
  const channel = "UC" + "a".repeat(22);
  let calls = 0;
  const result = await discoverLive(db, cfg, {
    fetchJson: async (url) => {
      calls++;
      const parsed = new URL(url);
      if (parsed.pathname.endsWith("/search")) {
        assert.equal(parsed.searchParams.get("eventType"), "live");
        return {
          items: [
            { id: { videoId: "abcdefghijk" } },
            { id: { videoId: "12345678901" } },
          ],
        };
      }
      return {
        items: [
          {
            id: "abcdefghijk",
            snippet: {
              channelId: channel,
              channelTitle: "Quran",
              title: "Quran recitation",
              liveBroadcastContent: "live",
              defaultAudioLanguage: "ar",
            },
            status: { embeddable: true, privacyStatus: "public" },
          },
          {
            id: "12345678901",
            snippet: { liveBroadcastContent: "upcoming" },
            status: { embeddable: true, privacyStatus: "public" },
          },
        ],
      };
    },
  });
  assert.equal(result.queued, 1);
  assert.equal(calls, 2);
  assert.equal(db.prepare("SELECT count(*) n FROM videos").get().n, 0);
  assert.equal(
    JSON.parse(db.prepare("SELECT payload FROM import_queue").get().payload)
      .broadcastStatus,
    "live",
  );
  assert.equal(db.prepare("SELECT count(*) n FROM discovery_calls").get().n, 1);
  await discoverLive(db, cfg, {
    fetchJson: async () => {
      throw Error("should not repeat");
    },
  });
  db.close();
});

test("Worldwide is default; multiple creator countries combine with language and stable pagination", () => {
  const db = openStore(":memory:");
  const publicCfg = { demo: false, aiFiltering: false };
  for (const [id, country, language] of [
    ["a", "US", "en"],
    ["b", "AL", "sq"],
    ["c", "AL", "en"],
    ["d", "CN", "zh"],
    ["e", null, "en"],
    ["f", "US", "zh"],
  ])
    saveVideo(db, {
      platform: "youtube",
      remoteId: id,
      title: "Quran",
      url: "https://www.youtube.com/watch?v=" + id,
      sourceCountry: country,
      audioLanguage: language,
    });
  const list = (opts) =>
    feedPage(db, publicCfg, { limit: 20, ...opts })
      .page.map((v) => v.remote_id)
      .sort();
  assert.equal(list({}).length, 6);
  assert.deepEqual(list({ countries: ["US", "AL"] }), ["a", "b", "c", "f"]);
  assert.deepEqual(list({ countries: ["US", "AL"], language: "en" }), [
    "a",
    "c",
  ]);
  assert.deepEqual(list({ language: "en" }), ["a", "c", "e"]);
  assert.deepEqual(list({ language: "sq" }), ["b"]);
  const page = feedPage(db, publicCfg, {
    limit: 1,
    countries: ["US", "AL"],
    language: "en",
  });
  assert.ok(page.nextCursor);
  assert.equal(
    feedPage(db, publicCfg, {
      limit: 1,
      countries: ["AL", "US"],
      language: "en",
      cursor: page.nextCursor,
    }).page.length,
    1,
  );
  assert.throws(
    () =>
      feedPage(db, publicCfg, {
        limit: 1,
        countries: ["AL"],
        language: "en",
        cursor: page.nextCursor,
      }),
    /Invalid feed cursor/,
  );
  assert.throws(() => list({ countries: ["US');--"] }), /Invalid countries/);
  db.close();
});

test("Country backfill uses declared platform metadata and preserves unknown without guessing", async () => {
  const { refreshCreatorCountries } =
    await import("../src/country-metadata.js");
  const { addCreator } = await import("../src/store.js");
  const db = openStore(":memory:");
  const c = addCreator(
    db,
    {
      platform: "youtube",
      key: "youtube:@test",
      handle: "@test",
      canonicalUrl: "https://www.youtube.com/@test",
    },
    { state: "active", message: "" },
  ).creator;
  db.prepare("UPDATE creators SET remote_id=? WHERE id=?").run(
    "UC" + "a".repeat(22),
    c.id,
  );
  saveVideo(db, {
    platform: "youtube",
    creatorId: c.id,
    remoteId: "clip",
    title: "Quran",
    url: "https://www.youtube.com/watch?v=clip",
    audioLanguage: "zh",
  });
  const r = await refreshCreatorCountries(
    db,
    { env: { YOUTUBE_API_KEY: "test" } },
    {
      fetchJson: async (url) => {
        assert.equal(new URL(url).searchParams.get("part"), "snippet");
        return {
          items: [{ id: "UC" + "a".repeat(22), snippet: { country: "US" } }],
        };
      },
    },
  );
  assert.equal(r.checked, 1);
  const v = db
    .prepare("SELECT source_country,audio_language FROM videos")
    .get();
  assert.equal(v.source_country, "US");
  assert.equal(v.audio_language, "zh");
  assert.equal(
    (
      await refreshCreatorCountries(
        db,
        { env: { YOUTUBE_API_KEY: "test" } },
        {
          fetchJson: () => {
            throw Error("should not recheck");
          },
        },
      )
    ).checked,
    0,
  );
  db.close();
});

test("refresh uses a new mix and recent views stay excluded through pagination", () => {
  const db = openStore(":memory:");
  for (let i = 0; i < 40; i++)
    saveVideo(db, {
      platform: "youtube",
      remoteId: `fresh-${i}`,
      title: "Quran",
      url: "https://youtube.com",
      demo: true,
    });
  const options = { limit: 5 };
  const first = feedPage(db, { demo: true }, options);
  const second = feedPage(db, { demo: true }, options);
  assert.notEqual(
    JSON.parse(Buffer.from(first.nextCursor, "base64url")).seed,
    JSON.parse(Buffer.from(second.nextCursor, "base64url")).seed,
  );
  const exclude = first.page.map((v) => v.id);
  let cursor = null;
  const seen = new Set();
  do {
    const result = feedPage(
      db,
      { demo: true },
      { ...options, exclude, cursor },
    );
    for (const v of result.page) {
      assert.ok(!exclude.includes(v.id));
      assert.ok(!seen.has(v.id));
      seen.add(v.id);
    }
    cursor = result.nextCursor;
  } while (cursor);
  assert.equal(seen.size, 35);
  db.close();
});

test("favourite creators appear at 75-video intervals and their library remains directly browsable", async () => {
  const { addCreator } = await import("../src/store.js");
  const { parseProfile } = await import("../src/platforms.js");
  const db = openStore(":memory:");
  let favorite;
  for (let i = 0; i < 81; i++) {
    const c = addCreator(db, parseProfile(`https://youtube.com/@spacing${i}`), {
      state: "ready",
      message: "",
    }).creator;
    if (!i) favorite = c.id;
    for (let j = 0; j < (i ? 3 : 4); j++)
      saveVideo(db, {
        creatorId: c.id,
        platform: "youtube",
        remoteId: `space-${i}-${j}`,
        title: "Quran",
        url: "https://youtube.com",
        demo: true,
      });
  }
  let cursor = null;
  const all = [];
  do {
    const result = feedPage(
      db,
      { demo: true },
      { limit: 13, favorites: [favorite], cursor },
    );
    all.push(...result.page);
    cursor = result.nextCursor;
  } while (cursor);
  assert.equal(new Set(all.map((v) => v.id)).size, 244);
  assert.deepEqual(
    all
      .map((v, i) => (v.creator_id === favorite ? i + 1 : null))
      .filter(Boolean),
    [75, 150, 225, 244],
  );
  assert.equal(
    feedPage(db, { demo: true }, { limit: 10, creator: favorite }).page.length,
    4,
  );
  const first = feedPage(
    db,
    { demo: true },
    { limit: 5, favorites: [favorite] },
  );
  assert.throws(
    () => feedPage(db, { demo: true }, { limit: 5, cursor: first.nextCursor }),
    /Invalid feed cursor/,
  );
  const recent = all.slice(0, 10).map((v) => v.id);
  const recentlySeenCreators = new Set(
    all.slice(0, 10).map((v) => v.creator_id),
  );
  assert.ok(
    feedPage(db, { demo: true }, { limit: 30, exclude: recent }).page.every(
      (v) => !recentlySeenCreators.has(v.creator_id),
    ),
  );
  db.close();
});
