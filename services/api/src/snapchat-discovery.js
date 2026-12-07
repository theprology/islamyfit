import { fetchPublicPage } from "./public-web.js";
import { snapchatMetadata, snapchatLink } from "./snapchat-source.js";
import { addCreator, queueVideo, sourceIdentity } from "./store.js";
import { availability } from "./platforms.js";

export const snapchatTopics = [
  "quran",
  "islamicreminder",
  "islamicmotivation",
  "islam",
  "muslim",
  "hadith",
  "dua",
  "salah",
  "ramadan",
  "quranrecitation",
  "islamic",
  "allah",
  "islamicquotes",
  "islamiclecture",
  "qurantranslation",
  "sunnah",
  "dhikr",
  "dawah",
  "surah",
  "tafsir",
  "makkah",
  "madinah",
  "jummah",
  "islamichistory",
];
const pagesPerPass = 6;

// Snapchat publishes these topic pages for public web discovery and embeds.
// This does not grant the allowlist-only API or access to private content.
export async function discoverSnapchatPublic(
  db,
  cfg,
  fetchPage = fetchPublicPage,
  { now = Date.now() } = {},
) {
  if (cfg.env.USER_IMPORTS_ONLY === "true" || cfg.env.DISABLE_SNAPCHAT_IMPORTS === "true" || cfg.env.ENABLE_SNAPCHAT_PUBLIC !== "true" || !cfg.aiFiltering)
    return { skipped: true };
  const state = db
    .prepare("SELECT value FROM worker_state WHERE key='snapchat-public-next'")
    .get();
  if (Number(state?.value || 0) > now) return { skipped: true };
  db.prepare(
    "INSERT INTO worker_state(key,value) VALUES('snapchat-public-next',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
  ).run(
    String(now + Number(cfg.env.DISCOVERY_INTERVAL_SECONDS || 21600) * 1000),
  );
  const savedCursor = Number(
    db
      .prepare(
        "SELECT value FROM worker_state WHERE key='snapchat-public-topic-cursor'",
      )
      .get()?.value || 0,
  );
  const start =
    Number.isSafeInteger(savedCursor) && savedCursor >= 0
      ? savedCursor % snapchatTopics.length
      : 0;
  const topics = Array.from(
    { length: pagesPerPass },
    (_, i) => snapchatTopics[(start + i) % snapchatTopics.length],
  );
  let queued = 0,
    creators = 0,
    pages = 0,
    candidates = 0,
    failed = 0;
  for (const topic of topics) {
    try {
      const url = `https://www.snapchat.com/tag/${topic}`;
      const page = await fetchPage(url, { maxBytes: 4000000 });
      if (
        new URL(page.url).origin !== "https://www.snapchat.com" ||
        new URL(page.url).pathname !== `/tag/${topic}`
      )
        continue;
      const data = snapchatMetadata(page.body);
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const v of data.videos) {
          const profile = snapchatLink(`https://www.snapchat.com/@${v.owner}`);
          const result = addCreator(
            db,
            {
              platform: "snapchat",
              key: `snapchat:${v.owner}`,
              handle: `@${v.owner}`,
              name: v.creatorName,
              canonicalUrl: profile.url,
              sourceConfig: { seeds: [v.url] },
            },
            availability("snapchat", cfg),
          );
          if (result.created) creators++;
          const { owner, creatorName, ...video } = v;
          candidates++;
          const candidate = {
            ...video,
            creatorId: result.creator.id,
            platform: "snapchat",
          };
          const key = sourceIdentity(candidate);
          const existed = db
            .prepare("SELECT 1 FROM import_queue WHERE source_key=?")
            .get(key);
          queueVideo(db, candidate, cfg);
          if (
            !existed &&
            db.prepare("SELECT 1 FROM import_queue WHERE source_key=?").get(key)
          )
            queued++;
        }
        db.exec("COMMIT");
        pages++;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    } catch {
      failed++;
    }
  }
  const result = { queued, creators, pages, candidates, failed, topics };
  const saveState = db.prepare(
    "INSERT INTO worker_state(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
  );
  saveState.run(
    "snapchat-public-topic-cursor",
    String((start + pagesPerPass) % snapchatTopics.length),
  );
  saveState.run("snapchat-public-last", JSON.stringify({ at: now, ...result }));
  return result;
}
