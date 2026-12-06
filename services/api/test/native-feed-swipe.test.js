import test from "node:test";
import assert from "node:assert/strict";
import { shortSwipeDestination } from "../../../apps/mobile/src/lib/feed.ts";

test("a deliberate short swipe advances one reel only if native paging would return to the starting reel", () => {
  assert.equal(shortSwipeDestination(0, 88, 0, 750, 5), 1);
  assert.equal(shortSwipeDestination(750, 662, 750, 750, 5), 0);
  assert.equal(shortSwipeDestination(0, 45, 0, 750, 5), null);
  assert.equal(shortSwipeDestination(0, 88, 750, 750, 5), null);
  assert.equal(shortSwipeDestination(0, -88, 0, 750, 5), null);
  assert.equal(shortSwipeDestination(3000, 3090, 3000, 750, 5), null);
});
