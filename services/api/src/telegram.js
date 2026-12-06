import { request, endpoint } from "./adapters.js";
import { saveVideo } from "./store.js";
// One bot polling loop for all submitted, owner-connected channels. Never scrape a channel history.
export async function pollTelegram(db, cfg, fetchJson = request) {
  if (!cfg.env.TELEGRAM_BOT_TOKEN) return { processed: 0 };
  const row = db
      .prepare("SELECT value FROM worker_state WHERE key='telegram_offset'")
      .get(),
    offset = Number(row?.value || 0);
  const page = await fetchJson(
    endpoint(
      `https://api.telegram.org/bot${cfg.env.TELEGRAM_BOT_TOKEN}/getUpdates`,
      {
        offset,
        limit: 100,
        timeout: 0,
        allowed_updates: JSON.stringify([
          "channel_post",
          "edited_channel_post",
        ]),
      },
    ),
  );
  if (!page.ok) throw new Error("Telegram update access failed.");
  let next = offset,
    processed = 0;
  for (const update of page.result || []) {
    const m = update.channel_post || update.edited_channel_post;
    next = Math.max(next, update.update_id + 1);
    if (!m?.chat?.username || !(m.video || m.animation)) continue;
    const c = db
      .prepare(
        "SELECT * FROM creators WHERE platform='telegram' AND (remote_id=? OR (remote_id IS NULL AND lower(handle)=?))",
      )
      .get(String(m.chat.id), m.chat.username.toLowerCase());
    if (!c) continue;
    if (
      saveVideo(db, {
        creatorId: c.id,
        platform: "telegram",
        remoteId: `${m.chat.id}:${m.message_id}`,
        title: m.caption?.slice(0, 150) || "Telegram video",
        description: m.caption || "",
        url: `https://t.me/${m.chat.username}/${m.message_id}`,
        publishedAt: m.date * 1000,
      })
    )
      processed++;
  }
  db.prepare(
    "INSERT INTO worker_state(key,value) VALUES('telegram_offset',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
  ).run(String(next));
  return { processed };
}
