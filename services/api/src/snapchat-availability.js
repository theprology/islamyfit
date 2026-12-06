import { load } from "cheerio";
import { fetchPublicPage } from "./public-web.js";
import { snapchatLink } from "./snapchat-source.js";

export async function probeSnapchatPlayback(video, fetchPage = fetchPublicPage) {
  const link = snapchatLink(video.url);
  if (!link?.id || link.id !== video.remoteId) return null;
  try {
    const page = await fetchPage(link.embed, { maxBytes: 500000 });
    if (page.url !== link.embed) return null;
    const $ = load(page.body);
    $("script,style").remove();
    if ($("video").length) return true;
    if (/This content is not available/i.test($("body").text())) return false;
  } catch {
    // A transport failure cannot establish playback availability.
  }
  return null;
}

// Read the official player's HTML, never the video body. Only a positive player
// signal admits a Snapchat card. Network failures leave previous checks intact.
export async function checkSnapchatAvailability(
  db,
  cfg,
  { fetchPage = fetchPublicPage, now = Date.now(), sourceKeys = null } = {},
) {
  if (cfg.env.ENABLE_SNAPCHAT_PUBLIC !== "true")
    return { checked: 0, unavailable: 0 };
  if (sourceKeys !== null && (!Array.isArray(sourceKeys) || sourceKeys.length > 1000 || sourceKeys.some(k => typeof k !== "string"))) throw Error("Invalid playback selection.");
  if (sourceKeys?.length === 0) return { checked: 0, unavailable: 0 };
  const rows = db
    .prepare(
      `SELECT v.source_key,v.url,v.remote_id FROM videos v LEFT JOIN playback_checks p ON p.source_key=v.source_key WHERE v.platform='snapchat' AND v.available=1 AND v.source_key NOT IN (SELECT source_key FROM removals) AND (p.checked_at IS NULL OR p.checked_at<?) ${sourceKeys ? `AND v.source_key IN (${sourceKeys.map(() => "?").join(",")})` : ""} ORDER BY COALESCE(p.checked_at,0),v.id LIMIT 5`,
    )
    .all(now - 3600000, ...(sourceKeys || []));
  let checked = 0,
    unavailable = 0;
  for (const row of rows) {
    const playable = await probeSnapchatPlayback({ url: row.url, remoteId: row.remote_id }, fetchPage);
    if (playable === null) continue;
    db.prepare(
      "INSERT INTO playback_checks(source_key,playable,checked_at) VALUES(?,?,?) ON CONFLICT(source_key) DO UPDATE SET playable=excluded.playable,checked_at=excluded.checked_at",
    ).run(row.source_key, playable ? 1 : 0, now);
    checked++;
    if (!playable) unavailable++;
  }
  return { checked, unavailable };
}
