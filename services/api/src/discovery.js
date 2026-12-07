import { youtubeBudget } from "./youtube-budget.js";
import { discoverYouTube } from "./adapters.js";
import { parseProfile, availability } from "./platforms.js";
import { addCreator } from "./store.js";
export async function discover(db, cfg, search = discoverYouTube) {
  if (cfg.env.USER_IMPORTS_ONLY === "true" || cfg.env.DISCOVERY_ENABLED !== "true" || !cfg.env.YOUTUBE_API_KEY) return;
  // Keep discovering new creators even if a few large archives fill the queue.
  if (
    cfg.aiFiltering &&
    db
      .prepare(
        `SELECT count(*) n FROM creators c WHERE platform='youtube'
      AND NOT EXISTS(SELECT 1 FROM videos v WHERE v.creator_id=c.id AND demo=0)
      AND NOT EXISTS(SELECT 1 FROM worker_state w WHERE w.key='ai-creator:'||c.id)`,
      )
      .get().n >= Number(cfg.env.DISCOVERY_MIN_CREATORS || 100) &&
    db
      .prepare(
        "SELECT count(*) AS n FROM import_queue v WHERE NOT EXISTS(SELECT 1 FROM removals r WHERE r.source_key=v.source_key)",
      )
      .get().n >= Number(cfg.env.DISCOVERY_MAX_PENDING || 2000)
  )
    return;
  const queries = (
    cfg.env.DISCOVERY_QUERIES || "Quran tafsir,Islamic reminders,Learn Islam"
  )
    .split(",")
    .map((q) => q.trim())
    .filter(Boolean)
    .slice(0, 32);
  for (const q of queries)
    db.prepare("INSERT OR IGNORE INTO discovery_jobs(query) VALUES(?)").run(q);
  let runs = 0;
  for (const { query: q } of db
    .prepare(
      `SELECT query FROM discovery_jobs WHERE query IN (${queries.map(() => "?").join(",")}) ORDER BY COALESCE(last_run,0),next_run,query`,
    )
    .all(...queries)) {
    if (runs >= 2) break;
    const now = Date.now();
    if (
      !db
        .prepare(
          "UPDATE discovery_jobs SET lease_until=? WHERE query=? AND next_run<=? AND lease_until<?",
        )
        .run(now + 60000, q, now, now).changes
    )
      continue;
    try {
      db.exec("BEGIN IMMEDIATE");
      let reserved = false;
      try {
        db.prepare("DELETE FROM discovery_calls WHERE at<?").run(
          now - 86400000,
        );
        if (
          db.prepare("SELECT count(*) AS n FROM discovery_calls").get().n <
          Math.max(
            1,
            Math.min(24, Number(cfg.env.DISCOVERY_SEARCHES_PER_DAY || 20)),
          )
        ) {
          db.prepare("INSERT INTO discovery_calls(at) VALUES(?)").run(now);
          reserved = true;
        }
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
      if (!reserved) {
        db.prepare(
          "UPDATE discovery_jobs SET lease_until=0,next_run=?,state='waiting',message='Daily discovery limit reached. Resumes automatically.' WHERE query=?",
        ).run(now + 3600000, q);
        continue;
      }
      runs++;
      const progress = db
        .prepare("SELECT cursor,ordering FROM discovery_progress WHERE query=?")
        .get(q);
      const candidates = await search(q, cfg, youtubeBudget(db, cfg), {
        cursor: progress?.cursor,
        order: progress?.ordering || "relevance",
      });
      for (const item of candidates) {
        const profile = parseProfile(item.url);
        const remote = profile.handle.startsWith("channel/")
          ? profile.handle.slice(8)
          : null;
        if (
          remote &&
          db
            .prepare(
              "SELECT 1 FROM creators WHERE platform='youtube' AND remote_id=?",
            )
            .get(remote)
        )
          continue;
        const added = addCreator(db, profile, availability("youtube", cfg));
        if (added.created && remote)
          db.prepare("UPDATE creators SET name=?,remote_id=? WHERE id=?").run(
            String(item.name || profile.handle).slice(0, 300),
            remote,
            added.creator.id,
          );
      }
      db.prepare(
        "INSERT INTO discovery_progress(query,cursor,ordering) VALUES(?,?,?) ON CONFLICT(query) DO UPDATE SET cursor=excluded.cursor,ordering=excluded.ordering",
      ).run(
        q,
        candidates.nextCursor || null,
        candidates.nextCursor
          ? progress?.ordering || "relevance"
          : progress?.ordering === "date"
            ? "relevance"
            : "date",
      );
      db.prepare(
        "UPDATE discovery_jobs SET last_run=?,next_run=?,lease_until=0,state='active',message=? WHERE query=?",
      ).run(
        now,
        now + Number(cfg.env.DISCOVERY_INTERVAL_SECONDS || 21600) * 1000,
        `${candidates.length} channel candidates discovered.`,
        q,
      );
    } catch {
      db.prepare(
        "UPDATE discovery_jobs SET next_run=?,lease_until=0,state='retrying',message='Discovery failed; check platform access and quota.' WHERE query=?",
      ).run(now + 3600000, q);
    }
  }
}
