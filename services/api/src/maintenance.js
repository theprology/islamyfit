// Do not retain unrefreshed social metadata indefinitely. Minimal exclusion identities remain.
export function expireMetadata(db, now = Date.now()) {
  const before = now - 30 * 86400000;
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(
      "DELETE FROM reactions WHERE video_id IN (SELECT id FROM videos WHERE demo=0 AND imported_at<? AND NOT EXISTS(SELECT 1 FROM worker_state w WHERE w.key='user-import:'||videos.creator_id))",
    ).run(before);
    const result = db
      .prepare("DELETE FROM videos WHERE demo=0 AND imported_at<? AND NOT EXISTS(SELECT 1 FROM worker_state w WHERE w.key='user-import:'||videos.creator_id)")
      .run(before);
    db.prepare("DELETE FROM oauth_states WHERE expires_at<?").run(now);
    db.exec("COMMIT");
    return result.changes;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
