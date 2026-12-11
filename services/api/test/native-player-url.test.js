import test from "node:test";
import assert from "node:assert/strict";
import { canPrepareNext, inPlaybackLookahead, nativePlayerUrl } from "../../../apps/mobile/src/lib/native-player-url.ts";
test("Android Snapchat uses the official main-frame embed so sound/control injections can run; iOS and prepared YouTube keep wrappers", () => {
  const v = {
      platform: "snapchat",
      url: "https://www.snapchat.com/spotlight/abcdefghijklmnop?tracking=1",
      embedPath: "/embed/id",
      demo: false,
    },
    api = "https://islamyfit.com";
  assert.equal(
    nativePlayerUrl(v, api, "android", false),
    "https://www.snapchat.com/spotlight/abcdefghijklmnop/embed",
  );
  assert.equal(nativePlayerUrl(v, api, "ios", false), api + "/embed/id");
  assert.equal(nativePlayerUrl(v, api, "ios", true), api + "/embed/id?player=web&autoplay=0");
  assert.equal(canPrepareNext(v, "ios"), true);
  assert.equal(canPrepareNext(v, "android"), false);
  assert.equal(canPrepareNext({ ...v, isLive: true }, "ios"), false);
  assert.equal(
    nativePlayerUrl({ ...v, platform: "youtube" }, api, "android", true),
    api + "/embed/id?autoplay=0",
  );
  for (const url of [
    "https://www.snapchat.com.evil.org/spotlight/abcdefghijklmnop",
    "https://user:pass@www.snapchat.com/spotlight/abcdefghijklmnop",
    "https://snapchat.com/spotlight/bad",
  ])
    assert.equal(
      nativePlayerUrl({ ...v, url }, api, "android", false),
      api + "/embed/id",
    );
  assert.equal(
    nativePlayerUrl({ ...v, demo: true }, api, "android", false),
    api + "/embed/id",
  );
});

test("the native feed prepares four clips ahead and moves the window with the swipe", () => {
  const positions = Array.from({ length: 10 }, (_, index) => index);
  assert.deepEqual(positions.filter((index) => inPlaybackLookahead(index, 0)), [1, 2, 3, 4]);
  assert.deepEqual(positions.filter((index) => inPlaybackLookahead(index, 3)), [4, 5, 6, 7]);
});

test("the immediately upcoming player is prepared first and previously prepared players are retained", () => {
  const positions = Array.from({ length: 10 }, (_, index) => index);
  assert.deepEqual(positions.filter((index) => inPlaybackLookahead(index, 0, 1)), [1]);
  assert.deepEqual(positions.filter((index) => inPlaybackLookahead(index, 0, 4)), [1, 2, 3, 4]);
  assert.deepEqual(positions.filter((index) => inPlaybackLookahead(index, 1, 4)), [2, 3, 4]);
  assert.deepEqual(positions.filter((index) => inPlaybackLookahead(index, 1, 5)), [2, 3, 4, 5]);
});

test('only the fresh iOS YouTube foreground player opts into parallel iframe startup',()=>{
 const v={platform:'youtube',demo:false,url:'https://www.youtube.com/watch?v=abcdefghijk',embedPath:'/embed/id'};
 assert.equal(nativePlayerUrl(v,'https://example.com','ios',true,true),'https://example.com/embed/id?autoplay=0&initial=1');
 assert.equal(nativePlayerUrl(v,'https://example.com','ios',true),'https://example.com/embed/id?autoplay=0&prepareBuffer=1');
 assert.equal(nativePlayerUrl(v,'https://example.com','android',false),'https://example.com/embed/id');
});
