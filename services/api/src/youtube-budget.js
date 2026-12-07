import { youtubeQuotaWindow } from "./youtube-quota-window.js";
import { request, SourceError } from "./adapters.js";
const quotaMessage =
  "Daily import limit reached. Importing will resume automatically.";
const dailyLimit = (cfg) =>
  Math.max(1, Math.min(9000, Number(cfg.env.YOUTUBE_REQUESTS_PER_DAY || 3000)));
const importLimit = (cfg, interactive) => {
  const limit = dailyLimit(cfg);
  return interactive ? limit : limit - Math.min(30, Math.floor(limit / 100));
};
export function youtubeRetryAt(db, cfg, now = Date.now(), interactive = true) {
  const {start,end} = youtubeQuotaWindow(now);
  const used = db.prepare("SELECT COUNT(*) n FROM youtube_calls WHERE at>=? AND at<?").get(start,end).n;
  return used >= importLimit(cfg,interactive) ? end + 1000 : now;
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
    const now = Date.now(), window = youtubeQuotaWindow(now);
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("DELETE FROM youtube_calls WHERE at<?").run(Math.min(window.start,now - 86400000));
      const limit = importLimit(cfg, interactive);
      if (
        db.prepare("SELECT count(*) AS n FROM youtube_calls WHERE at>=? AND at<?").get(window.start,window.end).n >= limit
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

// Bounded allowance for batched status checks; archive imports cannot consume it.
// Also account these calls in the ordinary ledger, reducing subsequent imports.
export function youtubeLiveBudget(db, cfg) {
  db.exec("CREATE TABLE IF NOT EXISTS youtube_live_calls(at INTEGER NOT NULL)");
  return async (url, options) => {
    const now = Date.now(), window = youtubeQuotaWindow(now);
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("DELETE FROM youtube_live_calls WHERE at<?").run(Math.min(window.start,now - 86400000));
      db.prepare("DELETE FROM youtube_calls WHERE at<?").run(Math.min(window.start,now - 86400000));
      const used = db.prepare("SELECT COUNT(*) n FROM youtube_live_calls WHERE at>=? AND at<?").get(window.start,window.end).n;
      const total = db.prepare("SELECT COUNT(*) n FROM youtube_calls WHERE at>=? AND at<?").get(window.start,window.end).n;
      if (used >= 720 || total >= dailyLimit(cfg) + 720)
        throw new SourceError("Live check allowance reached", "waiting_quota");
      db.prepare("INSERT INTO youtube_live_calls(at) VALUES(?)").run(now);
      db.prepare("INSERT INTO youtube_calls(at) VALUES(?)").run(now);
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
    return request(url, options);
  };
}
