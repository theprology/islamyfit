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

test('YouTube prepares the immediate next clip during startup and stages a second only after playback',async()=>{
 const {inYoutubePreparationWindow}=await import('../../../apps/mobile/src/lib/native-player-url.ts');
 assert.equal(inYoutubePreparationWindow(1,0,false,false),true,'an early first swipe must not wait for the foreground frame before its media request begins');
 assert.equal(inYoutubePreparationWindow(2,0,false,true),false);
 assert.equal(inYoutubePreparationWindow(1,0,true,false),true);
 assert.equal(inYoutubePreparationWindow(2,0,true,false),false);
 assert.equal(inYoutubePreparationWindow(2,0,true,true),true);
 assert.equal(inYoutubePreparationWindow(3,0,true,true),false);
 assert.equal(inYoutubePreparationWindow(0,0,true,true),false);
 assert.equal(inYoutubePreparationWindow(2,1,true,false),true,'the second upcoming clip stays prepared when it becomes the immediate next clip');
});

 test('cold launch gives the first provider bootstrap priority only until actual media requests begin',async()=>{
 const {inYoutubePreparationWindow}=await import('../../../apps/mobile/src/lib/native-player-url.ts');
 assert.equal(inYoutubePreparationWindow(1,0,false,false,false),false);
 assert.equal(inYoutubePreparationWindow(1,0,false,false,true),true,'the next clip begins before the first decoded foreground frame');
 assert.equal(inYoutubePreparationWindow(2,0,false,true,true),false);
 assert.equal(inYoutubePreparationWindow(2,0,true,true,true),true);
 });

test('thermal pressure limits preloading and new initialization never races a swipe handoff',async()=>{
 const {inYoutubePreparationWindow:f}=await import('../../../apps/mobile/src/lib/native-player-url.ts');
 assert.equal(f(1,0,false,false,true,{constrained:true,settled:true}),true,'even under pressure the first media request releases the next clip; a stalled foreground must not starve preparation');
 assert.equal(f(1,0,true,false,true,{constrained:true,settled:true}),true);
 assert.equal(f(2,0,true,false,true,{constrained:true}),false,'only one upcoming player initializes at a time');
 assert.equal(f(2,0,true,true,true,{constrained:true,settled:true}),true,'a second prepared clip is needed for consecutive swipes, after the first has decoded');
 assert.equal(f(2,1,false,false,true,{settled:false}),false,'no new WebView while the old video is stopping');
 assert.equal(f(2,1,false,false,true,{settled:false,alreadyPreparing:true}),true,'do not cancel an already-initializing next clip');
 assert.equal(f(2,1,true,false,true,{settled:true}),true);
 assert.equal(f(3,1,true,true,true,{settled:false}),false);
 assert.equal(f(3,1,true,true,true,{settled:true}),true);
});
