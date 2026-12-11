import { playerLoading } from "./player-loading.js";

// Keep the video surface unobstructed so provider captions remain readable.
// Islamyfit controls overlay the full-size player without resizing its video.
export function youtubePlayer(remoteId, publicBase, autoplay = true, videoId = null, initial = false, warm = false, continuePreparedBuffer = false) {
  const safeJson = (value) => JSON.stringify(value).replace(/</g, "\\u003c");
  const initialUrl = new URL("https://www.youtube.com/embed/" + encodeURIComponent(remoteId));
  for (const [key,value] of Object.entries({enablejsapi:1,autoplay:autoplay?1:0,playsinline:1,controls:0,rel:0,origin:publicBase})) initialUrl.searchParams.set(key,String(value));
  const initialPlayer = initial ? `<iframe id="youtube-player" title="YouTube video player" src="${initialUrl.href.replace(/&/g,"&amp;")}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>` : '<div id="youtube-player"></div>';
  return `<section id="youtube-shell"><div id="youtube-screen">${initialPlayer}</div>
<div id="noor-controls" aria-label="Video controls">
<button id="toggle" aria-label="Play video" disabled>▶</button>
<span id="elapsed">0:00</span><input id="seek" aria-label="Seek video" type="range" min="0" max="100" value="0" step="0.1" disabled><span id="duration">0:00</span>
<select id="speed" aria-label="Playback speed" disabled><option value="1">1×</option></select>
<button id="quality" aria-label="Show video quality settings" aria-pressed="false" disabled>Quality</button>
<button id="mute" aria-label="Mute video" disabled>♪</button><button id="more" aria-label="More playback controls" aria-expanded="false">⋯</button>
<button id="fullscreen" aria-label="Enter fullscreen">⛶</button></div>
<button id="controls-trigger" aria-label="Show playback controls">⋯</button>
<button id="start-play" aria-label="Play with sound">▶</button><p id="playback-status" role="status" ${autoplay ? "data-loading" : ""}>Connecting video…</p>${playerLoading("playback-status")}</section>
<style>
#start-play{display:none;position:absolute;left:calc(50% - 30px);top:calc(50% - 30px);width:60px;height:60px;border:0;border-radius:50%;background:#111C;color:#fff;font-size:30px;cursor:pointer}.web-host #youtube-shell.needs-play #start-play,.web-host #youtube-shell.ended #start-play{display:block}.web-host #youtube-shell.ended #youtube-screen iframe{opacity:0}
#youtube-shell{position:relative;width:100%;height:100%;background:#000}
#youtube-screen{position:absolute;inset:0;min-height:200px}#youtube-screen[hidden]{display:none}#youtube-screen iframe,#youtube-player{width:100%;height:100%}
.web-host #youtube-screen:not(.quality-settings) iframe{pointer-events:none}
.web-host #youtube-screen:not(.video-ready):not(.quality-settings) iframe{opacity:0}
#noor-controls{position:absolute;left:12px;right:76px;bottom:138px;border-radius:12px;visibility:hidden;opacity:0;pointer-events:none;transition:opacity .15s;display:flex;align-items:center;gap:4px;min-height:52px;padding:4px 10px;color:#ddd;background:#0008;font-size:11px;font-variant-numeric:tabular-nums}
#noor-controls button{border:0;border-radius:50%;background:transparent;color:white;min-width:28px;min-height:40px;font-size:20px;cursor:pointer}#noor-controls #quality{font-size:11px;border-radius:8px;padding:0 6px}
#noor-controls button:disabled{opacity:.4}#noor-controls button:focus-visible,#seek:focus-visible{outline:2px solid #45d6c5;outline-offset:2px}
#seek{flex:1;min-width:24px;accent-color:#45d6c5;cursor:pointer}#playback-status{position:absolute;left:12px;right:76px;bottom:190px;margin:0;padding:0 10px 6px;min-height:18px;font-size:11px;color:#aaa}#playback-status:empty{display:none}
#youtube-shell.controls-visible #noor-controls{visibility:visible;opacity:1;pointer-events:auto}
#controls-trigger{position:absolute;left:12px;bottom:138px;width:40px;height:40px;border:0;border-radius:20px;background:#0008;color:white;font-size:22px}
#youtube-shell.controls-visible #controls-trigger{display:none}
#noor-controls:not(.expanded) #speed,#noor-controls:not(.expanded) #quality{display:none}
#noor-controls.expanded{flex-wrap:wrap}
#noor-controls.expanded::before{content:'';flex-basis:100%;order:1}
#speed,#quality{order:2}
.native-fullscreen #noor-controls,#youtube-shell:fullscreen #noor-controls{left:max(12px,env(safe-area-inset-left));right:max(12px,env(safe-area-inset-right));bottom:max(12px,env(safe-area-inset-bottom))}
.native-fullscreen #playback-status,#youtube-shell:fullscreen #playback-status{bottom:70px}
@media(max-height:600px){#noor-controls,#controls-trigger{bottom:110px}#playback-status{bottom:162px}.native-fullscreen #noor-controls,#youtube-shell:fullscreen #noor-controls{bottom:12px}}

</style><script>
(()=>{
let remoteId=${safeJson(remoteId)},appVideoId=${safeJson(videoId)},apiLoaded=false;
let playRequested=${autoplay ? "true" : "false"}||Boolean(window.ReactNativeWebView&&window.noorPlaybackOwned),player,ready=false,seeking=false,ended=false,qualitySettings=false,resume=null,mutedAutoplayTried=false,autoplayMuted=false,blockedBeforeReady=false,hasPlayed=false,startRetry,reconnectTimer,mediaRetry=false,activationStarted=false;
const send=data=>{if(window.ReactNativeWebView)window.ReactNativeWebView.postMessage(JSON.stringify(data));else window.parent.postMessage(data,${safeJson(publicBase)});};
// Ready/cued is not media-ready. Brief muted playback requests the actual
// next clip, then pause (never stop/reload) to retain its startup buffer.
let preparationStarted=false,preparationTimer,preparationAnnounced=false,ownedAutoplayRetried=false;
let resumeRequired=false;
function pauseForPreparation(){
  resumeRequired=true;
  player.pauseVideo();
}
function prepareMedia(){
  if(!window.ReactNativeWebView||!window.noorPrepareYoutubeMedia||playRequested||preparationStarted||!ready)return;
  preparationStarted=true;
  player.mute();
  player.playVideo();
  preparationTimer=setTimeout(()=>{
    if(!playRequested){pauseForPreparation();send({type:'noor:prepared',buffered:player.getVideoLoadedFraction?.()||0,complete:false})}
  },8000);
}
function pausePreparedMedia(){
  if(playRequested)return false;
  if(player.getPlayerState?.()===1){
    clearTimeout(preparationTimer);
    if(window.noorHoldYoutubeFrame){
      if(!preparationAnnounced){preparationAnnounced=true;send({type:'noor:prepared',buffered:player.getVideoLoadedFraction?.()||0,decoderHeld:true});}
      return true;
    }
    pauseForPreparation();
    // Rewind without replacing the video. Keep further media requests enabled;
    // allowSeekAhead=false can strand WebKit at the initial buffered range.
    player.seekTo?.(0,true);
    send({type:'noor:prepared',buffered:player.getVideoLoadedFraction?.()||0,complete:(player.getVideoLoadedFraction?.()||0)>0});
  }
  return true;
}
window.noorPreparedHeld=held=>{
  if(playRequested)return;
  window.noorHoldYoutubeFrame=held;
  if(held){clearTimeout(preparationTimer);pauseForPreparation();${continuePreparedBuffer ? 'player.seekTo?.(0,true);' : ''}preparationAnnounced=true;send({type:'noor:prepared',buffered:player.getVideoLoadedFraction?.()||0,complete:true,decoderHeld:true});}
  else pausePreparedMedia();
};
function stopNativeStartup(){clearTimeout(reconnectTimer)}
function watchNativeStartup(){
  if(!window.ReactNativeWebView||hasPlayed||reconnectTimer!=null)return;
  reconnectTimer=setTimeout(()=>{
    if(!ready||hasPlayed)return;
    if([-1,2,5].includes(player.getPlayerState?.())){
      if(!window.noorPlaybackOwned&&!mutedAutoplayTried&&player.mute){
        mutedAutoplayTried=true;
        autoplayMuted=true;
        player.mute();
      }
      player.playVideo?.();
    }
  },2200);
}
function playOnActivation(restoring=false){
  const native=Boolean(window.ReactNativeWebView);
  // Autoplay can precede IFrame API attachment. Adopt that foreground state
  // only when we haven't since requested a pause that the API may not reflect.
  if(playRequested&&!hasPlayed&&!resumeRequired&&player.getPlayerState?.()===1){
    hasPlayed=true;stopNativeStartup();clearTimeout(startRetry);
    send({type:'noor:playback-state',playing:true});
  }
  if(native&&activationStarted)return;
  activationStarted=true;
  ownedAutoplayRetried=false;
  clearTimeout(preparationTimer);
  if(preparationStarted||window.noorPlaybackOwned){
    player.unMute();
    if(player.getVolume?.()===0)player.setVolume?.(100);
  }
  watchNativeStartup();
  if(resumeRequired||(preparationStarted&&!window.noorHoldYoutubeFrame)||!native||player.getPlayerState?.()!==1)player.playVideo?.();
  if(!native||hasPlayed||startRetry!=null)return;
  startRetry=setTimeout(()=>{if(ready&&!hasPlayed&&[-1,2,5].includes(player.getPlayerState?.())){
    if(!window.noorPlaybackOwned&&!mutedAutoplayTried&&player.mute){
      mutedAutoplayTried=true;
      autoplayMuted=true;
      player.mute();
    }
    // An unstarted player can already be working on the original cue.
    // Reload only if it is still unstarted after the automatic play request.
    if(${!autoplay}&&!restoring&&player.getPlayerState?.()===-1&&player.loadVideoById)
      player.loadVideoById(remoteId,0);
    else player.playVideo?.();
  }},900);
}
window.noorSuspend=(mediaFenced=false)=>{playRequested=false;activationStarted=false;hasPlayed=false;resumeRequired=true;clearTimeout(startRetry);clearTimeout(preparationTimer);stopNativeStartup();reconnectTimer=null;if(ready&&!mediaFenced){player.mute?.();player.pauseVideo?.()}};
window.noorResume=()=>{if(ready&&playRequested&&window.noorPlaybackOwned&&!ended){player.unMute?.();player.playVideo()}};
window.noorPlay=()=>{if(playRequested&&!window.ReactNativeWebView)return;playRequested=true;${warm ? 'mountInitialFrame();maybeCreate();' : ''}if(ready&&!hasPlayed)playOnActivation()};
if(!window.ReactNativeWebView&&${!autoplay}){
  let parentOrigin=${safeJson(publicBase)};
  if(document.referrer){try{parentOrigin=new URL(document.referrer).origin}catch{}}
  window.addEventListener('message',event=>{
    if(event.source===window.parent&&event.origin===parentOrigin&&event.data?.type==='noor:play')
      window.noorPlay();
  });
}
const el=id=>document.getElementById(id),toggle=el('toggle'),mute=el('mute'),seek=el('seek'),status=el('playback-status');
let controlsVisible=false,hideControlsTimer;
function hideControls(){controlsVisible=false;el('youtube-shell').classList.toggle('controls-visible',false);el('noor-controls').classList.toggle('expanded',false);el('more').setAttribute('aria-expanded','false')}
function showControls(){controlsVisible=true;el('youtube-shell').classList.toggle('controls-visible',true);clearTimeout(hideControlsTimer);hideControlsTimer=setTimeout(hideControls,3500)}
window.noorShowControls=showControls;
function restoreAutoplaySound(){if(!ready||!autoplayMuted)return;
  autoplayMuted=false;
  player.unMute();
  if(player.getVolume?.()===0)player.setVolume?.(100);
  if(el('youtube-shell').classList.contains('needs-play'))player.playVideo();
  render()}
window.noorRestoreSound=restoreAutoplaySound;
window.addEventListener('message',e=>{if(e.source===window.parent&&e.origin===${safeJson(publicBase)}&&e.data?.type==='noor:restore-sound')restoreAutoplaySound()});
document.addEventListener('pointerup',e=>{if(e.isTrusted&&!e.target.closest('#mute'))restoreAutoplaySound()},{capture:true});
document.addEventListener('keydown',e=>{if(e.isTrusted)restoreAutoplaySound()},{capture:true});
let swipeStart=null;
document.addEventListener('pointerdown',e=>{swipeStart=e.isPrimary&&!e.target.closest('button,input,select,a')?{x:e.clientX,y:e.clientY}:null},{capture:true});
document.addEventListener('pointerup',e=>{if(!swipeStart)return;const dx=e.clientX-swipeStart.x,dy=e.clientY-swipeStart.y;swipeStart=null;if(Math.abs(dy)>55&&Math.abs(dy)>Math.abs(dx)){e.stopImmediatePropagation();send({type:'noor:gesture',direction:dy<0?'next':'previous'})}},{capture:true});
document.addEventListener('pointercancel',()=>{swipeStart=null},{capture:true});
window.noorToggleControls=()=>{if(controlsVisible)hideControls();else showControls()};
el('controls-trigger').onclick=()=>{if(autoplayMuted&&ready){autoplayMuted=false;player.unMute();render()}window.noorToggleControls()};el('start-play').onclick=()=>{if(ready){player.unMute();if(ended){ended=false;player.seekTo(0,true)}player.playVideo()}};
if(window.ReactNativeWebView)document.documentElement?.classList.add('native-host');else document.documentElement?.classList.add('web-host');
document.addEventListener('pointerup',e=>{if(e.target.closest('#noor-controls'))showControls();else if(!window.ReactNativeWebView&&!e.target.closest('button,input,select,a'))window.noorToggleControls()});
el('more').onclick=()=>{const expanded=el('more').getAttribute('aria-expanded')!=='true';el('more').setAttribute('aria-expanded',String(expanded));el('noor-controls').classList.toggle('expanded',expanded)};
const time=n=>{n=Math.max(0,Math.floor(n||0));return Math.floor(n/60)+':'+String(n%60).padStart(2,'0')};
function render(){if(!ready||!toggle.isConnected)return;const playing=player.getPlayerState()===1;toggle.textContent=playing?'Ⅱ':'▶';toggle.setAttribute('aria-label',playing?'Pause video':'Play video');const muted=player.isMuted();el('youtube-shell').classList.toggle('autoplay-muted',autoplayMuted&&muted);mute.textContent=muted?'♩':'♪';mute.setAttribute('aria-label',muted?'Unmute video':'Mute video');mute.setAttribute('aria-pressed',String(muted));const duration=player.getDuration()||0;el('elapsed').textContent=time(player.getCurrentTime());el('duration').textContent=time(duration);if(!seeking){seek.max=String(duration||100);seek.value=String(player.getCurrentTime()||0)}seek.disabled=!duration;}
el('speed').onchange=()=>{if(ready){player.setPlaybackRate(Number(el('speed').value));try{localStorage.setItem('islamyfit-speed',el('speed').value)}catch{}}};
toggle.onclick=()=>{if(!ready)return;player.getPlayerState()===1?player.pauseVideo():player.playVideo()};
mute.onclick=()=>{
  if(!ready)return;
  if(autoplayMuted&&player.isMuted()){restoreAutoplaySound();return;}
  autoplayMuted=false;
  if(player.isMuted()){player.unMute();if(player.getVolume?.()===0)player.setVolume?.(100)}
  else player.mute();
  render();
};
seek.oninput=()=>{seeking=true;el('elapsed').textContent=time(Number(seek.value))};
seek.onchange=()=>{if(ready){ended=false;el('youtube-shell').classList.toggle('ended',false);player.seekTo(Number(seek.value),true)}seeking=false;render()};
el('fullscreen').onclick=async()=>{if(window.ReactNativeWebView&&window.noorNativeFullscreenEnabled){send({type:'noor:fullscreen'});return;}try{if(document.fullscreenElement)await document.exitFullscreen();else if(el('youtube-shell').requestFullscreen){await el('youtube-shell').requestFullscreen();await screen.orientation?.lock?.('landscape').catch(()=>{});}else status.textContent='Fullscreen is unavailable in this browser.';}catch{status.textContent='Fullscreen is unavailable in this browser.'}};
document.addEventListener('fullscreenchange',()=>el('fullscreen').setAttribute('aria-label',document.fullscreenElement?'Exit fullscreen':'Enter fullscreen'));
el('quality').onclick=()=>{if(!ready)return;resume={time:player.getCurrentTime(),playing:player.getPlayerState()===1,rate:player.getPlaybackRate(),muted:player.isMuted()};qualitySettings=!qualitySettings;el('quality').setAttribute('aria-pressed',String(qualitySettings));el('quality').textContent=qualitySettings?'Done':'Quality';el('youtube-screen').classList.toggle('quality-settings',qualitySettings);ready=false;player.destroy();if(!el('youtube-player')){const target=document.createElement('div');target.id='youtube-player';el('youtube-screen').prepend(target);}createPlayer();};
function createPlayer(){
  mutedAutoplayTried=false;
  let appliedCaptionDefault=false;
  function applyCaptionDefault(event){
    if(qualitySettings||appliedCaptionDefault)return;
    const target=event.target;
    if(!target.getOptions?.().includes('captions')||!target.unloadModule)return;
    appliedCaptionDefault=true;
    target.unloadModule('captions');
  }
  const options={host:window.ReactNativeWebView?'https://www.youtube.com':'https://www.youtube-nocookie.com',videoId:${warm ? 'remoteId' : safeJson(remoteId)},width:'100%',height:'100%',playerVars:{...(!window.ReactNativeWebView?{playlist:remoteId,loop:0}:{}),controls:qualitySettings?1:0,start:resume?Math.floor(resume.time):0,playsinline:1,autoplay:window.ReactNativeWebView?${autoplay ? 1 : 0}:0,rel:0,origin:${safeJson(publicBase)}},events:{onApiChange:applyCaptionDefault,onReady:()=>{ready=true;prepareMedia();
  if(window.ReactNativeWebView&&playRequested&&!resume){
    if(blockedBeforeReady){mutedAutoplayTried=true;autoplayMuted=true;player.mute?.();}
    playOnActivation();
  }
  el('quality').disabled=false;toggle.disabled=false;mute.disabled=false;const rates=player.getAvailablePlaybackRates?.()||[1];el('speed').innerHTML=rates.map(rate=>'<option value="'+rate+'">'+rate+'×</option>').join('');el('speed').value=String(player.getPlaybackRate?player.getPlaybackRate():1);el('speed').disabled=rates.length<2;try{const preferred=Number(localStorage.getItem('islamyfit-speed'));if(rates.includes(preferred))player.setPlaybackRate(preferred)}catch{}const restoring=!!resume;if(restoring)activationStarted=false;const shouldAutoplay=resume?resume.playing:playRequested;if(resume){player.seekTo(resume.time,true);player.setPlaybackRate(resume.rate);if(resume.muted)player.mute();else player.unMute();if(!resume.playing)player.pauseVideo();resume=null;}if(shouldAutoplay){if(blockedBeforeReady){mutedAutoplayTried=true;autoplayMuted=true;player.mute?.();}else if(!window.ReactNativeWebView&&!restoring&&!mutedAutoplayTried){player.unMute?.();if(player.getVolume?.()===0)player.setVolume?.(100)}playOnActivation(restoring);}status.removeAttribute('data-loading');status.textContent=qualitySettings?'Use the video’s settings gear to choose Quality. Higher resolutions appear when available.':'';render()},onPlaybackRateChange:event=>{el('speed').value=String(event.data)},onStateChange:event=>{if(window.ReactNativeWebView&&!playRequested){pausePreparedMedia();return;}if(event.data===1||event.data===2)el('youtube-screen').classList.toggle('video-ready',true);if(event.data===1){resumeRequired=false;hasPlayed=true;stopNativeStartup();clearTimeout(startRetry);el('youtube-shell').classList.toggle('needs-play',false);el('youtube-shell').classList.toggle('ended',false);el('start-play').setAttribute('aria-label','Play with sound');}status.toggleAttribute('data-loading',event.data===3);send({type:'noor:playback-state',playing:event.data===1});if(event.data===1)ended=false;if(event.data===0&&hasPlayed&&!ended){ended=true;if(!window.ReactNativeWebView){el('youtube-shell').classList.toggle('ended',true);el('start-play').setAttribute('aria-label','Replay video');}send({type:'noor:ended'})}status.textContent=event.data===3?'Loading…':qualitySettings?'Use the video’s settings gear to choose Quality. Higher resolutions appear when available.':'';render()},onAutoplayBlocked:()=>{if(window.noorPlaybackOwned){if(player?.getPlayerState?.()!==1&&!ownedAutoplayRetried){ownedAutoplayRetried=true;player.unMute?.();player.playVideo?.();}return;}if(window.ReactNativeWebView&&!playRequested){clearTimeout(preparationTimer);send({type:'noor:prepared',buffered:0,complete:false});return;}if(ready&&player.getPlayerState()===1)return;if(!ready){blockedBeforeReady=true;return;}if(mutedAutoplayTried){el('youtube-shell').classList.toggle('needs-play',true);status.textContent='';return;}mutedAutoplayTried=true;autoplayMuted=true;player.mute();player.playVideo();status.textContent='';showControls();render()},onError:event=>{status.removeAttribute('data-loading');const code=Number(event.data);if(code===5&&window.ReactNativeWebView){stopNativeStartup();if(!mediaRetry&&playRequested){mediaRetry=true;status.textContent='Reconnecting…';player.loadVideoById(remoteId,player.getCurrentTime?.()||0);}else{status.textContent='Could not start this video.';el('youtube-shell').classList.toggle('needs-play',true);}return;}if(window.ReactNativeWebView&&appVideoId&&[2,100,101,150].includes(code)){stopNativeStartup();status.textContent='This video is unavailable here.';el('youtube-screen').setAttribute('hidden','');if([100,101,150].includes(code))fetch('/api/videos/'+encodeURIComponent(appVideoId)+'/verify-playback',{method:'POST'}).catch(()=>{});return;}ready=false;stopNativeStartup();status.textContent='This video cannot play here. Moving to the next video…';toggle.disabled=true;seek.disabled=true;if([2,5,100,101,150].includes(code)){el('youtube-screen').setAttribute('hidden','');const data={type:'noor:playback-error',code};if(window.ReactNativeWebView)window.ReactNativeWebView.postMessage(JSON.stringify(data));else window.parent.postMessage(data,${safeJson(publicBase)});}else status.textContent='Could not connect to the player. Please try another video.';}}};
  player=new YT.Player('youtube-player',${warm}&&!qualitySettings&&el('youtube-player')?.tagName==='IFRAME'?{events:options.events}:options);
}
function maybeCreate(){if(apiLoaded&&remoteId&&!player${warm ? "&&el('youtube-player')?.tagName==='IFRAME'" : ''})createPlayer()}
window.onYouTubeIframeAPIReady=()=>{apiLoaded=true;maybeCreate()};
${warm ? `let requestedId=null;
function mountInitialFrame(){
 if(!remoteId||!window.ReactNativeWebView||!window.noorPlaybackOwned||!playRequested)return;
 const target=el('youtube-player');
 if(!target||target.tagName==='IFRAME')return;
 const src=new URL('https://www.youtube.com/embed/'+encodeURIComponent(remoteId));
 const active=Boolean(window.ReactNativeWebView&&window.noorPlaybackOwned&&playRequested);
 for(const [key,value] of Object.entries({enablejsapi:1,autoplay:active?1:0,playsinline:1,controls:0,rel:0,origin:${safeJson(publicBase)}}))src.searchParams.set(key,String(value));
 const frame=document.createElement('iframe');frame.id='youtube-player';frame.title='YouTube video player';frame.src=src.href;
 frame.allow='autoplay; encrypted-media; picture-in-picture; fullscreen';frame.allowFullscreen=true;frame.referrerPolicy='strict-origin-when-cross-origin';
 window.noorQaPlayback?.({stage:'initial-iframe',autoplay:active});
 target.replaceWith(frame);
}
window.noorLoadYoutube=async (id,validatedRemoteId)=>{
 if(player||requestedId||typeof id!=='string'||!id||id.length>200)return;
 requestedId=id;
 try{
  let data;
  if(typeof validatedRemoteId==='string'&&/^[-_a-zA-Z0-9]{11}$/.test(validatedRemoteId))data={remoteId:validatedRemoteId};
  else {const response=await fetch('/api/playback/youtube/'+encodeURIComponent(id));
  if(!response.ok)throw Error('unavailable');
  data=await response.json();}
  if(typeof data.remoteId!=='string'||!/^[-_a-zA-Z0-9]{11}$/.test(data.remoteId))throw Error('invalid');
  remoteId=data.remoteId;appVideoId=id;window.noorCurrentVideoId=id;window.noorQaPlayback?.({stage:'video-resolved',owned:!!window.noorPlaybackOwned,playRequested});mountInitialFrame();maybeCreate();
 }catch{status.textContent='This video is unavailable here.';send({type:'noor:playback-error',code:100})}
};
send({type:'noor:shell-ready'});` : ''}
const script=document.createElement('script');script.src='https://www.youtube.com/iframe_api';script.onerror=()=>{status.textContent='Could not connect to YouTube. Please try another video.'};document.head.appendChild(script);
let startupTicks=0;
const timer=setInterval(()=>{
  render();
  if(!window.ReactNativeWebView||!playRequested||hasPlayed)return;
  const buffering=player?.getPlayerState?.()===3;
  if(++startupTicks===20&&!buffering){status.removeAttribute('data-loading');status.textContent='YouTube did not start this video.';}
},500);window.addEventListener('pagehide',()=>{clearTimeout(preparationTimer);stopNativeStartup();clearTimeout(startRetry);clearInterval(timer);clearTimeout(hideControlsTimer);if(player&&player.destroy)player.destroy()});
})();</script>`;
}
