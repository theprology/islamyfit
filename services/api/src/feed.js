import { unblockedCreatorSql } from "./creator-blocks.js";
import { shuffledFeedPage } from "./shuffled-feed.js";
import { hash } from "./store.js";
import { randomBytes } from "node:crypto";

// Select across the entire eligible library, one video per creator per round.
// The seed and import cutoff travel with the cursor so pagination stays stable.
export function feedPage(
  db,
  cfg,
  {
    limit,
    platform,
    cursor,
    language = null,
    countries = [],
    exclude = [],
    watched = [],
    drainShared = false,
    favorites = [],
    creator = null,
    live = false,
    sessionId = null,
    shuffleSeed = null,
  },
) {
  countries = [...new Set(countries)].sort();
  if (countries.length > 250 || countries.some((c) => !/^[A-Z]{2}$/.test(c)))
    throw new Error("Invalid countries.");
  if (
    exclude.length > 200 ||
    exclude.some(
      (id) => typeof id !== "string" || !/^[a-f0-9-]{24,64}$/.test(id),
    )
  )
    throw new Error("Invalid exclusions.");
  favorites = [...new Set(favorites)].sort();
  if (
    favorites.length > 100 ||
    favorites.some((id) => !/^[a-f0-9-]{36}$/.test(id))
  )
    throw Error("Invalid favorites.");
  const preferenceKey = hash(JSON.stringify({ favorites, creator }));
  const currentOptions = { limit, platform, cursor, language, countries, exclude, watched, favorites, creator, live, sessionId, shuffleSeed };
  if (!cursor) return shuffledFeedPage(db, cfg, currentOptions);
  let boundary = null;
  if (cursor) {
    try {
      boundary = JSON.parse(
        Buffer.from(String(cursor), "base64url").toString(),
      );
      if (boundary.v === 3) return shuffledFeedPage(db, cfg, currentOptions);
      if (boundary.v === 2) {
        if (
          !/^[a-f0-9]{16}$/.test(boundary.seed) ||
          !Number.isSafeInteger(boundary.at) ||
          !Number.isSafeInteger(boundary.round) ||
          boundary.round < 1 ||
          (boundary.sharedFirst === true && boundary.tier !== 0 && boundary.tier !== 1) ||
          !/^[a-f0-9]{64}$/.test(boundary.creator) ||
          typeof boundary.id !== "string"
        )
          throw Error();
      } else if (
        !Number.isFinite(boundary.date) ||
        typeof boundary.id !== "string"
      )
        throw Error();
    } catch {
      throw new Error("Invalid feed cursor.");
    }
  }
  if (
    boundary?.v === 2 &&
    ((boundary.preferenceKey ||
      hash(JSON.stringify({ favorites: [], creator: null }))) !==
      preferenceKey ||
      (boundary.language || null) !== language ||
      !!boundary.live !== live ||
      JSON.stringify(boundary.countries || []) !== JSON.stringify(countries))
  )
    throw new Error("Invalid feed cursor.");
  const clauses = [
    unblockedCreatorSql,
    "available=1",
    "(platform!='snapchat' OR source_key IN (SELECT source_key FROM playback_checks WHERE playable=1))",
    "(demo=1 OR imported_at>unixepoch('now')*1000-2592000000 OR EXISTS(SELECT 1 FROM worker_state history WHERE history.key='user-import:'||videos.creator_id))",
    "source_key NOT IN (SELECT source_key FROM removals) AND 'watch:'||feed_rank('watched',source_key) NOT IN (SELECT source_key FROM removals)",
    "source_key NOT IN (SELECT source_key FROM playback_checks WHERE playable=0)",
    "broadcast_status!='upcoming'",
  ];
  if (cfg.env?.USER_IMPORTS_ONLY === "true")
    clauses.push("EXISTS(SELECT 1 FROM worker_state submitted WHERE submitted.key='user-import:'||videos.creator_id)");
  if (cfg.aiFiltering)
    clauses.push(
      "(demo=1 OR source_key IN (SELECT source_key FROM content_checks WHERE decision='allow'))",
    );
  if (cfg.hideSnapchatFeed) clauses.push("platform!='snapchat'");
  if (!cfg.demo) clauses.push("demo=0");
  const params = [];
  if (watched.length && !creator && !live) {
    const snapshot = JSON.stringify(watched);
    clauses.push("id NOT IN (SELECT value FROM json_each(?)) AND feed_rank('watched',source_key) NOT IN (SELECT value FROM json_each(?))");
    params.push(snapshot, snapshot);
  }
  if (exclude.length) {
    clauses.push(`id NOT IN (${exclude.map(() => "?").join(",")})`);
    params.push(...exclude);
  }
  if (language) {
    clauses.push(
      language === "unknown" ? "audio_language IS NULL" : "audio_language=?",
    );
    if (language !== "unknown") params.push(language);
  }
  if (countries.length) {
    clauses.push(`source_country IN (${countries.map(() => "?").join(",")})`);
    params.push(...countries);
  }
  if (live) clauses.push("broadcast_status='live'");
  if (platform && platform !== "all") {
    clauses.push("platform=?");
    params.push(platform);
  }
  if (creator) {
    clauses.push("creator_id=?");
    params.push(creator);
  }
  const sharedFirst = !creator && !live && (!boundary || boundary.sharedFirst === true);
  const communityVideo = `(EXISTS (
    SELECT 1 FROM worker_state WHERE key='user-import:' || videos.creator_id
  ) OR source_key IN (
    SELECT source_key FROM content_checks WHERE decision='allow' AND model='community-submission'
  ))`;
  // Suppress recently viewed creators only when there are enough alternatives.
  if (
    !creator &&
    exclude.length &&
    db
      .prepare(
        `SELECT count(DISTINCT creator_id) n FROM videos WHERE ${clauses.join(" AND ")}`,
      )
      .get(...params).n >= 60
  ) {
    clauses.push(
      `(${sharedFirst ? communityVideo + " OR " : ""}creator_id IS NULL OR creator_id NOT IN (SELECT creator_id FROM videos WHERE id IN (${exclude
        .slice(-50)
        .map(() => "?")
        .join(
          ",",
        )}) AND creator_id IS NOT NULL ${favorites.length ? `AND creator_id NOT IN (${favorites.map(() => "?").join(",")})` : ""}))`,
    );
    params.push(...exclude.slice(-50), ...favorites);
  }
  const sharedPass = sharedFirst && drainShared && (boundary
    ? boundary.sharedPass === true
    : Boolean(db.prepare(`SELECT 1 FROM videos WHERE ${clauses.join(" AND ")}
        AND ${communityVideo} LIMIT 1`).get(...params)));
  if (sharedPass) clauses.push(communityVideo);
  // Let clients already paging the old chronological feed finish that traversal.
  if (boundary && boundary.v !== 2) {
    clauses.push("(published_at<? OR (published_at=? AND id<?))");
    params.push(boundary.date, boundary.date, boundary.id);
    const rows = db
      .prepare(
        `SELECT * FROM videos WHERE ${clauses.join(" AND ")} ORDER BY published_at DESC,id DESC LIMIT ?`,
      )
      .all(...params, limit + 1);
    const page = rows.slice(0, limit),
      last = page.at(-1);
    return {
      page,
      nextCursor:
        rows.length > limit
          ? encode({ date: last.published_at, id: last.id })
          : null,
    };
  }
  const seed = boundary?.seed || randomBytes(8).toString("hex");
  const at = boundary?.at || Date.now();
  clauses.push("imported_at<=?");
  params.push(at);
  const afterPosition = "(round>? OR (round=? AND (creator_order>? OR (creator_order=? AND id>?))))";
  const after = boundary
    ? (sharedFirst ? `WHERE tier>? OR (tier=? AND ${afterPosition})` : `WHERE ${afterPosition}`)
    : "";
  const favored = !creator && favorites.length;
  const shortFirst = !creator && !live && (!boundary || boundary.shortFirst === true);
  const shortClip = shortFirst
    ? "(platform='youtube' AND broadcast_status!='live' AND (instr(lower(title),'#shorts')>0 OR instr(url,'youtube.com/shorts/')>0))"
    : "0";
  const regional = !creator && !favored && !live && !countries.length &&
    (!language || language === "en") && (!boundary || boundary.regional === true);
  // Keep the previous weighted order for cursors issued before strict priority.
  const communityFirst = !sharedFirst && !creator && !live && boundary?.communityFirst === true;
  const communityTier = sharedFirst ? `CASE WHEN ${communityVideo} THEN 0 ELSE 1 END` : "0";
  const communityClip = communityFirst
    ? "CASE WHEN source_key IN (SELECT source_key FROM content_checks WHERE decision='allow' AND model='community-submission') THEN 1 ELSE 0 END"
    : "0";
  // Interleave US/UK creators within each source group on Worldwide.
  const bucket = regional ? "CASE WHEN source_country IN ('US','GB') THEN 1 ELSE 0 END" : "favorite";
  const position = regional ? "position*2-regional_bucket" : "position";
  const communityOrder = communityFirst
    ? "CASE WHEN community_clip=1 THEN source_position+CAST((source_position-1)/2 AS INTEGER) ELSE source_position*3 END"
    : "source_position";
  const rank = favored
    ? "CASE WHEN favorite=1 THEN source_position*75 ELSE favorite_position+CAST((favorite_position-1)/74 AS INTEGER) END"
    : "community_position";
  const rows = db
    .prepare(
      `WITH eligible AS (
    SELECT id,creator_id,source_country,${shortClip} AS short_clip, ${communityClip} AS community_clip, ${communityTier} AS tier,
      ${favored ? `CASE WHEN creator_id IN (${favorites.map(() => "?").join(",")}) THEN 1 ELSE 0 END` : "0"} AS favorite
    FROM videos WHERE ${clauses.join(" AND ")}
  ), base AS (
    SELECT *,ROW_NUMBER() OVER(PARTITION BY tier,COALESCE(creator_id,id) ORDER BY community_clip DESC,short_clip DESC,feed_rank(?,id),id) AS creator_round,
      feed_rank(?,COALESCE(creator_id,id)) AS creator_order
    FROM eligible
  ), numbered AS (
    SELECT *, ${bucket} AS regional_bucket, ROW_NUMBER() OVER(PARTITION BY tier,${bucket}, CASE WHEN favorite=1 THEN 0 ELSE community_clip END ORDER BY creator_round,short_clip DESC,creator_order,id) AS position FROM base
  ), source_order AS (
    SELECT *, ${position} AS source_position FROM numbered
  ), mixed AS (
    SELECT *, ${communityOrder} AS community_position FROM source_order
  ), favorite_order AS (
    SELECT *, ${favored ? "ROW_NUMBER() OVER(PARTITION BY tier,favorite ORDER BY community_position,creator_order,id)" : "0"} AS favorite_position FROM mixed
  ), ranked AS (
    SELECT *, ${rank} AS round FROM favorite_order
  ), selected AS (
    SELECT id,tier,round,creator_order FROM ranked ${after} ORDER BY tier,round,creator_order,id LIMIT ?
  )
  SELECT videos.*,selected.tier,selected.round,selected.creator_order FROM selected JOIN videos USING(id)
  ORDER BY selected.tier,selected.round,selected.creator_order,selected.id`,
    )
    .all(
      ...(favored ? favorites : []),
      ...params,
      seed,
      seed,
      ...(boundary
        ? [
            ...(sharedFirst ? [boundary.tier, boundary.tier] : []),
            boundary.round,
            boundary.round,
            boundary.creator,
            boundary.creator,
            boundary.id,
          ]
        : []),
      limit + 1,
    );
  const page = rows.slice(0, limit),
    last = page.at(-1);
  return {
    page,
    sharedPass,
    nextCursor:
      rows.length > limit
        ? encode({
            v: 2,
            seed,
            at,
            round: last.round,
            creator: last.creator_order,
            id: last.id,
            language,
            countries,
            preferenceKey,
            regional,
            shortFirst,
            communityFirst,
            sharedFirst,
            sharedPass,
            tier: last.tier,
            live,
          })
        : null,
  };
}
const encode = (value) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
