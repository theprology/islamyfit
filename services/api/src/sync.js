import { creatorIsBlocked } from "./creator-blocks.js";
import { youtubeBudget } from "./youtube-budget.js";
import { fetchCreator, publicYouTubeVideo, SourceError, youtubeRequest } from "./adapters.js";
import { saveVideo, queueVideo, publishSharedVideo, sourceIdentity, visibleVideo } from "./store.js";
import { probeSnapchatPlayback } from "./snapchat-availability.js";
import { getCredential } from "./tokens.js";

export async function syncCreator(db, cfg, id, fetchSource = fetchCreator, { firstPageOnly = false, probeSnapchat = probeSnapchatPlayback } = {}) {
  const now = Date.now();
  const c = db.prepare("SELECT * FROM creators WHERE id=?").get(id);
  const shared = Boolean(db.prepare("SELECT 1 FROM worker_state WHERE key=?").get("user-import:" + id));
  if (!c || creatorIsBlocked(db,c) || (cfg.env.USER_IMPORTS_ONLY === "true" && !shared) ||
      (cfg.env.DISABLE_SNAPCHAT_IMPORTS === "true" && c.platform === "snapchat"))
    return { skipped: true };
  const lock = db
    .prepare("UPDATE creators SET lease_until=? WHERE id=? AND lease_until<?")
    .run(now + 300000, id, now);
  if (!lock.changes) return { skipped: true };
  let count = 0;
  try {
    const credential = await getCredential(db, cfg, c.id);
    // Check newest uploads, then drain history without waiting between pages.
    const previous = db
      .prepare("SELECT cursor FROM backfills WHERE creator_id=?")
      .get(id)?.cursor;
    // Completed-channel polling must leave the reserved request allowance for
    // newly submitted channels and their unfinished public history.
    const interactive = firstPageOnly || (shared && previous !== "done");
    const fetchJson = c.platform === "youtube"
      ? youtubeBudget(db, cfg, { interactive }) : undefined;
    // Commit a shared YouTube history page on its own. If quota runs out,
    // the next attempt can resume here without rereading the newest page.
    const resumeHistory = shared && c.platform === "youtube" &&
      !firstPageOnly && previous && previous !== "done";
    const page = await fetchSource(c, cfg, {
      credential, fetchJson, db,
      cursor: resumeHistory ? previous : undefined,
    });
    if (c.remote_id && String(page.remoteId) !== String(c.remote_id))
      throw new SourceError(
        "This profile’s identity changed. Add or reconnect the correct profile.",
        "needs_link",
      );
    const pages = [page];
    let next =
      resumeHistory ? page.nextCursor :
      previous === "done"
        ? c.platform === "website"
          ? page.nextCursor
          : null
        : previous || page.nextCursor;
    const seen = new Set();
    const pageLimit = firstPageOnly || resumeHistory ? 1 : Math.max(
      1,
      Math.min(100, Number(cfg.env.SYNC_HISTORY_PAGES_PER_RUN || 3)),
    );
    const pending = db
      .prepare(
        "SELECT count(*) n FROM import_queue WHERE json_extract(payload,'$.creatorId')=?",
      )
      .get(c.id).n;
    const pauseHistory =
      !shared && cfg.aiFiltering &&
      pending >= Number(cfg.env.SYNC_MAX_PENDING_PER_CREATOR || 150);
    // Bound one lease; unfinished history resumes on the next worker tick.
    while (
      next &&
      !pauseHistory &&
      pages.length < pageLimit &&
      Date.now() - now < 120000
    ) {
      if (seen.has(next))
        throw new SourceError(
          "The source repeated a history cursor. We will retry.",
          "retrying",
        );
      seen.add(next);
      const older = await fetchSource(c, cfg, {
        credential,
        db,
        fetchJson,
        cursor: next,
      });
      if (String(older.remoteId) !== String(page.remoteId))
        throw new SourceError(
          "This profile’s identity changed during synchronization. Reconnect the correct profile.",
          "needs_link",
        );
      pages.push(older);
      next = older.nextCursor;
    }
    let deferred = pages.some((batch) => batch.deferred);
    const playback = new Map();
    const cachedPlayback = new Set();
    if (c.platform === "snapchat") {
      const candidates = [...new Map(pages.flatMap((batch) => batch.videos)
        .map((v) => [sourceIdentity(v), v])).values()];
      const cached = db.prepare("SELECT playable,checked_at FROM playback_checks WHERE source_key=?");
      for (let start = 0; start < candidates.length; start += 5) {
        await Promise.all(candidates.slice(start, start + 5).map(async (v) => {
          const key = sourceIdentity(v);
          const result = cached.get(key);
          const fresh = result && result.checked_at > now - 3600000;
          if (fresh) cachedPlayback.add(key);
          const playable = fresh ? Boolean(result.playable) : await probeSnapchat(v);
          playback.set(key, playable);
          if (playable === null) deferred = true;
        }));
      }
    }
    if (c.platform === "website") {
      const ids = [...new Set(pages.flatMap((batch) => batch.videos)
        .filter((v) => v.playback?.kind === "youtube")
        .map((v) => v.playback.id))];
      if (ids.length && !cfg.env.YOUTUBE_API_KEY) deferred = true;
      for (let start = 0; cfg.env.YOUTUBE_API_KEY && start < ids.length; start += 50) {
        const batch = ids.slice(start, start + 50);
        const result = await youtubeRequest(youtubeBudget(db, cfg, { interactive }), cfg.env.YOUTUBE_API_KEY, "videos", {
          part: "snippet,status,contentDetails",
          id: batch.join(","),
        });
        if (!Array.isArray(result.items) || result.error)
          throw new Error("Could not verify YouTube embeds.");
        const playable = new Set(result.items.filter(v => publicYouTubeVideo(v) && !creatorIsBlocked(db,{platform:"youtube",remoteId:v.snippet?.channelId})).map((v) => v.id));
        for (const id of batch) playback.set("youtube:" + id, playable.has(id));
      }
    }
    // Keep network calls outside the transaction, then commit the entire validated batch.
    db.exec("BEGIN IMMEDIATE");
    try {
      if (creatorIsBlocked(db,c)) { db.exec("ROLLBACK"); return {skipped:true}; }
      for (const batch of pages)
        for (const v of batch.videos) {
          if (v.platform !== c.platform)
            throw new SourceError(
              "The source returned a different platform.",
              "retrying",
            );
          const key = sourceIdentity(v);
          if (v.platform === "snapchat" || v.playback?.kind === "youtube") {
            const playable = playback.get(key);
            if (playable != null && !cachedPlayback.has(key)) db.prepare(
              "INSERT OR REPLACE INTO playback_checks(source_key,playable,checked_at) VALUES(?,?,?)",
            ).run(key, Number(playable), now);
            if (playable !== true) continue;
          }
          if (db.prepare("SELECT 1 FROM playback_checks WHERE source_key=? AND playable=0").get(key))
            continue;
          const video = { ...v, creatorId: c.id };
          if (shared) {
            const existing = db.prepare("SELECT id FROM videos WHERE source_key=?").get(key);
            const wasVisible = existing && visibleVideo(db, existing.id, cfg.aiFiltering, cfg.hideSnapchatFeed);
            if (publishSharedVideo(db, video, cfg) && !wasVisible && v.broadcastStatus !== "upcoming" &&
                !(cfg.hideSnapchatFeed && v.platform === "snapchat"))
              count++;
          } else if (cfg.aiFiltering ? queueVideo(db, video, cfg) : saveVideo(db, video)) {
            count++;
          }
        }
      if (c.platform === "website") {
        for (const batch of pages)
          for (const url of batch.crawlPages || [])
            db.prepare(
              "UPDATE website_pages SET checked_at=? WHERE creator_id=? AND url=?",
            ).run(Date.now(), c.id, url);
      }
      if (page.sourceCountry) {
        db.prepare(
          "UPDATE creators SET source_country=?,country_checked_at=? WHERE id=?",
        ).run(page.sourceCountry, now, id);
        db.prepare("UPDATE videos SET source_country=? WHERE creator_id=?").run(
          page.sourceCountry,
          id,
        );
      }
      db.prepare(
        "INSERT INTO backfills(creator_id,cursor) VALUES(?,?) ON CONFLICT(creator_id) DO UPDATE SET cursor=excluded.cursor",
      ).run(id, next || "done");
      db.prepare(
        `UPDATE creators SET name=?,remote_id=?,state='active',message=?,last_sync=?,next_sync=?,failures=0,lease_until=0 WHERE id=?`,
      ).run(
        page.name,
        page.remoteId,
        page.message ||
          (shared
            ? (deferred || next
                ? "More public videos will be checked as the rest of the creator’s history imports."
                : "Accessible history imported. New uploads are checked automatically.")
            : deferred
            ? "Some source pages are temporarily unavailable. Accessible videos are screened now; remaining pages retry automatically."
            : next
              ? "Fetching more accessible history. Videos appear after required screening."
              : "Accessible history fetched. New uploads are checked automatically; videos appear after required screening."),
        now,
        (next || deferred) && !pauseHistory
          ? Date.now() + 30000
          : Date.now() + cfg.syncSeconds * 1000,
        id,
      );
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      count = 0;
      throw error;
    }
    return { imported: count, historyComplete: !next && !deferred };
  } catch (error) {
    const quotaWait =
      error instanceof SourceError &&
      error.state === "waiting_quota" &&
      Number.isFinite(error.retryAt);
    const failures = quotaWait ? c.failures : c.failures + 1;
    const wait = Math.min(
      86400000,
      cfg.syncSeconds * 1000 * 2 ** Math.min(failures, 6),
    );
    db.prepare(
      "UPDATE creators SET state=?,message=?,failures=?,next_sync=?,lease_until=0 WHERE id=?",
    ).run(
      error instanceof SourceError ? error.state : "retrying",
      error instanceof SourceError
        ? error.message
        : "Synchronization failed. We will retry.",
      failures,
      quotaWait ? Math.max(now + 1000, error.retryAt) : now + wait,
      id,
    );
    return { imported: count, error: true };
  }
}
export async function tick(db, cfg, fetchSource) {
  const due = db
    .prepare(
      `SELECT c.id FROM creators c
       LEFT JOIN backfills b ON b.creator_id=c.id
       LEFT JOIN worker_state w ON w.key='user-import:' || c.id
       WHERE NOT EXISTS(SELECT 1 FROM worker_state blocked WHERE blocked.key='blocked-creator:'||c.id)
         AND c.next_sync<=? AND c.lease_until<?
         AND (?=0 OR w.key IS NOT NULL)
         AND (?=0 OR c.platform!='snapchat')
       ORDER BY CASE WHEN w.key IS NOT NULL AND (b.cursor IS NULL OR b.cursor!='done') THEN 0 ELSE 1 END,
         c.next_sync, c.last_sync LIMIT 20`,
    )
    .all(Date.now(), Date.now(), Number(cfg.env.USER_IMPORTS_ONLY === "true"), Number(cfg.env.DISABLE_SNAPCHAT_IMPORTS === "true"));
  const results = [];
  const started = Date.now();
  for (const c of due) {
    if (Date.now() - started > 60000) break;
    results.push(await syncCreator(db, cfg, c.id, fetchSource));
  }
  return results;
}
