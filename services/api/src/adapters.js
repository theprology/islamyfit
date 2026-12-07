import { fetchSnapchat } from "./snapchat-source.js";
import { fetchWebsite } from "./website-source.js";
import { fetchExtra } from "./extra-adapters.js";
import { availability } from "./platforms.js";
import {
  audioLanguage,
  broadcastStatus,
  sourceCountry,
} from "./video-metadata.js";

export class SourceError extends Error {
  constructor(message, state = "retrying") {
    super(message);
    this.state = state;
  }
}
// Fixed provider APIs, plus explicitly approved PeerTube hosts. Profile URLs are not fetched directly.
export async function request(url, options = {}) {
  let response;
  try {
    response = await fetch(url, {
      ...options,
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new SourceError("The platform could not be reached. We will retry.");
  }
  if (!response.ok) {
    if ([401, 403].includes(response.status))
      throw new SourceError(
        "Platform access was denied. Check credentials, authorization, and approved permissions.",
        "needs_authorization",
      );
    if (response.status === 404)
      throw new SourceError(
        "The platform could not find this profile or content.",
        "not_found",
      );
    if (response.status === 429)
      throw new SourceError(
        "Platform rate limit reached. Synchronization will retry later.",
      );
    throw new SourceError(`Platform request failed (HTTP ${response.status}).`);
  }
  try {
    return await response.json();
  } catch {
    throw new SourceError("The platform returned an unreadable response.");
  }
}
const endpoint = (base, params = {}) => {
  const u = new URL(base);
  for (const [k, v] of Object.entries(params))
    if (v !== undefined) u.searchParams.set(k, String(v));
  return u;
};
const bearer = (token) => ({ Authorization: `Bearer ${token}` });
export function publicYouTubeVideo(video) {
  return video?.status?.embeddable === true &&
    video.status.privacyStatus === "public" &&
    video.snippet?.liveBroadcastContent !== "upcoming" &&
    video.contentDetails?.contentRating?.ytRating !== "ytAgeRestricted";
}

export const youtubeRequest = (fetchJson, key, resource, params) =>
  fetchJson(
    endpoint(`https://www.googleapis.com/youtube/v3/${resource}`, params),
    {
      headers: { "X-Goog-Api-Key": key },
    },
  );
const epoch = (value) => {
  const n = Date.parse(value);
  return Number.isFinite(n) ? n : Date.now();
};
const video = (
  c,
  id,
  title,
  url,
  date,
  description = "",
  thumbnail = null,
) => ({
  creatorId: c.id,
  platform: c.platform,
  remoteId: String(id),
  title,
  url,
  publishedAt: epoch(date),
  description,
  thumbnail,
});

export async function fetchCreator(
  c,
  cfg,
  { credential = null, fetchJson = request, cursor = null, db = null } = {},
) {
  const ready = availability(c.platform, cfg, credential);
  if (ready.state !== "ready")
    throw new SourceError(ready.message, ready.state);
  if (c.platform === "snapchat") return fetchSnapchat(c, cfg);
  if (c.platform === "website") {
    try {
      return await fetchWebsite(c, cfg, { cursor, db });
    } catch (error) {
      throw new SourceError(
        error.message || "Website discovery could not finish. We will retry.",
      );
    }
  }
  const e = cfg.env;
  if (
    [
      "bluesky",
      "dailymotion",
      "threads",
      "reddit",
      "peertube",
      "telegram",
    ].includes(c.platform)
  )
    return fetchExtra(c, cfg, { fetchJson, cursor });
  if (c.platform === "youtube") {
    let selector;
    if (c.remote_id) selector = { id: c.remote_id };
    else if (c.handle.startsWith("@")) selector = { forHandle: c.handle };
    else if (c.handle.startsWith("channel/"))
      selector = { id: c.handle.split("/")[1] };
    else if (c.handle.startsWith("user/"))
      selector = { forUsername: c.handle.split("/")[1] };
    else
      throw new SourceError(
        "Use this channel’s @handle or /channel/ link instead of a legacy /c/ link.",
        "needs_link",
      );
    const knownId = c.remote_id || (c.handle.startsWith("channel/") ? c.handle.slice(8) : null);
    const cacheKey = "youtube-channel-metadata:" + c.id;
    let channel;
    if (db && knownId) {
      try {
        const cached = JSON.parse(db.prepare("SELECT value FROM worker_state WHERE key=?").get(cacheKey)?.value || "null");
        if (cached?.expiresAt > Date.now() && cached.channel?.id === knownId &&
            /^[\w-]{10,200}$/.test(cached.channel.contentDetails?.relatedPlaylists?.uploads || "")) channel = cached.channel;
      } catch { /* Refresh malformed/expired metadata from the official API. */ }
    }
    if (!channel) {
      const channels = await youtubeRequest(fetchJson,e.YOUTUBE_API_KEY,"channels",{part:"snippet,contentDetails",...selector});
      channel = channels.items?.[0];
      if (!channel) throw new SourceError("YouTube channel not found.","not_found");
      if (knownId && channel.id !== knownId) throw new SourceError("This profile’s identity changed. Add or reconnect the correct profile.","needs_link");
      if (db && /^UC[\w-]{22}$/.test(channel.id || "") && channel.contentDetails?.relatedPlaylists?.uploads) {
        const metadata = {id:channel.id,snippet:{title:channel.snippet?.title,country:channel.snippet?.country},contentDetails:{relatedPlaylists:{uploads:channel.contentDetails.relatedPlaylists.uploads}}};
        db.prepare("INSERT OR REPLACE INTO worker_state(key,value) VALUES(?,?)").run(cacheKey,JSON.stringify({expiresAt:Date.now()+21600000,channel:metadata}));
      }
    }
    const page = await youtubeRequest(
      fetchJson,
      e.YOUTUBE_API_KEY,
      "playlistItems",
      {
        part: "snippet,contentDetails",
        playlistId: channel.contentDetails.relatedPlaylists.uploads,
        maxResults: 50,
        pageToken: cursor || undefined,
      },
    );
    const ids = (page.items || []).map((v) => v.contentDetails.videoId);
    const details = ids.length
      ? await youtubeRequest(fetchJson, e.YOUTUBE_API_KEY, "videos", {
          part: "snippet,status,contentDetails",
          id: ids.join(","),
        })
      : { items: [] };
    return {
      sourceCountry: sourceCountry(channel.snippet.country),
      name: channel.snippet.title,
      remoteId: channel.id,
      nextCursor: page.nextPageToken || null,
      videos: (details.items || [])
        .filter(publicYouTubeVideo)
        .map((v) => ({
          ...video(
            c,
            v.id,
            v.snippet.title,
            `https://www.youtube.com/watch?v=${v.id}`,
            v.snippet.publishedAt,
            v.snippet.description,
            v.snippet.thumbnails?.high?.url,
          ),
          sourceCountry: sourceCountry(channel.snippet.country),
          audioLanguage: audioLanguage(v.snippet.defaultAudioLanguage),
          broadcastStatus: broadcastStatus(v.snippet.liveBroadcastContent),
        })),
    };
  }
  if (c.platform === "instagram") {
    if (
      !/^v\d+\.0$/.test(e.META_GRAPH_VERSION) ||
      !/^\d+$/.test(e.INSTAGRAM_ACCOUNT_ID)
    )
      throw new SourceError(
        "Set a valid Meta version and Instagram account ID.",
        "needs_configuration",
      );
    if (cursor && !/^[A-Za-z0-9_+=/-]{1,2048}$/.test(String(cursor)))
      throw new SourceError("Instagram returned an invalid history cursor.");
    const media = `media.limit(50)${cursor ? `.after(${cursor})` : ""}{id,caption,media_type,permalink,thumbnail_url,timestamp}`;
    const fields = `business_discovery.username(${c.handle}){id,name,username,${media}}`;
    const result = await fetchJson(
      endpoint(
        `https://graph.facebook.com/${e.META_GRAPH_VERSION}/${e.INSTAGRAM_ACCOUNT_ID}`,
        { fields },
      ),
      { headers: bearer(e.INSTAGRAM_ACCESS_TOKEN) },
    );
    const p = result.business_discovery;
    if (!p)
      throw new SourceError(
        "This profile is unavailable to Business Discovery. It must be an eligible professional account.",
        "not_found",
      );
    return {
      name: p.name || p.username,
      remoteId: p.id,
      // Business Discovery returns cursors without next/previous URLs. An
      // empty terminal page ends pagination even if a cursor is repeated.
      nextCursor: p.media?.data?.length
        ? p.media.paging?.cursors?.after || null
        : null,
      videos: (p.media?.data || [])
        .filter((v) => v.media_type === "VIDEO")
        .map((v) =>
          video(
            c,
            v.id,
            (v.caption || "Instagram video").slice(0, 150),
            v.permalink,
            v.timestamp,
            v.caption,
            v.thumbnail_url,
          ),
        ),
    };
  }
  if (c.platform === "facebook") {
    if (!/^v\d+\.0$/.test(e.META_GRAPH_VERSION))
      throw new SourceError("Set META_GRAPH_VERSION.", "needs_configuration");
    const p = await fetchJson(
      endpoint(
        `https://graph.facebook.com/${e.META_GRAPH_VERSION}/${encodeURIComponent(c.remote_id || c.handle)}`,
        { fields: "id,name" },
      ),
      { headers: bearer(e.META_ACCESS_TOKEN) },
    );
    if (
      (e.FACEBOOK_TEST_ONLY_PAGE_IDS || "")
        .split(",")
        .map((x) => x.trim())
        .includes(String(p.id))
    )
      throw new SourceError(
        "This Page is reserved for connection testing and cannot be imported into Islamyfit.",
        "not_supported",
      );
    const mode = e.FACEBOOK_CONTENT_MODE || "public_feed";
    if (!["public_feed", "authorized_videos"].includes(mode))
      throw new SourceError(
        "Set a valid Facebook content mode.",
        "needs_configuration",
      );
    if (mode === "public_feed") {
      const attachmentFields =
        "media_type,type,title,description,url,target{id,url},media{image}";
      const data = await fetchJson(
        endpoint(
          `https://graph.facebook.com/${e.META_GRAPH_VERSION}/${p.id}/feed`,
          {
            fields: `id,from{id},is_published,message,created_time,permalink_url,attachments{${attachmentFields},subattachments{${attachmentFields}}}`,
            limit: 50,
            after: cursor || undefined,
          },
        ),
        { headers: bearer(e.META_ACCESS_TOKEN) },
      );
      const videos = new Map();
      for (const post of data.data || []) {
        // /feed also includes visitor/tagged posts. Do not attribute those
        // videos to the submitted Page or import unpublished material.
        if (
          String(post.from?.id) !== String(p.id) ||
          post.is_published !== true
        )
          continue;
        const attachments = (post.attachments?.data || []).flatMap((a) => [
          a,
          ...(a.subattachments?.data || []),
        ]);
        for (const a of attachments) {
          if (
            a.media_type !== "video" &&
            ![
              "video",
              "video_inline",
              "video_autoplay",
              "video_share",
            ].includes(a.type)
          )
            continue;
          const remoteId = String(a.target?.id || "");
          if (!/^\d+$/.test(remoteId)) continue;
          let url;
          try {
            url = new URL(
              a.target?.url || a.url || `/${p.id}/videos/${remoteId}`,
              "https://www.facebook.com",
            );
            if (
              url.protocol !== "https:" ||
              url.username ||
              url.password ||
              url.port ||
              ![
                "facebook.com",
                "www.facebook.com",
                "m.facebook.com",
                "web.facebook.com",
              ].includes(url.hostname)
            )
              continue;
          } catch {
            continue;
          }
          if (!videos.has(remoteId))
            videos.set(
              remoteId,
              video(
                c,
                remoteId,
                (
                  post.message ||
                  a.title ||
                  a.description ||
                  "Facebook video"
                ).slice(0, 150),
                url.href,
                post.created_time,
                [post.message, a.title, a.description]
                  .filter(Boolean)
                  .join("\n"),
                a.media?.image?.src || null,
              ),
            );
        }
      }
      return {
        name: p.name,
        remoteId: p.id,
        nextCursor: data.paging?.next
          ? data.paging.cursors?.after || null
          : null,
        videos: [...videos.values()],
      };
    }
    const data = await fetchJson(
      endpoint(
        `https://graph.facebook.com/${e.META_GRAPH_VERSION}/${p.id}/videos`,
        {
          fields: "id,title,description,permalink_url,created_time,embeddable",
          limit: 50,
          after: cursor || undefined,
        },
      ),
      { headers: bearer(e.META_ACCESS_TOKEN) },
    );
    return {
      name: p.name,
      remoteId: p.id,
      nextCursor: data.paging?.next ? data.paging.cursors?.after : null,
      videos: (data.data || [])
        .filter((v) => v.embeddable !== false)
        .map((v) =>
          video(
            c,
            v.id,
            v.title || "Facebook video",
            new URL(
              v.permalink_url || `/${p.id}/videos/${v.id}`,
              "https://www.facebook.com",
            ).href,
            v.created_time,
            v.description,
          ),
        ),
    };
  }
  if (c.platform === "tiktok") {
    const user = await fetchJson(
      endpoint("https://open.tiktokapis.com/v2/user/info/", {
        fields: "open_id,display_name,username",
      }),
      { headers: bearer(credential.access_token) },
    );
    if (user.error?.code && user.error.code !== "ok")
      throw new SourceError(
        "TikTok creator authorization is invalid.",
        "needs_authorization",
      );
    // user.info.profile is required to return username; never import a different creator’s token.
    if (
      user.data?.user?.username?.toLowerCase() !==
      c.handle.replace(/^@/, "").toLowerCase()
    )
      throw new SourceError(
        "Authorized TikTok account does not match this profile.",
        "needs_authorization",
      );
    const page = await fetchJson(
      endpoint("https://open.tiktokapis.com/v2/video/list/", {
        fields:
          "id,title,video_description,create_time,share_url,cover_image_url",
      }),
      {
        method: "POST",
        headers: {
          ...bearer(credential.access_token),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          max_count: 20,
          ...(cursor ? { cursor: Number(cursor) } : {}),
        }),
      },
    );
    if (page.error?.code && page.error.code !== "ok")
      throw new SourceError(
        "TikTok did not authorize the video list.",
        "needs_authorization",
      );
    return {
      name: user.data.user.display_name,
      remoteId: user.data.user.open_id,
      nextCursor: page.data?.has_more ? String(page.data.cursor) : null,
      videos: (page.data?.videos || []).map((v) =>
        video(
          c,
          v.id,
          v.title || v.video_description || "TikTok video",
          v.share_url,
          new Date(v.create_time * 1000).toISOString(),
          v.video_description,
          v.cover_image_url,
        ),
      ),
    };
  }
  if (c.platform === "twitch") {
    const headers = {
      ...bearer(e.TWITCH_ACCESS_TOKEN),
      "Client-Id": e.TWITCH_CLIENT_ID,
    };
    const users = await fetchJson(
      endpoint("https://api.twitch.tv/helix/users", { login: c.handle }),
      { headers },
    );
    const p = users.data?.[0];
    if (!p) throw new SourceError("Twitch channel not found.", "not_found");
    const page = await fetchJson(
      endpoint("https://api.twitch.tv/helix/videos", {
        user_id: p.id,
        first: 50,
        after: cursor || undefined,
      }),
      { headers },
    );
    return {
      name: p.display_name,
      remoteId: p.id,
      nextCursor: page.pagination?.cursor || null,
      videos: (page.data || []).map((v) =>
        video(
          c,
          v.id,
          v.title,
          v.url,
          v.created_at,
          v.description,
          v.thumbnail_url
            ?.replace("%{width}", "640")
            .replace("%{height}", "360"),
        ),
      ),
    };
  }
  if (c.platform === "x") {
    const headers = bearer(e.X_BEARER_TOKEN);
    const result = await fetchJson(
      `https://api.x.com/2/users/by/username/${encodeURIComponent(c.handle)}`,
      { headers },
    );
    const p = result.data;
    if (!p) throw new SourceError("X account not found.", "not_found");
    const page = await fetchJson(
      endpoint(`https://api.x.com/2/users/${p.id}/tweets`, {
        "tweet.fields": "created_at,attachments",
        expansions: "attachments.media_keys",
        "media.fields": "type,preview_image_url",
        max_results: 100,
        pagination_token: cursor || undefined,
      }),
      { headers },
    );
    const media = new Map(
      (page.includes?.media || []).map((m) => [m.media_key, m]),
    );
    return {
      name: p.name,
      remoteId: p.id,
      nextCursor: page.meta?.next_token || null,
      videos: (page.data || [])
        .filter((v) =>
          v.attachments?.media_keys?.some(
            (k) => media.get(k)?.type === "video",
          ),
        )
        .map((v) =>
          video(
            c,
            v.id,
            v.text.slice(0, 150),
            `https://x.com/${c.handle}/status/${v.id}`,
            v.created_at,
            v.text,
            media.get(v.attachments.media_keys[0])?.preview_image_url,
          ),
        ),
    };
  }
  if (c.platform === "vimeo") {
    const headers = {
      ...bearer(e.VIMEO_ACCESS_TOKEN),
      Accept: "application/vnd.vimeo.*+json;version=3.4",
    };
    const id = c.remote_id || c.handle.replace(/^user\/?/, "");
    const p = await fetchJson(
      `https://api.vimeo.com/users/${encodeURIComponent(id)}`,
      { headers },
    );
    const page = await fetchJson(
      endpoint(`https://api.vimeo.com${p.uri}/videos`, {
        per_page: 50,
        sort: "date",
        direction: "desc",
        page: cursor || 1,
      }),
      { headers },
    );
    return {
      name: p.name,
      remoteId: p.uri.split("/").pop(),
      nextCursor: page.paging?.next ? String(Number(cursor || 1) + 1) : null,
      videos: (page.data || [])
        .filter(
          (v) => v.privacy?.view === "anybody" && v.privacy?.embed === "public",
        )
        .map((v) =>
          video(
            c,
            v.uri.split("/").pop(),
            v.name,
            v.link,
            v.created_time,
            v.description,
            v.pictures?.sizes?.at(-1)?.link,
          ),
        ),
    };
  }
  throw new SourceError("This adapter is not enabled.", "not_supported");
}

export async function discoverYouTube(
  query,
  cfg,
  fetchJson = request,
  { cursor, order = "relevance" } = {},
) {
  if (!cfg.env.YOUTUBE_API_KEY)
    throw new SourceError(
      "YouTube discovery needs its API key.",
      "needs_configuration",
    );
  const data = await youtubeRequest(
    fetchJson,
    cfg.env.YOUTUBE_API_KEY,
    "search",
    {
      part: "snippet",
      q: query,
      type: "video",
      videoEmbeddable: "true",
      safeSearch: "strict",
      order,
      pageToken: cursor || undefined,
      maxResults: 50,
    },
  );
  const items = [
    ...new Map(
      (data.items || [])
        .filter((v) =>
          /^UC[\w-]{22}$/.test(v.snippet?.channelId || v.id?.channelId || ""),
        )
        .map((v) => {
          const channelId = v.snippet.channelId || v.id.channelId;
          return [
            channelId,
            {
              name: v.snippet.channelTitle || v.snippet.title,
              url: `https://youtube.com/channel/${channelId}`,
              description: v.snippet.description,
            },
          ];
        }),
    ).values(),
  ];
  items.nextCursor = data.nextPageToken || null;
  return items;
}

export { endpoint, video };
