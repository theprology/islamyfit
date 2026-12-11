import { unblockedCreatorSql } from "./creator-blocks.js";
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
  const where = [unblockedCreatorSql, "available=1", "broadcast_status!='upcoming'", "imported_at<=?",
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
  const quickWhere=where.map(clause=>clause.replace("source_key IN (SELECT source_key FROM content_checks WHERE decision='allow')", "EXISTS(SELECT 1 FROM content_checks checks WHERE checks.source_key=videos.source_key AND checks.decision='allow')"));
  const firstCreators=!boundary && cfg.env?.USER_IMPORTS_ONLY === "true" && !favored && !creator
    ? db.prepare(`SELECT id FROM creators WHERE EXISTS (SELECT 1 FROM videos WHERE creator_id=creators.id AND ${quickWhere.join(" AND ")})`).all(...params) : null;
  const selected = [], selection = [];
  if (watched.length && !creator) {
    selected.push("id NOT IN (SELECT value FROM json_each(?))", "feed_rank('watched',source_key) NOT IN (SELECT value FROM json_each(?))");
    selection.push(JSON.stringify(watched), JSON.stringify(watched));
  }
  if (sessionId && !creator) {
    selected.push("NOT EXISTS (SELECT 1 FROM viewer_seen s WHERE s.session_id=? AND s.watch_key=feed_rank('watched',ranked.source_key))");
    selection.push(sessionId);
  }
  if (exclude.length) { selected.push(`id NOT IN (${exclude.map(() => "?").join(",")})`); selection.push(...exclude); }
  if (!creator && !live && exclude.length && (firstCreators?.length ?? db.prepare(`SELECT COUNT(DISTINCT creator_id) n FROM videos WHERE ${where.join(" AND ")}`).get(...params).n) >= 60) {
    const recent = exclude.slice(-50);
    selected.push(`(creator_id IS NULL OR creator_id NOT IN (SELECT creator_id FROM videos WHERE id IN (${recent.map(() => "?").join(",")}) AND creator_id IS NOT NULL ${favored ? `AND creator_id NOT IN (${favorites.map(() => "?").join(",")})` : ""}))`);
    selection.push(...recent, ...(favored ? favorites : []));
  }
  if (boundary) { selected.push("rank>?"); selection.push(boundary.rank); }
  const rank = favored ? "CASE WHEN favorite=1 THEN position*75 ELSE position+CAST((position-1)/74 AS INTEGER) END" : "position";
  // The first round contains at most one video from each eligible creator.
  // Resolve just those creators needed for this page; ranking every video's
  // full history first makes cold startup proportional to the entire library.
  let firstRound = null;
  if (!boundary && cfg.env?.USER_IMPORTS_ONLY === "true" && !favored && !creator) {
    const creators = firstCreators.map(c => ({ id: c.id, order: hash(seed + ":" + c.id) }))
      .sort((a,b) => a.order < b.order ? -1 : a.order > b.order ? 1 : a.id.localeCompare(b.id));
    const watchedKeys = new Set(watched), excluded = new Set(exclude);
    const avoidCreators = new Set();
    if (!live && exclude.length && creators.length >= 60) {
      for (const row of db.prepare(`SELECT creator_id FROM videos WHERE id IN (${exclude.slice(-50).map(() => "?").join(",")})`).all(...exclude.slice(-50)))
        if (row.creator_id) avoidCreators.add(row.creator_id);
    }
    const first = db.prepare(`SELECT id,source_key FROM videos WHERE creator_id=? AND ${quickWhere.join(" AND ")} ORDER BY feed_rank(?,source_key),id LIMIT 1`);
    const details = db.prepare("SELECT * FROM videos WHERE id=?");
    const seen = db.prepare("SELECT 1 FROM viewer_seen WHERE session_id=? AND watch_key=?");
    const found = [];
    for (let i=0;i<creators.length && found.length<=limit;i++) {
      const c=creators[i];
      if (avoidCreators.has(c.id)) continue;
      const v=first.get(c.id,...params,seed);
      if (!v) continue;
      const watchKey=hash("watched:"+v.source_key);
      if (excluded.has(v.id) || watchedKeys.has(v.id) || watchedKeys.has(watchKey) ||
          (sessionId && seen.get(sessionId,watchKey))) continue;
      found.push(Object.assign(Object.create(null),details.get(v.id),{favorite:0,creator_round:1,creator_order:c.order,position:i+1,rank:i+1}));
    }
    // Insufficient first-round results may need later rounds. Preserve the
    // general ranking path rather than reporting a false end of the feed.
    if (found.length>limit) firstRound=found;
  }
  const rows = firstRound || db.prepare(`WITH eligible AS (
    SELECT id,source_key,creator_id,${favorite} favorite FROM videos WHERE ${where.join(" AND ")}
  ), balanced AS (
    SELECT *,ROW_NUMBER() OVER(PARTITION BY COALESCE(creator_id,source_key) ORDER BY feed_rank(?,source_key),id) creator_round,
      feed_rank(?,COALESCE(creator_id,source_key)) creator_order FROM eligible
  ), positioned AS (
    SELECT *,ROW_NUMBER() OVER(${favored ? "PARTITION BY favorite" : ""} ORDER BY creator_round,creator_order,id) position FROM balanced
  ), ranked AS (SELECT *,${rank} rank FROM positioned)
  , chosen AS (
    SELECT * FROM ranked ${selected.length ? "WHERE " + selected.join(" AND ") : ""} ORDER BY rank,id LIMIT ?
  )
  SELECT videos.*,chosen.favorite,chosen.creator_round,chosen.creator_order,chosen.position,chosen.rank
  FROM chosen JOIN videos ON videos.id=chosen.id ORDER BY chosen.rank,chosen.id`)
    .all(...(favored ? favorites : []), ...params, seed, seed, ...selection, limit + 1);
  const page = rows.slice(0, limit), last = page.at(-1);
  return { page, sharedPass: false, nextCursor: rows.length > limit
    ? Buffer.from(JSON.stringify({ v: 3, scope, seed, at, rank: last.rank })).toString("base64url") : null };
}
