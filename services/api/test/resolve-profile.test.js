import test from "node:test";
import assert from "node:assert/strict";
import { resolveProfile } from "../src/resolve-profile.js";
const cfg = { env: { YOUTUBE_API_KEY: "private-test-key" } };
test("YouTube video links resolve actual channel ownership through a fixed API with a private header", async () => {
  for (const url of [
    "https://youtu.be/abcdefghijk?si=tracking",
    "https://www.youtube.com/watch?v=abcdefghijk",
    "https://youtube.com/shorts/abcdefghijk",
    "https://youtube.com/live/abcdefghijk",
  ]) {
    const p = await resolveProfile(url, cfg, async (endpoint, opts) => {
      assert.equal(new URL(endpoint).hostname, "www.googleapis.com");
      assert.equal(new URL(endpoint).searchParams.get("id"), "abcdefghijk");
      assert.equal(opts.headers["X-Goog-Api-Key"], "private-test-key");
      assert.ok(!endpoint.includes("private-test-key"));
      return {
        items: [{ snippet: { channelId: "UCabcdefghijklmnopqrstuv" } }],
      };
    });
    assert.equal(p.handle, "channel/UCabcdefghijklmnopqrstuv");
  }
});
test("link resolution rejects unavailable content, malformed links and unsafe destinations without fetching them", async () => {
  for (const url of [
    "https://youtu.be/bad",
    "https://youtube.com.evil.test/watch?v=abcdefghijk",
    "http://youtube.com/watch?v=abcdefghijk",
    "https://user:pass@youtube.com/watch?v=abcdefghijk",
    "https://127.0.0.1/watch?v=abcdefghijk",
  ]) {
    await assert.rejects(
      resolveProfile(url, cfg, () => {
        throw Error("Must not fetch");
      }),
    );
  }
  await assert.rejects(
    resolveProfile("https://youtu.be/abcdefghijk", cfg, async () => ({
      items: [],
    })),
    /unavailable/,
  );
  await assert.rejects(
    resolveProfile("https://youtu.be/abcdefghijk", { env: {} }),
    /configured/,
  );
});
test("profiles and canonical TikTok video links resolve without downloading user URLs", async () => {
  const noFetch = () => {
    throw Error("Must not fetch");
  };
  assert.equal(
    (await resolveProfile("https://youtube.com/@example", cfg, noFetch)).handle,
    "@example",
  );
  assert.equal(
    (
      await resolveProfile(
        "https://www.tiktok.com/@example/video/1234567",
        cfg,
        noFetch,
      )
    ).handle,
    "@example",
  );
  await assert.rejects(
    resolveProfile("https://instagram.com/reel/example/", cfg, noFetch),
    /profile link/,
  );
});

test("a website share link redirecting to YouTube uses the official ownership API", async () => {
  const profile = await resolveProfile(
    "https://publisher.example.org/shared",
    { env: { ...cfg.env, ENABLE_WEBSITES: "true" } },
    async (url) => {
      assert.equal(new URL(url).hostname, "www.googleapis.com");
      return {
        items: [{ snippet: { channelId: "UCabcdefghijklmnopqrstuv" } }],
      };
    },
    {
      fetchPage: async () => ({
        url: "https://www.youtube.com/watch?v=abcdefghijk",
        type: "text/html",
        body: "",
      }),
    },
  );
  assert.equal(profile.platform, "youtube");
  assert.equal(profile.handle, "channel/UCabcdefghijklmnopqrstuv");
});
test("public share redirects and structured author profiles resolve without accepting untrusted foreign authors", async () => {
  const enabled = { env: { ENABLE_PUBLIC_LINK_RESOLUTION: "true" } };
  const redirected = await resolveProfile(
    "https://vm.tiktok.com/abc",
    enabled,
    undefined,
    {
      fetchPage: async () => ({
        url: "https://www.tiktok.com/@islamic/video/1234567",
        body: "",
      }),
    },
  );
  assert.equal(redirected.handle, "@islamic");
  assert.deepEqual(redirected.sharedVideoKeys, ["tiktok:1234567"]);
  const p = await resolveProfile(
    "https://instagram.com/reel/clip/",
    enabled,
    undefined,
    {
      fetchPage: async () => ({
        url: "https://instagram.com/reel/clip/",
        body: '<script type="application/ld+json">{"@type":"VideoObject","author":{"url":"https://instagram.com/ilmfeed/"}}</script>',
      }),
    },
  );
  assert.equal(p.handle, "ilmfeed");
  await assert.rejects(
    resolveProfile("https://instagram.com/reel/clip/", enabled, undefined, {
      fetchPage: async () => ({
        url: "https://instagram.com/reel/clip/",
        body: '<a rel="author" href="https://evil.org/person">Author</a>',
      }),
    }),
    /profile link/,
  );
});
