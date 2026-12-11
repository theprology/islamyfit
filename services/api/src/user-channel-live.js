import { creatorIsBlocked } from "./creator-blocks.js";
import { load } from "cheerio";
import { fetchPublicPage } from "./public-web.js";
import { publicYouTubeVideo, youtubeRequest } from "./adapters.js";
import { youtubeLiveBudget } from "./youtube-budget.js";
import { publishSharedVideo } from "./store.js";

const channelId = /^UC[\w-]{22}$/;
const videoId = /^[\w-]{11}$/;
// Read inert JSON only. Never execute scripts from a channel page.
function initialJson(html, name) {
  const start = html.search(new RegExp(`(?:var\\s+${name}\\s*=|window\\["${name}"\\]\\s*=)\\s*\\{`));
  if (start < 0) return null;
  const first = html.indexOf("{", start);
  let depth = 0, quoted = false, escaped = false;
  for (let i = first; i < html.length; i++) {
    const c = html[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) {
      try { return JSON.parse(html.slice(first, i + 1)); } catch { return null; }
    }
  }
  return null;
}
export function liveCandidates(html, owner) {
  if (typeof html !== "string" || html.length > 5_000_000 || !channelId.test(owner)) return [];
  const data = initialJson(html, "ytInitialData");
  const player = initialJson(html, "ytInitialPlayerResponse");
  const canonical = load(html)('link[rel="canonical"]').attr("href");
  const identity = data?.metadata?.channelMetadataRenderer?.externalId;
  const expected = `https://www.youtube.com/channel/${owner}`;
  // Bot-restricted watch pages can omit channel/player metadata while retaining
  // the current watch endpoint. It is only a hint: videos.list must prove owner.
  const watchId = data?.currentVideoEndpoint?.watchEndpoint?.videoId;
  if (identity ? identity !== owner : canonical !== expected && player?.videoDetails?.channelId !== owner && !videoId.test(watchId || "")) return [];
  const ids = new Set(videoId.test(watchId || "") ? [watchId] : []);
  if (player?.videoDetails?.channelId === owner && player?.microformat?.playerMicroformatRenderer?.liveBroadcastDetails?.isLiveNow === true)
    ids.add(player.videoDetails.videoId);
  const stack = [data];
  let visited = 0;
  while (stack.length && visited++ < 100000) {
    const node = stack.pop();
    if (!node || typeof node !== "object") continue;
    const renderer = node.videoRenderer || node.gridVideoRenderer || node.compactVideoRenderer || node.lockupViewModel;
    if (renderer) {
      const badges = JSON.stringify([renderer.badges, renderer.thumbnailOverlays, renderer.contentImage]);
      if (/"(?:style|badgeStyle)":"(?:LIVE|BADGE_STYLE_TYPE_LIVE_NOW)"/.test(badges))
        ids.add(renderer.videoId || renderer.contentId);
    }
    for (const value of Object.values(node)) if (value && typeof value === "object") stack.push(value);
  }
  return [...ids].filter(id => videoId.test(id)).slice(0, 12);
}
function tables(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS user_live_channels(creator_id TEXT PRIMARY KEY, next_check INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS user_live_videos(creator_id TEXT NOT NULL,remote_id TEXT NOT NULL,checked_at INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(creator_id,remote_id));`);
}
// This watcher can only publish for an existing, explicitly user-added channel.
// It does not search topics, add creators, or download broadcast media.
export async function checkUserChannelLive(db, cfg, {
  now = Date.now(), fetchPage = fetchPublicPage, fetchJson,
} = {}) {
  if (!cfg.env.YOUTUBE_API_KEY || cfg.env.USER_CHANNEL_LIVE_ENABLED === "false") return { channels: 0, checked: 0, live: 0 };
  tables(db);
  db.exec(`DELETE FROM user_live_channels WHERE creator_id NOT IN (SELECT c.id FROM creators c JOIN worker_state w ON w.key='user-import:'||c.id WHERE c.platform='youtube' AND NOT EXISTS(SELECT 1 FROM worker_state blocked WHERE blocked.key='blocked-creator:'||c.id));
    DELETE FROM user_live_videos WHERE creator_id NOT IN (SELECT c.id FROM creators c JOIN worker_state w ON w.key='user-import:'||c.id WHERE c.platform='youtube' AND NOT EXISTS(SELECT 1 FROM worker_state blocked WHERE blocked.key='blocked-creator:'||c.id));`);
  db.prepare(`INSERT OR IGNORE INTO user_live_channels(creator_id) SELECT c.id FROM creators c JOIN worker_state w ON w.key='user-import:'||c.id WHERE c.platform='youtube' AND NOT EXISTS(SELECT 1 FROM worker_state blocked WHERE blocked.key='blocked-creator:'||c.id)`).run();
  const creators = db.prepare(`SELECT c.*,s.next_check FROM user_live_channels s JOIN creators c ON c.id=s.creator_id WHERE NOT EXISTS(SELECT 1 FROM worker_state blocked WHERE blocked.key='blocked-creator:'||c.id) AND s.next_check<=? ORDER BY s.next_check,c.id LIMIT 12`).all(now);
  let cursor = 0;
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (cursor < creators.length) {
      const c = creators[cursor++];
      const owner = c.remote_id || c.handle?.replace(/^channel\//, "");
      db.prepare("UPDATE user_live_channels SET next_check=? WHERE creator_id=?").run(now + 300000, c.id);
      if (!channelId.test(owner || "")) continue;
      try {
        const page = await fetchPage(`https://www.youtube.com/channel/${owner}/live`, { maxBytes: 5_000_000 });
        if (!/^https:\/\/(?:www\.)?youtube\.com\//.test(page.url)) continue;
        for (const id of liveCandidates(page.body, owner))
          db.prepare("INSERT OR IGNORE INTO user_live_videos(creator_id,remote_id) VALUES(?,?)").run(c.id, id);
      } catch {
        db.prepare("UPDATE user_live_channels SET next_check=? WHERE creator_id=?").run(now + 120000, c.id);
      }
    }
  }));
  // Include streams imported through another path, so their end is checked too.
  db.exec(`INSERT OR IGNORE INTO user_live_videos(creator_id,remote_id)
    SELECT v.creator_id,v.remote_id FROM videos v JOIN worker_state w ON w.key='user-import:'||v.creator_id WHERE v.platform='youtube' AND v.broadcast_status='live'`);
  const gate = Number(db.prepare("SELECT value FROM worker_state WHERE key='user-live-metadata-next'").get()?.value || 0);
  if (gate > now) return { channels: creators.length, checked: 0, live: 0 };
  const rows = db.prepare(`SELECT l.*,COALESCE(c.remote_id,CASE WHEN c.handle LIKE 'channel/%' THEN substr(c.handle,9) END) owner FROM user_live_videos l JOIN creators c ON c.id=l.creator_id JOIN worker_state w ON w.key='user-import:'||c.id WHERE c.platform='youtube' AND NOT EXISTS(SELECT 1 FROM worker_state blocked WHERE blocked.key='blocked-creator:'||c.id) AND l.checked_at<=? ORDER BY l.checked_at,l.remote_id LIMIT 50`).all(now - 120000);
  if (!rows.length) return { channels: creators.length, checked: 0, live: 0 };
  db.prepare("INSERT OR REPLACE INTO worker_state(key,value) VALUES('user-live-metadata-next',?)").run(String(now + 120000));
  const result = await youtubeRequest(fetchJson || youtubeLiveBudget(db,cfg), cfg.env.YOUTUBE_API_KEY, "videos", {
    part: "snippet,status,contentDetails,liveStreamingDetails", id: [...new Set(rows.map(r => r.remote_id))].join(","),
  });
  if (!Array.isArray(result.items) || result.error) throw new Error("Live status unavailable");
  const items = new Map(result.items.map(v => [v.id,v]));
  let live = 0;
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("INSERT OR REPLACE INTO worker_state(key,value) VALUES('user-live-metadata-next',?)").run(String(now + 120000));
    for (const row of rows) {
      const item = items.get(row.remote_id);
      const stillAdded = db.prepare("SELECT COALESCE(c.remote_id,CASE WHEN c.handle LIKE 'channel/%' THEN substr(c.handle,9) END) remote_id FROM creators c JOIN worker_state w ON w.key='user-import:'||c.id WHERE c.id=? AND c.platform='youtube' AND NOT EXISTS(SELECT 1 FROM worker_state blocked WHERE blocked.key='blocked-creator:'||c.id)").get(row.creator_id);
      if (!stillAdded || creatorIsBlocked(db,row.creator_id) || stillAdded.remote_id !== row.owner) continue;
      const key = `youtube:${row.remote_id}`;
      const owned = item?.snippet?.channelId === row.owner;
      const playable = owned && publicYouTubeVideo(item);
      const ongoing = playable && item.snippet.liveBroadcastContent === "live" && !item.liveStreamingDetails?.actualEndTime;
      if (ongoing) {
        if (publishSharedVideo(db, {
          creatorId: row.creator_id, platform: "youtube", remoteId: item.id,
          title: item.snippet.title, description: item.snippet.description,
          url: `https://www.youtube.com/watch?v=${item.id}`,
          thumbnail: item.snippet.thumbnails?.high?.url || null,
          publishedAt: Date.parse(item.snippet.publishedAt) || now,
          audioLanguage: item.snippet.defaultAudioLanguage, broadcastStatus: "live",
        }, cfg)) live++;
      } else {
        db.prepare("UPDATE videos SET broadcast_status='none' WHERE source_key=? AND creator_id=?").run(key,row.creator_id);
        db.prepare("DELETE FROM user_live_videos WHERE creator_id=? AND remote_id=?").run(row.creator_id,row.remote_id);
      }
      if (db.prepare("SELECT 1 FROM videos WHERE source_key=? AND creator_id=?").get(key,row.creator_id))
        db.prepare("INSERT OR REPLACE INTO playback_checks(source_key,playable,checked_at) VALUES(?,?,?)").run(key,playable ? 1 : 0,now);
      db.prepare("UPDATE user_live_videos SET checked_at=? WHERE creator_id=? AND remote_id=?").run(now,row.creator_id,row.remote_id);
    }
    db.exec("COMMIT");
  } catch (error) { db.exec("ROLLBACK"); throw error; }
  return { channels: creators.length, checked: rows.length, live };
}
