// Persist a daily processing budget and reserve time before a call so crashes
// cannot reset usage. One lease prevents duplicate screeners doing the same work.
export async function screeningPass(db, cfg, classify, now = () => Date.now()) {
  const started = now(),
    day = new Date(started).toISOString().slice(0, 10);
  const seconds = Number(cfg.env.AI_DAILY_SECONDS || 25200);
  if (!Number.isFinite(seconds) || seconds < 120 || seconds > 86400)
    throw Error("AI_DAILY_SECONDS must be between 120 and 86400.");
  const key = "ai-usage:" + day,
    cap = seconds * 1000,
    reservation = 120000;
  let used;
  db.exec("BEGIN IMMEDIATE");
  try {
    used = Number(
      db.prepare("SELECT value FROM worker_state WHERE key=?").get(key)
        ?.value || 0,
    );
    const lease = Number(
      db
        .prepare(
          "SELECT value FROM worker_state WHERE key='ai-screening-lease'",
        )
        .get()?.value || 0,
    );
    if (lease > started || used + reservation > cap) {
      db.exec("COMMIT");
      return {
        checked: 0,
        waiting: true,
        budgetRemainingMs: Math.max(0, cap - used),
      };
    }
    db.prepare(
      "INSERT OR REPLACE INTO worker_state(key,value) VALUES(?,?)",
    ).run(key, String(used + reservation));
    db.prepare(
      "INSERT OR REPLACE INTO worker_state(key,value) VALUES('ai-screening-lease',?)",
    ).run(String(started + 150000));
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  try {
    return await classify();
  } finally {
    const elapsed = Math.max(0, now() - started);
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("UPDATE worker_state SET value=? WHERE key=?").run(
        String(used + elapsed),
        key,
      );
      db.prepare(
        "DELETE FROM worker_state WHERE key='ai-screening-lease'",
      ).run();
      db.prepare(
        "INSERT OR REPLACE INTO worker_state(key,value) VALUES('ai-screening-last',?)",
      ).run(
        JSON.stringify({
          at: now(),
          day,
          usedMs: used + elapsed,
          budgetMs: cap,
        }),
      );
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
}
