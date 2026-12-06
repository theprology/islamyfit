import { youtubeBudget } from "./youtube-budget.js";
import { sourceCountry } from "./video-metadata.js";

// Country is the platform-declared creator country, never inferred from a
// username, language, viewer IP, or nationality. One batched API request per run.
export async function refreshCreatorCountries(
  db,
  cfg,
  { fetchJson, now = Date.now() } = {},
) {
  if (!cfg.env.YOUTUBE_API_KEY) return { checked: 0 };
  const rows = db
    .prepare(
      "SELECT id,remote_id FROM creators WHERE platform='youtube' AND remote_id IS NOT NULL AND (country_checked_at IS NULL OR country_checked_at<?) ORDER BY COALESCE(country_checked_at,0),id LIMIT 50",
    )
    .all(now - 7 * 86400000)
    .filter((c) => /^UC[\w-]{22}$/.test(c.remote_id));
  if (!rows.length) return { checked: 0 };
  const u = new URL("https://www.googleapis.com/youtube/v3/channels");
  u.search = new URLSearchParams({
    part: "snippet",
    id: rows.map((c) => c.remote_id).join(","),
  }).toString();
  const result = await (fetchJson || youtubeBudget(db, cfg))(u, {
    headers: { "X-Goog-Api-Key": cfg.env.YOUTUBE_API_KEY },
  });
  if (!Array.isArray(result.items) || result.error)
    throw Error("Country metadata could not refresh.");
  const channels = new Map(result.items.map((c) => [c.id, c]));
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const row of rows) {
      const channel = channels.get(row.remote_id);
      const country = sourceCountry(channel?.snippet?.country);
      db.prepare(
        "UPDATE creators SET source_country=?,country_checked_at=? WHERE id=?",
      ).run(country, now, row.id);
      db.prepare("UPDATE videos SET source_country=? WHERE creator_id=?").run(
        country,
        row.id,
      );
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return { checked: rows.length };
}
