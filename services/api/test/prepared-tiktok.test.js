import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { embedHtml } from "../src/embed.js";

test("a prepared TikTok player plays only after activation and a trusted readiness event", () => {
  const html = embedHtml(
    { id: "clip", remote_id: "7714489486863830286", platform: "tiktok", title: "Clip" },
    { publicBase: "https://islamyfit.com", autoplay: false },
  );
  assert.match(html, /autoplay=0/);
  const messages = [];
  const contentWindow = { postMessage: (data, origin) => messages.push([data.type, origin]) };
  let onMessage;
  let retry;
  const window = { addEventListener(type, handler) { if (type === "message") onMessage = handler; } };
  const document = { querySelector: () => ({ contentWindow }) };
  vm.runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], { window, document, setTimeout: (callback) => { retry = callback; return 1; }, clearTimeout() {} });
  window.noorPlay();
  assert.deepEqual(messages, []);
  const data = { "x-tiktok-player": true, type: "onPlayerReady" };
  onMessage({ source: contentWindow, origin: "https://example.org", data });
  assert.deepEqual(messages, []);
  onMessage({ source: contentWindow, origin: "https://www.tiktok.com", data });
  window.noorPlay();
  assert.deepEqual(messages, [["play", "https://www.tiktok.com"]]);
  retry();
  assert.equal(messages.length, 2);
  onMessage({ source: contentWindow, origin: "https://www.tiktok.com", data: { "x-tiktok-player": true, type: "onStateChange", value: 1 } });
  retry();
  assert.equal(messages.length, 2);
});
