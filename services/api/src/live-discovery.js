import { youtubeBudget, youtubeRetryAt } from "./youtube-budget.js";
import { addCreator, queueVideo, saveVideo } from "./store.js";
import { parseProfile, availability } from "./platforms.js";
import { audioLanguage } from "./video-metadata.js";

// Discover stream metadata, never copy or proxy the video. Share the normal
// search/request allowance and screen candidates before admitting them.
export async function discoverLive(
  db,
  cfg,
  { now = Date.now(), fetchJson = youtubeBudget(db, cfg) } = {},
) {
  if (cfg.env.USER_IMPORTS_ONLY === "true" || cfg.env.DISCOVERY_ENABLED !== "true" || !cfg.env.YOUTUBE_API_KEY)
    return { queued: 0 };
  const key = "youtube-live-discovery";
  if (
    Number(
      db.prepare("SELECT value FROM worker_state WHERE key=?").get(key)
        ?.value || 0,
    ) > now ||
    youtubeRetryAt(db, cfg, now) > now
  )
    return { queued: 0 };
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("DELETE FROM discovery_calls WHERE at<?").run(now - 86400000);
    const used = db.prepare("SELECT count(*) n FROM discovery_calls").get().n;
    const limit = Math.max(
      1,
      Math.min(24, Number(cfg.env.DISCOVERY_SEARCHES_PER_DAY || 20)),
    );
    if (used >= limit) {
      db.exec("COMMIT");
      return { queued: 0 };
    }
    db.prepare("INSERT INTO discovery_calls(at) VALUES(?)").run(now);
    db.prepare(
      "INSERT INTO worker_state(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    ).run(key, String(now + 21600000));
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  const endpoint = (path, fields) => {
    const url = new URL(`https://www.googleapis.com/youtube/v3/${path}`);
    url.search = new URLSearchParams({
      ...fields,
      key: cfg.env.YOUTUBE_API_KEY,
    }).toString();
    return url.href;
  };
  const search = await fetchJson(
    endpoint("search", {
      part: "snippet",
      q: "Quran Islamic live",
      type: "video",
      eventType: "live",
      videoEmbeddable: "true",
      safeSearch: "strict",
      maxResults: "25",
    }),
  );
  if (!Array.isArray(search.items) || search.error)
    throw new Error("Live discovery failed.");
  const ids = search.items
    .map((item) => item.id?.videoId)
    .filter((id) => /^[\w-]{11}$/.test(id));
  if (!ids.length) return { queued: 0 };
  const details = await fetchJson(
    endpoint("videos", {
      part: "snippet,status,contentDetails",
      id: ids.join(","),
    }),
  );
  if (!Array.isArray(details.items) || details.error)
    throw new Error("Live discovery failed.");
  let queued = 0;
  for (const item of details.items) {
    const snippet = item.snippet;
    if (
      !ids.includes(item.id) ||
      snippet?.liveBroadcastContent !== "live" ||
      !/^UC[\w-]{22}$/.test(snippet.channelId) ||
      item.status?.privacyStatus !== "public" ||
      !item.status?.embeddable ||
      item.contentDetails?.contentRating?.ytRating === "ytAgeRestricted"
    )
      continue;
    let creator = db
      .prepare(
        "SELECT * FROM creators WHERE platform='youtube' AND remote_id=?",
      )
      .get(snippet.channelId);
    if (!creator) {
      const result = addCreator(
        db,
        parseProfile(`https://www.youtube.com/channel/${snippet.channelId}`),
        availability("youtube", cfg),
      );
      creator = result.creator;
      db.prepare("UPDATE creators SET name=?,remote_id=? WHERE id=?").run(
        String(snippet.channelTitle || "YouTube creator").slice(0, 300),
        snippet.channelId,
        creator.id,
      );
    }
    const video = {
      creatorId: creator.id,
      platform: "youtube",
      remoteId: item.id,
      title: snippet.title,
      description: snippet.description,
      url: `https://www.youtube.com/watch?v=${item.id}`,
      thumbnail: snippet.thumbnails?.high?.url || null,
      publishedAt: Date.parse(snippet.publishedAt) || now,
      audioLanguage: audioLanguage(snippet.defaultAudioLanguage),
      broadcastStatus: "live",
    };
    if (cfg.aiFiltering) queueVideo(db, video, cfg);
    else saveVideo(db, video);
    queued++;
  }
  return { queued };
}
