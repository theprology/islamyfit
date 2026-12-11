import { creatorIsBlocked, blockedCreatorMessage, unblockedCreatorSql } from "./creator-blocks.js";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import {
  audioLanguage,
  broadcastStatus,
  sourceCountry,
} from "./video-metadata.js";

export const hash = (text) => createHash("sha256").update(text).digest("hex");
export function openStore(filename) {
  if (filename !== ":memory:")
    mkdirSync(path.dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename);
  db.function("feed_rank", { deterministic: true }, (seed, id) =>
    hash(String(seed) + ":" + String(id)),
  );
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS import_queue (source_key TEXT PRIMARY KEY,payload TEXT NOT NULL,fingerprint TEXT NOT NULL,created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS content_checks (source_key TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, decision TEXT NOT NULL, model TEXT NOT NULL, checked_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS viewer_seen (session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,watch_key TEXT NOT NULL,seen_at INTEGER NOT NULL,PRIMARY KEY(session_id,watch_key));
    CREATE TABLE IF NOT EXISTS creators (id TEXT PRIMARY KEY, source_key TEXT UNIQUE NOT NULL, platform TEXT NOT NULL, handle TEXT NOT NULL, url TEXT NOT NULL, name TEXT NOT NULL, remote_id TEXT, state TEXT NOT NULL, message TEXT NOT NULL, last_sync INTEGER, next_sync INTEGER NOT NULL DEFAULT 0, failures INTEGER NOT NULL DEFAULT 0, lease_until INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS videos (id TEXT PRIMARY KEY, source_key TEXT UNIQUE NOT NULL, creator_id TEXT REFERENCES creators(id), platform TEXT NOT NULL, remote_id TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', url TEXT NOT NULL, thumbnail TEXT, published_at INTEGER NOT NULL, imported_at INTEGER NOT NULL, demo INTEGER NOT NULL DEFAULT 0, available INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS removals (source_key TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id), created_at INTEGER NOT NULL, reason TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS removal_aliases (alias_hash TEXT PRIMARY KEY,source_key TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS reactions (video_id TEXT NOT NULL REFERENCES videos(id), session_id TEXT NOT NULL REFERENCES sessions(id), kind TEXT NOT NULL, PRIMARY KEY(video_id,session_id,kind));
    CREATE TABLE IF NOT EXISTS backfills (creator_id TEXT PRIMARY KEY REFERENCES creators(id), cursor TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS credentials (creator_id TEXT PRIMARY KEY REFERENCES creators(id), encrypted TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS oauth_states (state_hash TEXT PRIMARY KEY, creator_id TEXT NOT NULL REFERENCES creators(id), expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS discovery_progress (query TEXT PRIMARY KEY, cursor TEXT, ordering TEXT NOT NULL DEFAULT 'relevance');
    CREATE TABLE IF NOT EXISTS youtube_calls (at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS playback_checks (source_key TEXT PRIMARY KEY, playable INTEGER NOT NULL, checked_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS discovery_calls (at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS integration_tokens (platform TEXT PRIMARY KEY, encrypted TEXT NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS integration_oauth_states (ticket_hash TEXT PRIMARY KEY,state_hash TEXT UNIQUE,expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS worker_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS website_pages (creator_id TEXT NOT NULL REFERENCES creators(id) ON DELETE CASCADE,url TEXT NOT NULL,checked_at INTEGER NOT NULL DEFAULT 0,retry_at INTEGER NOT NULL DEFAULT 0,priority INTEGER NOT NULL DEFAULT 2,discovered_at INTEGER NOT NULL,PRIMARY KEY(creator_id,url));
    CREATE INDEX IF NOT EXISTS website_pages_due ON website_pages(creator_id,checked_at,retry_at,priority);
    CREATE TABLE IF NOT EXISTS discovery_jobs (query TEXT PRIMARY KEY, next_run INTEGER NOT NULL DEFAULT 0, lease_until INTEGER NOT NULL DEFAULT 0, last_run INTEGER, state TEXT NOT NULL DEFAULT 'waiting', message TEXT NOT NULL DEFAULT '');
    CREATE INDEX IF NOT EXISTS videos_feed ON videos(published_at DESC,id);
    CREATE INDEX IF NOT EXISTS videos_creator_source ON videos(creator_id,source_key,id);
    CREATE INDEX IF NOT EXISTS creators_due ON creators(next_sync,lease_until);
    PRAGMA user_version=1;`);
  db.exec("BEGIN IMMEDIATE");
  try {
    const reactionColumns = db.prepare("PRAGMA table_info(reactions)").all();
    if (!reactionColumns.find(column => column.name === "kind")?.pk) {
      // Preserve every existing reaction while allowing independent selections.
      db.exec(`CREATE TABLE reactions_multi (video_id TEXT NOT NULL REFERENCES videos(id), session_id TEXT NOT NULL REFERENCES sessions(id), kind TEXT NOT NULL, PRIMARY KEY(video_id,session_id,kind));
        INSERT INTO reactions_multi SELECT video_id,session_id,kind FROM reactions;
        DROP TABLE reactions;
        ALTER TABLE reactions_multi RENAME TO reactions;`);
    }
    const columns = new Set(
      db
        .prepare("PRAGMA table_info(videos)")
        .all()
        .map((c) => c.name),
    );
    if (!columns.has("source_country"))
      db.exec("ALTER TABLE videos ADD COLUMN source_country TEXT");
    if (!columns.has("audio_language"))
      db.exec("ALTER TABLE videos ADD COLUMN audio_language TEXT");
    if (!columns.has("broadcast_status"))
      db.exec(
        "ALTER TABLE videos ADD COLUMN broadcast_status TEXT NOT NULL DEFAULT 'none'",
      );
    if (!columns.has("playback_json"))
      db.exec("ALTER TABLE videos ADD COLUMN playback_json TEXT");
    const creatorColumns = new Set(
      db
        .prepare("PRAGMA table_info(creators)")
        .all()
        .map((c) => c.name),
    );
    if (!creatorColumns.has("source_country"))
      db.exec("ALTER TABLE creators ADD COLUMN source_country TEXT");
    if (!creatorColumns.has("country_checked_at"))
      db.exec("ALTER TABLE creators ADD COLUMN country_checked_at INTEGER");
    if (!creatorColumns.has("source_config"))
      db.exec(
        "ALTER TABLE creators ADD COLUMN source_config TEXT NOT NULL DEFAULT '{}'",
      );
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return db;
}
export function addCreator(db, profile, availability) {
  const candidateId = profile.remoteId || profile.handle?.match(/^channel\/(UC[\w-]{22})$/)?.[1];
  const youtubeId = profile.platform === "youtube" && /^UC[\w-]{22}$/.test(candidateId || "") ? candidateId : null;
  let existing = (youtubeId && db.prepare("SELECT * FROM creators WHERE platform='youtube' AND remote_id=? ORDER BY created_at,id LIMIT 1").get(youtubeId)) || db
    .prepare("SELECT * FROM creators WHERE source_key=?")
    .get(profile.key);
  if (creatorIsBlocked(db, existing || profile))
    throw Object.assign(new Error(blockedCreatorMessage), {state:"blocked"});
  if (existing) {
    if (youtubeId && existing.remote_id && existing.remote_id !== youtubeId)
      throw Error("This profile points to a different channel. Please share the correct channel link.");
    if ((youtubeId && !existing.remote_id) ||
        (profile.name && existing.name === existing.handle)) {
      db.prepare("UPDATE creators SET remote_id=COALESCE(remote_id,?),name=? WHERE id=?")
        .run(youtubeId, profile.name && existing.name === existing.handle ? profile.name : existing.name, existing.id);
      existing = db.prepare("SELECT * FROM creators WHERE id=?").get(existing.id);
    }
    if (profile.sourceConfig) {
      let previous = {};
      try {
        previous = JSON.parse(existing.source_config);
      } catch {}
      const source = {
        ...previous,
        ...profile.sourceConfig,
        seeds: [
          ...new Set([
            ...(previous.seeds || []),
            ...(profile.sourceConfig.seeds || []),
          ]),
        ].slice(-100),
      };
      const sourceConfig = JSON.stringify(source);
      if (sourceConfig === JSON.stringify(previous))
        return { creator: existing, created: false };
      db.prepare(
        "UPDATE creators SET source_config=?,next_sync=0 WHERE id=?",
      ).run(sourceConfig, existing.id);
      db.prepare("DELETE FROM backfills WHERE creator_id=?").run(existing.id);
      return {
        creator: db
          .prepare("SELECT * FROM creators WHERE id=?")
          .get(existing.id),
        created: false,
        sourceUpdated: true,
      };
    }
    return { creator: existing, created: false };
  }
  const id = randomUUID();
  db.prepare(
    `INSERT OR IGNORE INTO creators(id,source_key,platform,handle,url,name,state,message,created_at,source_config) VALUES(?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    id,
    profile.key,
    profile.platform,
    profile.handle,
    profile.canonicalUrl,
    profile.name || profile.handle,
    availability.state,
    availability.message,
    Date.now(),
    JSON.stringify(profile.sourceConfig || {}),
  );
  if (youtubeId) db.prepare("UPDATE creators SET remote_id=? WHERE id=?").run(youtubeId, id);
  return {
    creator: db
      .prepare("SELECT * FROM creators WHERE source_key=?")
      .get(profile.key),
    created: true,
  };
}
export function sourceIdentity(video) {
  if (video.platform === "website" && video.playback) {
    const p = video.playback;
    if (p.kind === "youtube" && /^[\w-]{11}$/.test(p.id || ""))
      return "youtube:" + p.id;
    if (p.kind === "iframe" && /^vimeo:\d+$/.test(p.id || "")) return p.id;
    if (p.kind === "video") {
      try {
        const u = new URL(p.url);
        return "website:media:" + hash(u.origin + u.pathname);
      } catch {}
    }
  }
  return `${video.platform}:${video.remoteId}`;
}
export function sourceIsRemoved(db, key) {
  return Boolean(db.prepare("SELECT 1 FROM removals WHERE source_key IN (?,?)").get(key, "watch:" + hash("watched:" + key)));
}
export function saveVideo(db, video) {
  if (creatorIsBlocked(db, video.creatorId)) return false;
  const key = sourceIdentity(video);
  // Source identity is immutable: a repeat import can never undo a community removal.
  if (sourceIsRemoved(db, key))
    return false;
  const existing = db
    .prepare("SELECT title,description FROM videos WHERE source_key=?")
    .get(key);
  if (
    existing &&
    (existing.title !== String(video.title || "Untitled video").slice(0, 500) ||
      existing.description !== String(video.description || "").slice(0, 4000))
  )
    db.prepare("DELETE FROM content_checks WHERE source_key=?").run(key);
  const date = Number(video.publishedAt);
  db.prepare(
    `INSERT INTO videos(id,source_key,creator_id,platform,remote_id,title,description,url,thumbnail,published_at,imported_at,demo,audio_language,broadcast_status,playback_json,source_country) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(source_key) DO UPDATE SET title=excluded.title,description=excluded.description,thumbnail=excluded.thumbnail,url=excluded.url,imported_at=excluded.imported_at,available=1,audio_language=excluded.audio_language,broadcast_status=excluded.broadcast_status,playback_json=excluded.playback_json,source_country=COALESCE(excluded.source_country,videos.source_country)`,
  ).run(
    randomUUID(),
    key,
    video.creatorId || null,
    video.platform,
    String(video.remoteId),
    String(video.title || "Untitled video").slice(0, 500),
    String(video.description || "").slice(0, 4000),
    video.url,
    video.thumbnail || null,
    Number.isFinite(date) ? date : Date.now(),
    Date.now(),
    video.demo ? 1 : 0,
    audioLanguage(video.audioLanguage),
    broadcastStatus(video.broadcastStatus),
    video.playback ? JSON.stringify(video.playback) : null,
    sourceCountry(video.sourceCountry),
  );
  return true;
}
export function publicVideo(db, row, sessionId) {
  const counts = Object.fromEntries(
    db
      .prepare(
        "SELECT kind,COUNT(*) AS count FROM reactions WHERE video_id=? GROUP BY kind",
      )
      .all(row.id)
      .map((r) => [r.kind, r.count]),
  );
  const mine = sessionId
    ? db
        .prepare("SELECT kind FROM reactions WHERE video_id=? AND session_id=?")
        .all(row.id, sessionId).map(reaction => reaction.kind)
    : [];
  const creator = row.creator_id
    ? db
        .prepare("SELECT name,handle FROM creators WHERE id=?")
        .get(row.creator_id)
    : null;
  let preparePlayback = false;
  if (row.platform === "website" && row.playback_json) {
    try {
      const kind = JSON.parse(row.playback_json)?.kind;
      preparePlayback = kind === "video" || kind === "youtube";
    } catch {
      // Older rows can lack usable playback metadata.
    }
  }
  return {
    id: row.id,
    watchKey: hash("watched:" + row.source_key),
    creatorId: row.creator_id || null,
    platform: row.platform,
    title: row.title,
    description: row.description,
    url: row.url,
    thumbnail: row.thumbnail,
    publishedAt: row.published_at,
    demo: !!row.demo,
    audioLanguage: row.audio_language || null,
    sourceCountry: row.source_country || null,
    isLive: row.broadcast_status === "live",
    preparePlayback,
    creator: creator?.name || "Islamyfit Studio",
    handle: creator?.handle || "@islamyfit",
    reactions: counts,
    myReaction: mine[0] || null,
    myReactions: mine,
    embedPath: `/embed/${row.id}`,
  };
}
export function visibleVideo(db, id, filtering = false, hideSnapchat = false) {
  return db
    .prepare(
      `SELECT * FROM videos WHERE ${unblockedCreatorSql} AND ${filtering ? "(demo=1 OR EXISTS(SELECT 1 FROM content_checks checks WHERE checks.source_key=videos.source_key AND checks.decision='allow')) AND" : ""} ${hideSnapchat ? "platform!='snapchat' AND" : ""} id=? AND broadcast_status!='upcoming' AND available=1 AND (platform!='snapchat' OR source_key IN (SELECT source_key FROM playback_checks WHERE playable=1)) AND (demo=1 OR imported_at>unixepoch('now')*1000-2592000000 OR EXISTS(SELECT 1 FROM worker_state history WHERE history.key='user-import:'||videos.creator_id)) AND source_key NOT IN (SELECT source_key FROM removals) AND 'watch:'||feed_rank('watched',source_key) NOT IN (SELECT source_key FROM removals) AND source_key NOT IN (SELECT source_key FROM playback_checks WHERE playable=0)`,
    )
    .get(id);
}
export function seedDemo(db) {
  const titles = [
    "Make room for a moment of reflection",
    "A little kindness goes a long way",
    "Learning begins with a question",
    "Take a breath. Begin again.",
  ];
  titles.forEach((title, i) =>
    saveVideo(db, {
      platform: "demo",
      remoteId: `reflection-${i}`,
      title,
      description:
        "Original animated preview • Not a social-media import or a religious teaching.",
      url: "https://example.com/noor-demo",
      publishedAt: Date.UTC(2026, 0, 4 - i),
      demo: true,
    }),
  );
}

export function metadataFingerprint(video, cfg) {
  return hash(
    JSON.stringify({
      title: String(video.title || "Untitled video").slice(0, 500),
      description: String(video.description || "").slice(0, 4000),
    }) +
      (cfg.env.AI_MODEL || "") +
      "islamic-topics-v1",
  );
}
export function publishSharedVideo(db, video, cfg) {
  if (!saveVideo(db, video)) return false;
  const key = sourceIdentity(video);
  db.prepare(
    "INSERT OR REPLACE INTO content_checks(source_key,fingerprint,decision,model,checked_at) VALUES(?,?,'allow','community-submission',?)",
  ).run(key, metadataFingerprint(video, cfg), Date.now());
  db.prepare("DELETE FROM import_queue WHERE source_key=?").run(key);
  return true;
}

export function publishQueuedCommunityVideos(db, cfg) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const rows = db.prepare(
      `SELECT q.payload FROM import_queue q
       JOIN worker_state w ON w.key='user-import:' || json_extract(q.payload,'$.creatorId')
       LEFT JOIN playback_checks p ON p.source_key=q.source_key
       WHERE NOT EXISTS(SELECT 1 FROM worker_state blocked WHERE blocked.key='blocked-creator:'||json_extract(q.payload,'$.creatorId')) AND q.source_key NOT IN (SELECT source_key FROM removals) AND 'watch:'||feed_rank('watched',q.source_key) NOT IN (SELECT source_key FROM removals)
         AND COALESCE(p.playable, 1)=1
         AND ((json_extract(q.payload,'$.platform')!='snapchat'
           AND json_extract(q.payload,'$.playback.kind') IS NOT 'youtube') OR p.playable=1)
       ORDER BY q.created_at, q.source_key LIMIT 200`,
    ).all();
    for (const row of rows) publishSharedVideo(db, JSON.parse(row.payload), cfg);
    db.exec("COMMIT");
    return rows.length;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function queueVideo(db, video, cfg) {
  if (creatorIsBlocked(db, video.creatorId)) return false;
  const key = sourceIdentity(video);
  if (sourceIsRemoved(db, key))
    return false;
  const fingerprint = metadataFingerprint(video, cfg);
  const cached = db
    .prepare(
      "SELECT decision,fingerprint,model FROM content_checks WHERE source_key=?",
    )
    .get(key);
  if (cached?.model === "community-submission") return false;
  if (cached?.fingerprint === fingerprint) {
    if (cached.decision === "allow") return saveVideo(db, video);
    return false;
  }
  db.prepare("DELETE FROM content_checks WHERE source_key=?").run(key);
  if (video.platform !== "snapchat") {
    db.prepare(
      "DELETE FROM reactions WHERE video_id IN (SELECT id FROM videos WHERE source_key=?)",
    ).run(key);
    db.prepare("DELETE FROM videos WHERE source_key=?").run(key);
  }
  db.prepare(
    "INSERT INTO import_queue(source_key,payload,fingerprint,created_at) VALUES(?,?,?,?) ON CONFLICT(source_key) DO UPDATE SET payload=excluded.payload,fingerprint=excluded.fingerprint",
  ).run(key, JSON.stringify(video), fingerprint, Date.now());
  return false;
}
export function quarantineUnchecked(db, cfg) {
  if (!cfg.aiFiltering) return;
  // Community submissions already bypass this path in queueVideo. Do not
  // acquire a global write lock just to recheck the entire approved library.
  const rows = db.prepare(`SELECT * FROM videos WHERE demo=0 AND ${unblockedCreatorSql}
    AND NOT EXISTS(SELECT 1 FROM content_checks checks WHERE checks.source_key=videos.source_key AND checks.model='community-submission')`).all();
  if (!rows.length) return;
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const v of rows)
      queueVideo(
        db,
        {
          platform: v.platform,
          remoteId: v.remote_id,
          creatorId: v.creator_id,
          title: v.title,
          description: v.description,
          url: v.url,
          thumbnail: v.thumbnail,
          publishedAt: v.published_at,
          playback: v.playback_json ? JSON.parse(v.playback_json) : undefined,
          audioLanguage: v.audio_language,
          broadcastStatus: v.broadcast_status,
        },
        cfg,
      );
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
