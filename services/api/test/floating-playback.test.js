import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { floatingPlaybackScript, floatingCommand } from '../../../apps/mobile/src/lib/floating-playback.ts';

test('floating bridge validates commands, preserves PiP on pause and reports playback state', async () => {
 const sent=[], events={}, videoEvents={};
 const video={paused:false, ended:false, readyState:4, webkitPresentationMode:'inline',
  pause(){this.paused=true},
  webkitSupportsPresentationMode:()=>true,
  webkitSetPresentationMode(mode){this.webkitPresentationMode=mode},
  addEventListener:(name,fn)=>{videoEvents[name]=fn}
 };
 const window={ReactNativeWebView:{postMessage:value=>sent.push(JSON.parse(value))},addEventListener:(name,fn)=>{events[name]=fn}};
 const document={hidden:false,querySelectorAll:()=>[video],getElementById:()=>null};
 const context={window,document,frames:[],MutationObserver:class{observe(){}},WeakSet};
 vm.runInNewContext(floatingPlaybackScript('player-key'),context);
 assert.equal(sent[0].playing,true);
 events.message({data:{type:'noor:floating-command',key:'wrong',command:'enter'}});
 assert.equal(video.webkitPresentationMode,'inline');
 events.message({data:{type:'noor:floating-command',key:'player-key',command:'enter'}});
 assert.equal(video.webkitPresentationMode,'picture-in-picture');
 videoEvents.webkitpresentationmodechanged();
 assert.equal(sent.at(-1).active,true);
 events.message({data:{type:'noor:floating-command',key:'player-key',command:'pause'}});
 assert.equal(video.paused,false);
 video.paused=false;document.hidden=true;video.webkitPresentationMode='inline';videoEvents.webkitpresentationmodechanged();
 assert.equal(video.paused,true);
 assert.equal(sent.at(-1).active,false);
 new vm.Script(floatingCommand('"</script>', 'enter'));
});

 test('inline presentation notifications do not pause a video that never entered PiP',()=>{
 const handlers={};const video={paused:false,ended:false,readyState:4,webkitPresentationMode:'inline',pause(){this.paused=true},addEventListener:(name,fn)=>handlers[name]=fn};
 vm.runInNewContext(floatingPlaybackScript('key'),{window:{addEventListener(){},ReactNativeWebView:{postMessage(){}}},document:{hidden:true,querySelectorAll:()=>[video]},frames:[],MutationObserver:class{observe(){}},WeakSet});
 handlers.webkitpresentationmodechanged();assert.equal(video.paused,false);
 video.webkitPresentationMode='picture-in-picture';handlers.webkitpresentationmodechanged();video.webkitPresentationMode='inline';handlers.webkitpresentationmodechanged();assert.equal(video.paused,true);
 });

test("Snapchat disables looping and reports one finish when auto-advance is enabled", () => {
  const sent = [], events = {}, videoEvents = {};
  const video = {
    loop: true,
    paused: false,
    ended: false,
    webkitPresentationMode: "inline",
    addEventListener(name, handler) { (videoEvents[name] ||= []).push(handler); },
  };
  const window = {
    ReactNativeWebView: { postMessage: (value) => sent.push(JSON.parse(value)) },
    addEventListener(name, handler) { events[name] = handler; },
  };
  const document = { querySelectorAll: () => [video] };
  vm.runInNewContext(floatingPlaybackScript("snap-test", true), {
    window, document, frames: [], MutationObserver: class { observe() {} },
  });
  const command = (command) => events.message({ data: { type: "noor:floating-command", key: "snap-test", command } });
  const finish = () => videoEvents.ended.forEach((handler) => handler());
  finish();
  assert.equal(video.loop, true);
  assert.equal(sent.filter((event) => event.ended).length, 0);
  command("snap-autonext-on");
  assert.equal(video.loop, false);
  finish();
  assert.equal(sent.filter((event) => event.ended).length, 1);
  command("snap-autonext-off");
  assert.equal(video.loop, true);
  finish();
  assert.equal(sent.filter((event) => event.ended).length, 1);
});

test('play intent while buffering does not announce media readiness; decoded playback does',()=>{
 const sent=[],events={};const video={paused:false,ended:false,readyState:0,webkitPresentationMode:'inline',addEventListener(name,fn){events[name]=fn}};
 vm.runInNewContext(floatingPlaybackScript('startup'),{window:{addEventListener(){},ReactNativeWebView:{postMessage(value){sent.push(JSON.parse(value))}}},document:{querySelectorAll:()=>[video]},frames:[],MutationObserver:class{observe(){}},WeakSet});
 assert.equal(sent.at(-1).playing,true);assert.equal(sent.at(-1).mediaReady,false);
 events.play();assert.equal(sent.at(-1).mediaReady,false);
 video.readyState=3;events.playing();assert.equal(sent.at(-1).mediaReady,true);
 video.paused=true;events.pause();assert.equal(sent.at(-1).playing,false);
});
