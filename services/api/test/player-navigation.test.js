import test from "node:test";
import assert from "node:assert/strict";
import {
  sourcePage,
  isEmbeddedLoad,
} from "../../../apps/mobile/src/lib/player-navigation.ts";
test("source navigation stays separate from embedded loads and never launches custom schemes", () => {
  const embed = "https://islamyfit.com/embed/id";
  assert.equal(isEmbeddedLoad({ url: embed }, embed), true);
  assert.equal(
    isEmbeddedLoad(
      {
        url: "https://www.youtube.com/embed/id",
        isTopFrame: false,
        navigationType: "other",
      },
      embed,
    ),
    true,
  );
  assert.equal(
    isEmbeddedLoad(
      {
        url: "https://www.youtube.com/watch?v=id",
        isTopFrame: false,
        navigationType: "click",
      },
      embed,
    ),
    false,
  );
  assert.equal(
    isEmbeddedLoad({ url: "https://evil.example/", isTopFrame: true }, embed),
    false,
  );
  assert.equal(sourcePage("youtube://watch/id"), null);
  assert.equal(sourcePage("snapchat://spotlight/id"), null);
  assert.equal(sourcePage("javascript:alert(1)"), null);
  assert.equal(
    sourcePage("https://www.youtube.com/watch?v=id"),
    "https://www.youtube.com/watch?v=id",
  );
});

import vm from "node:vm";
import { doubleTapScript } from "../../../apps/mobile/src/lib/double-tap.ts";
test("native frame tap observer detects a double tap without treating swipes or controls as likes", () => {
  const callbacks = {},
    messages = [];
  let now = 1000;
  const context = {
    document: { addEventListener: (name, fn) => (callbacks[name] = fn) },
    window: {
      webkit: {
        messageHandlers: {
          ReactNativeWebView: {
            postMessage: (value) => messages.push(JSON.parse(value)),
          },
        },
      },
    },
    Date: { now: () => now },
    Math,
  };
  vm.runInNewContext(doubleTapScript("frame-key"), context);
  const event = (x, y, control = false) => ({
    clientX: x,
    clientY: y,
    isPrimary: true,
    target: { closest: () => (control ? {} : null) },
  });
  const tap = (x, y) => {
    callbacks.pointerdown(event(x, y));
    now += 40;
    callbacks.pointerup(event(x, y));
    now += 80;
  };
  tap(10, 20);
  assert.equal(messages.length, 0);
  tap(12, 20);
  assert.deepEqual(messages, [
    { type: "noor:native-double-tap", key: "frame-key" },
  ]);
  callbacks.pointerdown(event(10, 20));
  now += 40;
  callbacks.pointerup(event(10, 100));
  assert.equal(messages.length, 1);
  callbacks.dblclick(event(10, 20, true));
  assert.equal(messages.length, 1);
  callbacks.dblclick(event(10, 20));
  assert.equal(messages.length, 1);
  now += 400;
  callbacks.dblclick(event(10, 20));
  assert.equal(messages.length, 2);
});
