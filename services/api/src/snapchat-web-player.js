import { playerLoading } from "./player-loading.js";
import { load } from "cheerio";
import { fetchPublicPage } from "./public-web.js";
import { snapchatLink } from "./snapchat-source.js";
const cache = new Map();
const inFlight = new Map();
const esc = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const json = (value) => JSON.stringify(value).replace(/</g, "\\u003c");
// Read only a public, already-approved Spotlight's published embed document.
// The browser streams the video from its original host; no video bytes pass
// through this server and no provider script executes on Islamyfit's origin.
export async function snapchatWebMedia(
  video,
  { fetchPage = fetchPublicPage, now = Date.now() } = {},
) {
  const link = snapchatLink(video.url);
  if (!link?.id || link.id !== video.remote_id)
    throw Error("Invalid Snapchat video.");
  if (fetchPage === fetchPublicPage && cache.get(link.id)?.until > now)
    return cache.get(link.id).media;
  const pooled = fetchPage === fetchPublicPage;
  if (pooled && inFlight.has(link.id)) return inFlight.get(link.id);
  if (pooled && inFlight.size >= 8)
    throw Error("Video connection is busy. Retry shortly.");
  const pending = (async () => {
    const page = await fetchPage(link.embed, { maxBytes: 1000000 });
    if (page.url !== link.embed) throw Error("Snapchat player moved.");
    const $ = load(page.body);
    if ($("video").length !== 1) throw Error("Snapchat video is unavailable.");
    const url = new URL($("video").attr("src") || "");
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      !/(^|\.)sc-cdn\.net$/.test(url.hostname)
    )
      throw Error("Unsupported Snapchat video host.");
    const media = { url: url.href, origin: url.origin };
    if (fetchPage === fetchPublicPage) {
      if (cache.size >= 256) cache.delete(cache.keys().next().value);
      cache.set(link.id, { until: now + 30000, media });
    }
    return media;
  })();
  if (pooled) inFlight.set(link.id, pending);
  try {
    return await pending;
  } finally {
    if (pooled) inFlight.delete(link.id);
  }
}
export function snapchatWebPlayer(media, base, { autoAdvance = false, autoplay = true } = {}) {
  return `<section id="snap-web"><video id="snap-video" src="${esc(media.url)}" ${autoplay ? "autoplay" : ""} playsinline preload="auto"></video><button id="snap-play" aria-label="Pause video">Ⅱ</button><button id="snap-sound" aria-label="Mute video">♪</button><input id="snap-seek" type="range" min="0" max="100" step="0.1" value="0" aria-label="Seek video"><p id="snap-status" role="status" ${autoplay ? "data-loading" : ""}>${autoplay ? "Loading video" : ""}</p>${playerLoading("snap-status")}</section>
<style>#snap-web{position:relative;width:100%;height:100%;background:#000}#snap-video{width:100%;height:100%;object-fit:contain}#snap-web button{position:absolute;border:0;color:#fff;background:#111B;border-radius:50%;width:42px;height:42px;font-size:22px;cursor:pointer}#snap-play{left:14px;bottom:145px}#snap-sound{right:76px;bottom:145px}#snap-seek{position:absolute;left:64px;right:128px;width:calc(100% - 192px);bottom:155px;accent-color:#45d6c5}#snap-status{position:absolute;left:20px;right:76px;bottom:195px;color:white;text-align:center;font:14px system-ui}#snap-web:not(.controls-visible) button,#snap-web:not(.controls-visible) input{opacity:0;pointer-events:none}#snap-web.needs-play #snap-play{opacity:1;pointer-events:auto;left:calc(50% - 28px);bottom:calc(50% - 28px);width:56px;height:56px}.native-fullscreen #snap-play,.native-fullscreen #snap-sound,#snap-web:fullscreen #snap-play,#snap-web:fullscreen #snap-sound{bottom:16px}.native-fullscreen #snap-seek,#snap-web:fullscreen #snap-seek{bottom:26px}</style>
<script>(()=>{const v=document.getElementById('snap-video'),shell=document.getElementById('snap-web'),play=document.getElementById('snap-play'),sound=document.getElementById('snap-sound'),seek=document.getElementById('snap-seek'),status=document.getElementById('snap-status');
const send=data=>{if(window.ReactNativeWebView)window.ReactNativeWebView.postMessage(JSON.stringify(data));else window.parent.postMessage(data,${json(base)})};let timer,start=null,seeking=false,autoNext=${json(autoAdvance)},autoplayMuted=false;
function restoreAutoplaySound(){if(!autoplayMuted)return;autoplayMuted=false;
  v.muted=false;
  v.volume=1;
  if(v.paused&&shell.classList.contains('needs-play'))begin();
  render()}
window.noorRestoreSound=restoreAutoplaySound;
document.addEventListener('pointerup',e=>{if(e.isTrusted&&!e.target.closest('#snap-sound'))restoreAutoplaySound()},{capture:true});
function controls(){shell.classList.add('controls-visible');clearTimeout(timer);timer=setTimeout(()=>shell.classList.remove('controls-visible'),2500)}
function render(){play.textContent=v.paused?'▶':'Ⅱ';play.setAttribute('aria-label',v.paused?'Play video':'Pause video');sound.setAttribute('aria-label',v.muted?'Unmute video':'Mute video');sound.textContent=v.muted?'♩':'♪';if(!seeking)seek.value=String(v.duration?v.currentTime/v.duration*100:0)}
function begin(){autoplayMuted=false;v.muted=false;v.defaultMuted=false;v.volume=1;return v.play().catch(error=>{if(error.name!=='NotAllowedError')throw error;autoplayMuted=true;v.muted=true;controls();return v.play()}).then(()=>{shell.classList.remove('needs-play');status.textContent='';render()}).catch(()=>{shell.classList.add('needs-play');status.removeAttribute('data-loading');status.textContent='';render()})}
v.addEventListener('play',()=>{shell.classList.remove('needs-play');status.textContent='';render()});v.addEventListener('pause',()=>{status.removeAttribute('data-loading');if(status.textContent==='Loading video')status.textContent='';render()});v.addEventListener('timeupdate',render);v.addEventListener('volumechange',render);v.addEventListener('waiting',()=>{if(v.paused)return;status.textContent='Loading video';status.setAttribute('data-loading','')});v.addEventListener('playing',()=>{status.textContent='';status.removeAttribute('data-loading')});v.addEventListener('ended',()=>{if(window.noorSnapchatAutoAdvance)return;if(autoNext)send({type:'noor:ended'});else{v.currentTime=0;v.play().catch(()=>{shell.classList.add('needs-play');render()})}});window.addEventListener('message',e=>{if(e.source!==parent||e.origin!==${json(base)})return;if(e.data?.type==='noor:autonext'&&typeof e.data.enabled==='boolean')autoNext=e.data.enabled;else if(e.data?.type==='noor:restore-sound')restoreAutoplaySound()});v.addEventListener('error',()=>{status.removeAttribute('data-loading');status.textContent='This video could not load. Try another video.';send({type:'noor:playback-error',code:100})});
play.onclick=()=>{if(v.paused)begin();else v.pause();controls()};sound.onclick=()=>{autoplayMuted=false;v.muted=!v.muted;render();controls()};seek.onpointerdown=()=>{seeking=true;controls()};seek.oninput=()=>{if(Number.isFinite(v.duration))v.currentTime=Number(seek.value)*v.duration/100};seek.onchange=()=>{seeking=false;controls()};
v.addEventListener('pointerdown',e=>{start={x:e.clientX,y:e.clientY,t:Date.now()}});v.addEventListener('pointerup',e=>{if(!start)return;const d=e.clientY-start.y,dx=e.clientX-start.x;start=null;if(Math.abs(d)>55&&Math.abs(d)>Math.abs(dx)){send({type:'noor:gesture',direction:d<0?'next':'previous'});return;}if(Math.hypot(dx,d)>20)return;if(v.paused)begin();else if(autoplayMuted){autoplayMuted=false;v.muted=false;render()}controls()});v.addEventListener('pointercancel',()=>start=null);
let wheel=0,lastWheel=0;document.addEventListener('wheel',e=>{if(e.ctrlKey||e.target.closest('input,button'))return;e.preventDefault();if(Date.now()-lastWheel<400)return;wheel+=e.deltaY;if(Math.abs(wheel)>60){send({type:'noor:gesture',direction:wheel>0?'next':'previous'});wheel=0;lastWheel=Date.now()}},{passive:false});document.addEventListener('keydown',e=>{if(e.target.closest('input,button'))return;if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();send({type:'noor:gesture',direction:e.key==='ArrowDown'?'next':'previous'})}else if(e.key===' '){e.preventDefault();if(v.paused)begin();else v.pause();controls()}});
let priming=!${autoplay};
function finishPriming(){
  if(!priming)return;
  priming=false;
  v.pause();
  v.currentTime=0;
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)v.pause()});
window.noorPlay=()=>{
  const wasPriming=priming;
  priming=false;
  if(wasPriming||v.paused)begin();
};
if(${autoplay})begin();
else{
  // Start the media request even when the browser ignores the preload hint.
  // Keep the same video element and its buffered data for activation.
  v.muted=true;
  v.addEventListener('playing',finishPriming,{once:true});
  v.play().catch(()=>{if(priming){priming=false;v.load()}});
}})();</script>`;
}
