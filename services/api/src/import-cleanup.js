// Operator-only catalog cleanup. Never turn removed channels into video bans:
// users may explicitly submit them again later. Reports and watch keys survive.
export function removeAutomaticImports(db) {
  const count = (table) => db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;
  const before = { channels: count('creators'), videos: count('videos'), queued: count('import_queue'), bans: count('removals'), seen: count('viewer_seen') };
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`CREATE TEMP TABLE retired_creators(id TEXT PRIMARY KEY);
      INSERT INTO retired_creators SELECT c.id FROM creators c WHERE c.platform='snapchat'
        OR NOT EXISTS(SELECT 1 FROM worker_state w WHERE w.key='user-import:'||c.id);
      CREATE TEMP TABLE retired_sources(source_key TEXT PRIMARY KEY);
      INSERT OR IGNORE INTO retired_sources SELECT source_key FROM videos
        WHERE creator_id IN (SELECT id FROM retired_creators) OR creator_id IS NULL OR platform='snapchat';
      INSERT OR IGNORE INTO retired_sources SELECT source_key FROM import_queue q
        WHERE json_extract(q.payload,'$.platform')='snapchat'
          OR NOT EXISTS(SELECT 1 FROM worker_state w WHERE w.key='user-import:'||json_extract(q.payload,'$.creatorId'));
      DELETE FROM reactions WHERE video_id IN (SELECT id FROM videos WHERE creator_id IN (SELECT id FROM retired_creators) OR creator_id IS NULL OR platform='snapchat');
      DELETE FROM videos WHERE creator_id IN (SELECT id FROM retired_creators) OR creator_id IS NULL OR platform='snapchat';
      DELETE FROM import_queue WHERE json_extract(payload,'$.platform')='snapchat'
        OR NOT EXISTS(SELECT 1 FROM worker_state w WHERE w.key='user-import:'||json_extract(import_queue.payload,'$.creatorId'));
      DELETE FROM content_checks WHERE source_key IN (SELECT source_key FROM retired_sources)
        AND NOT EXISTS(SELECT 1 FROM videos v WHERE v.source_key=content_checks.source_key);
      DELETE FROM backfills WHERE creator_id IN (SELECT id FROM retired_creators);
      DELETE FROM credentials WHERE creator_id IN (SELECT id FROM retired_creators);
      DELETE FROM oauth_states WHERE creator_id IN (SELECT id FROM retired_creators);
      DELETE FROM website_pages WHERE creator_id IN (SELECT id FROM retired_creators);
      DELETE FROM worker_state WHERE key IN (SELECT 'ai-creator:'||id FROM retired_creators)
        OR key IN (SELECT 'user-import:'||id FROM retired_creators);
      DELETE FROM creators WHERE id IN (SELECT id FROM retired_creators);
      DELETE FROM integration_tokens WHERE platform='snapchat';
      DELETE FROM discovery_jobs;
      DELETE FROM discovery_progress;
      DROP TABLE retired_sources;
      DROP TABLE retired_creators;`);
    const after = { channels: count('creators'), videos: count('videos'), queued: count('import_queue'), bans: count('removals'), seen: count('viewer_seen') };
    if (before.bans !== after.bans || before.seen !== after.seen) throw Error('Cleanup must preserve video bans and watch history');
    if (db.prepare('PRAGMA foreign_key_check').all().length) throw Error('Cleanup foreign key validation failed');
    db.exec('COMMIT');
    return { before, after, removed: { channels: before.channels-after.channels, videos: before.videos-after.videos, queued: before.queued-after.queued } };
  } catch(error) { db.exec('ROLLBACK');throw error; }
}
