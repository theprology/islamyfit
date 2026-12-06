import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {snapchatAudioScript} from '../../../apps/mobile/src/lib/snapchat-audio.ts';
function setup(host='www.snapchat.com'){
 const events={},tasks=[];let clicks=0,userClick;
 const video={muted:true,defaultMuted:true,paused:true,readyState:0,addEventListener:(n,f)=>events[n]=f};
 const document={querySelectorAll:()=>[video],querySelector:()=>({click(){clicks++;video.muted=false}}),addEventListener:(n,f)=>{userClick=f}};
 vm.runInNewContext(snapchatAudioScript(),{location:{hostname:host,pathname:'/spotlight/test/embed'},document,WeakSet,MutationObserver:class{observe(){}},setTimeout:f=>tasks.push(f)});
 return {video,events,flush(){while(tasks.length)tasks.shift()()},get clicks(){return clicks},userMute(){userClick({isTrusted:true,target:{closest:()=>({})}});video.muted=true}};
}
test('Snapchat enables sound on first playback and keeps provider mute control in sync',()=>{
 const s=setup();s.flush();assert.equal(s.clicks,0);
 s.video.readyState=4;s.video.paused=false;s.events.playing();s.flush();assert.equal(s.video.muted,false);assert.equal(s.clicks,1);
 s.userMute();s.events.playing();s.flush();assert.equal(s.video.muted,true);assert.equal(s.clicks,1);
});
test('a deliberate mute before playback is respected',()=>{const s=setup();s.userMute();s.video.readyState=4;s.video.paused=false;s.events.playing();s.flush();assert.equal(s.video.muted,true);assert.equal(s.clicks,0)});
test('audio adjustment is scoped to Snapchat embeds',()=>{const s=setup('www.youtube.com');s.flush();assert.equal(s.events.playing,undefined);assert.equal(s.clicks,0)});
