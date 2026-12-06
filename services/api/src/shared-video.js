import { hash } from "./store.js";
import { snapchatLink } from "./snapchat-source.js";
// Stable source IDs, not URL spelling or tracking parameters, identify bans.
export function sharedVideoKey(value) {
  let u;
  try {
    u = new URL(value);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port)
    return null;
  const h = u.hostname;
  if (
    [
      "youtube.com",
      "www.youtube.com",
      "m.youtube.com",
      "youtu.be",
      "www.youtu.be",
      "www.youtube-nocookie.com",
    ].includes(h)
  ) {
    const id = h.endsWith("youtu.be")
      ? u.pathname.slice(1)
      : u.searchParams.get("v") ||
        u.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]{11})\/?$/)?.[1];
    if (/^[\w-]{11}$/.test(id || "")) return "youtube:" + id;
  }
  if (["facebook.com", "www.facebook.com", "m.facebook.com"].includes(h)) {
    const id =
      u.pathname.match(/^\/[^/]+\/videos\/(\d+)\/?$/)?.[1] ||
      (u.pathname === "/watch" ? u.searchParams.get("v") : null) ||
      u.pathname.match(/^\/reel\/(\d+)\/?$/)?.[1];
    if (/^\d+$/.test(id || "")) return "facebook:" + id;
  }
  const snap = snapchatLink(value);
  if (snap?.id) return "snapchat:" + snap.id;
  if (["tiktok.com", "www.tiktok.com"].includes(h)) {
    const id = u.pathname.match(/^\/@[^/]+\/video\/(\d+)\/?$/)?.[1];
    if (id) return "tiktok:" + id;
  }
  return null;
}
export function bannedSharedVideo(db, value, keys = []) {
  const key = sharedVideoKey(value);
  const alias = sharedLinkHash(value);
  if (
    alias &&
    db.prepare("SELECT 1 FROM removal_aliases WHERE alias_hash=?").get(alias)
  )
    return true;
  return (
    [key, ...keys]
      .filter(Boolean)
      .some((k) =>
        db.prepare("SELECT 1 FROM removals WHERE source_key=?").get(k),
      ) ||
    !!db
      .prepare(
        "SELECT 1 FROM videos v JOIN removals r ON r.source_key=v.source_key WHERE v.url=?",
      )
      .get(value)
  );
}

export function sharedLinkHash(value) {
  try {
    const u = new URL(value);
    if (u.protocol !== "https:" || u.username || u.password || u.port)
      return null;
    const videoKey = sharedVideoKey(value);
    if (videoKey) return hash(videoKey);
    if (
      /^(?:www\.|m\.)?(?:facebook.com|instagram.com|snapchat.com|tiktok.com|x.com|twitter.com)$/.test(
        u.hostname,
      )
    )
      u.hostname = u.hostname.replace(/^(www|m)\./, "");
    for (const key of [...u.searchParams.keys()])
      if (
        /^utm_/i.test(key) ||
        ["fbclid", "gclid", "igshid", "igsh", "si"].includes(key)
      )
        u.searchParams.delete(key);
    u.searchParams.sort();
    u.hash = "";
    u.pathname = u.pathname.replace(/\/$/, "") || "/";
    return hash(u.href);
  } catch {
    return null;
  }
}
