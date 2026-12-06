import test from "node:test";
import assert from "node:assert/strict";
import { openStore } from "../src/store.js";
import { config } from "../src/config.js";
import { discover } from "../src/discovery.js";
import { discoverYouTube } from "../src/adapters.js";
import { youtubeBudget } from "../src/youtube-budget.js";
test("discovery saves pagination and caps searches across restarts", async () => {
  const db = openStore(":memory:");
  const cfg = config({
    DISCOVERY_ENABLED: "true",
    YOUTUBE_API_KEY: "test",
    DISCOVERY_QUERIES: "Quran",
    DISCOVERY_SEARCHES_PER_DAY: "1",
  });
  let calls = 0;
  await discover(db, cfg, async () => {
    calls++;
    const list = [{ url: "https://youtube.com/@one" }];
    list.nextCursor = "next";
    return list;
  });
  assert.equal(
    db.prepare("SELECT cursor FROM discovery_progress").get().cursor,
    "next",
  );
  db.exec("UPDATE discovery_jobs SET next_run=0");
  await discover(db, cfg, async () => {
    calls++;
    return [];
  });
  assert.equal(calls, 1);
  assert.equal(
    db.prepare("SELECT lease_until FROM discovery_jobs").get().lease_until,
    0,
  );
  db.close();
});
test("video discovery extracts and deduplicates actual channel IDs", async () => {
  const cfg = config({ YOUTUBE_API_KEY: "test" });
  const id = "UCabcdefghijklmnopqrstuv";
  const result = await discoverYouTube(
    "Quran",
    cfg,
    async (url) => {
      assert.equal(new URL(url).searchParams.get("type"), "video");
      assert.equal(new URL(url).searchParams.get("pageToken"), "next");
      return {
        nextPageToken: "more",
        items: [
          { snippet: { channelId: id } },
          { snippet: { channelId: id } },
          { snippet: { channelId: "bad" } },
        ],
      };
    },
    { cursor: "next" },
  );
  assert.equal(result.length, 1);
  assert.equal(result.nextCursor, "more");
});
test("classification backlog pauses discovery and exhausted import budget blocks requests", async () => {
  const db = openStore(":memory:");
  const cfg = config({
    DISCOVERY_ENABLED: "true",
    YOUTUBE_API_KEY: "test",
    AI_FILTER_ENABLED: "true",
    DISCOVERY_MAX_PENDING: "0",
    DISCOVERY_MIN_CREATORS: "0",
    YOUTUBE_REQUESTS_PER_DAY: "1",
  });
  await discover(db, cfg, () => {
    throw Error("must not search");
  });
  assert.equal(
    db.prepare("SELECT count(*) AS n FROM discovery_calls").get().n,
    0,
  );
  db.prepare("INSERT INTO youtube_calls(at) VALUES(?)").run(Date.now());
  await assert.rejects(
    youtubeBudget(db, cfg)("https://www.googleapis.com/youtube/v3/videos"),
    /Daily import limit/,
  );
  db.close();
});
