import { test, expect } from "@playwright/test";

test("a completed playback start survives reopening the feed", async ({ page }) => {
  const watchKey = "a".repeat(64);
  const shared = {
    id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
    title: "Community reel",
    creator: "Community creator",
    handle: "@community",
    platform: "youtube",
    embedPath: "/embed/watch-history-fixture",
    watchKey,
    reactions: {},
  };
  const automated = { ...shared, id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
    title: "Automatically discovered reel", watchKey: "b".repeat(64) };
  await page.route("http://localhost:4199/api/feed?*", async (route) => {
    const method = route.request().method();
    const headers = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    };
    if (method === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    const watched = method === "POST" ? route.request().postDataJSON().watched : [];
    await route.fulfill({ headers, json: {
      items: [watched.includes(watchKey) ? automated : shared], nextCursor: null,
      sharedPass: !watched.includes(watchKey),
    } });
  });
  await page.route("http://localhost:4199/embed/watch-history-fixture*", (route) => route.fulfill({
    contentType: "text/html",
    body: `<script>setTimeout(() => parent.postMessage({type:"noor:playback-state",playing:true},"http://localhost:8082"),500)</script>`,
  }));
  await page.goto("/");
  await expect(page.getByText(shared.title)).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("islamyfit-watched-videos"))).toContain(watchKey);
  await page.reload();
  await expect(page.getByText(automated.title)).toBeVisible();
  await expect(page.getByText(shared.title)).toHaveCount(0);
});
