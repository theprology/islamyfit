import { sourceIdentity } from "./store.js";
import { load } from "cheerio";
import { PLATFORMS } from "./platforms.js";
import { XMLParser } from "fast-xml-parser";
import { createHash } from "node:crypto";
import { publicUrl, fetchPublicPage, checkPublicHost } from "./public-web.js";
const hash = (value) => createHash("sha256").update(value).digest("hex");
const list = (value) =>
  value == null ? [] : Array.isArray(value) ? value : [value];
const text = (value) =>
  typeof value === "string"
    ? load(value).text().replace(/\s+/g, " ").trim().slice(0, 4000)
    : typeof value?.["#text"] === "string"
      ? text(value["#text"])
      : "";
function link(value, base) {
  const candidate =
    typeof value === "string" ? value : value?.url || value?.["@id"];
  if (typeof candidate !== "string" || !candidate.trim()) return null;
  try {
    return publicUrl(candidate, base).href;
  } catch {
    return null;
  }
}
function same(value, base) {
  const url = link(value, base);
  return url && new URL(url).origin === new URL(base).origin ? url : null;
}
function player(value, base, mime = "") {
  const url = link(value, base);
  if (!url) return null;
  const u = new URL(url);
  if (
    [
      "youtube.com",
      "www.youtube.com",
      "www.youtube-nocookie.com",
      "youtu.be",
    ].includes(u.hostname)
  ) {
    const id =
      u.hostname === "youtu.be"
        ? u.pathname.slice(1)
        : u.searchParams.get("v") ||
          u.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]{11})/)?.[1];
    if (/^[\w-]{11}$/.test(id || ""))
      return {
        kind: "youtube",
        url: `https://www.youtube.com/watch?v=${id}`,
        id,
      };
  }
  if (["player.vimeo.com", "vimeo.com", "www.vimeo.com"].includes(u.hostname)) {
    const id = u.pathname.match(/^\/(?:video\/)?(\d+)\/?$/)?.[1];
    if (id)
      return {
        kind: "iframe",
        url: `https://player.vimeo.com/video/${id}`,
        id: "vimeo:" + id,
      };
  }
  if (
    /(?:^|\.)(?:googlevideo\.com|fbcdn\.net|cdninstagram\.com|tiktokcdn\.com|sc-cdn\.net)$/.test(
      u.hostname,
    )
  )
    return null;
  if (
    /\.(?:mp4|webm)$/i.test(u.pathname) ||
    ["video/mp4", "video/webm"].includes(mime)
  )
    return { kind: "video", url, id: u.origin + u.pathname };
  return null;
}
export function parseWebsitePage(page) {
  const { url, body, type } = page;
  const result = {
    name: "",
    creatorUrl: null,
    feeds: [],
    metadata: [],
    next: [],
    pages: [],
    videos: [],
  };
  const seen = new Set();
  const add = (
    value,
    title,
    description,
    pageUrl = url,
    mime = "",
    date = null,
  ) => {
    const playback = player(value, url, mime);
    if (!playback) return;
    const key = hash((link(pageUrl, url) || url) + "\n" + playback.id);
    if (seen.has(key)) return;
    seen.add(key);
    result.videos.push({
      remoteId: key,
      title: text(title) || "Untitled video",
      description: text(description),
      url: link(pageUrl, url) || url,
      publishedAt: Date.parse(date) || Date.now(),
      playback,
    });
  };
  if (["video/mp4", "video/webm"].includes(type)) {
    let title;
    try {
      title = decodeURIComponent(new URL(url).pathname.split("/").pop())
        .replace(/\.(mp4|webm)$/i, "")
        .replace(/[_-]+/g, " ");
    } catch {
      title = "Public video";
    }
    result.name = new URL(url).hostname;
    add(url, title, "", url, type);
    return result;
  }
  if (type.includes("json")) {
    let data;
    try {
      data = JSON.parse(body);
    } catch {
      throw new Error("This website returned invalid metadata.");
    }
    if (data.type === "video" && typeof data.html === "string") {
      result.name = text(data.author_name || data.provider_name);
      result.creatorUrl = same(data.author_url, url);
      const embed = load(data.html);
      embed("iframe[src],video[src],source[src]").each((_, node) =>
        add(
          embed(node).attr("src"),
          data.title,
          "",
          url,
          embed(node).attr("type"),
        ),
      );
      return result;
    }
    if (data.version?.startsWith("https://jsonfeed.org/version/")) {
      result.name = text(data.title);
      result.creatorUrl = same(data.home_page_url, url);
      if (same(data.next_url, url)) result.next.push(same(data.next_url, url));
      for (const item of list(data.items).slice(0, 1000))
        for (const a of list(item.attachments))
          add(
            a.url,
            item.title,
            item.content_text || item.summary,
            item.url || url,
            a.mime_type,
            item.date_published,
          );
      return result;
    }
  }
  if (
    (type.includes("xml") && !type.includes("xhtml")) ||
    /^\s*(?:<\?xml[^>]*>\s*)?<(?:rss|feed)\b/i.test(body)
  ) {
    if (/<!DOCTYPE|<!ENTITY/i.test(body))
      throw new Error("This feed uses unsupported XML declarations.");
    const xml = new XMLParser({
      ignoreAttributes: false,
      processEntities: false,
    }).parse(body);
    const channel = xml.rss?.channel || xml.feed;
    if (!channel) throw new Error("This is not a supported public video feed.");
    result.name = text(channel.title);
    const links = list(channel.link);
    result.creatorUrl = same(
      typeof channel.link === "string"
        ? channel.link
        : links.find((x) => x["@_rel"] === "alternate")?.["@_href"],
      url,
    );
    for (const l of links)
      if (l["@_rel"] === "next" && same(l["@_href"], url))
        result.next.push(same(l["@_href"], url));
    for (const item of list(channel.item || channel.entry).slice(0, 1000)) {
      const entryLinks = list(item.link);
      const itemUrl =
        typeof item.link === "string"
          ? same(item.link, url)
          : same(
              entryLinks.find(
                (x) => !x["@_rel"] || x["@_rel"] === "alternate",
              )?.["@_href"],
              url,
            );
      const title = text(item.title),
        desc = text(
          item.description ||
            item.summary ||
            item["content:encoded"] ||
            item.content,
        );
      const before = result.videos.length;
      for (const e of [
        ...list(item.enclosure),
        ...list(item["media:content"]),
        ...entryLinks.filter((x) => x["@_rel"] === "enclosure"),
      ])
        add(
          e["@_url"] || e["@_href"],
          title,
          desc,
          itemUrl || url,
          e["@_type"],
          item.pubDate || item.published || item.updated,
        );
      if (itemUrl && before === result.videos.length)
        result.pages.push(itemUrl);
    }
    return result;
  }
  const $ = load(body);
  result.name = text(
    $('meta[property="og:site_name"]').attr("content") ||
      $("title").first().text(),
  );
  const title = text(
    $('meta[property="og:title"]').attr("content") ||
      $("h1").first().text() ||
      $("title").first().text(),
  );
  const desc = text(
    $('meta[name="description"]').attr("content") ||
      $('meta[property="og:description"]').attr("content"),
  );
  result.creatorUrl = same(
    $('a[rel~="author"],link[rel~="author"]').first().attr("href"),
    url,
  );
  $('link[type="application/json+oembed"]').each((_, node) => {
    const href = same($(node).attr("href"), url);
    if (href) result.metadata.push(href);
  });
  $('link[rel="alternate"]').each((_, node) => {
    const t = $(node).attr("type") || "";
    const href = same($(node).attr("href"), url);
    if (href && /(?:rss|atom|feed\+json)/.test(t)) result.feeds.push(href);
  });
  $('a[rel~="next"],link[rel~="next"]').each((_, node) => {
    const href = same($(node).attr("href"), url);
    if (href) result.next.push(href);
  });
  let remaining = 10000;
  const visit = (node) => {
    if (!node || typeof node !== "object" || --remaining < 0) return;
    if (Array.isArray(node)) {
      node.slice(0, 1000).forEach(visit);
      return;
    }
    const types = list(node["@type"]);
    if (types.some((t) => String(t).split("/").pop() === "BreadcrumbList"))
      return;
    if (types.some((t) => String(t).split("/").pop() === "VideoObject")) {
      const author = list(node.author || node.creator || node.publisher)[0];
      result.creatorUrl ||= same(author?.url || author?.["@id"], url);
      if (author?.name) result.name = text(author.name);
      const videoPage = same(node.url || node.mainEntityOfPage, url) || url;
      add(
        node.embedUrl || node.contentUrl,
        node.name || title,
        node.description || desc,
        videoPage,
        node.encodingFormat,
        node.uploadDate,
      );
    }
    if (
      types.some((t) =>
        ["ItemList", "ListItem"].includes(String(t).split("/").pop()),
      )
    ) {
      const href = same(node.url || node.item?.url || node.item, url);
      if (href && href !== url) result.pages.push(href);
    }
    for (const [key, value] of Object.entries(node))
      if (
        [
          "@graph",
          "mainEntity",
          "itemListElement",
          "item",
          "video",
          "associatedMedia",
          "subjectOf",
        ].includes(key)
      )
        visit(value);
  };
  $('script[type="application/ld+json"]')
    .slice(0, 20)
    .each((_, node) => {
      try {
        visit(JSON.parse($(node).text()));
      } catch {}
    });
  $("video").each((_, node) => {
    const video = $(node);
    const sources = [
      { url: video.attr("src"), mime: video.attr("type") },
      ...video
        .find("source")
        .toArray()
        .map((s) => ({ url: $(s).attr("src"), mime: $(s).attr("type") })),
    ];
    for (const s of sources) {
      if (player(s.url, url, s.mime)) {
        add(s.url, title, desc, url, s.mime);
        break;
      }
    }
  });
  $("iframe[src]").each((_, node) => add($(node).attr("src"), title, desc));
  for (const key of ["og:video:secure_url", "og:video:url", "og:video"])
    add($(`meta[property="${key}"]`).attr("content"), title, desc);
  return result;
}
export async function resolveWebsite(
  value,
  { fetchPage = fetchPublicPage } = {},
) {
  const page = await fetchPage(publicUrl(value).href);
  const providerHosts = new Set([
    ...PLATFORMS.flatMap((p) => p.hosts),
    "youtu.be",
    "www.youtu.be",
  ]);
  if (providerHosts.has(new URL(page.url).hostname))
    return { redirectedUrl: page.url };
  const parsed = parseWebsitePage(page);
  for (const endpoint of parsed.metadata.slice(0, 1)) {
    const extra = parseWebsitePage(await fetchPage(endpoint));
    parsed.videos.push(...extra.videos);
    parsed.creatorUrl ||= extra.creatorUrl;
    parsed.name = extra.name || parsed.name;
  }
  if (!parsed.videos.length && !parsed.feeds.length && !parsed.pages.length)
    throw new Error(
      "This page does not expose a supported public video or video feed. Paste the video page or creator’s video collection instead.",
    );
  const collection = parsed.creatorUrl || page.url;
  return {
    platform: "website",
    handle: new URL(collection).hostname,
    canonicalUrl: collection,
    key: "website:" + hash(collection),
    name: parsed.name || new URL(collection).hostname,
    sharedVideoKeys: parsed.videos.map((v) =>
      sourceIdentity({ ...v, platform: "website" }),
    ),
    sourceConfig: { seeds: [page.url], feeds: parsed.feeds, collection },
  };
}
export async function fetchWebsite(
  c,
  cfg,
  {
    cursor = null,
    db,
    fetchPage = fetchPublicPage,
    validateHost = checkPublicHost,
  } = {},
) {
  if (!db) throw new Error("Website crawl storage is required.");
  if (cursor && !/^web:[a-f0-9]{64}$/.test(cursor))
    throw new Error("Invalid website history cursor.");
  let config;
  try {
    config = JSON.parse(c.source_config || "{}");
  } catch {
    config = {};
  }
  const origin = new URL(c.url).origin,
    now = Date.now();
  const addPage = (value, priority) => {
    const url = same(value, c.url);
    if (!url) return;
    db.prepare(
      "INSERT OR IGNORE INTO website_pages(creator_id,url,priority,discovered_at) VALUES(?,?,?,?)",
    ).run(c.id, url, priority, Date.now());
  };
  if (!cursor) {
    for (const url of [...list(config.seeds), c.url]) {
      addPage(url, 0);
      db.prepare(
        "UPDATE website_pages SET checked_at=0 WHERE creator_id=? AND url=?",
      ).run(c.id, url);
    }
    for (const url of list(config.feeds)) {
      addPage(url, 1);
      db.prepare(
        "UPDATE website_pages SET checked_at=0 WHERE creator_id=? AND url=?",
      ).run(c.id, url);
    }
    // Revalidate older metadata without truncating the catalog to a cursor-size limit.
    db.prepare(
      "UPDATE website_pages SET checked_at=0 WHERE creator_id=? AND checked_at<?",
    ).run(c.id, now - 7 * 86400000);
  }
  const crawlPages = [],
    videos = new Map(),
    validated = new Map();
  let name = c.name;
  for (let requests = 0; requests < 6; requests++) {
    const next = db
      .prepare(
        "SELECT url FROM website_pages WHERE creator_id=? AND checked_at=0 AND retry_at<=? ORDER BY priority,discovered_at,url LIMIT 1",
      )
      .get(c.id, Date.now());
    if (!next) break;
    let parsed;
    try {
      const page = await fetchPage(next.url);
      if (new URL(page.url).origin !== origin)
        throw new Error(
          "This website moved to a different host. Add its new public link.",
        );
      parsed = parseWebsitePage(page);
    } catch (error) {
      db.prepare(
        "UPDATE website_pages SET retry_at=? WHERE creator_id=? AND url=?",
      ).run(Date.now() + 3600000, c.id, next.url);
      if (!cursor && next.url === (config.seeds?.[0] || c.url)) throw error;
      continue;
    }
    db.prepare(
      "UPDATE website_pages SET checked_at=?,retry_at=0 WHERE creator_id=? AND url=?",
    ).run(-1, c.id, next.url);
    crawlPages.push(next.url);
    name ||= parsed.name;
    for (const v of parsed.videos) {
      const host = new URL(v.playback.url).hostname;
      if (!validated.has(host)) {
        try {
          await validateHost(v.playback.url);
          validated.set(host, true);
        } catch {
          validated.set(host, false);
        }
      }
      if (validated.get(host))
        videos.set(v.remoteId, { ...v, platform: "website", creatorId: c.id });
    }
    for (const url of parsed.metadata) addPage(url, 0);
    for (const url of [...parsed.feeds, ...parsed.next]) addPage(url, 1);
    for (const url of parsed.pages)
      addPage(
        url,
        /\/(?:watch|video|videos|episode|episodes)\//i.test(
          new URL(url).pathname,
        )
          ? 1
          : 2,
      );
  }
  const pending = db
    .prepare(
      "SELECT url FROM website_pages WHERE creator_id=? AND checked_at=0 AND retry_at<=? ORDER BY priority,discovered_at,url LIMIT 1",
    )
    .get(c.id, Date.now());
  const deferred = !!db
    .prepare(
      "SELECT 1 FROM website_pages WHERE creator_id=? AND checked_at=0 AND retry_at>? LIMIT 1",
    )
    .get(c.id, Date.now());
  return {
    name,
    remoteId: c.url,
    videos: [...videos.values()],
    crawlPages,
    nextCursor: pending ? "web:" + hash(pending.url) : null,
    deferred,
  };
}
