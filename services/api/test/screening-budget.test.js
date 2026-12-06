import test from "node:test";
import assert from "node:assert/strict";
import { openStore } from "../src/store.js";
import { screeningPass } from "../src/screening-budget.js";
test("screening usage persists across calls, caps the day, and resets next UTC day", async () => {
  const d = openStore(":memory:"),
    cfg = { env: { AI_DAILY_SECONDS: "120" } };
  let now = Date.UTC(2026, 10, 28);
  let calls = 0;
  const classify = async () => {
    calls++;
    now += 60000;
    return { checked: 1 };
  };
  assert.equal((await screeningPass(d, cfg, classify, () => now)).checked, 1);
  assert.equal(
    (await screeningPass(d, cfg, classify, () => now)).waiting,
    true,
  );
  assert.equal(calls, 1);
  now = Date.UTC(2026, 10, 29);
  assert.equal((await screeningPass(d, cfg, classify, () => now)).checked, 1);
  assert.equal(calls, 2);
  assert.equal(
    d
      .prepare("SELECT value FROM worker_state WHERE key='ai-screening-lease'")
      .get(),
    undefined,
  );
  d.close();
});
test("concurrent screening is excluded and failed calls release the lease while charging elapsed time", async () => {
  const d = openStore(":memory:"),
    cfg = { env: {} };
  let now = Date.UTC(2026, 10, 28);
  await assert.rejects(
    screeningPass(
      d,
      cfg,
      async () => {
        assert.equal(
          (
            await screeningPass(
              d,
              cfg,
              () => {
                throw Error("must not run");
              },
              () => now,
            )
          ).waiting,
          true,
        );
        now += 1000;
        throw Error("offline");
      },
      () => now,
    ),
    /offline/,
  );
  assert.equal(
    d
      .prepare("SELECT value FROM worker_state WHERE key='ai-usage:2026-11-28'")
      .get().value,
    "1000",
  );
  assert.equal(
    d
      .prepare("SELECT value FROM worker_state WHERE key='ai-screening-lease'")
      .get(),
    undefined,
  );
  d.close();
});
