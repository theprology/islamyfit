import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import {
  snapchatLink,
  snapchatMetadata,
  resolveSnapchat,
  fetchSnapchat,
  snapchatPlayer,
} from "../src/snapchat-source.js";
import {
  snapchatAuthRoutes,
  snapchatAccessToken,
} from "../src/snapchat-auth.js";
import { openStore, addCreator, queueVideo, publishQueuedCommunityVideos } from "../src/store.js";
import { resolveProfile } from "../src/resolve-profile.js";
import { syncCreator } from "../src/sync.js";
import { config } from "../src/config.js";
import { availability } from "../src/platforms.js";
import express from "express";
const id = "W7_EDlXWTBiXAEEniNoMPwAAYtesting123456789";
const url = `https://www.snapchat.com/@quranstudy/spotlight/${id}`;
const item = {
  "@type": "VideoObject",
  url,
  embedUrl: `https://www.snapchat.com/spotlight/${id}/embed`,
  name: "Learn Quran recitation",
  description: "An Islamic lesson about prayer",
  creator: { name: "Quran Study", url: "https://www.snapchat.com/@quranstudy" },
  uploadDate: "2026-11-26",
  contentUrl: "https://cdn.example/video.mp4",
};
const html = (x) =>
  `<script type="application/ld+json">${JSON.stringify(x)}</script>`;
const cfg = config({
  ADMIN_TOKEN: "test",
  ENABLE_SNAPCHAT_PUBLIC: "true",
  SNAPCHAT_CLIENT_ID: "client",
  SNAPCHAT_CLIENT_SECRET: "secret",
  CREDENTIAL_ENCRYPTION_KEY: "a".repeat(64),
});
test("Snapchat links normalize profiles and Spotlight IDs and reject injected destinations", () => {
  assert.equal(
    snapchatLink("https://snapchat.com/add/QuranStudy?x=y").url,
    "https://www.snapchat.com/@quranstudy",
  );
  assert.equal(snapchatLink(url).id, id);
  for (const u of [
    "https://snapchat.com.evil.test/@quranstudy",
    "https://user:pass@snapchat.com/@quranstudy",
    "https://snapchat.com:444/@quranstudy",
    "https://snapchat.com/spotlight/short",
    "https://snapchat.com/@a%2fb",
  ])
    assert.equal(snapchatLink(u), null);
});
test("Public metadata requires matching official embeds and excludes unsafe or unrelated-owner content", async () => {
  const data = snapchatMetadata(
    html([
      item,
      { ...item, url: `${url}xxx`, embedUrl: "https://evil.test/embed" },
      { ...item, isFamilyFriendly: false },
    ]),
  );
  assert.equal(data.videos.length, 1);
  assert.equal(data.videos[0].owner, "quranstudy");
  assert.equal(data.videos[0].contentUrl, undefined);
  const fetchPage = async () => ({
    url,
    body: html([
      item,
      {
        ...item,
        url: url.replace(id, id + "b"),
        embedUrl: `https://www.snapchat.com/spotlight/${id}b/embed`,
        creator: { url: "https://www.snapchat.com/@another" },
      },
    ]),
  });
  const profile = await resolveSnapchat(url, { fetchPage });
  assert.equal(profile.handle, "@quranstudy");
  const batch = await fetchSnapchat(
    {
      ...profile,
      url: profile.canonicalUrl,
      source_config: JSON.stringify(profile.sourceConfig),
    },
    cfg,
    { fetchPage },
  );
  assert.equal(batch.videos.length, 1);
  assert.match(
    snapchatPlayer({ url, remote_id: id }),
    /src="https:\/\/www.snapchat.com\/spotlight\//,
  );
  assert.equal(snapchatPlayer({ url, remote_id: "different" }), "");
});
test("Snapchat candidates wait outside the library until AI approval and public source enable is explicit", async () => {
  const db = openStore(":memory:");
  const filtering = { ...cfg, aiFiltering: true };
  const profile = await resolveSnapchat("https://www.snapchat.com/@quranstudy");
  const c = addCreator(db, profile, availability("snapchat", cfg)).creator;
  await syncCreator(db, filtering, c.id, async () => ({
    name: "Quran Study",
    remoteId: "snapchat:quranstudy",
    videos: [
      {
        ...snapchatMetadata(html(item)).videos[0],
        platform: "snapchat",
        creatorId: c.id,
      },
    ],
  }), { probeSnapchat: async () => true });
  assert.equal(db.prepare("SELECT count(*) n FROM videos").get().n, 0);
  assert.equal(db.prepare("SELECT count(*) n FROM import_queue").get().n, 1);
  assert.equal(
    availability("snapchat", config({ ENABLE_SNAPCHAT_PUBLIC: "false" })).state,
    "needs_configuration",
  );
  db.close();
});
test("user-shared Snapchat publishes playable clips without AI and excludes unavailable clips", async () => {
  const db = openStore(":memory:");
  const profile = await resolveSnapchat("https://www.snapchat.com/@quranstudy");
  const c = addCreator(db, profile, availability("snapchat", cfg)).creator;
  db.prepare("INSERT INTO worker_state(key,value) VALUES(?,?)").run("user-import:" + c.id, "1");
  const playable = { ...snapchatMetadata(html(item)).videos[0], platform: "snapchat" };
  const unavailable = { ...playable, remoteId: "UnavailableVideo012345", url: "https://www.snapchat.com/spotlight/UnavailableVideo012345" };
  const result = await syncCreator(db, { ...cfg, aiFiltering: true }, c.id, async () => ({
    name: "Quran Study",
    remoteId: "snapchat:quranstudy",
    videos: [playable, unavailable],
  }), { probeSnapchat: async (v) => v.remoteId === playable.remoteId });
  assert.equal(result.imported, 1);
  assert.equal(db.prepare("SELECT source_key FROM videos").get().source_key, "snapchat:" + playable.remoteId);
  assert.equal(db.prepare("SELECT count(*) AS n FROM import_queue").get().n, 0);
  db.close();
});
test("previously queued community clips publish only after playback is verified", async () => {
  const db = openStore(":memory:");
  try {
    const profile = await resolveSnapchat("https://www.snapchat.com/@quranstudy");
    const { creator } = addCreator(db, profile, availability("snapchat", cfg));
    const clip = { ...snapchatMetadata(html(item)).videos[0], platform: "snapchat", creatorId: creator.id };
    queueVideo(db, clip, cfg);
    db.prepare("INSERT INTO worker_state(key,value) VALUES(?,?)").run("user-import:" + creator.id, "1");
    assert.equal(publishQueuedCommunityVideos(db, cfg), 0);
    db.prepare("INSERT INTO playback_checks(source_key,playable,checked_at) VALUES(?,1,?)")
      .run("snapchat:" + clip.remoteId, Date.now());
    assert.equal(publishQueuedCommunityVideos(db, cfg), 1);
    assert.equal(db.prepare("SELECT model FROM content_checks").get().model, "community-submission");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM import_queue").get().n, 0);
  } finally {
    db.close();
  }
});
test("Snapchat OAuth binds one-use state to browser, encrypts tokens and uses fixed token endpoint", async (t) => {
  const db = openStore(":memory:");
  const app = express();
  app.use(express.json());
  let tokenCalls = 0;
  const mock = async (u, o) => {
    assert.equal(u, "https://accounts.snapchat.com/login/oauth2/access_token");
    assert.equal(o.redirect, "error");
    assert.equal(o.body.get("client_secret"), "secret");
    tokenCalls++;
    return new Response(
      JSON.stringify({
        access_token: "private-access",
        refresh_token: "private-refresh",
        expires_in: 3600,
        scope: "snapchat-profile-api",
      }),
    );
  };
  const admin = (req, res, next) =>
    req.headers.authorization === "Bearer test" ? next() : res.sendStatus(401);
  snapchatAuthRoutes(app, db, cfg, admin, (_q, _r, n) => n(), mock);
  const s = app.listen(0, "127.0.0.1");
  await once(s, "listening");
  t.after(() => {
    s.close();
    db.close();
  });
  const base = `http://127.0.0.1:${s.address().port}`;
  assert.equal(
    (await fetch(base + "/api/admin/snapchat/connect", { method: "POST" }))
      .status,
    401,
  );
  const r = await fetch(base + "/api/admin/snapchat/connect", {
    method: "POST",
    headers: { authorization: "Bearer test" },
  });
  const connect = await r.json();
  const start = await fetch(
    base +
      new URL(connect.authorizationUrl).pathname +
      new URL(connect.authorizationUrl).search,
    { redirect: "manual" },
  );
  const auth = new URL(start.headers.get("location"));
  const state = auth.searchParams.get("state");
  const cookie = start.headers.get("set-cookie").split(";")[0];
  assert.equal(auth.searchParams.get("scope"), "snapchat-profile-api");
  assert.match(start.headers.get("set-cookie"), /HttpOnly/);
  assert.equal(
    (await fetch(base + `/oauth/snapchat/callback?code=code&state=${state}`))
      .status,
    400,
  );
  assert.equal(tokenCalls, 0);
  const callback = await fetch(
    base + `/oauth/snapchat/callback?code=code&state=${state}`,
    { headers: { cookie }, redirect: "manual" },
  );
  assert.equal(callback.status, 303);
  assert.equal(tokenCalls, 1);
  assert.equal(callback.headers.get("referrer-policy"), "no-referrer");
  assert.equal(
    (
      await fetch(base + `/oauth/snapchat/callback?code=code&state=${state}`, {
        headers: { cookie },
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await fetch(
        base +
          new URL(connect.authorizationUrl).pathname +
          new URL(connect.authorizationUrl).search,
        { redirect: "manual" },
      )
    ).status,
    400,
  );
  const stored = db
    .prepare("SELECT encrypted FROM integration_tokens")
    .get().encrypted;
  assert.ok(!stored.includes("private-access"));
  assert.equal(await snapchatAccessToken(db, cfg, mock), "private-access");
  const status = await (
    await fetch(base + "/api/admin/snapchat/status", {
      headers: { authorization: "Bearer test" },
    })
  ).text();
  assert.ok(!status.includes("private-access"));
  assert.ok(!status.includes("secret"));
});

test("Public topic discovery creates shared creators, queues screening and respects cooldown/removals", async () => {
  const { discoverSnapchatPublic } =
    await import("../src/snapchat-discovery.js");
  const db = openStore(":memory:");
  const filtering = { ...cfg, aiFiltering: true };
  let calls = 0;
  const source = async (url) => {
    calls++;
    return { url, body: html(item) };
  };
  const r = await discoverSnapchatPublic(db, filtering, source);
  assert.equal(r.creators, 1);
  assert.equal(r.pages, 6);
  assert.equal(r.queued, 1);
  assert.equal(db.prepare("SELECT count(*) n FROM import_queue").get().n, 1);
  assert.equal(db.prepare("SELECT count(*) n FROM videos").get().n, 0);
  assert.equal(
    (await discoverSnapchatPublic(db, filtering, source)).skipped,
    true,
  );
  assert.equal(calls, 6);
  db.close();
});

test("Snapchat feed waits for official player, hides unavailable content and preserves checks on network failures", async () => {
  const { checkSnapchatAvailability } =
    await import("../src/snapchat-availability.js");
  const { saveVideo, visibleVideo } = await import("../src/store.js");
  const { feedPage } = await import("../src/feed.js");
  const db = openStore(":memory:");
  saveVideo(db, {
    platform: "snapchat",
    remoteId: id,
    title: "Quran",
    url,
    publishedAt: Date.now(),
  });
  const row = db.prepare("SELECT * FROM videos").get();
  assert.equal(visibleVideo(db, row.id), undefined);
  assert.equal(feedPage(db, cfg, { limit: 10 }).page.length, 0);
  let r = await checkSnapchatAvailability(db, cfg, {
    fetchPage: async (url) => ({
      url,
      body: "<body><video></video><script>This content is not available</script></body>",
    }),
  });
  assert.equal(r.checked, 1);
  assert.equal(feedPage(db, cfg, { limit: 10 }).page.length, 1);
  r = await checkSnapchatAvailability(db, cfg, {
    now: Date.now() + 7200000,
    fetchPage: async () => {
      throw Error("network");
    },
  });
  assert.equal(r.checked, 0);
  assert.ok(visibleVideo(db, row.id));
  await checkSnapchatAvailability(db, cfg, {
    now: Date.now() + 7200000,
    fetchPage: async (url) => ({
      url,
      body: "<body><h1>Sorry,</h1><p>This content is not available</p></body>",
    }),
  });
  assert.equal(visibleVideo(db, row.id), undefined);
  assert.equal(feedPage(db, cfg, { limit: 10 }).page.length, 0);
  db.close();
});

test("public discovery rotates across all topics, records failures and never publishes unchecked discoveries", async () => {
  const { discoverSnapchatPublic, snapchatTopics } =
    await import("../src/snapchat-discovery.js");
  const db = openStore(":memory:"),
    seen = [];
  let now = Date.now();
  const source = async (url) => {
    seen.push(url.split("/").pop());
    if (seen.length === 1) throw Error("temporary");
    return { url, body: html(item) };
  };
  for (let i = 0; i < 4; i++) {
    const result = await discoverSnapchatPublic(
      db,
      { ...cfg, aiFiltering: true },
      source,
      { now },
    );
    assert.equal(result.topics.length, 6);
    if (i === 0) assert.equal(result.failed, 1);
    if (i > 0) assert.equal(result.queued, 0);
    now += 21600001;
  }
  assert.deepEqual(seen, snapchatTopics);
  assert.equal(db.prepare("SELECT count(*) n FROM videos").get().n, 0);
  assert.equal(db.prepare("SELECT count(*) n FROM import_queue").get().n, 1);
  const saved = JSON.parse(
    db
      .prepare(
        "SELECT value FROM worker_state WHERE key='snapchat-public-last'",
      )
      .get().value,
  );
  assert.equal(saved.pages, 6);
  assert.equal(saved.queued, 0);
  db.close();
});

test("creator refresh follows the newest six known public Spotlights rather than repeating the oldest seeds", async () => {
  const seeds = Array.from(
      { length: 10 },
      (_, i) => `https://www.snapchat.com/spotlight/${id}${i}`,
    ),
    requested = [];
  await fetchSnapchat(
    {
      handle: "@quranstudy",
      url: "https://www.snapchat.com/@quranstudy",
      id: "creator",
      name: "Quran Study",
      source_config: JSON.stringify({ seeds }),
    },
    cfg,
    {
      fetchPage: async (url) => {
        requested.push(url);
        return { url, body: html(item) };
      },
    },
  );
  assert.deepEqual(requested, [
    "https://www.snapchat.com/@quranstudy",
    ...seeds.slice(-6).reverse(),
  ]);
});

test("Snapchat share links stop at a recognized public destination", async () => {
  const destination = new URL("https://www.snapchat.com/@quranstudy/spotlight");
  const resolved = await resolveProfile("https://www.snapchat.com/t/sample", cfg, undefined, {
    fetchPage: async (_url, options) => {
      assert.equal(options.resolveRedirect(destination), true);
      assert.equal(options.resolveRedirect(new URL("https://example.org/@quranstudy")), false);
      return { url: destination.href };
    },
  });
  assert.equal(resolved.key, "snapchat:quranstudy");
});
