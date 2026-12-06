import test from "node:test";
import assert from "node:assert/strict";
import { openStore } from "../src/store.js";
import { sharedVideoKey, bannedSharedVideo } from "../src/shared-video.js";
test("permanent bans match video aliases and do not ban a whole creator", () => {
  const d = openStore(":memory:");
  d.prepare("INSERT INTO sessions VALUES('guest','hash',0)").run();
  d.prepare(
    "INSERT INTO removals VALUES('youtube:abcdefghijk','guest',0,'non-islamic')",
  ).run();
  for (const u of [
    "https://youtu.be/abcdefghijk?si=tracking",
    "https://youtube.com/watch?v=abcdefghijk",
    "https://youtube.com/shorts/abcdefghijk",
    "https://youtube.com/embed/abcdefghijk",
  ])
    assert.equal(bannedSharedVideo(d, u), true);
  assert.equal(bannedSharedVideo(d, "https://youtube.com/@creator"), false);
  assert.equal(
    bannedSharedVideo(d, "https://other.org/page", ["youtube:abcdefghijk"]),
    true,
  );
  assert.equal(
    sharedVideoKey("https://youtube.com.evil.org/watch?v=abcdefghijk"),
    null,
  );
  d.close();
});
test("URL aliases preserve different videos and remain after metadata deletion", async () => {
  const { sharedLinkHash } = await import("../src/shared-video.js");
  assert.notEqual(
    sharedLinkHash("https://youtube.com/watch?v=abcdefghijk"),
    sharedLinkHash("https://youtube.com/watch?v=12345678901"),
  );
  assert.notEqual(
    sharedLinkHash("https://publisher.org/watch?id=1"),
    sharedLinkHash("https://publisher.org/watch?id=2"),
  );
  assert.equal(
    sharedLinkHash("https://instagram.com/reel/abc/?igsh=tracking"),
    sharedLinkHash("https://www.instagram.com/reel/abc/"),
  );
  const d = openStore(":memory:");
  d.prepare("INSERT INTO removal_aliases VALUES(?,?)").run(
    sharedLinkHash("https://instagram.com/reel/abc/"),
    "instagram:123",
  );
  assert.equal(
    bannedSharedVideo(
      d,
      "https://www.instagram.com/reel/abc/?utm_source=share",
    ),
    true,
  );
  assert.equal(
    bannedSharedVideo(d, "https://instagram.com/reel/different/"),
    false,
  );
  d.close();
});
