// Stable source hashes survive metadata expiry/reimport and do not store URLs.
export function rememberSeen(db, sessionId, keys) {
  if (!sessionId || !keys.length) return;
  db.prepare(`INSERT OR IGNORE INTO viewer_seen(session_id,watch_key,seen_at)
    SELECT ?,CASE WHEN length(j.value)=64 THEN j.value ELSE feed_rank('watched',v.source_key) END,?
    FROM json_each(?) j LEFT JOIN videos v ON v.id=j.value
    WHERE length(j.value)=64 OR v.id IS NOT NULL`).run(sessionId, Date.now(), JSON.stringify(keys));
}

export function removalPage(db, after = 0, limit = 1000) {
  const rows = db.prepare(`SELECT r.rowid revision,CASE WHEN substr(r.source_key,1,6)='watch:' THEN substr(r.source_key,7) ELSE feed_rank('watched',r.source_key) END watchKey,v.id
    FROM removals r LEFT JOIN videos v ON v.source_key=r.source_key
    WHERE r.rowid>? ORDER BY r.rowid LIMIT ?`).all(after, limit + 1);
  const items = rows.slice(0, limit);
  return { items, cursor: items.at(-1)?.revision ?? after, hasMore: rows.length > limit };
}
