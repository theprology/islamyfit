import { randomBytes } from 'node:crypto';

export const unblockedCreatorSql = "NOT EXISTS(SELECT 1 FROM worker_state blocked WHERE blocked.key='blocked-creator:'||videos.creator_id)";
export const blockedCreatorMessage = 'This creator has been removed from Islamyfit and cannot be added again.';
function identities(creator) {
  const remote = creator.remote_id || creator.remoteId || creator.handle?.match(/^channel\/(UC[\w-]{22})$/)?.[1];
  return [creator.id ? 'blocked-creator:'+creator.id : null,
    !remote && (creator.source_key || creator.key) ? 'blocked-creator-source:'+(creator.source_key || creator.key) : null,
    creator.platform && remote ? 'blocked-creator-remote:'+creator.platform+':'+remote : null];
}
export function creatorIsBlocked(db, value) {
  if (!value) return false;
  const creator = typeof value === 'string' ? db.prepare('SELECT * FROM creators WHERE id=?').get(value) || { id:value } : value;
  return Boolean(db.prepare('SELECT 1 FROM worker_state WHERE key IN (?,?,?)').get(...identities(creator)));
}
// Operator-only moderation. Metadata, reactions and viewing history are retained.
// Normal removal events also evict videos from already-loaded mobile feeds.
export function blockCreator(db, id, reason) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const creator=db.prepare('SELECT * FROM creators WHERE id=?').get(id);
    if (!creator) throw new Error('Creator not found.');
    const now=Date.now(), value=JSON.stringify({reason,at:now});
    for(const key of identities(creator).filter(Boolean))
      db.prepare('INSERT OR REPLACE INTO worker_state(key,value) VALUES(?,?)').run(key,value);
    db.prepare("INSERT OR IGNORE INTO sessions(id,token_hash,created_at) VALUES('operator-creator-blocks',?,?)").run(randomBytes(32).toString('hex'),now);
    const added=db.prepare("INSERT OR IGNORE INTO removals(source_key,session_id,created_at,reason) SELECT source_key,'operator-creator-blocks',?,? FROM videos WHERE creator_id=?").run(now,reason,id).changes;
    const hidden=db.prepare('UPDATE videos SET available=0 WHERE creator_id=? AND available!=0').run(id).changes;
    db.prepare("UPDATE creators SET state='blocked',message=?,next_sync=?,lease_until=0 WHERE id=?").run(blockedCreatorMessage,Number.MAX_SAFE_INTEGER,id);
    db.exec('COMMIT');
    return {creatorId:id,hidden,newRemovalEvents:added};
  } catch(error) { db.exec('ROLLBACK');throw error; }
}
