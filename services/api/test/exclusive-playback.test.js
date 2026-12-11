import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { ExclusivePlayback } from '../../../apps/mobile/src/lib/exclusive-playback.ts';
import { audioOwnershipScript, createAudioSurface } from '../../../apps/mobile/src/lib/audio-ownership.ts';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('a new player cannot become audible before the old player acknowledges revocation',async()=>{
 const gate=new ExclusivePlayback(),calls=[];let stop;
 const a={key:'a',ready:Promise.resolve(),grant:()=>calls.push('a plays'),revoke:()=>new Promise(r=>{calls.push('a stopping');stop=r})};
 const b={key:'b',ready:Promise.resolve(),grant:()=>calls.push('b plays'),revoke:async()=>{calls.push('b stopped')}};
 await gate.claim(a);const next=gate.claim(b);await tick();assert.deepEqual(calls,['a plays','a stopping']);stop();await next;assert.equal(calls.at(-1),'b plays');
});
test('rapid swipes cancel stale grants and a missing stop acknowledgement fails closed',async()=>{
 const gate=new ExclusivePlayback(),calls=[];let stop;
 const a={key:'a',ready:Promise.resolve(),grant:()=>calls.push('a'),revoke:()=>new Promise(r=>stop=r)};
 const b={key:'b',ready:Promise.resolve(),grant:()=>calls.push('b'),revoke:async()=>{}};
 const c={...b,key:'c',grant:()=>calls.push('c')};
 await gate.claim(a);const second=gate.claim(b);await tick();const third=gate.claim(c);stop();await Promise.all([second,third]);assert.deepEqual(calls,['a','c']);
 const broken={...a,key:'broken',revoke:async()=>{throw Error('not silenced')}};
 await gate.claim(broken);await assert.rejects(gate.claim(b),/not silenced/);assert.equal(calls.includes('b'),false);
});
test('preloaded media cannot unmute, and revoked media cannot restart from a delayed provider command',()=>{
 const handlers={},listeners={},messages=[];let paused=false;
 const video={muted:false,volume:1,get paused(){return paused},pause(){paused=true},addEventListener(t,f){handlers[t]=f}};
 const document={querySelectorAll:()=>[video]};
 const window={frames:[],addEventListener(t,f){listeners[t]=f},webkit:{messageHandlers:{ReactNativeWebView:{postMessage(x){messages.push(JSON.parse(x))}}}}};
 window.top=window;window.noorPlay=()=>{};window.noorSuspend=mediaFenced=>assert.equal(mediaFenced,true);
 vm.runInNewContext(audioOwnershipScript('key'),{window,document,MutationObserver:class{observe(){}}});
 assert.equal(video.muted,true);assert.equal(video.volume,0);assert.equal(paused,false,'muted preparation may load media');
 video.muted=false;video.volume=1;handlers.volumechange();assert.equal(video.muted,true);assert.equal(video.volume,0);
 window.noorSetPlaybackOwnership(true,'grant-1');assert.equal(video.muted,false);assert.equal(video.volume,1);
 window.noorSetPlaybackOwnership(false,'revoke-2');assert.equal(paused,true);assert.equal(video.muted,true);
 paused=false;video.muted=false;video.volume=1;handlers.play();assert.equal(paused,true);assert.equal(video.muted,true);assert.equal(video.volume,0);
 assert.ok(messages.some(x=>x.type==='noor:audio-ack'&&x.request==='revoke-2'));
});
test('swiping away from a player that never became ready does not block the next clip',async()=>{
 const gate=new ExclusivePlayback(),calls=[];
 const stuck={key:'stuck',ready:new Promise(()=>{}),grant:()=>calls.push('stuck'),revoke:async()=>{}};
 const good={...stuck,key:'good',ready:Promise.resolve(),grant:()=>calls.push('good')};
 const first=gate.claim(stuck);await tick();const second=gate.claim(good);await Promise.all([first,second]);assert.deepEqual(calls,['good']);
});
test('the property fence rejects an inactive provider unmute synchronously',()=>{
 const state=new WeakMap();
 class Media {constructor(){state.set(this,{muted:false,volume:1})}play(){return Promise.resolve()}pause(){}addEventListener(){}}
 for(const p of ['muted','volume'])Object.defineProperty(Media.prototype,p,{configurable:true,get(){return state.get(this)[p]},set(v){state.get(this)[p]=v}});
 const video=new Media();const window={frames:[],addEventListener(){},webkit:{messageHandlers:{ReactNativeWebView:{postMessage(){}}}}};window.top=window;
 vm.runInNewContext(audioOwnershipScript('property-key'),{window,HTMLMediaElement:Media,document:{querySelectorAll:()=>[video]},MutationObserver:class{observe(){}}});
 video.muted=false;video.volume=1;assert.equal(video.muted,true);assert.equal(video.volume,0);
 window.noorSetPlaybackOwnership(true,'grant-1');assert.equal(video.muted,false);assert.equal(video.volume,1);
 window.noorSetPlaybackOwnership(false,'revoke-2');video.muted=false;video.volume=1;assert.equal(video.muted,true);assert.equal(video.volume,0);
});
test('a stop acknowledgement waits for every registered provider frame',()=>{
 const listeners={},messages=[],commands=[];
 const child={postMessage(data){commands.push(data)}};
 const window={frames:[child],addEventListener(t,f){listeners[t]=f},webkit:{messageHandlers:{ReactNativeWebView:{postMessage(x){messages.push(JSON.parse(x))}}}}};window.top=window;
 vm.runInNewContext(audioOwnershipScript('tree'),{window,document:{querySelectorAll:()=>[]},MutationObserver:class{observe(){}}});
 listeners.message({source:child,data:{type:'noor:audio-hello',key:'tree',frame:'child'}});
 window.noorSetPlaybackOwnership(false,'revoke-9');
 assert.equal(messages.some(m=>m.request==='revoke-9'),false);
 listeners.message({source:{},data:{type:'noor:audio-child-ack',key:'tree',request:'revoke-9'}});
 assert.equal(messages.some(m=>m.request==='revoke-9'),false);
 listeners.message({source:child,data:{type:'noor:audio-child-ack',key:'tree',request:'revoke-9'}});
 assert.equal(messages.some(m=>m.type==='noor:audio-ack'&&m.request==='revoke-9'),true);
 assert.equal(commands.at(-1).active,false);
});
test('audio routing preparation completes before granting audible playback',async()=>{
 const gate=new ExclusivePlayback(),calls=[];let ready;
 const surface={key:'session',ready:Promise.resolve(),prepare:()=>new Promise(r=>{calls.push('configuring');ready=r}),grant:()=>calls.push('audible'),revoke:async()=>{}};
 const claim=gate.claim(surface);await tick();assert.deepEqual(calls,['configuring']);ready();await claim;assert.deepEqual(calls,['configuring','audible']);
});
test('provider unmute/play is issued only after its iframe accepts ownership',()=>{
 const listeners={},calls=[],child={postMessage(){}};
 const window={frames:[child],noorPlay:()=>calls.push('play-with-sound'),addEventListener(t,f){listeners[t]=f},webkit:{messageHandlers:{ReactNativeWebView:{postMessage(){}}}}};window.top=window;
 vm.runInNewContext(audioOwnershipScript('ordered'),{window,document:{querySelectorAll:()=>[]},MutationObserver:class{observe(){}}});
 listeners.message({source:child,data:{type:'noor:audio-hello',key:'ordered',frame:'child'}});
 window.noorSetPlaybackOwnership(true,'grant-1');assert.deepEqual(calls,[],'unmute must not reach an iframe while its guard still rejects sound');
 listeners.message({source:child,data:{type:'noor:audio-child-ack',key:'ordered',request:'grant-1'}});assert.deepEqual(calls,['play-with-sound']);
 window.noorSetPlaybackOwnership(true,'grant-2');window.noorSetPlaybackOwnership(false,'revoke-3');
 listeners.message({source:child,data:{type:'noor:audio-child-ack',key:'ordered',request:'grant-2'}});assert.deepEqual(calls,['play-with-sound'],'a stale grant cannot restart a revoked clip');
});
test('prepared-frame holding restores the original rate only when the surface owns audio',()=>{
 const handlers={};let paused=false;
 const video={tagName:'VIDEO',readyState:4,playbackRate:1.25,currentTime:0.08,muted:false,volume:1,get paused(){return paused},pause(){paused=true},addEventListener(t,f){handlers[t]=f}};
 const window={frames:[],noorHoldYoutubeFrame:true,addEventListener(){},webkit:{messageHandlers:{ReactNativeWebView:{postMessage(){}}}}};window.top=window;
 vm.runInNewContext(audioOwnershipScript('held'),{window,document:{querySelectorAll:()=>[video]},MutationObserver:class{observe(){}}});
 assert.equal(video.playbackRate,0);assert.equal(video.currentTime,0.08,'holding must retain the decoded frame without a seek that invalidates its media buffer');assert.equal(video.muted,true);assert.equal(paused,false);
 window.noorSetPlaybackOwnership(true,'grant-1');assert.equal(video.playbackRate,1.25);assert.equal(video.muted,false);
 window.noorSetPlaybackOwnership(false,'revoke-2');assert.equal(paused,true);assert.equal(video.muted,true);
});
test('an unsupported decoder hold is attempted once instead of flooding the bridge',()=>{
 const handlers={};let attempts=0;
 const video={tagName:'VIDEO',readyState:4,paused:false,muted:false,volume:1,get playbackRate(){return 1},set playbackRate(v){if(v===0){attempts++;throw Error('unsupported')}},pause(){},addEventListener(t,f){handlers[t]=f}};
 const window={frames:[],noorHoldYoutubeFrame:true,addEventListener(){},webkit:{messageHandlers:{ReactNativeWebView:{postMessage(){}}}}};window.top=window;
 vm.runInNewContext(audioOwnershipScript('unsupported'),{window,document:{querySelectorAll:()=>[video]},MutationObserver:class{observe(){}}});
 handlers.playing();handlers.playing();assert.equal(attempts,1);assert.equal(video.muted,true);
});

test('only a registered iframe can confirm or reject a held decoder',()=>{
 const handlers={},statuses=[],child={postMessage(){}};
 const window={frames:[child],noorPreparedHeld:value=>statuses.push(value),addEventListener(t,f){handlers[t]=f},webkit:{messageHandlers:{ReactNativeWebView:{postMessage(){}}}}};window.top=window;
 vm.runInNewContext(audioOwnershipScript('hold-status'),{window,document:{querySelectorAll:()=>[]},MutationObserver:class{observe(){}}});
 handlers.message({source:child,data:{type:'noor:audio-held',key:'hold-status',held:true}});assert.deepEqual(statuses,[]);
 handlers.message({source:child,data:{type:'noor:audio-hello',key:'hold-status',frame:'child'}});
 handlers.message({source:{},data:{type:'noor:audio-held',key:'hold-status',held:false}});assert.deepEqual(statuses,[]);
 handlers.message({source:child,data:{type:'noor:audio-held',key:'hold-status',held:true}});assert.deepEqual(statuses,[true]);
});


test('screen navigation waits for the mounted player stop acknowledgement before removing it',async()=>{
 const gate=new ExclusivePlayback(),calls=[];let acknowledge;
 const surface={key:'home',ready:Promise.resolve(),grant:()=>calls.push('playing'),revoke:()=>new Promise(resolve=>{calls.push('stopping while mounted');acknowledge=resolve})};
 await gate.claim(surface);
 const leave=gate.stopForNavigation().then(()=>calls.push('screen replaced'));
 await tick();assert.deepEqual(calls,['playing','stopping while mounted']);
 acknowledge();await leave;assert.equal(calls.at(-1),'screen replaced');
 const next={...surface,key:'new-home',grant:()=>calls.push('new home plays'),revoke:async()=>{}};
 await gate.claim(next);assert.equal(calls.at(-1),'new home plays');
});
test('screen navigation cancels a not-yet-ready or preparing player without allowing a stale grant',async()=>{
 for(const phase of ['ready','prepare']){
  const gate=new ExclusivePlayback(),calls=[];let finish;
  const pending=new Promise(resolve=>finish=resolve);
  const surface={key:'home',ready:phase==='ready'?pending:Promise.resolve(),prepare:()=>phase==='prepare'?pending:Promise.resolve(),grant:()=>calls.push('stale grant'),revoke:async()=>calls.push('stop')};
  const claim=gate.claim(surface);await tick();const leave=gate.stopForNavigation();
  if(phase==='ready') { await leave;finish(); } else finish();
  await Promise.all([claim,leave]);assert.deepEqual(calls,[]);
  const next={...surface,key:'next',ready:Promise.resolve(),prepare:async()=>{},grant:()=>calls.push('next')};await gate.claim(next);assert.deepEqual(calls,['next']);
 }
});
test('a missing navigation stop acknowledgement blocks replacement and allows a safe retry',async()=>{
 const gate=new ExclusivePlayback();let attempts=0;
 const surface={key:'home',ready:Promise.resolve(),grant(){},revoke:async()=>{if(++attempts===1)throw Error('no acknowledgement')}};
 await gate.claim(surface);await assert.rejects(gate.stopForNavigation(),/no acknowledgement/);
 await gate.stopForNavigation();assert.equal(attempts,2);
 await gate.stopForNavigation();assert.equal(attempts,2,'an already silenced owner is not revoked again');
});

test('a provider frame that navigates during revoke receives the pending revoke again',()=>{
 const listeners={},messages=[],commands=[],child={postMessage(data){commands.push(data)}};
 const window={frames:[child],addEventListener(t,f){listeners[t]=f},webkit:{messageHandlers:{ReactNativeWebView:{postMessage(x){messages.push(JSON.parse(x))}}}}};window.top=window;
 vm.runInNewContext(audioOwnershipScript('reload'),{window,document:{querySelectorAll:()=>[]},MutationObserver:class{observe(){}}});
 listeners.message({source:child,data:{type:'noor:audio-hello',key:'reload',frame:'first-document'}});
 window.noorSetPlaybackOwnership(true,'grant-1');
 listeners.message({source:child,data:{type:'noor:audio-child-ack',key:'reload',request:'grant-1'}});
 window.noorSetPlaybackOwnership(false,'revoke-2');
 listeners.message({source:child,data:{type:'noor:audio-hello',key:'reload',frame:'replacement-document'}});
 assert.equal(commands.at(-1).request,'revoke-2');assert.equal(commands.at(-1).active,false);
 assert.equal(messages.some(v=>v.request==='revoke-2'),false);
 listeners.message({source:child,data:{type:'noor:audio-child-ack',key:'reload',request:commands.at(-1).request}});
 assert.ok(messages.some(v=>v.type==='noor:audio-ack'&&v.request==='revoke-2'));
});
test('a removed provider frame cannot leave a pending stop blocked, but attached frames still must acknowledge',()=>{
 const listeners={},messages=[],child={postMessage(){}},other={postMessage(){}};let changed;
 const window={frames:[child,other],addEventListener(t,f){listeners[t]=f},webkit:{messageHandlers:{ReactNativeWebView:{postMessage(x){messages.push(JSON.parse(x))}}}}};window.top=window;
 vm.runInNewContext(audioOwnershipScript('removed'),{window,document:{querySelectorAll:()=>[]},MutationObserver:class{constructor(f){changed=f}observe(){}}});
 for(const frame of window.frames)listeners.message({source:frame,data:{type:'noor:audio-hello',key:'removed',frame:'document'}});
 window.noorSetPlaybackOwnership(false,'revoke-3');window.frames=[other];changed();
 assert.equal(messages.some(v=>v.request==='revoke-3'),false);
 listeners.message({source:other,data:{type:'noor:audio-child-ack',key:'removed',request:'revoke-3'}});
 assert.ok(messages.some(v=>v.type==='noor:audio-ack'&&v.request==='revoke-3'));
});

test('native WebKit suspension gates audio handoff without waiting for background iframe JavaScript',async()=>{
 const calls=[];let stopped,resumed,waitForResume=false;
 const a=createAudioSurface('native',async()=>{}, {suspend:()=>new Promise(resolve=>{calls.push('suspending');stopped=resolve}),resume:()=>{calls.push('resuming');return waitForResume?new Promise(resolve=>{resumed=resolve}):Promise.resolve()}});
 a.attach(script=>calls.push(script.includes('false')?'revoke-js':'grant-js'));
 a.message({type:'noor:audio-ready',key:'native'});
 const gate=new ExclusivePlayback();await gate.claim(a);calls.length=0;
 const b={key:'next',ready:Promise.resolve(),grant:()=>calls.push('next-audible'),revoke:async()=>{}};
 const handoff=gate.claim(b);await tick();assert.deepEqual(calls,['revoke-js','suspending']);
 // Native completion proves the previous page cannot restart any media,
 // even if its background JavaScript has not acknowledged the revoke yet.
 stopped();await handoff;assert.equal(calls.at(-1),'next-audible');
 waitForResume=true;const back=gate.claim(a);await tick();assert.equal(calls.at(-1),'resuming');resumed();await back;assert.equal(calls.at(-1),'grant-js');
});
test('native suspension failure cannot grant the next player sound',async()=>{
 const a=createAudioSurface('failed-native',async()=>{}, {suspend:async()=>{throw Error('native stop failed')},resume:async()=>{}});
 a.message({type:'noor:audio-ready',key:a.key});
 const gate=new ExclusivePlayback();await gate.claim(a);let audible=false;
 await assert.rejects(gate.claim({key:'next',ready:Promise.resolve(),grant:()=>{audible=true},revoke:async()=>{}}),/native stop failed/);
 assert.equal(audible,false);
});

test('a swipe overtaking native resume re-suspends that surface before another grant',async()=>{
 const gate=new ExclusivePlayback(),calls=[];let resume,stop;
 const a={key:'a',ready:Promise.resolve(),prepare:()=>new Promise(r=>{calls.push('resuming-a');resume=r}),grant:()=>calls.push('a-audible'),cancelPreparation:()=>new Promise(r=>{calls.push('suspending-a');stop=r}),revoke:async()=>{}};
 const first=gate.claim(a);await tick();
 const last=gate.claim({key:'b',ready:Promise.resolve(),grant:()=>calls.push('b-audible'),revoke:async()=>{}});
 resume();await tick();assert.deepEqual(calls,['resuming-a','suspending-a']);stop();await Promise.all([first,last]);assert.deepEqual(calls,['resuming-a','suspending-a','b-audible']);
});
