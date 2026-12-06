import { embedHtml } from "../src/embed.js";
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { youtubePlayer } from "../src/youtube-player.js";
test("custom player scripts safely serialize provider IDs and compile", () => {
  const html = youtubePlayer(
    "</script><script>alert(1)</script>",
    "https://example.com",
  );
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  assert.ok(!html.includes("</script><script>alert"));
  new vm.Script(scripts[0][1]);
});
test("YouTube playback failures notify the containing app without treating client identification errors as removed videos", () => {
  const html = youtubePlayer("abcdefghijk", "https://example.com");
  const messages = [],
    elements = new Map();
  let events;
  const window = {
    parent: { postMessage: (...args) => messages.push(args) },
    addEventListener() {},
  };
  const context = {
    window,
    document: {
      getElementById: (id) => {
        if (!elements.has(id)) elements.set(id, { setAttribute() {}, removeAttribute() {}, toggleAttribute() {} });
        return elements.get(id);
      },
      addEventListener() {},
      createElement: () => ({}),
      head: { appendChild() {} },
    },
    YT: {
      Player: function (_id, options) {
        events = options.events;
      },
    },
    setTimeout() {},
    clearTimeout() {},
    setInterval() {},
    clearInterval() {},
  };
  vm.runInNewContext(
    [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)][0][1],
    context,
  );
  window.onYouTubeIframeAPIReady();
  events.onError({ data: 100 });
  assert.equal(messages.length, 1);
  assert.equal(messages[0][0].type, "noor:playback-error");
  assert.equal(messages[0][0].code, 100);
  assert.equal(messages[0][1], "https://example.com");
  events.onError({ data: 153 });
  assert.equal(messages.length, 1);
  const native = [];
  window.ReactNativeWebView = {
    postMessage: (data) => native.push(JSON.parse(data)),
  };
  events.onError({ data: 150 });
  assert.equal(native[0].code, 150);
});
test("player bridges one end event per playback and exposes progress seeking and speed controls", () => {
  const html = youtubePlayer("abcdefghijk", "https://example.com");
  let events;
  const optionsSeen = [];
  const messages = [];
  const elements = new Map();
  const window = {
    parent: { postMessage: (data) => messages.push(data) },
    addEventListener() {},
  };
  const player = {
    destroy() {},
    getVolume: () => player.volume || 0,
    setVolume: value => { player.volume = value; },
    mute() {
      player.muteCalls = (player.muteCalls || 0) + 1;
    },
    playVideo() {
      player.playCalls = (player.playCalls || 0) + 1;
    },
    unMute() {
      player.unmuteCalls = (player.unmuteCalls || 0) + 1;
    },
    pauseVideo() {},
    getPlayerState: () => player.state || 0,
    isMuted: () => false,
    getDuration: () => 100,
    getCurrentTime: () => 30,
    getAvailablePlaybackRates: () => [1, 1.5, 2],
    getPlaybackRate: () => 1,
    setPlaybackRate: (rate) => {
      player.rate = rate;
    },
    seekTo: (value) => {
      player.position = value;
    },
  };
  const context = {
    window,
    document: {
      getElementById: (id) => {
        if (!elements.has(id))
          elements.set(id, {
            setAttribute() {}, removeAttribute() {}, toggleAttribute() {},
            classList: { toggle() {} },
            prepend() {},
          });
        return elements.get(id);
      },
      addEventListener() {},
      createElement: () => ({}),
      head: { appendChild() {} },
    },
    YT: {
      Player: function (_id, options) {
        optionsSeen.push(options);
        events = options.events;
        return player;
      },
    },
    setTimeout() {},
    clearTimeout() {},
    setInterval() {},
    clearInterval() {},
  };
  vm.runInNewContext(
    [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)][0][1],
    context,
  );
  window.onYouTubeIframeAPIReady();
  events.onReady();
  assert.equal(player.playCalls, 1);
  assert.equal(player.unmuteCalls, 1, "new web players explicitly restore sound before autoplay");
  assert.equal(player.volume, 100, "a saved zero volume does not silence new videos");
  events.onAutoplayBlocked();
  assert.equal(player.muteCalls, 1, "blocked audible playback retries muted");
  assert.equal(player.playCalls, 2);
  events.onAutoplayBlocked();
  assert.equal(
    player.playCalls,
    2,
    "blocked fallback does not retry indefinitely",
  );
  elements.get("start-play").onclick();
  assert.equal(player.unmuteCalls, 2);
  assert.equal(player.playCalls, 3);
  player.state = 1;
  events.onAutoplayBlocked();
  assert.equal(player.muteCalls, 1, "a stale blocked event cannot mute successful playback");
  player.state = 0;
  elements.get("seek").value = "55";
  elements.get("seek").onchange();
  assert.equal(player.position, 55);
  elements.get("speed").value = "1.5";
  elements.get("speed").onchange();
  assert.equal(player.rate, 1.5);
  events.onStateChange({ data: 0 });
  assert.equal(messages.filter((m) => m.type === "noor:ended").length, 0);
  events.onStateChange({ data: 1 });
  events.onStateChange({ data: 0 });
  events.onStateChange({ data: 0 });
  assert.equal(messages.filter((m) => m.type === "noor:ended").length, 1);
  events.onStateChange({ data: 1 });
  events.onStateChange({ data: 0 });
  assert.equal(messages.filter((m) => m.type === "noor:ended").length, 2);
  assert.ok(messages.some((m) => m.type === "noor:playback-state"));
  elements.get("start-play").onclick();
  assert.equal(
    player.position,
    0,
    "replaying an ended web video starts from the beginning",
  );
  assert.equal(optionsSeen[0].playerVars.controls, 0);
  assert.equal(optionsSeen[0].playerVars.autoplay, 0, "web starts only once, after sound is configured");
  assert.equal(optionsSeen[0].playerVars.playlist, "abcdefghijk");
  assert.equal(optionsSeen[0].playerVars.loop, 0);
  elements.get("quality").onclick();
  assert.equal(optionsSeen[1].playerVars.controls, 1);
  assert.equal(optionsSeen[1].playerVars.start, 30);
  events.onReady();
  assert.equal(player.position, 30);
  elements.get("quality").onclick();
  assert.equal(optionsSeen[2].playerVars.controls, 0);
});
test("video surface stays unobstructed for subtitles", () => {
  const html = youtubePlayer("abcdefghijk", "https://example.com");
  assert.ok(!html.includes("source-corner"));
  assert.ok(!html.includes("filter:blur"));
});

test("a prepared YouTube player stays silent until activation, including activation before ready", () => {
  for (const beforeReady of [false, true]) {
    const elements = new Map();
    const timers = new Map(), messages = [], reconnects = [];
    let options, retry,
      plays = 0,
      cues = 0,
      state = 5;
    const player = {
      playVideo() {
        plays++;
      },
      cueVideoById() { cues++; },
      loadVideoById(id, start) { reconnects.push([id, start]); },
      getAvailablePlaybackRates: () => [1],
      getPlaybackRate: () => 1,
      getPlayerState: () => state,
      isMuted: () => false,
      getDuration: () => 100,
      getCurrentTime: () => 0,
    };
    const window = { ReactNativeWebView: { postMessage(value) { messages.push(JSON.parse(value)); } }, addEventListener() {} };
    const document = {
      getElementById: (id) => {
        if (!elements.has(id))
          elements.set(id, { setAttribute() {}, removeAttribute() {}, toggleAttribute() {}, classList: { toggle() {} } });
        return elements.get(id);
      },
      addEventListener() {},
      createElement: () => ({}),
      head: { appendChild() {} },
    };
    const html = youtubePlayer("abcdefghijk", "https://example.com", false);
    vm.runInNewContext(
      [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)][0][1],
      {
        window,
        document,
        YT: {
          Player: function (_id, value) {
            options = value;
            return player;
          },
        },
        setTimeout(callback, delay) { timers.set(delay, callback); if (delay === 900) retry = callback; return delay; },
        clearTimeout(handle) { timers.delete(handle); },
        setInterval() {},
        clearInterval() {},
      },
    );
    state = beforeReady ? 5 : -1;
    window.onYouTubeIframeAPIReady();
    assert.equal(options.videoId, "abcdefghijk");
    assert.equal(options.playerVars.autoplay, 0);
    if (beforeReady) window.noorPlay();
    options.events.onReady();
    assert.equal(plays, beforeReady ? 1 : 0);
    assert.equal(reconnects.length, 0);
    assert.equal(cues, 0, "the initial video ID should not be cued twice");
    if (!beforeReady) {
      assert.equal(timers.has(2200), false, "a prepared player must stay idle");
      state = -1;
      window.noorPlay();
      assert.equal(plays, 1);
      assert.deepEqual(reconnects, [], "give the existing cue a chance before reloading");
    }
    assert.equal(typeof retry, "function");
    state = 2;
    retry();
    assert.equal(plays, 2, "retry a start that left the player paused");
    state = 3;
    timers.get(2200)();
    assert.deepEqual(reconnects, [], "a buffering video must keep its current media request");
    assert.equal(timers.has(15000), false, "a slow clip must not be skipped");
    assert.equal(messages.some(({ type }) => type === "noor:playback-error"), false);
    options.events.onStateChange({ data: 1 });
    assert.equal(timers.has(2200), false, "playback cancels the startup retry");
    retry();
    window.noorPlay();
    assert.equal(plays, 2, "after playback starts, do not restart a manual pause");
  }
});

test("the prepared YouTube page requests its player script from the document head", () => {
  const html = embedHtml(
    { id: "clip", remote_id: "abcdefghijk", platform: "youtube", title: "Clip" },
    { publicBase: "https://islamyfit.com", autoplay: false },
  );
  const head = html.split("</head>")[0];
  assert.match(head, /rel="preload" as="script" href="https:\/\/www.youtube.com\/iframe_api"/);
  assert.match(html, /let playRequested=false/);
});
