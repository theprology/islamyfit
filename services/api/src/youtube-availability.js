import { publicYouTubeVideo, youtubeRequest } from "./adapters.js";
import { youtubeBudget } from "./youtube-budget.js";
import { audioLanguage, broadcastStatus } from "./video-metadata.js";

// Recheck admitted metadata against YouTube, independently of creator history.
// A viewer's playback error never removes a video globally.
export async function checkYouTubeAvailability(
  db,
  cfg,
  { fetchJson = youtubeBudget(db, cfg), now = Date.now(), videoId = null } = {},
) {
  if (!cfg.env.YOUTUBE_API_KEY) return { checked: 0, unavailable: 0 };
  const rows = db
    .prepare(
      `SELECT v.source_key,CASE WHEN v.platform='youtube' THEN v.remote_id ELSE json_extract(v.playback_json,'$.id') END remote_id FROM videos v
    LEFT JOIN playback_checks p ON p.source_key=v.source_key
    WHERE (v.platform='youtube' OR (v.platform='website' AND json_extract(v.playback_json,'$.kind')='youtube')) AND v.demo=0 AND v.available=1
      AND v.source_key NOT IN (SELECT source_key FROM removals)
      AND (? IS NULL OR v.id=?)
      AND (p.checked_at IS NULL OR p.checked_at<? OR (v.broadcast_status='live' AND p.checked_at<?))
    ORDER BY (v.broadcast_status='live') DESC,COALESCE(p.checked_at,0),v.id LIMIT 50`,
    )
    .all(videoId, videoId, now - (videoId ? 900000 : 86400000), now - 60000);
  if (!rows.length) return { checked: 0, unavailable: 0 };
  const response = await youtubeRequest(fetchJson, cfg.env.YOUTUBE_API_KEY, "videos", {
    part: "snippet,status,contentDetails",
    id: rows.map((row) => row.remote_id).join(","),
  });
  // Never interpret a quota/network/provider failure as deleted content.
  if (!Array.isArray(response.items) || response.error)
    throw new Error("YouTube availability check failed.");
  const items = new Map(response.items.map((v) => [v.id, v]));
  let unavailable = 0;
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const row of rows) {
      const item = items.get(row.remote_id);
      const playable = publicYouTubeVideo(item);
      if (!playable) unavailable++;
      db.prepare(
        "INSERT INTO playback_checks(source_key,playable,checked_at) VALUES(?,?,?) ON CONFLICT(source_key) DO UPDATE SET playable=excluded.playable,checked_at=excluded.checked_at",
      ).run(row.source_key, playable ? 1 : 0, now);
      if (item)
        db.prepare(
          "UPDATE videos SET audio_language=?,broadcast_status=? WHERE source_key=?",
        ).run(
          audioLanguage(item.snippet?.defaultAudioLanguage),
          broadcastStatus(item.snippet?.liveBroadcastContent),
          row.source_key,
        );
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return { checked: rows.length, unavailable };
}
