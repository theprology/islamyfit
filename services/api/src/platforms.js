export const PLATFORMS = [
  {
    id: "website",
    name: "Websites",
    hosts: [],
    requires: ["ENABLE_WEBSITES"],
    mode: "public",
    note: "Public video pages, creator collections and video feeds. Supported players only; new discoveries are screened before import.",
  },
  {
    id: "youtube",
    name: "YouTube",
    hosts: ["youtube.com", "www.youtube.com", "m.youtube.com"],
    requires: ["YOUTUBE_API_KEY"],
    mode: "public",
    note: "Public channels, keyword discovery, and upload synchronization.",
  },
  {
    id: "tiktok",
    name: "TikTok",
    hosts: ["tiktok.com", "www.tiktok.com"],
    requires: [],
    mode: "creator",
    note: "Full feed import requires this creator\u2019s authorization. A public profile embed alone is not a video-list API.",
  },
  {
    id: "instagram",
    name: "Instagram",
    hosts: ["instagram.com", "www.instagram.com"],
    requires: [
      "INSTAGRAM_ACCESS_TOKEN",
      "INSTAGRAM_ACCOUNT_ID",
      "META_GRAPH_VERSION",
    ],
    mode: "professional",
    note: "Business/Creator accounts through Business Discovery; approved Meta access required.",
  },
  {
    id: "facebook",
    name: "Facebook",
    hosts: ["facebook.com", "www.facebook.com", "m.facebook.com"],
    requires: ["META_ACCESS_TOKEN", "META_GRAPH_VERSION"],
    mode: "approval",
    note: "Public Pages only, with approved Page Public Content Access. Personal profiles are not imported.",
  },
  {
    id: "x",
    name: "X",
    hosts: ["x.com", "www.x.com", "twitter.com", "www.twitter.com"],
    requires: ["X_BEARER_TOKEN"],
    mode: "paid",
    note: "Paid API reads. Set API-side spending limits before enabling synchronization.",
  },
  {
    id: "twitch",
    name: "Twitch",
    hosts: ["twitch.tv", "www.twitch.tv"],
    requires: ["TWITCH_CLIENT_ID", "TWITCH_ACCESS_TOKEN"],
    mode: "public",
    note: "Public channel videos; embeds require a configured public hostname.",
  },
  {
    id: "vimeo",
    name: "Vimeo",
    hosts: ["vimeo.com", "www.vimeo.com"],
    requires: ["VIMEO_ACCESS_TOKEN"],
    mode: "public",
    note: "Public videos only; owner embedding restrictions still apply.",
  },
  {
    id: "dailymotion",
    name: "Dailymotion",
    hosts: ["dailymotion.com", "www.dailymotion.com"],
    requires: ["DAILYMOTION_ACCESS_TOKEN", "DAILYMOTION_PLAYER_ID"],
    mode: "public",
    note: "Public uploads through the documented legacy data API and a configured player. API v2 migration/access still needs live validation.",
  },
  {
    id: "threads",
    name: "Threads",
    hosts: ["threads.com", "www.threads.com", "threads.net", "www.threads.net"],
    requires: ["THREADS_ACCESS_TOKEN"],
    mode: "approval",
    note: "Public profile discovery and video posts require approved permissions; original post embeds.",
  },
  {
    id: "snapchat",
    name: "Snapchat",
    hosts: ["snapchat.com", "www.snapchat.com"],
    requires: ["ENABLE_SNAPCHAT_PUBLIC"],
    mode: "public",
    note: "Public Spotlight embeds from shared profiles and video links. Full API discovery/history requires Snapchat approval.",
  },
  {
    id: "reddit",
    name: "Reddit",
    hosts: ["reddit.com", "www.reddit.com"],
    requires: ["REDDIT_ACCESS_TOKEN", "REDDIT_USER_AGENT"],
    mode: "approval",
    note: "Approved data API access required. Public user/community video posts; original post embeds.",
  },
  {
    id: "telegram",
    name: "Telegram",
    hosts: ["t.me"],
    requires: ["TELEGRAM_BOT_TOKEN"],
    mode: "creator",
    note: "New video posts only after the channel owner adds our bot. Public channel history is not imported.",
  },
  {
    id: "bluesky",
    name: "Bluesky",
    hosts: ["bsky.app"],
    requires: ["ENABLE_BLUESKY"],
    mode: "public",
    note: "Public video posts from the selected profile. Enable explicitly before live synchronization.",
  },
  {
    id: "peertube",
    name: "PeerTube",
    hosts: [],
    requires: ["PEERTUBE_ALLOWED_HOSTS"],
    mode: "public",
    note: "Only operator-approved, trusted PeerTube servers. Public account/channel videos and original players.",
  },
];

const reserved = new Set([
  "watch",
  "shorts",
  "reel",
  "reels",
  "p",
  "video",
  "videos",
  "explore",
  "search",
  "home",
  "login",
  "settings",
  "intent",
  "share",
  "groups",
  "stories",
]);
export function parseProfile(value, allowedPeerTubeHosts = []) {
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error(
      "Paste a full creator or page profile link, beginning with https://.",
    );
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port)
    throw new Error(
      "Use a public HTTPS profile link without credentials or a custom port.",
    );
  let platform = PLATFORMS.find((p) =>
    p.hosts.includes(url.hostname.toLowerCase()),
  );
  if (!platform && allowedPeerTubeHosts.includes(url.hostname.toLowerCase()))
    platform = PLATFORMS.find((p) => p.id === "peertube");
  if (!platform)
    throw new Error("This website is not a supported profile source yet.");
  let segments;
  try {
    segments = url.pathname
      .split("/")
      .filter(Boolean)
      .map((segment) => decodeURIComponent(segment));
  } catch {
    throw new Error("This profile link contains invalid characters.");
  }
  if (
    segments.some((segment) => segment.includes("/") || segment.includes("\\"))
  )
    throw new Error("Paste a valid profile link.");
  let handle;
  if (platform.id === "peertube") {
    if (
      segments.length === 2 &&
      ["a", "c", "video-channels"].includes(segments[0])
    )
      handle = `${segments[0] === "a" ? "a" : "c"}/${segments[1]}`;
  } else if (
    platform.id === "dailymotion" &&
    segments.length === 2 &&
    segments[0] === "user"
  ) {
    handle = segments[1];
  } else if (platform.id === "youtube") {
    if (segments.length === 1 && segments[0].startsWith("@"))
      handle = segments[0];
    else if (
      segments.length === 2 &&
      ["channel", "user", "c"].includes(segments[0])
    )
      handle = segments.join("/");
  } else if (
    platform.id === "facebook" &&
    segments.length === 1 &&
    segments[0] === "profile.php" &&
    /^\d+$/.test(url.searchParams.get("id") || "")
  ) {
    handle = url.searchParams.get("id");
  } else if (platform.id === "snapchat") {
    if (segments.length === 1 && segments[0].startsWith("@"))
      handle = segments[0];
    else if (segments.length === 2 && ["add", "@"].includes(segments[0]))
      handle = segments[1];
  } else if (platform.id === "reddit") {
    if (segments.length === 2 && ["user", "u", "r"].includes(segments[0]))
      handle = segments.join("/");
  } else if (platform.id === "bluesky") {
    if (segments.length === 2 && segments[0] === "profile")
      handle = segments[1];
  } else if (
    platform.id === "vimeo" &&
    segments.length === 2 &&
    segments[0] === "user"
  )
    handle = segments.join("/");
  else if (segments.length === 1 && !reserved.has(segments[0].toLowerCase()))
    handle = segments[0];
  if (
    !handle ||
    handle.length > 120 ||
    (!/^[\p{L}\p{N}_@.\-/]+$/u.test(handle) &&
      !(
        platform.id === "bluesky" &&
        /^did:[a-z]+:[a-zA-Z0-9.:%_-]+$/.test(handle)
      )) ||
    handle.includes("..")
  )
    throw new Error(
      "This looks like a post or an invalid link. Paste the creator’s main profile or page link.",
    );
  if (platform.id === "tiktok" && !/^@[\w.]+$/.test(handle))
    throw new Error("TikTok profile links must contain @username.");
  if (platform.id === "instagram" && !/^[\w.]+$/.test(handle))
    throw new Error("Invalid Instagram username.");
  if (platform.id === "vimeo") {
    if (/^\d+$/.test(handle))
      throw new Error(
        "This looks like a Vimeo video. Paste its creator profile link instead.",
      );
    handle = handle.replace(/^user\/(\d+)$/, "user$1");
  }
  const canonicalHost =
    platform.id === "peertube"
      ? url.hostname
      : platform.id === "x"
        ? "x.com"
        : platform.hosts[0];
  return {
    platform: platform.id,
    handle,
    canonicalUrl: `https://${canonicalHost}/${platform.id === "bluesky" ? "profile/" : ""}${handle}`,
    key: `${platform.id}:${platform.id === "peertube" ? canonicalHost + ":" : ""}${handle.toLowerCase()}`,
  };
}

export function availability(platform, cfg, credential = null) {
  if (platform === "snapchat" && cfg.env.DISABLE_SNAPCHAT_IMPORTS === "true")
    return { state: "not_supported", message: "Snapchat imports have been removed from Islamyfit." };
  const p = PLATFORMS.find((p) => p.id === platform);
  if (!p || p.mode === "planned")
    return {
      state: "not_supported",
      message: p?.note || "Integration not available.",
    };
  if (platform === "tiktok")
    return credential
      ? { state: "ready", message: "Creator authorized." }
      : { state: "needs_authorization", message: p.note };
  const missing = p.requires.filter(
    (k) =>
      !cfg.env[k] ||
      (["ENABLE_BLUESKY", "ENABLE_WEBSITES", "ENABLE_SNAPCHAT_PUBLIC"].includes(
        k,
      ) &&
        cfg.env[k] !== "true"),
  );
  return missing.length
    ? {
        state: "needs_configuration",
        message: "Waiting for platform credentials and permissions.",
      }
    : { state: "ready", message: p.note };
}
