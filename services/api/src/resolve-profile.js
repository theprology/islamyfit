import { load } from "cheerio";
import { fetchPublicPage } from "./public-web.js";
import { sharedVideoKey } from "./shared-video.js";
import { resolveSnapchat, snapchatLink } from "./snapchat-source.js";
import { parseProfile } from "./platforms.js";
import { resolveWebsite } from "./website-source.js";
import { request } from "./adapters.js";

// Resolve known platforms through their fixed APIs. Generic website pages use
// the separate public-address-checked, DNS-pinned fetcher.
export async function resolveProfile(
  value,
  cfg,
  fetchJson = request,
  websiteOptions = {},
) {
  if ((websiteOptions.depth || 0) > 4)
    throw Error("This share link redirects too many times.");
  const allowed = (cfg.env.PEERTUBE_ALLOWED_HOSTS || "")
    .split(",")
    .map((x) => x.trim().toLowerCase());
  let u;
  try {
    u = new URL(value.trim());
  } catch {
    return parseProfile(value, allowed);
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port)
    return parseProfile(value, allowed);
  const host = u.hostname.toLowerCase();
  if (
    ["snapchat.com", "www.snapchat.com", "t.snapchat.com"].includes(host) &&
    cfg.env.ENABLE_SNAPCHAT_PUBLIC === "true"
  ) {
    if (snapchatLink(value)) return resolveSnapchat(value, websiteOptions);
    if (host === "t.snapchat.com" || /^\/t\//.test(u.pathname)) {
      let page;
      try {
        page = await (websiteOptions.fetchPage || fetchPublicPage)(value, {
          maxBytes: 1000000,
          resolveRedirect: (target) => Boolean(snapchatLink(target.href)),
        });
      } catch {
        throw Error("Snapchat could not open this share link. Copy the public profile link or the full Spotlight URL from Snapchat.");
      }
      if (snapchatLink(page.url)) {
        const resolved = await resolveSnapchat(page.url, websiteOptions);
        resolved.sharedVideoKeys = [sharedVideoKey(page.url)].filter(Boolean);
        return resolved;
      }
    }
    throw Error("Paste a Snapchat public profile or Spotlight video link.");
  }
  if (
    cfg.env.ENABLE_PUBLIC_LINK_RESOLUTION === "true" &&
    [
      "vm.tiktok.com",
      "vt.tiktok.com",
      "fb.watch",
      "t.co",
      "snapchat.com",
      "www.snapchat.com",
    ].includes(host)
  ) {
    const page = await (websiteOptions.fetchPage || fetchPublicPage)(value, {
      maxBytes: 1000000,
    });
    if (page.url !== value) {
      const resolved = await resolveProfile(page.url, cfg, fetchJson, {
        ...websiteOptions,
        depth: (websiteOptions.depth || 0) + 1,
      });
      resolved.sharedVideoKeys = [
        ...(resolved.sharedVideoKeys || []),
        sharedVideoKey(page.url),
      ].filter(Boolean);
      return resolved;
    }
  }
  let videoId;
  if (
    [
      "youtube.com",
      "www.youtube.com",
      "m.youtube.com",
      "youtu.be",
      "www.youtu.be",
    ].includes(host)
  ) {
    if (host.endsWith("youtu.be")) videoId = u.pathname.slice(1);
    else if (u.pathname === "/watch") videoId = u.searchParams.get("v");
    else
      videoId = u.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)\/?$/)?.[1];
    if (videoId != null) {
      if (!/^[\w-]{11}$/.test(videoId))
        throw new Error("Paste a valid YouTube video link.");
      if (!cfg.env.YOUTUBE_API_KEY)
        throw new Error(
          "YouTube video links will work once the YouTube connection is configured. You can paste the channel profile now.",
        );
      const data = await fetchJson(
        "https://www.googleapis.com/youtube/v3/videos?part=snippet&id=" +
          encodeURIComponent(videoId),
        { headers: { "X-Goog-Api-Key": cfg.env.YOUTUBE_API_KEY } },
      );
      const snippet = data.items?.[0]?.snippet;
      const owner = snippet?.channelId;
      if (!owner || !/^UC[\w-]{22}$/.test(owner))
        throw new Error(
          "This video is unavailable. Paste the creator’s public profile instead.",
        );
      return {
        ...parseProfile("https://www.youtube.com/channel/" + owner, allowed),
        remoteId: owner,
        ...(snippet.channelTitle ? { name: String(snippet.channelTitle).slice(0, 300) } : {}),
        sharedVideoKeys: ["youtube:" + videoId],
      };
    }
  }
  if (["facebook.com", "www.facebook.com", "m.facebook.com"].includes(host)) {
    const match = u.pathname.match(/^\/([^/]+)\/videos\/(\d+)\/?$/);
    if (match && !["share", "watch", "reel"].includes(match[1]))
      return {
        ...parseProfile("https://www.facebook.com/" + match[1], allowed),
        sharedVideoKeys: ["facebook:" + match[2]],
      };
  }
  // TikTok's canonical video route embeds the profile handle. The existing
  // authorized-account identity check still protects subsequent imports.
  if (["tiktok.com", "www.tiktok.com"].includes(host)) {
    const match = u.pathname.match(/^\/(@[\w.]+)\/video\/\d+\/?$/);
    if (match)
      return parseProfile("https://www.tiktok.com/" + match[1], allowed);
  }
  try {
    return parseProfile(value, allowed);
  } catch (error) {
    if (
      [
        "facebook.com",
        "www.facebook.com",
        "m.facebook.com",
        "instagram.com",
        "www.instagram.com",
        "x.com",
        "www.x.com",
        "twitter.com",
        "www.twitter.com",
        "vm.tiktok.com",
        "vt.tiktok.com",
      ].includes(host)
    ) {
      if (cfg.env.ENABLE_PUBLIC_LINK_RESOLUTION === "true") {
        try {
          const page = await (websiteOptions.fetchPage || fetchPublicPage)(
            value,
            { maxBytes: 1000000 },
          );
          if (page.url !== value)
            return resolveProfile(page.url, cfg, fetchJson, {
              ...websiteOptions,
              depth: (websiteOptions.depth || 0) + 1,
            });
          const $ = load(page.body),
            links = [];
          $('a[rel~="author"],link[rel="author"]').each((_, el) =>
            links.push($(el).attr("href")),
          );
          const visit = (node, depth = 0) => {
            if (!node || typeof node !== "object" || depth > 12) return;
            if (Array.isArray(node)) {
              node.slice(0, 100).forEach((n) => visit(n, depth + 1));
              return;
            }
            for (const author of [node.author, node.creator, node.publisher]) {
              const items = Array.isArray(author) ? author : [author];
              for (const a of items)
                if (a && typeof a.url === "string") links.push(a.url);
            }
            for (const v of Object.values(node)) visit(v, depth + 1);
          };
          $('script[type="application/ld+json"]').each((_, el) => {
            try {
              visit(JSON.parse($(el).text()));
            } catch {}
          });
          for (const raw of links.slice(0, 30)) {
            try {
              const candidate = new URL(raw, page.url);
              if (
                candidate.hostname.replace(/^www\./, "") !==
                host.replace(/^(www|m)\./, "")
              )
                continue;
              const profile = parseProfile(candidate.href, allowed);
              return {
                ...profile,
                sharedVideoKeys: [sharedVideoKey(value)].filter(Boolean),
              };
            } catch {}
          }
        } catch {}
      }
      throw new Error(
        "We cannot resolve this video or share link yet. Open its creator’s profile, choose Share → Copy link, and paste that profile link here.",
      );
    }
    if (
      cfg.env.ENABLE_WEBSITES === "true" &&
      !/^(?:.*\.)?(?:youtube\.com|youtu\.be|tiktok\.com|facebook\.com|instagram\.com|snapchat\.com|x\.com|twitter\.com|vimeo\.com|twitch\.tv|reddit\.com|threads\.com|threads\.net|bsky\.app|t\.me|dailymotion\.com)$/.test(
        host,
      )
    ) {
      const website = await resolveWebsite(value, websiteOptions);
      if (website.redirectedUrl) {
        const resolved = await resolveProfile(
          website.redirectedUrl,
          cfg,
          fetchJson,
          { ...websiteOptions, depth: (websiteOptions.depth || 0) + 1 },
        );
        resolved.sharedVideoKeys = [
          ...(resolved.sharedVideoKeys || []),
          sharedVideoKey(website.redirectedUrl),
        ].filter(Boolean);
        return resolved;
      }
      return website;
    }
    throw error;
  }
}
