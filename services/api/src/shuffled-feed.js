import { randomBytes } from "node:crypto";
import { hash } from "./store.js";

// History is applied AFTER ranks are assigned. Learning that a viewer saw a
// video must not move every later item to an earlier pagination position.
export function shuffledFeedPage(db, cfg, options) {
  const { limit, platform, cursor, language = null, countries = [], favorites = [],
    creator = null, live = false, watched = [], exclude = [], sessionId = null,
    shuffleSeed = null } = options;
  const scope = hash(JSON.stringify({ platform: platform || "all", language,
    countries, favorites, creator, live }));
  let boundary;
  if (cursor) {
    try {
      boundary = JSON.parse(Buffer.from(cursor, "base64url").toString());
      if (boundary.v !== 3 || boundary.scope !== scope ||
        !/^[a-f0-9]{16}$/.test(boundary.seed) ||
        !Number.isSafeInteger(boundary.at) || !Number.isSafeInteger(boundary.rank) ||
        boundary.rank < 1) throw Error();
    } catch { throw Error("Invalid feed cursor."); }
  }
  const seed = boundary?.seed || shuffleSeed || randomBytes(8).toString("hex");
  if (!/^[a-f0-9]{16}$/.test(seed)) throw Error("Invalid shuffle seed.");
  const at = boundary?.at ?? Date.now();
  const where = ["available=1", "broadcast_status!='upcoming'", "imported_at<=?",
    "(demo=1 OR imported_at>unixepoch('now')*1000-2592000000 OR EXISTS(SELECT 1 FROM worker_state history WHERE history.key='user-import:'||videos.creator_id))",
    "source_key NOT IN (SELECT source_key FROM removals) AND 'watch:'||feed_rank('watched',source_key) NOT IN (SELECT source_key FROM removals)",
    "source_key NOT IN (SELECT source_key FROM playback_checks WHERE playable=0)",
    "(platform!='snapchat' OR source_key IN (SELECT source_key FROM playback_checks WHERE playable=1))"];
  const params = [at];
  if (cfg.env?.USER_IMPORTS_ONLY === "true") where.push("EXISTS(SELECT 1 FROM worker_state submitted WHERE submitted.key='user-import:'||videos.creator_id)");
  if (!cfg.demo) where.push("demo=0");
  if (cfg.hideSnapchatFeed) where.push("platform!='snapchat'");
  if (cfg.aiFiltering) where.push("(demo=1 OR source_key IN (SELECT source_key FROM content_checks WHERE decision='allow'))");
  if (platform && platform !== "all") { where.push("platform=?"); params.push(platform); }
  if (language) {
    where.push(language === "unknown" ? "audio_language IS NULL" : "audio_language=?");
    if (language !== "unknown") params.push(language);
  }
  if (countries.length) { where.push(`source_country IN (${countries.map(() => "?").join(",")})`); params.push(...countries); }
  if (creator) { where.push("creator_id=?"); params.push(creator); }
  if (live) where.push("broadcast_status='live'");
  const favored = !creator && favorites.length > 0;
  const favorite = favored ? `CASE WHEN creator_id IN (${favorites.map(() => "?").join(",")}) THEN 1 ELSE 0 END` : "0";
  const selected = [], selection = [];
  if (watched.length) {
    selected.push("id NOT IN (SELECT value FROM json_each(?))", "feed_rank('watched',source_key) NOT IN (SELECT value FROM json_each(?))");
    selection.push(JSON.stringify(watched), JSON.stringify(watched));
  }
  if (sessionId) {
    selected.push("NOT EXISTS (SELECT 1 FROM viewer_seen s WHERE s.session_id=? AND s.watch_key=feed_rank('watched',ranked.source_key))");
    selection.push(sessionId);
  }
  if (exclude.length) { selected.push(`id NOT IN (${exclude.map(() => "?").join(",")})`); selection.push(...exclude); }
  if (!creator && !live && exclude.length && db.prepare(`SELECT COUNT(DISTINCT creator_id) n FROM videos WHERE ${where.join(" AND ")}`).get(...params).n >= 60) {
    const recent = exclude.slice(-50);
    selected.push(`(creator_id IS NULL OR creator_id NOT IN (SELECT creator_id FROM videos WHERE id IN (${recent.map(() => "?").join(",")}) AND creator_id IS NOT NULL ${favored ? `AND creator_id NOT IN (${favorites.map(() => "?").join(",")})` : ""}))`);
    selection.push(...recent, ...(favored ? favorites : []));
  }
  if (boundary) { selected.push("rank>?"); selection.push(boundary.rank); }
  const rank = favored ? "CASE WHEN favorite=1 THEN position*75 ELSE position+CAST((position-1)/74 AS INTEGER) END" : "position";
  const rows = db.prepare(`WITH eligible AS (
    SELECT *,${favorite} favorite FROM videos WHERE ${where.join(" AND ")}
  ), balanced AS (
    SELECT *,ROW_NUMBER() OVER(PARTITION BY COALESCE(creator_id,source_key) ORDER BY feed_rank(?,source_key),id) creator_round,
      feed_rank(?,COALESCE(creator_id,source_key)) creator_order FROM eligible
  ), positioned AS (
    SELECT *,ROW_NUMBER() OVER(${favored ? "PARTITION BY favorite" : ""} ORDER BY creator_round,creator_order,id) position FROM balanced
  ), ranked AS (SELECT *,${rank} rank FROM positioned)
  SELECT * FROM ranked ${selected.length ? "WHERE " + selected.join(" AND ") : ""} ORDER BY rank,id LIMIT ?`)
    .all(...(favored ? favorites : []), ...params, seed, seed, ...selection, limit + 1);
  const page = rows.slice(0, limit), last = page.at(-1);
  return { page, sharedPass: false, nextCursor: rows.length > limit
    ? Buffer.from(JSON.stringify({ v: 3, scope, seed, at, rank: last.rank })).toString("base64url") : null };
}
