import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {
  snapchatWebMedia,
  snapchatWebPlayer,
} from "../src/snapchat-web-player.js";
const id = "abcdefghijklmnop",
  video = { url: "https://www.snapchat.com/spotlight/" + id, remote_id: id };
test("Snapchat web playback reads only the matching public embed and validates its published media host", async () => {
  const page = (body) => async (url) => ({ url, body });
  const m = await snapchatWebMedia(video, {
    fetchPage: page(
      '<video muted src="https://bolt-gcdn.sc-cdn.net/public?token=published"></video>',
    ),
  });
  assert.equal(m.origin, "https://bolt-gcdn.sc-cdn.net");
  for (const body of [
    '<video src="http://bolt-gcdn.sc-cdn.net/video"></video>',
    '<video src="https://sc-cdn.net.evil.org/video"></video>',
    '<video src="https://user:pass@bolt-gcdn.sc-cdn.net/video"></video>',
    "<video></video>",
    "<video></video><video></video>",
  ])
    await assert.rejects(snapchatWebMedia(video, { fetchPage: page(body) }));
  await assert.rejects(
    snapchatWebMedia(
      { ...video, remote_id: "different" },
      {
        fetchPage: () => {
          throw Error("must not fetch");
        },
      },
    ),
    /Invalid/,
  );
  await assert.rejects(
    snapchatWebMedia(video, {
      fetchPage: async () => ({
        url: "https://www.snapchat.com/",
        body: "<video/>",
      }),
    }),
    /moved/,
  );
});
test("controlled web player has no provider frame/buttons and bounded autoplay fallback, preserves full frame, and compiles safely", () => {
  const html = snapchatWebPlayer(
    { url: "https://bolt-gcdn.sc-cdn.net/video?x=%22&y=1" },
    "https://islamyfit.com",
  );
  assert.doesNotMatch(
    html,
    /<iframe|View more on Snapchat|View Profile|<video[^>]+ muted/,
  );
  assert.match(html, /object-fit:contain/);
  assert.match(html, /v\.muted=false/);
  assert.match(html, /error.name!=='NotAllowedError'/);
  assert.match(html, /autoplayMuted=true;v\.muted=true/);
  assert.match(html, /needs-play/);
  assert.match(html, /noor:ended/);
  assert.match(html, /noor:gesture/);
  for (const s of html.matchAll(/<script>([\s\S]*?)<\/script>/g))
    new vm.Script(s[1]);
});
test("audible autoplay rejection starts muted and a video tap enables sound without pausing", async () => {
  const elements = new Map(), listeners = new Map();
  const classes = new Set();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {classList:{add:c=>classes.add(c),remove:c=>classes.delete(c)},setAttribute(){},addEventListener(type, fn){listeners.set(id+type,fn)}});
    return elements.get(id);
  };
  const v = element('snap-video');
  let calls=0, pauses=0;
  Object.assign(v,{paused:true,duration:10,currentTime:0,play(){calls++;if(calls===1)return Promise.reject(Object.assign(Error(),{name:'NotAllowedError'}));this.paused=false;return Promise.resolve()},pause(){pauses++;this.paused=true}});
  const html=snapchatWebPlayer({url:'https://sc-cdn.net/video'},'https://islamyfit.com');
  vm.runInNewContext([...html.matchAll(/<script>([\s\S]*?)<\/script>/g)][0][1],{document:{getElementById:element,addEventListener(){}},window:{parent:{postMessage(){}},addEventListener(){}},setTimeout(){},clearTimeout(){},Date,Math,Number});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls,2);assert.equal(v.paused,false);assert.equal(v.muted,true);assert.equal(classes.has('needs-play'),false);
  listeners.get('snap-videopointerdown')({clientX:1,clientY:1});
  listeners.get('snap-videopointerup')({clientX:1,clientY:1});
  assert.equal(v.muted,false);assert.equal(pauses,0);assert.equal(calls,2);
  element('snap-sound').onclick();
  listeners.get('snap-videopointerdown')({clientX:1,clientY:1});listeners.get('snap-videopointerup')({clientX:1,clientY:1});
  assert.equal(v.muted,true,'intentional mute is preserved');
});

test("the next Snapchat player buffers silently and resumes from the start on activation", async () => {
  const html = snapchatWebPlayer({ url: "https://sc-cdn.net/clip" }, "https://islamyfit.com", { autoplay: false });
  assert.match(html, /<video[^>]+preload="auto"/);
  assert.doesNotMatch(html, /<video[^>]+autoplay/);
  let plays = 0;
  const listeners = new Map();
  const video = {
    paused: true,
    currentTime: 0,
    addEventListener(type, listener) { listeners.set(type, listener); },
    play() { plays++; this.paused = false; return Promise.resolve(); },
    pause() { this.paused = true; },
  };
  const control = { addEventListener() {}, setAttribute() {}, classList: { add() {}, remove() {} } };
  const window = { parent: { postMessage() {} }, addEventListener() {} };
  const document = { addEventListener() {}, getElementById: (id) => id === "snap-video" ? video : control };
  vm.runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], { document, window });
  assert.equal(plays, 1);
  assert.equal(video.muted, true);
  video.currentTime = 0.1;
  listeners.get("playing")();
  assert.equal(video.paused, true);
  assert.equal(video.currentTime, 0);
  window.noorPlay();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(plays, 2);
  assert.equal(video.muted, false);
  assert.equal(video.paused, false);
});
