import { SourceError, request, endpoint, video } from "./adapters.js";
const bearer = (token) => ({ Authorization: `Bearer ${token}` });
export async function fetchExtra(
  c,
  cfg,
  { fetchJson = request, cursor = null } = {},
) {
  const e = cfg.env;
  if (c.platform === "bluesky") {
    const actor = c.remote_id || c.handle.replace(/^profile\//, "");
    const p = await fetchJson(
      endpoint("https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile", {
        actor,
      }),
    );
    const page = await fetchJson(
      endpoint("https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed", {
        actor: p.did,
        filter: "posts_with_video",
        limit: 50,
        cursor: cursor || undefined,
      }),
    );
    return {
      name: p.displayName || p.handle,
      remoteId: p.did,
      nextCursor: page.cursor || null,
      videos: (page.feed || [])
        .filter(
          (item) =>
            item.post?.author?.did === p.did &&
            item.post.embed?.$type === "app.bsky.embed.video#view",
        )
        .map(({ post }) =>
          video(
            c,
            post.uri,
            post.record.text?.slice(0, 150) || "Bluesky video",
            `https://bsky.app/profile/${p.did}/post/${post.uri.split("/").pop()}`,
            post.record.createdAt,
            post.record.text,
            post.embed.thumbnail,
          ),
        ),
    };
  }
  if (c.platform === "dailymotion") {
    const headers = bearer(e.DAILYMOTION_ACCESS_TOKEN);
    const p = await fetchJson(
      endpoint(
        `https://api.dailymotion.com/user/${encodeURIComponent(c.handle)}`,
        { fields: "id,screenname,username" },
      ),
      { headers },
    );
    const page = await fetchJson(
      endpoint(
        `https://api.dailymotion.com/user/${encodeURIComponent(p.id)}/videos`,
        {
          fields:
            "id,title,url,description,thumbnail_url,created_time,private,allow_embed",
          limit: 50,
          sort: "recent",
          page: cursor || 1,
        },
      ),
      { headers },
    );
    return {
      name: p.screenname || p.username,
      remoteId: p.id,
      nextCursor: page.has_more ? String(Number(cursor || 1) + 1) : null,
      videos: (page.list || [])
        .filter((v) => v.private === false && v.allow_embed === true)
        .map((v) =>
          video(
            c,
            v.id,
            v.title,
            v.url,
            new Date(v.created_time * 1000).toISOString(),
            v.description,
            v.thumbnail_url,
          ),
        ),
    };
  }
  if (c.platform === "threads") {
    const username = c.handle.replace(/^@/, "");
    const headers = bearer(e.THREADS_ACCESS_TOKEN);
    const p = await fetchJson(
      endpoint("https://graph.threads.com/v1.0/profile_lookup", {
        username: c.handle.replace(/^@/, ""),
        fields: "username,name",
      }),
      { headers },
    );
    const page = await fetchJson(
      endpoint("https://graph.threads.com/v1.0/profile_posts", {
        username: c.handle.replace(/^@/, ""),
        fields: "id,media_type,text,permalink,timestamp,thumbnail_url",
        limit: 50,
        after: cursor || undefined,
      }),
      { headers },
    );
    return {
      name: p.name || p.username || c.handle,
      remoteId: p.username || c.handle,
      nextCursor: page.paging?.next ? page.paging.cursors?.after : null,
      videos: (page.data || [])
        .filter((v) => v.media_type === "VIDEO")
        .map((v) =>
          video(
            c,
            v.id,
            v.text?.slice(0, 150) || "Threads video",
            v.permalink,
            v.timestamp,
            v.text,
            v.thumbnail_url,
          ),
        ),
    };
  }
  if (c.platform === "reddit") {
    const [kind, name] = c.handle.split("/"),
      subreddit = kind === "r";
    const headers = {
      ...bearer(e.REDDIT_ACCESS_TOKEN),
      "User-Agent": e.REDDIT_USER_AGENT,
    };
    const path = subreddit
      ? `r/${encodeURIComponent(name)}/new`
      : `user/${encodeURIComponent(name)}/submitted`;
    const page = await fetchJson(
      endpoint(`https://oauth.reddit.com/${path}`, {
        limit: 50,
        after: cursor || undefined,
        raw_json: 1,
      }),
      { headers },
    );
    return {
      name: subreddit ? `r/${name}` : `u/${name}`,
      remoteId: c.handle,
      nextCursor: page.data?.after || null,
      videos: (page.data?.children || [])
        .map((x) => x.data)
        .filter((v) => v.is_video && !v.over_18 && !v.removed_by_category)
        .map((v) =>
          video(
            c,
            v.id,
            v.title,
            `https://www.reddit.com${v.permalink}`,
            new Date(v.created_utc * 1000).toISOString(),
            v.selftext,
          ),
        ),
    };
  }
  if (c.platform === "peertube") {
    const u = new URL(c.url),
      host = u.hostname;
    const hosts = (e.PEERTUBE_ALLOWED_HOSTS || "")
      .split(",")
      .map((x) => x.trim().toLowerCase());
    if (
      !hosts.includes(host) ||
      !/^(?!.*(?:localhost|\.local$|\.internal$))[a-z0-9][a-z0-9.-]+\.[a-z]{2,}$/i.test(
        host,
      )
    )
      throw new SourceError(
        "This PeerTube server is not approved.",
        "needs_configuration",
      );
    const [kind, name] = c.handle.split("/"),
      type = kind === "a" ? "accounts" : "video-channels";
    const start = Number(cursor || 0);
    if (!Number.isSafeInteger(start) || start < 0)
      throw new SourceError("Invalid PeerTube continuation.", "needs_link");
    const p = await fetchJson(
      `https://${host}/api/v1/${type}/${encodeURIComponent(name)}`,
    );
    const page = await fetchJson(
      endpoint(
        `https://${host}/api/v1/${type}/${encodeURIComponent(name)}/videos`,
        { start, count: 50, sort: "-publishedAt" },
      ),
    );
    const rows = page.data || [];
    return {
      name: p.displayName || p.name,
      remoteId: `${host}:${p.id}`,
      nextCursor:
        start + rows.length < page.total ? String(start + rows.length) : null,
      videos: rows
        .filter((v) => v.privacy?.id === 1 && v.embedPath && v.nsfw !== true)
        .map((v) =>
          video(
            c,
            `${host}:${v.uuid}`,
            v.name,
            `https://${host}/w/${v.uuid}`,
            v.publishedAt,
            v.description,
            v.thumbnailPath ? `https://${host}${v.thumbnailPath}` : null,
          ),
        ),
    };
  }
  if (c.platform === "telegram") {
    const base = `https://api.telegram.org/bot${e.TELEGRAM_BOT_TOKEN}`;
    const me = await fetchJson(`${base}/getMe`),
      chat = await fetchJson(
        endpoint(`${base}/getChat`, { chat_id: `@${c.handle}` }),
      );
    if (!chat.ok || chat.result?.type !== "channel")
      throw new SourceError(
        "Use a public Telegram channel with our bot added by its owner.",
        "needs_authorization",
      );
    const member = await fetchJson(
      endpoint(`${base}/getChatMember`, {
        chat_id: chat.result.id,
        user_id: me.result.id,
      }),
    );
    if (
      !member.ok ||
      !["administrator", "member", "creator"].includes(member.result?.status)
    )
      throw new SourceError(
        "The channel owner must add our bot before new posts can synchronize.",
        "needs_authorization",
      );
    return {
      name: chat.result.title,
      remoteId: String(chat.result.id),
      nextCursor: null,
      videos: [],
    };
  }
  throw new SourceError("Source adapter unavailable.", "not_supported");
}
