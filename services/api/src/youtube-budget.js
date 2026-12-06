import { request, SourceError } from "./adapters.js";
const quotaMessage =
  "Daily import limit reached. Importing will resume automatically.";
const dailyLimit = (cfg) =>
  Math.max(1, Math.min(5000, Number(cfg.env.YOUTUBE_REQUESTS_PER_DAY || 3000)));
const importLimit = (cfg, interactive) => {
  const limit = dailyLimit(cfg);
  return interactive ? limit : limit - Math.min(30, Math.floor(limit / 100));
};
export function youtubeRetryAt(db, cfg, now = Date.now(), interactive = true) {
  const limit = importLimit(cfg, interactive);
  const row = db.prepare("SELECT at FROM youtube_calls WHERE at>=? ORDER BY at DESC LIMIT 1 OFFSET?")
    .get(now - 86400000, limit - 1);
  return row ? row.at + 86401000 : now;
}
// Older versions treated quota exhaustion as repeated connection failures,
// which could leave sources sleeping long after their allowance recovered.
export function rescheduleYoutubeQuota(db, cfg) {
  return db
    .prepare(
      "UPDATE creators SET state='waiting_quota',failures=0,next_sync=? WHERE platform='youtube' AND state IN ('retrying','waiting_quota') AND message=?",
    )
    .run(youtubeRetryAt(db, cfg), quotaMessage).changes;
}
export function youtubeBudget(db, cfg, { interactive = false } = {}) {
  return async (url, options) => {
    const now = Date.now();
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("DELETE FROM youtube_calls WHERE at<?").run(now - 86400000);
      const limit = importLimit(cfg, interactive);
      if (
        db.prepare("SELECT count(*) AS n FROM youtube_calls").get().n >= limit
      )
        throw Object.assign(new SourceError(quotaMessage, "waiting_quota"), {
          retryAt: youtubeRetryAt(db, cfg, now, interactive),
        });
      db.prepare("INSERT INTO youtube_calls(at) VALUES(?)").run(now);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    return request(url, options);
  };
}
