import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import {
  publicAddress,
  publicUrl,
  checkPublicHost,
  fetchPublicPage,
} from "../src/public-web.js";
import {
  parseWebsitePage,
  resolveWebsite,
  fetchWebsite,
} from "../src/website-source.js";
import {
  openStore,
  addCreator,
  publicVideo,
  queueVideo,
} from "../src/store.js";
import { availability } from "../src/platforms.js";
import { syncCreator } from "../src/sync.js";
import { filterPending } from "../src/content-filter.js";
import { embedHtml } from "../src/embed.js";
const origin = "https://islamic.example.org";
const page = (path, body, type = "text/html") => ({
  url: origin + path,
  body,
  type,
});
const first = page(
  "/reminder",
  `<title>Islamic learning</title><link rel="alternate" type="application/rss+xml" href="/teacher/feed"><script type="application/ld+json">${JSON.stringify({ "@type": "VideoObject", name: "Quran reflection", description: "Learning about Quran", author: { name: "Teacher", url: origin + "/teacher" }, contentUrl: "https://media.example.org/quran.mp4" })}</script>`,
);
const feed = page(
  "/teacher/feed",
  `<rss><channel><title>Teacher</title><link>${origin}/teacher</link><item><title>Prayer reminder</title><description>Islamic prayer</description><link>${origin}/prayer</link><enclosure url="https://media.example.org/prayer.mp4" type="video/mp4"/></item><item><title>Unrelated sport</title><link>${origin}/sport</link><enclosure url="https://media.example.org/sport.webm" type="video/webm"/></item></channel></rss>`,
  "application/rss+xml",
);
const fixtures = new Map([
  [first.url, first],
  [feed.url, feed],
  [origin + "/teacher", page("/teacher", "<title>Teacher</title>")],
]);
function crawlerDb(c, t) {
  const db = openStore(":memory:");
  const result = addCreator(
    db,
    {
      platform: "website",
      key: "website:" + c.url,
      handle: new URL(c.url).hostname,
      canonicalUrl: c.url,
      name: c.name,
      sourceConfig: JSON.parse(c.source_config || "{}"),
    },
    { state: "ready", message: "Ready" },
  );
  c.id = result.creator.id;
  t.after(() => db.close());
  return db;
}
const cfg = {
  demo: false,
  aiFiltering: true,
  syncSeconds: 900,
  publicBase: "https://islamyfit.com",
  env: { ENABLE_WEBSITES: "true", AI_MODEL: "test" },
};
test("arbitrary input blocks local, reserved, mixed public/private DNS and credentialed URLs", async () => {
  for (const url of [
    "https://127.0.0.1/",
    "https://[::1]/",
    "https://2130706433/",
    "https://user:pass@example.org/",
    "http://example.org/",
    "https://foo.local/",
    "https://example.org:444/",
  ])
    assert.throws(() => publicUrl(url));
  for (const ip of [
    "127.0.0.1",
    "10.0.0.1",
    "169.254.169.254",
    "192.168.0.1",
    "100.64.0.1",
    "::1",
    "fc00::1",
    "fe80::1",
    "::ffff:127.0.0.1",
  ])
    assert.equal(publicAddress(ip), false, ip);
  assert.equal(publicAddress("8.8.8.8"), true);
  await assert.rejects(
    checkPublicHost(origin, async () => [
      { address: "8.8.8.8", family: 4 },
      { address: "10.0.0.1", family: 4 },
    ]),
    /public internet/,
  );
});
function transportWith(response, inspect = () => {}) {
  return (url, opts, callback) => {
    inspect(url, opts);
    const req = new EventEmitter();
    req.end = () => {
      const res = Readable.from([Buffer.from(response.body || "")]);
      res.statusCode = response.status || 200;
      res.headers = response.headers || { "content-type": "text/html" };
      queueMicrotask(() => callback(res));
    };
    return req;
  };
}
test("public fetch pins DNS, revalidates redirects, rejects downloads and caps metadata bytes", async () => {
  const resolve = async () => [{ address: "8.8.8.8", family: 4 }];
  let pinned;
  const transport = transportWith({ body: "ok" }, (_url, opts) =>
    opts.lookup("ignored", { all: true }, (_e, records) => (pinned = records)),
  );
  assert.equal(
    (await fetchPublicPage(origin, { resolve, transport })).body,
    "ok",
  );
  assert.equal(pinned[0].address, "8.8.8.8");
  await assert.rejects(
    fetchPublicPage(origin, {
      resolve,
      transport: transportWith({
        status: 302,
        headers: { location: "https://127.0.0.1/secret" },
      }),
    }),
    /public HTTPS/,
  );
  await assert.rejects(
    fetchPublicPage(origin, {
      resolve,
      transport: transportWith({ body: "12345" }),
      maxBytes: 2,
    }),
    /size/,
  );
  await assert.rejects(
    fetchPublicPage(origin, {
      resolve,
      transport: transportWith({
        headers: { "content-type": "application/octet-stream" },
      }),
    }),
    /webpage or feed/,
  );
});
test("website resolves creator, follows feed, screens before import, preserves player data and community removals", async () => {
  const fetchPage = async (url) => {
    assert.ok(fixtures.has(url), url);
    return fixtures.get(url);
  };
  const profile = await resolveWebsite(first.url, { fetchPage });
  assert.equal(profile.canonicalUrl, origin + "/teacher");
  assert.equal(profile.name, "Teacher");
  const db = openStore(":memory:");
  const { creator } = addCreator(db, profile, availability("website", cfg));
  const sync = await syncCreator(db, cfg, creator.id, (c, _cfg, opts) =>
    fetchWebsite(c, cfg, { ...opts, fetchPage, validateHost: async () => {} }),
  );
  assert.equal(sync.error, undefined);
  assert.equal(db.prepare("SELECT count(*) n FROM videos").get().n, 0);
  assert.equal(db.prepare("SELECT count(*) n FROM import_queue").get().n, 3);
  const model = async (_url, opts) => ({
    ok: true,
    json: async () => ({
      message: {
        content: JSON.stringify({
          decision: JSON.parse(opts.body).messages[1].content.includes("sport")
            ? "reject"
            : "allow",
        }),
      },
    }),
  });
  await filterPending(db, cfg, model);
  assert.equal(db.prepare("SELECT count(*) n FROM videos").get().n, 2);
  const stored = db.prepare("SELECT * FROM videos LIMIT 1").get();
  assert.ok(JSON.parse(stored.playback_json).url.endsWith(".mp4"));
  assert.equal(publicVideo(db, stored).creator, "Teacher");
  assert.match(embedHtml(stored, cfg), /<video id="web-video"/);
  db.prepare(
    "INSERT INTO sessions(id,token_hash,created_at) VALUES(?,?,?)",
  ).run("guest", "hash", Date.now());
  db.prepare(
    "INSERT INTO removals(source_key,session_id,created_at,reason) VALUES(?,?,?,?)",
  ).run(stored.source_key, "guest", Date.now(), "non-islamic");
  assert.equal(
    queueVideo(
      db,
      {
        ...JSON.parse(
          db.prepare("SELECT payload FROM import_queue LIMIT 1").get()
            ?.payload || "{}",
        ),
        platform: "website",
        remoteId: stored.remote_id,
      },
      cfg,
    ),
    false,
  );
  db.close();
});
test("pagination continues collection history, refreshes newest, and refuses cross-origin traversal", async (t) => {
  const collection = page(
    "/list",
    '<title>Teacher</title><link rel="next" href="/list/2">' +
      Array.from(
        { length: 8 },
        (_, i) =>
          `<script type="application/ld+json">${JSON.stringify({ "@type": "ListItem", url: origin + "/v/" + i })}</script>`,
      ).join(""),
  );
  const fetchPage = async (url) =>
    url === collection.url
      ? collection
      : page(
          new URL(url).pathname,
          '<title>Quran</title><video src="https://media.example.org/' +
            new URL(url).pathname.split("/").at(-1) +
            '.mp4"></video>',
        );
  const c = {
    id: "one",
    url: collection.url,
    name: "Teacher",
    source_config: "{}",
  };
  const db = crawlerDb(c, t);
  const p1 = await fetchWebsite(c, cfg, {
    db,
    fetchPage,
    validateHost: async () => {},
  });
  assert.ok(p1.nextCursor);
  const p2 = await fetchWebsite(c, cfg, {
    db,
    cursor: p1.nextCursor,
    fetchPage,
    validateHost: async () => {},
  });
  assert.ok(p2.videos.length);
  assert.equal(p2.nextCursor, null);
  await assert.rejects(
    fetchWebsite(c, cfg, { cursor: "bad", fetchPage, db }),
    /cursor/,
  );
  await assert.rejects(
    fetchWebsite(c, cfg, {
      db,
      fetchPage: async () => ({
        ...collection,
        url: "https://elsewhere.example.org",
      }),
    }),
    /different host/,
  );
});
test("ignores untrusted scripts, rejects XML entities, and supports safe oEmbed discovery", async () => {
  const data = parseWebsitePage(
    page(
      "/attack",
      '<script>alert(1)</script><iframe src="https://evil.example.org/phish"></iframe><video src="http://127.0.0.1/a.mp4"></video>',
    ),
  );
  assert.equal(data.videos.length, 0);
  assert.equal(data.creatorUrl, null);
  assert.throws(
    () =>
      parseWebsitePage(
        page(
          "/feed",
          '<!DOCTYPE rss [<!ENTITY x SYSTEM "file:///etc/passwd">]><rss/>',
          "application/rss+xml",
        ),
      ),
    /XML/,
  );
  const result = parseWebsitePage(
    page(
      "/oembed",
      JSON.stringify({
        type: "video",
        title: "Quran",
        author_url: origin + "/teacher",
        author_name: "Teacher",
        html: '<iframe src="https://www.youtube.com/embed/abcdefghijk"></iframe><script>bad()</script>',
      }),
      "application/json",
    ),
  );
  assert.equal(result.videos[0].playback.kind, "youtube");
  assert.equal(result.creatorUrl, origin + "/teacher");
});

test("direct public video links read headers only and retain the original media URL", async () => {
  const url = "https://media.example.org/quran-reflection.mp4";
  const response = await fetchPublicPage(url, {
    resolve: async () => [{ address: "8.8.8.8", family: 4 }],
    transport: transportWith({
      headers: { "content-type": "video/mp4", "content-length": "9999999999" },
      body: "never-consume-media-bytes",
    }),
  });
  assert.equal(response.body, "");
  assert.equal(response.type, "video/mp4");
  const parsed = parseWebsitePage(response);
  assert.equal(parsed.videos[0].playback.url, url);
  assert.equal(parsed.videos[0].title, "quran reflection");
});

test("a broken secondary page or unsafe media candidate cannot discard valid videos; navigation breadcrumbs are not crawled", async (t) => {
  const root = page(
    "/collection",
    `<video src="https://media.example.org/prayer.mp4"></video><script type="application/ld+json">${JSON.stringify({ "@type": "ItemList", itemListElement: [{ "@type": "ListItem", url: origin + "/missing" }] })}</script><script type="application/ld+json">${JSON.stringify({ "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", item: origin + "/unrelated-home" }] })}</script>`,
  );
  const seen = [];
  const c = {
    id: "one",
    name: "Islamic Publisher",
    url: root.url,
    source_config: "{}",
  };
  const db = crawlerDb(c, t);
  const result = await fetchWebsite(c, cfg, {
    db,
    fetchPage: async (url) => {
      seen.push(url);
      if (url !== root.url) throw Error("missing");
      return root;
    },
    validateHost: async () => {},
  });
  assert.equal(result.videos.length, 1);
  assert.equal(result.name, "Islamic Publisher");
  assert.ok(!seen.includes(origin + "/unrelated-home"));
  const bad = await fetchWebsite(c, cfg, {
    db,
    fetchPage: async () => root,
    validateHost: async () => {
      throw Error("private DNS");
    },
  });
  assert.equal(bad.videos.length, 0);
});

test("persistent website history continues beyond 500 pages without a permanent catalog cutoff", async (t) => {
  const c = {
    url: origin + "/archive/1",
    name: "Islamic archive",
    source_config: "{}",
  };
  const db = crawlerDb(c, t);
  const fetchPage = async (url) => {
    const n = Number(new URL(url).pathname.split("/").at(-1));
    return {
      url,
      type: "text/html",
      body: `<video src="https://media.example.org/quran-${n}.mp4"></video>${n < 601 ? `<link rel="next" href="/archive/${n + 1}">` : ""}`,
    };
  };
  let cursor = null,
    total = 0;
  for (let batches = 0; batches < 105; batches++) {
    const result = await fetchWebsite(c, cfg, {
      db,
      cursor,
      fetchPage,
      validateHost: async () => {},
    });
    total += result.videos.length;
    cursor = result.nextCursor;
    if (!cursor) break;
  }
  assert.equal(cursor, null);
  assert.equal(total, 601);
  assert.equal(db.prepare("SELECT count(*) n FROM website_pages").get().n, 601);
});

test("a failed import commit does not permanently skip discovered website pages", async () => {
  const db = openStore(":memory:");
  const profile = await resolveWebsite(first.url, {
    fetchPage: async (url) => fixtures.get(url),
  });
  const { creator } = addCreator(db, profile, availability("website", cfg));
  const source = async (c, _cfg, opts) =>
    fetchWebsite(c, cfg, {
      ...opts,
      fetchPage: async (url) => fixtures.get(url),
      validateHost: async () => {},
    });
  const failed = await syncCreator(
    db,
    cfg,
    creator.id,
    async (c, conf, opts) => {
      const page = await source(c, conf, opts);
      return { ...page, videos: [...page.videos, { platform: "wrong" }] };
    },
  );
  assert.equal(failed.error, true);
  assert.equal(db.prepare("SELECT count(*) n FROM import_queue").get().n, 0);
  const replay = await syncCreator(db, cfg, creator.id, source);
  assert.equal(replay.error, undefined);
  assert.equal(db.prepare("SELECT count(*) n FROM import_queue").get().n, 3);
  assert.equal(
    db.prepare("SELECT count(*) n FROM website_pages WHERE checked_at=-1").get()
      .n,
    0,
  );
  db.close();
});

test("published platform embeds stay in their official players rather than using extracted CDN media", () => {
  const p = page(
    "/one",
    '<video src="https://rr1.googlevideo.com/video.mp4"></video><iframe src="https://www.youtube.com/embed/abcdefghijk"></iframe>',
  );
  const result = parseWebsitePage(p);
  assert.equal(result.videos.length, 1);
  assert.equal(result.videos[0].playback.kind, "youtube");
});

test("the same original video is deduplicated across pages and community removal blocks every import route", async () => {
  const db = openStore(":memory:");
  const { saveVideo } = await import("../src/store.js");
  const common = {
    platform: "website",
    title: "Quran",
    playback: {
      kind: "youtube",
      id: "abcdefghijk",
      url: "https://www.youtube.com/watch?v=abcdefghijk",
    },
  };
  saveVideo(db, { ...common, remoteId: "page-a", url: origin + "/a" });
  saveVideo(db, { ...common, remoteId: "page-b", url: origin + "/b" });
  assert.equal(db.prepare("SELECT count(*) n FROM videos").get().n, 1);
  assert.equal(
    db.prepare("SELECT source_key FROM videos").get().source_key,
    "youtube:abcdefghijk",
  );
  db.prepare(
    "INSERT INTO sessions(id,token_hash,created_at) VALUES(?,?,?)",
  ).run("g", "h", Date.now());
  db.prepare(
    "INSERT INTO removals(source_key,session_id,created_at,reason) VALUES(?,?,?,?)",
  ).run("youtube:abcdefghijk", "g", Date.now(), "non-islamic");
  assert.equal(
    saveVideo(db, {
      platform: "youtube",
      remoteId: "abcdefghijk",
      title: "Quran",
      url: "https://youtube.com/watch?v=abcdefghijk",
    }),
    false,
  );
  assert.equal(
    saveVideo(db, { ...common, remoteId: "page-c", url: origin + "/c" }),
    false,
  );
  db.close();
});
