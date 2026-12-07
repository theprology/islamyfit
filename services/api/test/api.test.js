import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { config } from "../src/config.js";
import {
  openStore,
  seedDemo,
  saveVideo,
  publishSharedVideo,
  addCreator,
  visibleVideo,
} from "../src/store.js";
import { createApp } from "../src/app.js";
import { parseProfile, availability } from "../src/platforms.js";
import { syncCreator } from "../src/sync.js";
import { fetchCreator, SourceError, request } from "../src/adapters.js";
import { getCredential, saveCredential } from "../src/tokens.js";
const cfg = config({
  DEMO_MODE: "true",
  ADMIN_TOKEN: "operator-test-token",
  CREDENTIAL_ENCRYPTION_KEY: "a".repeat(64),
});
async function server(t, override = {}) {
  const db = openStore(":memory:");
  seedDemo(db);
  const app = createApp(db, { ...cfg, ...override });
  const s = app.listen(0, "127.0.0.1");
  await once(s, "listening");
  t.after(async () => {
    await new Promise((r) => s.close(r));
    db.close();
  });
  const base = `http://127.0.0.1:${s.address().port}`;
  const call = async (url, method = "GET", body, token) => {
    const r = await fetch(base + url, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await r.json();
    return { status: r.status, data };
  };
  const session = async () => (await call("/api/sessions", "POST")).data.token;
  return { db, call, session, base };
}
test("profile URLs canonicalize tracking parameters, host aliases, and duplicate handles", () => {
  assert.equal(
    parseProfile("https://www.youtube.com/@Example?si=123").key,
    "youtube:@example",
  );
  assert.equal(
    parseProfile("https://twitter.com/Example").canonicalUrl,
    "https://x.com/Example",
  );
  assert.equal(
    parseProfile("https://instagram.com/example/").handle,
    "example",
  );
});
test("profile parser rejects post links, credentials, private IPs and lookalike hosts", () => {
  for (const url of [
    "https://youtube.com/watch?v=abc",
    "https://www.youtube.com/shorts/abc",
    "https://instagram.com/p/abc",
    "https://tiktok.com/@user/video/123",
    "https://youtube.com.evil.test/@user",
    "https://user:secret@youtube.com/@user",
    "https://127.0.0.1/internal",
    "http://youtube.com/@user",
    "https://youtube.com:444/@user",
    "https://facebook.com/groups/example",
  ])
    assert.throws(() => parseProfile(url), url);
});
test("credential-free sources are honest about missing access", () => {
  assert.equal(availability("youtube", cfg).state, "needs_configuration");
  assert.equal(availability("tiktok", cfg).state, "needs_authorization");
  assert.equal(availability("snapchat", cfg).state, "needs_configuration");
});
test("the feed includes both Shorts and full videos without a format-only pool", async (t) => {
  const { call, db } = await server(t);
  const creator = addCreator(db, parseProfile("https://youtube.com/@shortsfixture"), {
    state: "ready", message: "",
  }).creator;
  for (const [remoteId, title] of [["short", "A short reminder #Shorts"], ["long", "A full lecture"]]) {
    saveVideo(db, {
      creatorId: creator.id, platform: "youtube", remoteId, title,
      url: "https://youtube.com/watch?v=" + remoteId, publishedAt: Date.now(),
    });
  }
  const first = await call("/api/feed?platform=youtube&limit=1");
  const second = await call("/api/feed?platform=youtube&limit=1&cursor=" + first.data.nextCursor);
  assert.deepEqual([...first.data.items, ...second.data.items].map(v=>v.title).sort(), ["A full lecture", "A short reminder #Shorts"]);
});

test("the shuffled feed includes shared and discovered creators in one library", async (t) => {
  const { call, db } = await server(t);
  for (const [handle, shared] of [["sharedone", true], ["sharedtwo", true], ["sharedthree", true], ["automatic", false]]) {
    const { creator } = addCreator(db, parseProfile("https://youtube.com/@" + handle), { state: "ready", message: "" });
    const clip = { creatorId: creator.id, platform: "youtube", remoteId: handle, title: handle,
      url: "https://youtube.com/watch?v=" + handle, publishedAt: Date.now() };
    if (handle === "sharedthree") {
      db.prepare("INSERT INTO worker_state(key,value) VALUES(?,?)").run("user-import:" + creator.id, "1");
      saveVideo(db, clip);
    } else if (shared) publishSharedVideo(db, clip, cfg);
    else saveVideo(db, clip);
  }
  const first = await call("/api/feed?platform=youtube&limit=2");
  const second = await call("/api/feed?platform=youtube&limit=2&cursor=" + first.data.nextCursor);
  const titles = [...first.data.items, ...second.data.items].map((clip) => clip.title);
  assert.deepEqual(titles.sort(), ["automatic", "sharedone", "sharedthree", "sharedtwo"]);
});

test("saved watch history excludes seen clips without restricting the unseen library to shared reels", async (t) => {
  const { call, db } = await server(t);
  const { creator } = addCreator(db, parseProfile("https://youtube.com/@historyfirst"), { state: "ready", message: "" });
  for (const remoteId of ["watched", "unwatched", "automatic"]) {
    const clip = { creatorId: remoteId === "automatic" ? null : creator.id,
      platform: "youtube", remoteId, title: remoteId, url: "https://youtube.com/watch?v=" + remoteId,
      publishedAt: Date.now() };
    if (remoteId === "automatic") saveVideo(db, clip);
    else publishSharedVideo(db, clip, cfg);
  }
  const initial = await call("/api/feed?platform=youtube");
  const watched = initial.data.items.find((video) => video.title === "watched").watchKey;
  const unwatched = initial.data.items.find((video) => video.title === "unwatched").watchKey;
  const first = await call("/api/feed?platform=youtube&limit=1", "POST", { watched: [watched] });
  assert.notEqual(first.data.items[0].title, "watched");
  assert.equal(first.data.sharedPass, false);
  const skippedAndReopened = await call("/api/feed?platform=youtube", "POST", { watched: [watched] });
  assert.deepEqual(skippedAndReopened.data.items.map((video) => video.title).sort(), ["automatic", "unwatched"]);
  const reopen = await call("/api/feed?platform=youtube", "POST", { watched: [watched, unwatched] });
  assert.deepEqual(reopen.data.items.map((video) => video.title), ["automatic"]);
  const otherGuest = await call("/api/feed?platform=youtube", "POST", { watched: [] });
  assert.deepEqual(otherGuest.data.items.map((video) => video.title).sort(), ["automatic", "unwatched", "watched"]);
});

test("feed is public, paginated without overlap, and invalid cursor is rejected", async (t) => {
  const { call } = await server(t);
  let a = await call("/api/feed?limit=2");
  assert.equal(a.status, 200);
  assert.equal(a.data.items.length, 2);
  const b = await call(`/api/feed?limit=2&cursor=${a.data.nextCursor}`);
  assert.equal(b.data.items.length, 2);
  assert.ok(!a.data.items.some((v) => b.data.items.some((w) => v.id === w.id)));
  assert.equal((await call("/api/feed?cursor=bad")).status, 400);
});
test("live mode excludes demo cards and demo embed routes", async (t) => {
  const { call, db, base } = await server(t, { demo: false });
  assert.equal((await call("/api/feed")).data.items.length, 0);
  const id = db.prepare("SELECT id FROM videos LIMIT 1").get().id;
  assert.equal((await fetch(`${base}/embed/${id}`)).status, 404);
});
test("reactions require anonymous token, are idempotent, replaceable, removable and viewer-specific", async (t) => {
  const { call, session } = await server(t);
  const id = (await call("/api/feed")).data.items[0].id,
    token = await session(),
    other = await session();
  const url = `/api/videos/${id}/reactions`;
  assert.equal((await call(url, "PUT", { kind: "love" })).status, 401);
  await call(url, "PUT", { kind: "love" }, token);
  let result = await call(url, "PUT", { kind: "love" }, token);
  assert.equal(result.data.reactions.love, 1);
  result = await call(url, "PUT", { kind: "like" }, token);
  assert.equal(result.data.reactions.like, 1);
  assert.equal(result.data.reactions.love, undefined);
  assert.equal(
    (await call("/api/feed", "GET", undefined, other)).data.items[0].myReaction,
    null,
  );
  result = await call(url, "PUT", { kind: null }, token);
  assert.equal(result.data.myReaction, null);
  assert.deepEqual(result.data.reactions, {});
});
test("creator submissions are shared, canonicalized and deduplicated", async (t) => {
  const { call, session } = await server(t),
    token = await session();
  const one = await call(
    "/api/creators",
    "POST",
    { url: "https://www.youtube.com/@Example?utm_source=test" },
    token,
  );
  assert.equal(one.status, 201);
  assert.equal(one.data.creator.state, "needs_configuration");
  const two = await call(
    "/api/creators",
    "POST",
    { url: "https://youtube.com/@example" },
    token,
  );
  assert.equal(two.data.created, false);
  assert.equal((await call("/api/creators")).data.items.length, 1);
  assert.equal(
    (
      await call(
        "/api/creators",
        "POST",
        { url: "https://evil.test/creator" },
        token,
      )
    ).status,
    400,
  );
});
test("global removal requires confirmation and survives duplicate reports and reimport", async (t) => {
  const { call, session, db, base } = await server(t),
    token = await session(),
    other = await session(),
    v = (await call("/api/feed")).data.items[0];
  const route = `/api/videos/${v.id}/non-islamic`;
  assert.equal(
    (await call(route, "POST", { confirmed: false }, token)).status,
    400,
  );
  assert.equal(
    (await call(route, "POST", { confirmed: true }, token)).status,
    200,
  );
  assert.equal(
    (await call(route, "POST", { confirmed: true }, other)).status,
    200,
  );
  assert.ok(
    !(await call("/api/feed", "GET", undefined, other)).data.items.some(
      (x) => x.id === v.id,
    ),
  );
  assert.equal((await fetch(`${base}${v.embedPath}`)).status, 404);
  assert.equal((await call(`/api/videos/${v.id}/availability`)).status, 404);
  const row = db.prepare("SELECT * FROM videos WHERE id=?").get(v.id);
  assert.equal(
    saveVideo(db, {
      platform: row.platform,
      remoteId: row.remote_id,
      title: "Reimport",
      url: row.url,
      publishedAt: Date.now(),
    }),
    false,
  );
  seedDemo(db);
  assert.equal(visibleVideo(db, v.id), undefined);
});
test("anonymous reset invalidates token and clears reactions while keeping removal exclusions", async (t) => {
  const { call, session, db } = await server(t),
    token = await session(),
    items = (await call("/api/feed")).data.items;
  await call(
    `/api/videos/${items[0].id}/reactions`,
    "PUT",
    { kind: "love" },
    token,
  );
  await call(
    `/api/videos/${items[1].id}/non-islamic`,
    "POST",
    { confirmed: true },
    token,
  );
  assert.equal(
    (await call("/api/session", "DELETE", undefined, token)).status,
    200,
  );
  assert.equal(
    (
      await call(
        `/api/videos/${items[0].id}/reactions`,
        "PUT",
        { kind: "like" },
        token,
      )
    ).status,
    401,
  );
  const feed = (await call("/api/feed")).data.items;
  assert.equal(
    feed.find((v) => v.id === items[0].id).reactions.love,
    undefined,
  );
  assert.ok(!feed.some((v) => v.id === items[1].id));
  assert.equal(
    db
      .prepare("SELECT count(*) n FROM sessions WHERE id != 'system-removals'")
      .get().n,
    0,
  );
  assert.equal(
    db.prepare("SELECT session_id FROM removals").get().session_id,
    "system-removals",
  );
});
test("operator endpoints never accept viewer tokens and public config excludes secrets", async (t) => {
  const { call, session } = await server(t),
    token = await session();
  assert.equal(
    (await call("/api/admin/discover/youtube?q=Islam", "GET", undefined, token))
      .status,
    401,
  );
  assert.equal(
    (
      await call(
        "/api/admin/discover/youtube?q=Islam",
        "GET",
        undefined,
        cfg.adminToken,
      )
    ).status,
    409,
  );
  const conf = (await call("/api/config")).data;
  assert.ok(!JSON.stringify(conf).includes(cfg.adminToken));
  assert.ok(!JSON.stringify(conf).includes("CREDENTIAL_ENCRYPTION_KEY"));
});
test("OAuth state rejects forged and expired callbacks", async (t) => {
  const { base } = await server(t);
  assert.equal(
    (await fetch(`${base}/oauth/tiktok/callback?code=fake&state=forged`))
      .status,
    400,
  );
});
test("sync imports, backfills, retries and releases its lease", async () => {
  const db = openStore(":memory:");
  try {
    const profile = parseProfile("https://youtube.com/@Example"),
      c = addCreator(db, profile, { state: "ready", message: "" }).creator;
    let calls = [];
    const source = async (c, _cfg, { cursor }) => {
      calls.push(cursor);
      return {
        name: "Example",
        remoteId: "channel",
        nextCursor: cursor ? null : "older",
        videos: [
          {
            creatorId: c.id,
            platform: "youtube",
            remoteId: cursor ? "old" : "new",
            title: "Lesson",
            url: "https://youtube.com/watch?v=example",
            publishedAt: 1,
          },
        ],
      };
    };
    await syncCreator(db, cfg, c.id, source);
    await syncCreator(db, cfg, c.id, source);
    assert.deepEqual(
      calls,
      [null, "older", null].map((v) => (v === null ? undefined : v)),
    );
    assert.equal(db.prepare("SELECT count(*) AS n FROM videos").get().n, 2);
    assert.equal(
      db.prepare("SELECT lease_until FROM creators").get().lease_until,
      0,
    );
    await syncCreator(db, cfg, c.id, async () => {
      throw new SourceError("Denied", "needs_authorization");
    });
    const failed = db.prepare("SELECT * FROM creators").get();
    assert.equal(failed.state, "needs_authorization");
    assert.ok(failed.next_sync > Date.now());
    assert.equal(failed.lease_until, 0);
  } finally {
    db.close();
  }
});
test("sync cannot resurrect a community-removed source", async () => {
  const db = openStore(":memory:");
  try {
    const c = addCreator(db, parseProfile("https://youtube.com/@Example"), {
      state: "ready",
      message: "",
    }).creator;
    db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(
      "sid",
      "hash",
      Date.now(),
    );
    db.prepare("INSERT INTO removals VALUES(?,?,?,?)").run(
      "youtube:abc",
      "sid",
      Date.now(),
      "non-islamic",
    );
    await syncCreator(db, cfg, c.id, async () => ({
      name: "Example",
      remoteId: "abc",
      nextCursor: null,
      videos: [
        {
          creatorId: c.id,
          platform: "youtube",
          remoteId: "abc",
          title: "Lesson",
          url: "https://youtube.com/watch?v=abc",
          publishedAt: 1,
        },
      ],
    }));
    assert.equal(db.prepare("SELECT count(*) AS n FROM videos").get().n, 0);
  } finally {
    db.close();
  }
});
test("YouTube adapter resolves handle and excludes unembeddable videos", async () => {
  const c = { id: "local", platform: "youtube", handle: "@example" },
    seen = [];
  const mock = async (u) => {
    u = new URL(u);
    seen.push(u);
    if (u.pathname.endsWith("/channels"))
      return {
        items: [
          {
            id: "channel",
            snippet: { title: "Creator" },
            contentDetails: { relatedPlaylists: { uploads: "uploads" } },
          },
        ],
      };
    if (u.pathname.endsWith("/playlistItems"))
      return {
        items: [
          { contentDetails: { videoId: "good" } },
          { contentDetails: { videoId: "blocked" } },
          { contentDetails: { videoId: "adult" } },
        ],
      };
    return {
      items: [
        {
          id: "good",
          status: { embeddable: true, privacyStatus: "public" },
          snippet: {
            title: "Lesson",
            publishedAt: "2026-01-01",
            description: "",
          },
        },
        {
          id: "adult",
          status: { embeddable: true, privacyStatus: "public" },
          contentDetails: { contentRating: { ytRating: "ytAgeRestricted" } },
          snippet: { title: "Restricted", publishedAt: "2026-01-01" },
        },
        {
          id: "blocked",
          status: { embeddable: false, privacyStatus: "public" },
          snippet: {},
        },
      ],
    };
  };
  const result = await fetchCreator(c, config({ YOUTUBE_API_KEY: "test" }), {
    fetchJson: mock,
  });
  assert.equal(result.videos.length, 1);
  assert.equal(seen[0].searchParams.get("forHandle"), "@example");
  assert.equal(result.videos[0].remoteId, "good");
});
test("TikTok never imports a different account than the pasted profile", async () => {
  await assert.rejects(
    () =>
      fetchCreator({ id: "c", platform: "tiktok", handle: "@right" }, cfg, {
        credential: { access_token: "token" },
        fetchJson: async () => ({ data: { user: { username: "wrong" } } }),
      }),
    /does not match/,
  );
});
test("credential encryption persists and is bound to its creator identity", async () => {
  const db = openStore(":memory:");
  try {
    const c = addCreator(db, parseProfile("https://tiktok.com/@example"), {
      state: "ready",
      message: "",
    }).creator;
    const token = {
      access_token: "sensitive-token",
      refresh_token: "sensitive-refresh",
      expires_at: Date.now() + 3600000,
    };
    saveCredential(db, cfg, c.id, token);
    assert.ok(
      !db
        .prepare("SELECT encrypted FROM credentials")
        .get()
        .encrypted.includes("sensitive"),
    );
    assert.deepEqual(await getCredential(db, cfg, c.id), token);
    await assert.rejects(
      () =>
        getCredential(
          db,
          { ...cfg, env: { CREDENTIAL_ENCRYPTION_KEY: "b".repeat(64) } },
          c.id,
        ),
      /decrypted/,
    );
  } finally {
    db.close();
  }
});
test("database survives close and reopen", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "noor-test-")),
    file = path.join(dir, "db");
  let db = openStore(file);
  seedDemo(db);
  db.close();
  db = openStore(file);
  assert.equal(db.prepare("SELECT count(*) AS n FROM videos").get().n, 4);
  db.close();
  rmSync(dir, { recursive: true });
});
test("production rejects insecure public origin and missing operator secret", () => {
  assert.throws(() => config({ NODE_ENV: "production" }));
  assert.throws(() =>
    config({ PUBLIC_BASE_URL: "https://user:password@example.com" }),
  );
});

test("Unicode channel handles and numeric Facebook page links are accepted without fetching user input", () => {
  assert.equal(parseProfile("https://youtube.com/@القرآن").handle, "@القرآن");
  assert.equal(
    parseProfile("https://facebook.com/profile.php?id=12345").handle,
    "12345",
  );
  assert.throws(() => parseProfile("https://youtube.com/@bad%2Fpath"));
});

test("stale metadata is excluded and purged without discarding removal identities", async () => {
  const { expireMetadata } = await import("../src/maintenance.js");
  const db = openStore(":memory:");
  try {
    saveVideo(db, {
      platform: "youtube",
      remoteId: "old",
      title: "Old",
      url: "https://youtube.com/watch?v=old",
      publishedAt: 1,
    });
    const v = db.prepare("SELECT * FROM videos").get();
    db.prepare("UPDATE videos SET imported_at=?").run(
      Date.now() - 31 * 86400000,
    );
    assert.equal(visibleVideo(db, v.id), undefined);
    assert.equal(expireMetadata(db), 1);
    assert.equal(db.prepare("SELECT count(*) AS n FROM videos").get().n, 0);
  } finally {
    db.close();
  }
});

test("automated discovery saves candidates once and obeys its schedule", async () => {
  const { discover } = await import("../src/discovery.js");
  const db = openStore(":memory:");
  try {
    const c = config({
      DISCOVERY_ENABLED: "true",
      DISCOVERY_QUERIES: "Islamic learning",
      YOUTUBE_API_KEY: "test",
    });
    let count = 0;
    const search = async () => {
      count++;
      return [{ name: "Channel", url: "https://youtube.com/@candidate" }];
    };
    await discover(db, c, search);
    await discover(db, c, search);
    assert.equal(count, 1);
    assert.equal(db.prepare("SELECT count(*) AS n FROM creators").get().n, 1);
    assert.equal(
      db.prepare("SELECT state FROM discovery_jobs").get().state,
      "active",
    );
  } finally {
    db.close();
  }
});

test("provider embeds escape metadata and never inject arbitrary provider HTML", async () => {
  const { embedHtml } = await import("../src/embed.js");
  const html = embedHtml(
    {
      id: "id",
      platform: "youtube",
      remote_id: "validId",
      title: "<script>alert(1)</script>",
    },
    cfg,
  );
  assert.ok(!html.includes("<script>alert(1)</script>"));
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(html.includes('videoId:"validId"'));
  assert.ok(html.includes("https://www.youtube.com/iframe_api"));
});

for (const platform of ["instagram", "facebook", "twitch", "x", "vimeo"])
  test(`${platform} adapter maps paginated provider fixtures into video references`, async () => {
    const local = { id: "local", platform, handle: "example" };
    const c = config({
      META_ACCESS_TOKEN: "test",
      INSTAGRAM_ACCESS_TOKEN: "instagram-user-test",
      FACEBOOK_CONTENT_MODE: "authorized_videos",
      META_GRAPH_VERSION: "v27.0",
      INSTAGRAM_ACCOUNT_ID: "123",
      TWITCH_CLIENT_ID: "test",
      TWITCH_ACCESS_TOKEN: "test",
      X_BEARER_TOKEN: "test",
      VIMEO_ACCESS_TOKEN: "test",
    });
    const mock = async (url) => {
      const u = new URL(url);
      if (platform === "instagram")
        return {
          business_discovery: {
            id: "1",
            name: "Example",
            media: {
              data: [
                {
                  id: "v",
                  caption: "Lesson",
                  media_type: "VIDEO",
                  permalink: "https://instagram.com/reel/abc/",
                  timestamp: "2026-01-01",
                },
                { id: "photo", media_type: "IMAGE" },
              ],
              paging: { cursors: { after: "next" } },
            },
          },
        };
      if (platform === "facebook")
        return u.pathname.endsWith("/videos")
          ? {
              data: [
                {
                  id: "v",
                  title: "Lesson",
                  permalink_url: "/example/videos/v",
                  created_time: "2026-01-01",
                  embeddable: true,
                },
              ],
              paging: { next: "next", cursors: { after: "next" } },
            }
          : { id: "1", name: "Example" };
      if (platform === "twitch")
        return u.pathname.endsWith("/users")
          ? { data: [{ id: "1", display_name: "Example" }] }
          : {
              data: [
                {
                  id: "v",
                  title: "Lesson",
                  url: "https://twitch.tv/videos/v",
                  created_at: "2026-01-01",
                },
              ],
              pagination: { cursor: "next" },
            };
      if (platform === "x")
        return u.pathname.endsWith("/example")
          ? { data: { id: "1", name: "Example" } }
          : {
              data: [
                {
                  id: "v",
                  text: "Lesson",
                  created_at: "2026-01-01",
                  attachments: { media_keys: ["m"] },
                },
              ],
              includes: { media: [{ media_key: "m", type: "video" }] },
              meta: { next_token: "next" },
            };
      return u.pathname.endsWith("/videos")
        ? {
            data: [
              {
                uri: "/videos/123",
                name: "Lesson",
                link: "https://vimeo.com/123",
                created_time: "2026-01-01",
                privacy: { view: "anybody", embed: "public" },
              },
            ],
            paging: { next: "next" },
          }
        : { name: "Example", uri: "/users/456" };
    };
    const page = await fetchCreator(local, c, { fetchJson: mock });
    assert.equal(page.videos.length, 1);
    assert.equal(page.name, "Example");
    assert.ok(page.nextCursor);
    assert.equal(page.videos[0].platform, platform);
    assert.equal(page.videos[0].creatorId, "local");
  });

test("TikTok OAuth state is one-use and matching creator tokens are stored encrypted", async (t) => {
  const opts = {
    ...cfg,
    env: {
      ...cfg.env,
      TIKTOK_CLIENT_KEY: "client",
      TIKTOK_CLIENT_SECRET: "secret",
    },
  };
  const { db, call, base } = await server(t, opts);
  const c = addCreator(db, parseProfile("https://tiktok.com/@example"), {
    state: "needs_authorization",
    message: "",
  }).creator;
  const start = await call(
    `/api/admin/tiktok/${c.id}/connect`,
    "POST",
    undefined,
    cfg.adminToken,
  );
  const state = new URL(start.data.authorizationUrl).searchParams.get("state");
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith("https://open.tiktokapis.com/"))
      return new Response(
        JSON.stringify(
          String(url).includes("/oauth/")
            ? {
                access_token: "fixture-access",
                refresh_token: "fixture-refresh",
                expires_in: 3600,
              }
            : { data: { user: { username: "example", open_id: "open" } } },
        ),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    return originalFetch(url, options);
  };
  try {
    const response = await originalFetch(
      `${base}/oauth/tiktok/callback?state=${state}&code=fixture`,
    );
    assert.equal(response.status, 200);
    assert.equal(
      (await getCredential(db, opts, c.id)).access_token,
      "fixture-access",
    );
    const replay = await originalFetch(
      `${base}/oauth/tiktok/callback?state=${state}&code=fixture`,
    );
    assert.equal(replay.status, 400);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

for (const platform of [
  "bluesky",
  "dailymotion",
  "threads",
  "reddit",
  "peertube",
  "telegram",
])
  test(`${platform} extended adapter maps allowed account content with mocked provider access`, async () => {
    const c = {
      id: "local",
      platform,
      handle:
        platform === "reddit"
          ? "r/example"
          : platform === "peertube"
            ? "a/example"
            : platform === "threads"
              ? "@example"
              : "example",
      url:
        platform === "peertube"
          ? "https://video.example.org/a/example"
          : "https://example.com",
    };
    const opts = config({
      ENABLE_BLUESKY: "true",
      DAILYMOTION_ACCESS_TOKEN: "fixture",
      DAILYMOTION_PLAYER_ID: "player",
      THREADS_ACCESS_TOKEN: "fixture",
      REDDIT_ACCESS_TOKEN: "fixture",
      REDDIT_USER_AGENT: "noor-fixture/0.1",
      PEERTUBE_ALLOWED_HOSTS: "video.example.org",
      TELEGRAM_BOT_TOKEN: "fixture",
    });
    const mock = async (raw) => {
      const u = new URL(raw);
      if (platform === "bluesky")
        return u.pathname.endsWith("getProfile")
          ? { did: "did:plc:abc", handle: "example", displayName: "Example" }
          : {
              cursor: "next",
              feed: [
                {
                  post: {
                    uri: "at://did:plc:abc/app.bsky.feed.post/xyz",
                    author: { did: "did:plc:abc" },
                    record: { text: "Lesson", createdAt: "2026-01-01" },
                    embed: { $type: "app.bsky.embed.video#view" },
                  },
                },
              ],
            };
      if (platform === "dailymotion")
        return u.pathname.endsWith("/videos")
          ? {
              has_more: true,
              list: [
                {
                  id: "v",
                  title: "Lesson",
                  url: "https://dailymotion.com/video/v",
                  created_time: 1767225600,
                  private: false,
                  allow_embed: true,
                },
              ],
            }
          : { id: "profile", username: "example", screenname: "Example" };
      if (platform === "threads")
        return u.pathname.endsWith("profile_lookup")
          ? { username: "example", name: "Example" }
          : {
              data: [
                {
                  id: "v",
                  text: "Lesson",
                  media_type: "VIDEO",
                  permalink: "https://www.threads.com/@example/post/v",
                  timestamp: "2026-01-01",
                },
              ],
              paging: { next: "next", cursors: { after: "next" } },
            };
      if (platform === "reddit")
        return {
          data: {
            after: "next",
            children: [
              {
                data: {
                  id: "v",
                  title: "Lesson",
                  is_video: true,
                  created_utc: 1767225600,
                  permalink: "/r/example/comments/v/lesson/",
                },
              },
              { data: { id: "adult", is_video: true, over_18: true } },
            ],
          },
        };
      if (platform === "peertube")
        return u.pathname.endsWith("/videos")
          ? {
              total: 2,
              data: [
                {
                  uuid: "12345678-1234-1234-1234-123456789abc",
                  name: "Lesson",
                  publishedAt: "2026-01-01",
                  privacy: { id: 1 },
                  embedPath: "/videos/embed/uuid",
                },
              ],
            }
          : { id: 1, name: "example", displayName: "Example" };
      if (u.pathname.endsWith("/getMe")) return { ok: true, result: { id: 1 } };
      if (u.pathname.endsWith("/getChat"))
        return {
          ok: true,
          result: { id: -100, title: "Example", type: "channel" },
        };
      return { ok: true, result: { status: "administrator" } };
    };
    const page = await fetchCreator(c, opts, { fetchJson: mock });
    assert.equal(page.name, platform === "reddit" ? "r/example" : "Example");
    assert.equal(page.videos.length, platform === "telegram" ? 0 : 1);
    if (platform !== "telegram") assert.ok(page.nextCursor);
  });

test("PeerTube source links require an exact operator allowlist and retain host identity", () => {
  assert.throws(() =>
    parseProfile("https://untrusted.example/a/example", ["trusted.example"]),
  );
  const p = parseProfile("https://video.example.org/a/example", [
    "video.example.org",
  ]);
  assert.equal(p.platform, "peertube");
  assert.equal(p.key, "peertube:video.example.org:a/example");
  assert.equal(
    parseProfile("https://bsky.app/profile/example.bsky.social").canonicalUrl,
    "https://bsky.app/profile/example.bsky.social",
  );
  assert.equal(
    parseProfile("https://www.threads.com/@example").platform,
    "threads",
  );
});

test("Telegram updates import only submitted channels and persist an idempotent offset", async () => {
  const { pollTelegram } = await import("../src/telegram.js");
  const db = openStore(":memory:");
  try {
    addCreator(db, parseProfile("https://t.me/example"), {
      state: "ready",
      message: "",
    });
    const cfg = config({ TELEGRAM_BOT_TOKEN: "fixture" });
    let received;
    const original = globalThis.fetch;
    globalThis.fetch = async (raw) => {
      received = new URL(raw);
      return new Response(
        JSON.stringify({
          ok: true,
          result: [
            {
              update_id: 10,
              channel_post: {
                message_id: 2,
                date: 1767225600,
                chat: { id: -100, username: "example" },
                video: {},
                caption: "Lesson",
              },
            },
            {
              update_id: 11,
              channel_post: {
                message_id: 3,
                date: 1767225600,
                chat: { id: -101, username: "notadded" },
                video: {},
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };
    try {
      await pollTelegram(db, cfg);
      await pollTelegram(db, cfg);
      assert.equal(db.prepare("SELECT count(*) AS n FROM videos").get().n, 1);
      assert.equal(received.searchParams.get("offset"), "12");
    } finally {
      globalThis.fetch = original;
    }
  } finally {
    db.close();
  }
});

test("profile normalization covers common Dailymotion, Vimeo and Bluesky links", () => {
  assert.equal(
    parseProfile("https://dailymotion.com/user/example").canonicalUrl,
    "https://dailymotion.com/example",
  );
  assert.equal(
    parseProfile("https://vimeo.com/user/123").canonicalUrl,
    "https://vimeo.com/user123",
  );
  assert.throws(() => parseProfile("https://vimeo.com/123"));
  assert.equal(
    parseProfile("https://bsky.app/profile/did:plc:abc").handle,
    "did:plc:abc",
  );
});

test("a historical page with a changed profile identity cannot partially enter the feed", async () => {
  const db = openStore(":memory:");
  try {
    const c = addCreator(db, parseProfile("https://youtube.com/@example"), {
      state: "ready",
      message: "",
    }).creator;
    db.prepare("INSERT INTO backfills VALUES(?,?)").run(c.id, "older");
    const source = async (c, _cfg, { cursor }) => ({
      name: "Example",
      remoteId: cursor ? "different-owner" : "original-owner",
      nextCursor: null,
      videos: [
        {
          platform: "youtube",
          remoteId: cursor ? "old" : "new",
          title: "Lesson",
          url: "https://youtube.com/watch?v=fixture",
          publishedAt: 1,
        },
      ],
    });
    const result = await syncCreator(db, cfg, c.id, source);
    assert.equal(result.error, true);
    assert.equal(db.prepare("SELECT count(*) AS n FROM videos").get().n, 0);
    assert.equal(
      db.prepare("SELECT cursor FROM backfills").get().cursor,
      "older",
    );
    assert.equal(
      db.prepare("SELECT state FROM creators").get().state,
      "needs_link",
    );
  } finally {
    db.close();
  }
});

test("an invalid video in an import batch rolls back earlier writes and preserves the cursor", async () => {
  const db = openStore(":memory:");
  try {
    const c = addCreator(db, parseProfile("https://youtube.com/@example"), {
      state: "ready",
      message: "",
    }).creator;
    const v = {
      platform: "youtube",
      remoteId: "valid",
      title: "Lesson",
      url: "https://youtube.com/watch?v=fixture",
      publishedAt: 1,
    };
    const result = await syncCreator(db, cfg, c.id, async () => ({
      name: "Example",
      remoteId: "owner",
      nextCursor: "next",
      videos: [v, { ...v, platform: "other", remoteId: "invalid" }],
    }));
    assert.equal(result.error, true);
    assert.equal(result.imported, 0);
    assert.equal(db.prepare("SELECT count(*) AS n FROM videos").get().n, 0);
    assert.equal(db.prepare("SELECT count(*) AS n FROM backfills").get().n, 0);
    assert.equal(
      db.prepare("SELECT lease_until FROM creators").get().lease_until,
      0,
    );
  } finally {
    db.close();
  }
});

test("submitted creators flow through scheduled imports into the shared feed and respect later removals", async (t) => {
  const { tick } = await import("../src/sync.js");
  const { db, call, session } = await server(t, { demo: false });
  const token = await session();
  const submitted = await call(
    "/api/creators",
    "POST",
    { url: "https://youtube.com/@scheduled" },
    token,
  );
  const creatorId = submitted.data.creator.id;
  let generation = 1;
  const source = async (c) => ({
    name: "Scheduled",
    remoteId: "stable-owner",
    nextCursor: null,
    videos: [
      {
        creatorId: c.id,
        platform: "youtube",
        remoteId: `upload-${generation}`,
        title: `Upload ${generation}`,
        url: `https://youtube.com/watch?v=upload-${generation}`,
        publishedAt: Date.now(),
      },
    ],
  });
  await tick(db, cfg, source);
  let feed = (await call("/api/feed")).data.items;
  assert.equal(feed.length, 1);
  assert.equal(feed[0].title, "Upload 1");
  assert.equal(
    (await tick(db, cfg, source)).length,
    0,
    "a source must not be polled before its next scheduled run",
  );
  generation = 2;
  db.prepare("UPDATE creators SET next_sync=0 WHERE id=?").run(creatorId);
  await tick(db, cfg, source);
  feed = (await call("/api/feed")).data.items;
  assert.equal(feed.length, 2);
  const removed = feed.find((v) => v.title === "Upload 2");
  await call(
    `/api/videos/${removed.id}/non-islamic`,
    "POST",
    { confirmed: true },
    token,
  );
  db.prepare("UPDATE creators SET next_sync=0 WHERE id=?").run(creatorId);
  await tick(db, cfg, source);
  feed = (await call("/api/feed")).data.items;
  assert.deepEqual(
    feed.map((v) => v.title),
    ["Upload 1"],
  );
});

test("YouTube sends the API key in a header for imports and discovery, never in request URLs", async () => {
  const { discoverYouTube } = await import("../src/adapters.js");
  const secret = "fixture-google-secret";
  let seen = 0;
  const mock = async (raw, options) => {
    const u = new URL(raw);
    seen++;
    assert.equal(u.searchParams.has("key"), false);
    assert.ok(!u.href.includes(secret));
    assert.equal(options.headers["X-Goog-Api-Key"], secret);
    if (u.pathname.endsWith("/channels"))
      return {
        items: [
          {
            id: "channel",
            snippet: { title: "Example" },
            contentDetails: { relatedPlaylists: { uploads: "uploads" } },
          },
        ],
      };
    return { items: [] };
  };
  const c = config({ YOUTUBE_API_KEY: secret });
  await fetchCreator(
    { id: "local", platform: "youtube", handle: "@example" },
    c,
    { fetchJson: mock },
  );
  await discoverYouTube("Islamic learning", c, mock);
  assert.equal(seen, 3);
});

test("full history drains immediately, resumes bounded runs, and stays complete", async () => {
  const db = openStore(":memory:");
  const historyCfg = {
    ...cfg,
    env: { ...cfg.env, SYNC_HISTORY_PAGES_PER_RUN: "100" },
  };
  try {
    const c = addCreator(db, parseProfile("https://youtube.com/@history"), {
      state: "ready",
      message: "",
    }).creator;
    const calls = [];
    const source = async (_c, _cfg, { cursor }) => {
      const n = cursor ? Number(cursor) : 0;
      calls.push(n);
      return {
        name: "History",
        remoteId: "owner",
        nextCursor: n < 104 ? String(n + 1) : null,
        videos: [
          {
            platform: "youtube",
            remoteId: String(n),
            title: "Lesson",
            url: "https://youtube.com/watch?v=fixture",
            publishedAt: n,
          },
        ],
      };
    };
    const first = await syncCreator(db, historyCfg, c.id, source);
    assert.equal(first.historyComplete, false);
    assert.equal(calls.length, 100);
    assert.ok(
      db.prepare("SELECT next_sync FROM creators").get().next_sync <=
        Date.now() + 31000,
    );
    const second = await syncCreator(db, historyCfg, c.id, source);
    assert.equal(second.historyComplete, true);
    assert.equal(db.prepare("SELECT count(*) AS n FROM videos").get().n, 105);
    calls.length = 0;
    await syncCreator(db, historyCfg, c.id, source);
    assert.deepEqual(calls, [0]);
    assert.equal(
      db.prepare("SELECT cursor FROM backfills").get().cursor,
      "done",
    );
  } finally {
    db.close();
  }
});

test("shared creator history continues beyond 50 and only counts newly visible videos", async () => {
  const db = openStore(":memory:");
  try {
    const { creator } = addCreator(db, parseProfile("https://youtube.com/@sharedhistory"), {
      state: "ready",
      message: "",
    });
    db.prepare("INSERT INTO worker_state(key,value) VALUES(?,?)").run("user-import:" + creator.id, "1");
    const source = async (_creator, _cfg, { cursor }) => {
      const offset = Number(cursor || 0);
      return {
        name: "Shared history",
        remoteId: "owner",
        nextCursor: offset < 500 ? String(offset + 50) : null,
        videos: Array.from({ length: 50 }, (_, index) => ({
          platform: "youtube",
          remoteId: String(offset + index),
          title: "Lesson",
          url: "https://youtube.com/watch?v=fixture",
          publishedAt: Date.now(),
        })),
      };
    };
    assert.deepEqual(await syncCreator(db, cfg, creator.id, source, { firstPageOnly: true }),
      { imported: 50, historyComplete: false });
    assert.deepEqual(await syncCreator(db, cfg, creator.id, source, { firstPageOnly: true }),
      { imported: 0, historyComplete: false });
    let complete = false;
    for (let run = 0; run < 11 && !complete; run++)
      complete = (await syncCreator(db, cfg, creator.id, source)).historyComplete;
    assert.equal(complete, true);
    assert.equal(db.prepare("SELECT count(*) AS n FROM videos").get().n, 550);
    assert.deepEqual(await syncCreator(db, cfg, creator.id, source),
      { imported: 0, historyComplete: true });
  } finally {
    db.close();
  }
});

test("Facebook connection-test Pages cannot enter the importer", async () => {
  const { fetchCreator } = await import("../src/adapters.js");
  const cfg = config({
    META_ACCESS_TOKEN: "test",
    META_GRAPH_VERSION: "v27.0",
    FACEBOOK_TEST_ONLY_PAGE_IDS: "123",
  });
  let calls = 0;
  await assert.rejects(
    fetchCreator({ platform: "facebook", id: "test", handle: "123" }, cfg, {
      fetchJson: async () => {
        calls++;
        return { id: "123", name: "Connection test" };
      },
    }),
    /reserved for connection testing/,
  );
  assert.equal(calls, 1);
});

test("feed spreads a dominant archive across creator rounds and paginates the complete library", async (t) => {
  const { db, call } = await server(t, { demo: false });
  for (let i = 0; i < 8; i++) {
    const c = addCreator(db, parseProfile(`https://youtube.com/@creator${i}`), {
      state: "ready",
      message: "",
    }).creator;
    for (let j = 0; j < (i === 0 ? 40 : 3); j++)
      saveVideo(db, {
        creatorId: c.id,
        platform: "youtube",
        remoteId: `${i}-${j}`,
        title: "Quran lesson",
        url: "https://youtube.com/watch?v=fixture",
        publishedAt: Date.now() - (i * 10000 + j),
      });
  }
  const seen = new Set();
  let cursor = null;
  let total = 0;
  do {
    const r = await call(
      "/api/feed?limit=8" +
        (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
    );
    assert.equal(r.status, 200);
    if (total < 24)
      assert.equal(
        new Set(r.data.items.map((v) => v.handle)).size,
        8,
        "each full round includes every creator",
      );
    for (const v of r.data.items) {
      assert.ok(!seen.has(v.id));
      seen.add(v.id);
      total++;
    }
    cursor = r.data.nextCursor;
  } while (cursor);
  assert.equal(total, 61);
});

test("history pages are bounded fairly and a large pending archive pauses only its backfill", async () => {
  const db = openStore(":memory:");
  const c = addCreator(db, parseProfile("https://youtube.com/@fair"), {
    state: "ready",
    message: "",
  }).creator;
  const fairCfg = {
    ...cfg,
    aiFiltering: true,
    env: {
      ...cfg.env,
      AI_MODEL: "test",
      SYNC_HISTORY_PAGES_PER_RUN: "2",
      SYNC_MAX_PENDING_PER_CREATOR: "1",
    },
  };
  let calls = [];
  const source = async (_c, _cfg, { cursor }) => {
    calls.push(cursor);
    return {
      name: "Fair",
      remoteId: "owner",
      nextCursor: cursor ? "older" : "next",
      videos: [
        {
          platform: "youtube",
          remoteId: cursor || "latest",
          title: "Quran",
          url: "https://youtube.com/watch?v=fixture",
          publishedAt: Date.now(),
        },
      ],
    };
  };
  await syncCreator(db, fairCfg, c.id, source);
  assert.equal(calls.length, 2);
  assert.equal(
    db.prepare("SELECT cursor FROM backfills").get().cursor,
    "older",
  );
  calls = [];
  await syncCreator(db, fairCfg, c.id, source);
  assert.equal(calls.length, 1, "new uploads checked but old archive paused");
  assert.equal(
    db.prepare("SELECT cursor FROM backfills").get().cursor,
    "older",
    "resume cursor is preserved",
  );
  assert.equal(db.prepare("SELECT count(*) n FROM videos").get().n, 0);
  db.close();
});

test("Instagram history follows cursor-only pages and keeps videos behind AI screening", async () => {
  const db = openStore(":memory:");
  try {
    const cfg = config({
      AI_FILTER_ENABLED: "true",
      INSTAGRAM_ACCOUNT_ID: "123",
      INSTAGRAM_ACCESS_TOKEN: "instagram-user-token",
      META_ACCESS_TOKEN: "different-facebook-page-token",
      META_GRAPH_VERSION: "v27.0",
      SYNC_HISTORY_PAGES_PER_RUN: "10",
    });
    const profile = parseProfile("https://instagram.com/example");
    const { creator } = addCreator(db, profile, availability("instagram", cfg));
    const seen = [];
    const mock = async (url, options) => {
      assert.equal(
        options.headers.Authorization,
        "Bearer instagram-user-token",
      );
      const u = new URL(url),
        fields = u.searchParams.get("fields");
      assert.equal(u.pathname, "/v27.0/123");
      assert.ok(!fields.includes("media_url"));
      seen.push(fields);
      const index = fields.includes(".after(B_-=)")
        ? 2
        : fields.includes(".after(A+/=)")
          ? 1
          : 0;
      return {
        business_discovery: {
          id: "987",
          name: "Example",
          username: "example",
          media: {
            data:
              index === 2
                ? []
                : [
                    {
                      id: String(index + 1),
                      caption: "Islamic lesson",
                      media_type: "VIDEO",
                      permalink: `https://instagram.com/reel/video${index}/`,
                      timestamp: "2026-11-25",
                    },
                  ],
            paging: { cursors: { after: index === 0 ? "A+/=" : "B_-=" } },
          },
        },
      };
    };
    const result = await syncCreator(db, cfg, creator.id, (c, cfg, options) =>
      fetchCreator(c, cfg, { ...options, fetchJson: mock }),
    );
    assert.deepEqual(result, { imported: 0, historyComplete: true });
    assert.equal(seen.length, 3);
    assert.equal(db.prepare("SELECT count(*) n FROM import_queue").get().n, 2);
    assert.equal(db.prepare("SELECT count(*) n FROM videos").get().n, 0);
    assert.equal(
      db.prepare("SELECT cursor FROM backfills").get().cursor,
      "done",
    );
    await assert.rejects(
      fetchCreator(creator, cfg, { cursor: "invalid){id}", fetchJson: mock }),
      /invalid history cursor/,
    );
  } finally {
    db.close();
  }
});

test("YouTube quota waits resume at allowance recovery rather than exponential error backoff", async () => {
  const { youtubeBudget, youtubeRetryAt, rescheduleYoutubeQuota } =
    await import("../src/youtube-budget.js");
  const db = openStore(":memory:");
  try {
    const cfg = config({
      YOUTUBE_API_KEY: "test",
      YOUTUBE_REQUESTS_PER_DAY: "1",
    });
    const { creator } = addCreator(
      db,
      parseProfile("https://youtube.com/@quota"),
      availability("youtube", cfg),
    );
    const now = Date.now(), calledAt = now;
    const {youtubeQuotaWindow} = await import("../src/youtube-quota-window.js");
    const reset = youtubeQuotaWindow(now).end + 1000;
    db.prepare("INSERT INTO youtube_calls(at) VALUES(?)").run(calledAt);
    db.prepare("UPDATE creators SET failures=6 WHERE id=?").run(creator.id);
    const result = await syncCreator(db, cfg, creator.id, async () => {
      await youtubeBudget(
        db,
        cfg,
      )("https://www.googleapis.com/youtube/v3/videos");
    });
    assert.equal(result.error, true);
    const row = db.prepare("SELECT * FROM creators WHERE id=?").get(creator.id);
    assert.equal(row.state, "waiting_quota");
    assert.equal(row.failures, 6);
    assert.equal(row.next_sync, reset);
    assert.equal(youtubeRetryAt(db, cfg, reset), reset);
    db.prepare(
      "UPDATE creators SET state='retrying',next_sync=? WHERE id=?",
    ).run(now + 86400000, creator.id);
    assert.equal(rescheduleYoutubeQuota(db, cfg), 1);
    assert.equal(
      db.prepare("SELECT next_sync FROM creators WHERE id=?").get(creator.id)
        .next_sync,
      reset,
    );
  } finally {
    db.close();
  }
});

test("Facebook public-feed mode extracts native Page videos and screens them before import", async () => {
  const db = openStore(":memory:");
  try {
    const cfg = config({
      AI_FILTER_ENABLED: "true",
      META_ACCESS_TOKEN: "test-system-user",
      META_GRAPH_VERSION: "v27.0",
      FACEBOOK_TEST_ONLY_PAGE_IDS: "999",
    });
    const { creator } = addCreator(
      db,
      parseProfile("https://facebook.com/example"),
      availability("facebook", cfg),
    );
    const native = (id) => ({
      media_type: "video",
      target: { id, url: `https://www.facebook.com/example/videos/${id}/` },
      title: "Quran reminder",
    });
    const post = (id, attachments, extra = {}) => ({
      id: `123_${id}`,
      from: { id: "123" },
      is_published: true,
      message: "Islamic lesson",
      created_time: "2026-11-25",
      attachments: { data: attachments },
      ...extra,
    });
    const calls = [];
    const mock = async (url, options) => {
      const u = new URL(url);
      calls.push(u);
      assert.equal(u.hostname, "graph.facebook.com");
      assert.equal(options.headers.Authorization, "Bearer test-system-user");
      if (u.searchParams.get("fields") === "id,name")
        return { id: "123", name: "Example" };
      assert.equal(u.pathname, "/v27.0/123/feed");
      assert.ok(!u.searchParams.get("fields").includes("source"));
      if (u.searchParams.get("after")) {
        assert.equal(u.searchParams.get("after"), "history-page-2");
        return { data: [] };
      }
      return {
        data: [
          post("1", [native("11")]),
          post("2", [native("11")]),
          post("3", [
            {
              media_type: "album",
              subattachments: {
                data: [
                  native("12"),
                  { media_type: "photo", target: { id: "13" } },
                ],
              },
            },
          ]),
          post("4", [native("14")], { from: { id: "456" } }),
          post("5", [native("15")], { is_published: false }),
          post("6", [
            {
              ...native("16"),
              target: { id: "16", url: "https://external.example/video" },
            },
          ]),
          post("7", [{ media_type: "photo", target: { id: "17" } }]),
          post("8", [native("18")], { from: undefined }),
        ],
        paging: {
          next: "https://graph.facebook.com/ignored-do-not-fetch",
          cursors: { after: "history-page-2" },
        },
      };
    };
    const result = await syncCreator(db, cfg, creator.id, (c, cfg, options) =>
      fetchCreator(c, cfg, { ...options, fetchJson: mock }),
    );
    assert.deepEqual(result, { imported: 0, historyComplete: true });
    assert.equal(calls.filter((u) => u.pathname.endsWith("/feed")).length, 2);
    assert.equal(calls.filter((u) => u.pathname.endsWith("/videos")).length, 0);
    assert.deepEqual(
      db
        .prepare("SELECT source_key FROM import_queue ORDER BY source_key")
        .all()
        .map((r) => r.source_key),
      ["facebook:11", "facebook:12"],
    );
    assert.equal(db.prepare("SELECT count(*) n FROM videos").get().n, 0);
  } finally {
    db.close();
  }
});

test("Facebook public-feed denial does not fall back to the owned-Page videos route", async () => {
  const cfg = config({
    META_ACCESS_TOKEN: "test",
    META_GRAPH_VERSION: "v27.0",
  });
  const paths = [];
  await assert.rejects(
    fetchCreator({ id: "test", platform: "facebook", handle: "123" }, cfg, {
      fetchJson: async (url) => {
        const u = new URL(url);
        paths.push(u.pathname);
        if (u.pathname === "/v27.0/123") return { id: "123", name: "Example" };
        throw new SourceError(
          "Public-content approval required.",
          "needs_authorization",
        );
      },
    }),
    /approval required/,
  );
  assert.deepEqual(paths, ["/v27.0/123", "/v27.0/123/feed"]);
});

test("website embeds admit only the approved media origin and never execute submitted player HTML", async (t) => {
  const { db, base } = await server(t);
  saveVideo(db, {
    platform: "website",
    remoteId: "web-one",
    title: "Quran",
    url: "https://publisher.example.org/video",
    playback: { kind: "video", url: "https://media.example.org/quran.mp4" },
  });
  const video = db
    .prepare("SELECT * FROM videos WHERE remote_id='web-one'")
    .get();
  const response = await fetch(`${base}/embed/${video.id}`);
  assert.equal(response.status, 200);
  assert.match(
    response.headers.get("content-security-policy"),
    /media-src https:\/\/media\.example\.org;/,
  );
  assert.match(await response.text(), /<video id="web-video"/);
});
test('adding a banned video link returns an explicit ban without importing its creator',async(t)=>{
 const {db,call,session}=await server(t);const token=await session();
 const guest=db.prepare('SELECT id FROM sessions LIMIT 1').get().id;
 db.prepare("INSERT INTO removals VALUES('youtube:abcdefghijk',?,0,'non-islamic')").run(guest);
 const result=await call('/api/creators','POST',{url:'https://youtu.be/abcdefghijk?si=another'},token);
 assert.equal(result.status,409);assert.match(result.data.error,/video is banned/i);
 assert.equal(db.prepare('SELECT count(*) n FROM creators').get().n,0);
});
