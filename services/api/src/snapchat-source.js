import { sourceCountry } from "./video-metadata.js";
import { load } from "cheerio";
import { fetchPublicPage } from "./public-web.js";

// Public, published metadata only. Never use private application endpoints or
// private application APIs. Native playback uses the official Spotlight player;
// the website can stream its published media URL through our controlled player.
export function snapchatLink(value) {
  let u;
  try {
    u = new URL(value);
  } catch {
    return null;
  }
  if (
    u.protocol !== "https:" ||
    !["snapchat.com", "www.snapchat.com"].includes(u.hostname) ||
    u.username ||
    u.password ||
    u.port
  )
    return null;
  let path;
  try {
    path = decodeURIComponent(u.pathname);
  } catch {
    return null;
  }
  const video = path.match(
    /^\/(?:@([a-zA-Z0-9_.-]{1,64})\/)?spotlight\/([a-zA-Z0-9_-]{16,200})(?:\/embed)?\/?$/,
  );
  if (video)
    return {
      username: video[1]?.toLowerCase(),
      id: video[2],
      url: `https://www.snapchat.com/spotlight/${video[2]}`,
      embed: `https://www.snapchat.com/spotlight/${video[2]}/embed`,
    };
  const profile = path.match(/^\/(?:@|add\/)([a-zA-Z0-9_.-]{1,64})(?:\/spotlight)?\/?$/);
  return profile
    ? {
        username: profile[1].toLowerCase(),
        url: `https://www.snapchat.com/@${profile[1].toLowerCase()}`,
      }
    : null;
}

export function snapchatMetadata(html) {
  const $ = load(html),
    videos = [],
    seen = new Set();
  function visit(obj, depth = 0) {
    if (!obj || typeof obj !== "object" || depth > 12) return;
    if (Array.isArray(obj)) {
      for (const item of obj.slice(0, 500)) visit(item, depth + 1);
      return;
    }
    if (obj["@type"] === "VideoObject") {
      const link = snapchatLink(obj.url || obj.mainEntityOfPage?.["@id"] || "");
      const embed = snapchatLink(obj.embedUrl || "");
      const owner = snapchatLink(obj.creator?.url || obj.author?.url || "");
      if (
        link?.id &&
        embed?.id === link.id &&
        owner?.username &&
        !owner.id &&
        obj.isFamilyFriendly !== false &&
        !seen.has(link.id)
      ) {
        seen.add(link.id);
        const date = Date.parse(obj.uploadDate);
        videos.push({
          remoteId: link.id,
          url: link.url,
          owner: owner.username,
          creatorName: String(
            obj.creator?.name || obj.author?.name || owner.username,
          ).slice(0, 200),
          title: String(obj.name || "Snapchat Spotlight").slice(0, 500),
          description: String(obj.description || "").slice(0, 4000),
          thumbnail:
            typeof obj.thumbnailUrl === "string" &&
            /^https:\/\//.test(obj.thumbnailUrl)
              ? obj.thumbnailUrl
              : null,
          publishedAt: Number.isFinite(date) ? date : Date.now(),
          sourceCountry: sourceCountry(
            typeof obj.countryOfOrigin === "string"
              ? obj.countryOfOrigin
              : obj.countryOfOrigin?.identifier,
          ),
          audioLanguage: obj.inLanguage || null,
        });
      }
    }
    for (const [key, value] of Object.entries(obj))
      if (key === "@graph" || key === "itemListElement" || key === "item")
        visit(value, depth + 1);
  }
  $('script[type="application/ld+json"]').each((_i, el) => {
    try {
      visit(JSON.parse($(el).text()));
    } catch {}
  });
  return { videos, title: $("title").first().text().split(" | ")[0] };
}

export async function resolveSnapchat(
  value,
  { fetchPage = fetchPublicPage } = {},
) {
  const link = snapchatLink(value);
  if (!link)
    throw new Error("Paste a Snapchat public profile or Spotlight video link.");
  let owner = link.username,
    name;
  if (link.id) {
    const page = await fetchPage(link.url, { maxBytes: 4000000 });
    if (!snapchatLink(page.url))
      throw new Error(
        "Snapchat did not return a public profile or Spotlight page.",
      );
    const found = snapchatMetadata(page.body).videos.find(
      (v) => v.remoteId === link.id,
    );
    if (!found)
      throw new Error(
        "This Spotlight has no available public embed. Try another public video.",
      );
    owner = found.owner;
    name = found.creatorName;
  }
  return {
    platform: "snapchat",
    handle: `@${owner}`,
    name: name || `@${owner}`,
    key: `snapchat:${owner}`,
    canonicalUrl: `https://www.snapchat.com/@${owner}`,
    sourceConfig: { seeds: link.id ? [link.url] : [] },
  };
}

export async function fetchSnapchat(
  c,
  _cfg,
  { fetchPage = fetchPublicPage } = {},
) {
  const owner = c.handle.replace(/^@/, "").toLowerCase();
  const profile = snapchatLink(c.url);
  if (!profile || profile.id || profile.username !== owner)
    throw new Error("Invalid Snapchat creator profile.");
  let seeds = [];
  try {
    seeds = JSON.parse(c.source_config || "{}").seeds || [];
  } catch {}
  const urls = [
    profile.url,
    ...seeds
      .filter((v) => snapchatLink(v)?.id)
      .slice(-6)
      .reverse(),
  ];
  const videos = new Map();
  let name = c.name,
    succeeded = false;
  for (const url of urls) {
    try {
      const page = await fetchPage(url, { maxBytes: 4000000 });
      if (!snapchatLink(page.url)) continue;
      const data = snapchatMetadata(page.body);
      succeeded = true;
      for (const v of data.videos)
        if (v.owner === owner) {
          name = v.creatorName;
          const { owner: _owner, creatorName: _name, ...video } = v;
          videos.set(video.remoteId, {
            ...video,
            creatorId: c.id,
            platform: "snapchat",
          });
        }
    } catch {
      /* Retry public pages on the normal source schedule. */
    }
  }
  if (!succeeded)
    throw new Error("Snapchat public pages are temporarily unavailable.");
  return {
    name,
    remoteId: `snapchat:${owner}`,
    videos: [...videos.values()],
    nextCursor: null,
    message:
      "Accessible public Spotlights checked. New public posts are checked automatically; older history requires Snapchat API approval. Videos appear after screening.",
  };
}

export function snapchatPlayer(v) {
  const link = snapchatLink(v.url);
  if (!link?.id || link.id !== v.remote_id) return "";
  return `<iframe title="Snapchat Spotlight" src="${link.embed}" allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
}
