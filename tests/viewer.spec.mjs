import { test, expect } from "@playwright/test";
test("viewer browses, reacts, adds creator, checks status and removes globally", async ({
  page,
  browser,
}) => {
  await page.route("**/api/feed?**", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    data.items.sort((a, b) => a.id.localeCompare(b.id));
    await route.fulfill({ response, json: data });
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await page.goto("/");
  await expect(page.getByText("DEMO MODE", { exact: true })).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(1);
  const first = await page.locator("iframe").getAttribute("src");
  await page
    .getByRole("button", { name: "Love video", exact: true })
    .first()
    .click();
  await expect(
    page.getByRole("button", { name: "Love video", exact: true }).first(),
  ).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  for (
    let i = 0;
    i < 3 && (await page.locator("iframe").getAttribute("src")) !== first;
    i++
  ) {
    await page.keyboard.press("ArrowDown");
  }
  await expect(
    page.getByRole("button", { name: "Love video", exact: true }).first(),
  ).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("ArrowDown");
  await expect(page.locator("iframe")).toHaveCount(1);
  await expect(page.locator("iframe")).not.toHaveAttribute("src", first);
  await page.getByRole("tab", { name: "Creators", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Creator profile link" })
    .fill("https://youtube.com/@communitytest");
  await page
    .getByRole("button", { name: "Add to the community", exact: true })
    .click();
  await expect(
    page.getByText("Waiting for platform credentials and permissions.", { exact: false }),
  ).toBeVisible();
  await page.getByRole("button", {name:"Got it",exact:true}).click();
  await expect(
    page.getByText("How to share a profile", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Our shared creator directory")).toHaveCount(0);
  await page
    .getByRole("textbox", { name: "Creator profile link" })
    .fill("https://www.youtube.com/@communitytest?tracking=1");
  await page
    .getByRole("button", { name: "Add to the community", exact: true })
    .click();
  await expect(
    page.getByText(
      "Waiting for platform credentials and permissions.",
      {
        exact: true,
      },
    ),
  ).toBeVisible();
  await page.getByRole("button", {name:"Got it",exact:true}).click();
  await page.getByRole("tab", { name: "Support", exact: true }).click();
  await expect(
    page.getByText("Contributions aren’t enabled yet.", { exact: false }),
  ).toBeVisible();
  await page.getByRole("tab", { name: "Discover", exact: true }).click();
  await page
    .getByRole("button", { name: "Report non-Islamic content", exact: true })
    .first()
    .click();
  await expect(
    page.getByText("Not Islamic content?", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(
    page.getByText("Not Islamic content?", { exact: true }),
  ).not.toBeVisible();
  const removed = await page.locator("iframe").getAttribute("src");
  const other = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const viewer = await other.newPage();
  await viewer.route("**/api/feed?**", async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    data.items.sort(
      (a, b) => Number(removed.endsWith(b.id)) - Number(removed.endsWith(a.id)),
    );
    await route.fulfill({ response, json: data });
  });
  await viewer.goto("/");
  await expect(viewer.locator("iframe")).toHaveAttribute("src", removed);
  await page
    .getByRole("button", { name: "Report non-Islamic content", exact: true })
    .first()
    .click();
  await page
    .getByRole("button", { name: "Confirm removal for everyone", exact: true })
    .click();
  await expect(
    page.getByText("Removed from everyone’s feed.", { exact: false }),
  ).toBeVisible();
  await expect(page.getByText("Removed from everyone’s feed.", { exact: false })).not.toBeVisible({ timeout: 6000 });
  await viewer.bringToFront();
  await expect(viewer.locator("iframe")).not.toHaveAttribute("src", removed, {
    timeout: 20000,
  });
  await expect(viewer.locator("iframe")).toHaveCount(1);
  await viewer.getByRole("tab", { name: "Creators", exact: true }).click();
  await expect(viewer.getByText("@communitytest", { exact: true })).toHaveCount(
    0,
  );
  await expect(
    viewer.getByText("How to share a profile", { exact: true }),
  ).toBeVisible();
  await other.close();
  expect(errors).toEqual([]);
});
test("invalid profile and network failures are clearly explained", async ({
  page,
}) => {
  await page.goto("/creators");
  await page
    .getByRole("textbox", { name: "Creator profile link" })
    .fill("https://example.com/not-a-source");
  await page
    .getByRole("button", { name: "Add to the community", exact: true })
    .click();
  await expect(
    page.getByText("This website is not a supported profile source yet.", {
      exact: true,
    }),
  ).toBeVisible();
  await page.getByRole("button",{name:"Got it",exact:true}).click();
  await page.route("**/api/feed*", (route) => route.abort());
  await page.getByRole("tab", { name: "Discover", exact: true }).click();
  await expect(
    page.getByText("Unable to connect.", { exact: false }).first(),
  ).toBeVisible();
});
test("desktop layout and mobile viewport have no horizontal overflow", async ({
  page,
}) => {
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await expect(page.getByTestId("reels-stage")).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
});

test("configured voluntary support opens the chosen destination without gating viewing", async ({
  page,
  context,
}) => {
  await context.route("https://support.example.com/noor", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/html",
      body: "<h1>Support provider fixture</h1>",
    }),
  );
  await page.route("**/api/config", async (route) => {
    const response = await route.fetch();
    const config = await response.json();
    await route.fulfill({
      response,
      json: {
        ...config,
        donationEnabled: true,
        donationUrl: "https://support.example.com/noor",
      },
    });
  });
  await page.goto("/support");
  const popup = context.waitForEvent("page");
  await page
    .getByRole("button", { name: "Support Islamyfit", exact: true })
    .click();
  const provider = await popup;
  await provider.waitForLoadState();
  await expect(provider).toHaveURL("https://support.example.com/noor");
  await expect(
    provider.getByRole("heading", { name: "Support provider fixture" }),
  ).toBeVisible();
  await provider.close();
  await page.getByRole("tab", { name: "Discover", exact: true }).click();
  await expect(page.locator("iframe")).toHaveCount(1);
});

test("reel fills the mobile viewing area and wheel/keyboard navigate clips without overlapping playback", async ({
  page,
}) => {
  await page.goto("/");
  const stage = page.getByTestId("reels-stage");
  await expect(page.frameLocator("iframe").locator("canvas")).toHaveAttribute(
    "data-ready",
    "true",
  );
  const bounds = await stage.boundingBox();
  const player = await page.locator("iframe").boundingBox();
  expect(bounds.x).toBe(0);
  expect(bounds.y).toBe(0);
  expect(bounds.width).toBe(390);
  expect(bounds.height).toBeGreaterThan(740);
  expect(player).toEqual(bounds);
  await expect(page.getByText("For your heart & mind.")).toHaveCount(0);
  const preview = page.frameLocator("iframe").locator("canvas");
  await preview.click({ position: { x: 150, y: 250 } });
  await expect(preview).toHaveAttribute("data-paused", "true");
  await preview.click({ position: { x: 150, y: 250 } });
  await expect(preview).toHaveAttribute("data-paused", "false");
  const first = await page.locator("iframe").getAttribute("src");
  await page.mouse.move(180, 300);
  await page.mouse.wheel(0, 500);
  await expect(page.locator("iframe")).not.toHaveAttribute("src", first);
  await expect(page.locator("iframe")).toHaveCount(1);
  await page.keyboard.press("ArrowUp");
  await expect(page.locator("iframe")).toHaveAttribute("src", first);
  await expect(page.locator("iframe")).toHaveCount(1);
});

test("touch swipe on the viewing surface advances to the next reel", async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  await page.goto("/");
  await expect(page.frameLocator("iframe").locator("canvas")).toHaveAttribute(
    "data-ready",
    "true",
  );
  const first = await page.locator("iframe").getAttribute("src");
  const cdp = await context.newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: 180, y: 620 }],
  });
  for (const y of [560, 490, 420, 350, 280])
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: 180, y }],
    });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await expect(page.locator("iframe")).not.toHaveAttribute("src", first);
  await expect(page.locator("iframe")).toHaveCount(1);
  await context.close();
});

test("guest deletion requires confirmation, clears device identity and invalidates the old token", async ({
  page,
  request,
}) => {
  await page.goto("/");
  await page
    .getByRole("button", { name: "Love video", exact: true })
    .first()
    .click();
  await expect(
    page.getByRole("button", { name: "Love video", exact: true }).first(),
  ).toHaveAttribute("aria-pressed", "true");
  const oldToken = await page.evaluate(() =>
    localStorage.getItem("noor-session"),
  );
  expect(oldToken).toBeTruthy();
  await page.getByRole("tab", { name: "About", exact: true }).click();
  await page.getByRole("button",{name:"Privacy & guest data",exact:true}).click();
  await page
    .getByRole("button", { name: "Delete my guest data", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Cancel deletion", exact: true })
    .click();
  expect(await page.evaluate(() => localStorage.getItem("noor-session"))).toBe(
    oldToken,
  );
  await page
    .getByRole("button", { name: "Delete my guest data", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Confirm deletion", exact: true })
    .click();
  await expect(
    page.getByText("Your guest data was deleted.", { exact: false }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => localStorage.getItem("noor-session")),
  ).toBeNull();
  const stale = await request.delete("http://localhost:4199/api/session", {
    headers: { Authorization: `Bearer ${oldToken}` },
  });
  expect(stale.status()).toBe(401);
  await page.getByRole("tab", { name: "Discover", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Love video", exact: true }).first(),
  ).toHaveAttribute("aria-pressed", "false");
});

test("YouTube channel IDs stay internal and unavailable clips advance without returning on refresh", async ({
  page,
}) => {
  const items = [
    {
      id: "clip-a",
      platform: "youtube",
      title: "What is Hajj?",
      creator: "The Warner",
      handle: "channel/UCH0HFsKXSk26zM-ixwA45zg",
      embedPath: "/embed/clip-a",
    },
    {
      id: "clip-b",
      platform: "youtube",
      title: "A moment of reflection",
      creator: "Yaqeen Institute",
      handle: "@yaqeeninstitute",
      embedPath: "/embed/clip-b",
    },
  ].map((v) => ({
    ...v,
    demo: false,
    description: "",
    url: "https://youtube.com",
    thumbnail: null,
    publishedAt: Date.now(),
    reactions: {},
    myReaction: null,
  }));
  await page.route("**/api/feed?*", (route) =>
    route.fulfill({ json: { items, nextCursor: null } }),
  );
  await page.route("**/embed/clip-*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<button onclick='parent.postMessage({type:"noor:playback-error",code:100},"http://localhost:8082")'>Unavailable clip</button>`,
    }),
  );
  await page.goto("/");
  await expect(page.getByText("The Warner", { exact: true })).toBeVisible();
  await expect(
    page.getByText("@channel/UCH0HFsKXSk26zM-ixwA45zg", { exact: true }),
  ).toHaveCount(0);
  await page
    .frameLocator('iframe:not([aria-hidden="true"])')
    .getByRole("button", { name: "Unavailable clip" })
    .click();
  await expect(page.locator('iframe:not([aria-hidden="true"])')).toHaveAttribute("src", /clip-b(?:\?autoplay=0)?$/);
  await expect(
    page.getByText("@yaqeeninstitute", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Refresh feed", exact: true }).click();
  await expect(page.locator('iframe:not([aria-hidden="true"])')).toHaveAttribute("src", /clip-b(?:\?autoplay=0)?$/);
});
test("viewing preferences persist, filter live/language and autoplay advances only when enabled", async ({
  page,
}) => {
  const first = {
    id: "prefs-one",
    platform: "youtube",
    title: "First reminder",
    description: "",
    url: "https://youtube.com",
    thumbnail: null,
    demo: false,
    creator: "Teacher",
    handle: "@teacher",
    publishedAt: 1,
    reactions: { like: 4, love: 2, inspired: 0 },
    myReaction: null,
    embedPath: "/embed/prefs-one",
    audioLanguage: "en",
    isLive: false,
  };
  const second = {
    ...first,
    id: "prefs-two",
    title: "Second reminder",
    embedPath: "/embed/prefs-two",
  };
  await page.route("**/api/feed?*", (route) => {
    const url = new URL(route.request().url());
    return route.fulfill({
      json: {
        items:
          url.searchParams.get("live") === "true"
            ? [{ ...first, isLive: true }]
            : [first, second],
        nextCursor: null,
      },
    });
  });
  await page.route("**/embed/prefs-*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<button onclick='parent.postMessage({type:"noor:ended"},"http://localhost:8082")'>End video</button>`,
    }),
  );
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Like video", exact: true }).first(),
  ).toContainText("4");
  await page
    .frameLocator('iframe:not([aria-hidden="true"])')
    .getByRole("button", { name: "End video" })
    .click();
  await expect(page.locator('iframe:not([aria-hidden="true"])')).toHaveAttribute("src", /prefs-one(?:\?autoplay=0)?$/);
  await page
    .getByRole("button", { name: "Viewing settings", exact: true })
    .click();
  await page.getByRole("switch", { name: "Autoplay next video" }).click();
  await page
    .getByRole("button", { name: "Choose language", exact: true })
    .click();
  await page.getByRole("radio", { name: "English", exact: false }).click();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page
    .frameLocator('iframe:not([aria-hidden="true"])')
    .getByRole("button", { name: "End video" })
    .click();
  await expect(page.locator('iframe:not([aria-hidden="true"])')).toHaveAttribute("src", /prefs-two(?:\?autoplay=0)?$/);
  await page.reload();
  await page
    .getByRole("button", { name: "Viewing settings", exact: true })
    .click();
  await expect(
    page.getByRole("switch", { name: "Autoplay next video" }),
  ).toBeChecked();
  await page
    .getByRole("button", { name: "Choose language", exact: true })
    .click();
  await expect(
    page.getByRole("radio", { name: "English", exact: false }),
  ).toBeChecked();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  const request = page.waitForRequest(
    (r) =>
      r.url().includes("/api/feed?") &&
      r.url().includes("live=true") &&
      r.url().includes("language=en"),
  );
  await page.getByRole("button", { name: "Live videos", exact: true }).click();
  await request;
  await expect(page.getByText("● LIVE", { exact: true }).first()).toBeVisible();
});

test("a public website link can be submitted through the same creator form", async ({
  page,
}) => {
  let submitted;
  await page.route("**/api/creators", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    submitted = route.request().postDataJSON();
    return route.fulfill({
      status: 201,
      json: {
        created: true,
        creator: {
          id: "web",
          name: "Islamic Publisher",
          platform: "website",
          state: "ready",
          message: "Screening pending.",
        },
      },
    });
  });
  await page.goto("/creators");
  await expect(
    page.getByText("Add a video or creator", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("textbox", { name: "Creator profile link" })
    .fill("https://publisher.example.org/video/quran");
  await page
    .getByRole("button", { name: "Add to the community", exact: true })
    .click();
  await expect(
    page.getByText("Creator saved. Playable public videos appear as they are imported.", { exact: false }),
  ).toBeVisible();
  expect(submitted.url).toBe("https://publisher.example.org/video/quran");
});

test("Worldwide is default and multiple country choices persist independently of language", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("button", { name: "Viewing settings", exact: true })
    .click();
  await expect(
    page.getByRole("checkbox", { name: "Worldwide", exact: true }),
  ).toBeChecked();
  const search = page.getByRole("textbox", { name: "Search countries" });
  await search.fill("United States");
  await page
    .getByRole("checkbox", { name: "United States", exact: true })
    .click();
  await search.fill("Albania");
  await page.getByRole("checkbox", { name: "Albania", exact: true }).click();
  await expect(
    page.getByRole("checkbox", { name: "Worldwide", exact: true }),
  ).not.toBeChecked();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.reload();
  await page
    .getByRole("button", { name: "Viewing settings", exact: true })
    .click();
  await search.fill("Albania");
  await expect(
    page.getByRole("checkbox", { name: "Albania", exact: true }),
  ).toBeChecked();
  await search.fill("United States");
  await expect(
    page.getByRole("checkbox", { name: "United States", exact: true }),
  ).toBeChecked();
  await page.getByRole("checkbox", { name: "Worldwide", exact: true }).click();
  await expect(
    page.getByRole("checkbox", { name: "United States", exact: true }),
  ).not.toBeChecked();
  await page
    .getByRole("button", { name: "Choose language", exact: true })
    .click();
  await page
    .getByRole("radio", { name: "Albanian (Shqip)", exact: false })
    .click();
  await page.getByRole("button", { name: "Done", exact: true }).click();
});

test("a viewed video is remembered on device and excluded after refresh", async ({
  page,
}) => {
  const id = "11111111-1111-4111-8111-111111111111";
  const next = "22222222-2222-4222-8222-222222222222";
  const item = (id) => ({
    id,
    platform: "youtube",
    title: "Quran",
    creator: "Creator",
    handle: "creator",
    url: "https://youtube.com",
    embedPath: "/embed/" + id,
    reactions: {},
    myReaction: null,
  });
  await page.route("**/api/feed?**", (route) => {
    const excluded =
      new URL(route.request().url()).searchParams.get("exclude") || "";
    return route.fulfill({
      json: {
        items: [item(excluded.includes(id) ? next : id)],
        nextCursor: null,
      },
    });
  });
  await page.route("**/embed/*", (route) =>
    route.fulfill({ contentType: "text/html", body: "<p>Quran video</p>" }),
  );
  await page.goto("/");
  await expect(page.locator("iframe")).toHaveAttribute(
    "src",
    new RegExp(id + "$"),
  );
  await expect
    .poll(() =>
      page.evaluate(() => localStorage.getItem("islamyfit-recent-videos")),
    )
    .toContain(id);
  await page.getByRole("button", { name: "Refresh feed", exact: true }).click();
  await expect(page.locator("iframe")).toHaveAttribute(
    "src",
    new RegExp(next + "$"),
  );
  await page.reload();
  await expect(page.locator("iframe")).toHaveAttribute(
    "src",
    new RegExp(next + "$"),
  );
});

test("favourite scholars persist and can be opened for intentional replay", async ({
  page,
}) => {
  const creatorId = "33333333-3333-4333-8333-333333333333";
  const video = {
    id: "44444444-4444-4444-8444-444444444444",
    creatorId,
    platform: "youtube",
    title: "Quran lesson",
    creator: "Example Scholar",
    handle: "@scholar",
    url: "https://youtube.com",
    embedPath: "/embed/scholar",
    reactions: {},
    myReaction: null,
  };
  await page.route("**/api/feed?**", (route) =>
    route.fulfill({ json: { items: [video], nextCursor: null } }),
  );
  await page.route("**/embed/scholar", (route) =>
    route.fulfill({ contentType: "text/html", body: "<p>Quran lesson</p>" }),
  );
  await page.goto("/");
  await page
    .getByRole("button", { name: "View creator", exact: true })
    .first()
    .click();
  await page
    .getByRole("button", { name: "Add to favourites", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Remove from favourites", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.reload();
  await page
    .getByRole("button", { name: "Favourite creators", exact: true })
    .click();
  const request = page.waitForRequest(
    (r) => new URL(r.url()).searchParams.get("creator") === creatorId,
  );
  await page
    .getByRole("button", { name: "Watch @scholar", exact: true })
    .click();
  const selected = await request;
  expect(new URL(selected.url()).searchParams.get("exclude")).toBe("");
  await expect(
    page.getByRole("button", { name: "Return to For you", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Return to For you", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Favourite creators", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Remove @scholar", exact: true })
    .click();
  await expect(
    page.getByText(
      "Tap a creator’s picture on a video, then choose Add to favourites.",
      { exact: true },
    ),
  ).toBeVisible();
});

test("double-tapping an owned video likes once and never toggles it off", async ({
  page,
}) => {
  await page.goto("/");
  const button = page
    .getByRole("button", { name: "Like video", exact: true })
    .first();
  const count = Number((await button.innerText()).match(/\d+/)?.[0] || 0);
  const canvas = page.frameLocator("iframe").locator("canvas");
  await canvas.dblclick({ position: { x: 100, y: 130 } });
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await expect(button).toContainText(String(count + 1));
  await canvas.dblclick({ position: { x: 100, y: 130 } });
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await expect(button).toContainText(String(count + 1));
});

test("portrait phones keep player, navigation and reactions inside the screen", async ({
  page,
}) => {
  await page.route("**/api/feed?**", (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: "sizing",
            platform: "youtube",
            title: "Islamic lesson",
            creator: "Scholar",
            handle: "@scholar",
            url: "https://youtube.com",
            embedPath: "/embed/sizing",
            reactions: {},
            myReaction: null,
          },
        ],
        nextCursor: null,
      },
    }),
  );
  await page.route("**/embed/sizing", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<p>Portrait / landscape player area</p>",
    }),
  );

  for (const [width, height] of [
    [320, 568],
    [360, 640],
    [375, 667],
    [390, 844],
    [430, 932],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await expect(page.locator("iframe")).toBeVisible();
    const surface = await page.locator("iframe").boundingBox();
    const stage = await page.getByTestId("reels-stage").boundingBox();
    expect(surface).toEqual(stage);
    for (const label of ["Like video", "Viewing settings"]) {
      const control = await page
        .getByRole("button", { name: label, exact: true })
        .first()
        .boundingBox();
      expect(control.x).toBeGreaterThanOrEqual(surface.x);
      expect(control.x + control.width).toBeLessThanOrEqual(
        surface.x + surface.width + 1,
      );
      expect(control.y).toBeGreaterThanOrEqual(surface.y);
      expect(control.y + control.height).toBeLessThanOrEqual(
        surface.y + surface.height + 1,
      );
    }
    for (const locator of [
      page.getByTestId("reels-stage"),
      page.getByTestId("reel-player").first(),
      page.getByRole("button", { name: "Viewing settings", exact: true }),
      page.getByRole("button", { name: "Like video", exact: true }).first(),
    ]) {
      const b = await locator.boundingBox();
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(width + 1);
      expect(b.y + b.height).toBeLessThanOrEqual(height + 1);
    }
  }
});

test('About explains the free service without personal contacts; banned link errors appear in a popup',async({page})=>{
 await page.goto('/about');
 await expect(page.getByText('Free, for everyone.',{exact:true})).toBeVisible();
 await expect(page.getByText('Donations are completely optional',{exact:false})).toBeVisible();
 await expect(page.getByText(/louislodato|Driveways|Who operates/)).toHaveCount(0);
 await page.route('**/api/creators',route=>route.fulfill({status:409,json:{error:'This video is banned from Islamyfit and cannot be added again.'}}));
 await page.goto('/creators');await page.getByRole('textbox',{name:'Creator profile link'}).fill('https://youtu.be/abcdefghijk');
 await page.getByRole('button',{name:'Add to the community',exact:true}).click();
 await expect(page.getByText('Could not add this link',{exact:true})).toBeVisible();
 await expect(page.getByText('This video is banned from Islamyfit and cannot be added again.',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Got it',exact:true}).click();
 await expect(page.getByText('Could not add this link',{exact:true})).toHaveCount(0);
});
