import { useSyncExternalStore } from "react";
let active = false;
const listeners = new Set<() => void>();
export function setFloatingPlayback(value: boolean) {
  if (active === value) return;
  active = value;
  [...listeners].forEach((fn) => fn());
}
export function isFloatingPlayback() {
  return active;
}
export function subscribeFloatingPlayback(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function useFloatingPlayback() {
  return useSyncExternalStore(subscribeFloatingPlayback, () => active, () => false);
}
const SYSTEM_FULLSCREEN_COMMAND_LIFETIME = 1000;
export const SYSTEM_FULLSCREEN_TIMEOUT = 4000;
// Runs in each WebView frame. The nonce limits commands to this mounted player.
export function floatingPlaybackScript(key: string, snapchat = false) {
  return `(()=>{const key=${JSON.stringify(key)},bound=new WeakSet(),loops=new WeakMap();window.noorNativeFullscreenEnabled=true;const snapchat=${JSON.stringify(snapchat)};
const updateLoop=v=>{if(!snapchat)return;if(window.noorSnapchatAutoAdvance){if(!loops.has(v))loops.set(v,v.loop);if(v.loop)v.loop=false}else if(loops.has(v)){const original=loops.get(v);loops.delete(v);v.loop=original}};
const send=data=>{const value=JSON.stringify({...data,type:'noor:floating',key});if(window.webkit?.messageHandlers?.ReactNativeWebView)window.webkit.messageHandlers.ReactNativeWebView.postMessage(value);else window.ReactNativeWebView?.postMessage(value)};
const floating=v=>document.pictureInPictureElement===v||v.webkitPresentationMode==='picture-in-picture';
const videos=()=>[...document.querySelectorAll('video')];
const pause=()=>videos().forEach(v=>{if(!floating(v))v.pause()});
async function enter(){for(const v of videos()){if(v.paused||v.readyState<2)continue;try{if(v.webkitSupportsPresentationMode?.('picture-in-picture'))v.webkitSetPresentationMode('picture-in-picture');else if(v.requestPictureInPicture&&document.pictureInPictureEnabled)await v.requestPictureInPicture();else send({error:'This video source does not offer floating playback.'});}catch{send({error:'Floating playback could not start. Try the video’s fullscreen controls.'})}}}
function enterSystemFullscreen(request){
  if(!Number.isSafeInteger(request))return;
  const age=Date.now()-request;
  if(age<0||age>=${SYSTEM_FULLSCREEN_COMMAND_LIFETIME}||document.hidden||window.noorPlaybackOwned!==true||
     window.location.origin!=='https://www.youtube.com'||!window.location.pathname.startsWith('/embed/'))return;
  const v=videos().find(video=>{
    if(video.paused||video.ended||video.readyState<2)return false;
    const {width,height}=video.getBoundingClientRect();
    return width>0&&height>0;
  });
  if(!v?.webkitSupportsPresentationMode?.('fullscreen')||typeof v.webkitSetPresentationMode!=='function'){
    send({systemFullscreen:false,request});
    return;
  }
  let complete=false;
  const cleanup=()=>{
    if(complete)return false;
    complete=true;
    clearTimeout(timer);
    v.removeEventListener('webkitbeginfullscreen',confirm);
    v.removeEventListener('webkitpresentationmodechanged',confirm);
    return true;
  };
  const finish=started=>{if(cleanup())send({systemFullscreen:started,request})};
  const confirm=event=>{
    if(event?.type==='webkitbeginfullscreen'||v.webkitDisplayingFullscreen||v.webkitPresentationMode==='fullscreen')finish(true);
  };
  const timer=setTimeout(cleanup,${SYSTEM_FULLSCREEN_TIMEOUT}-age);
  v.addEventListener('webkitbeginfullscreen',confirm);
  v.addEventListener('webkitpresentationmodechanged',confirm);
  try{v.webkitSetPresentationMode('fullscreen')}catch{finish(false);return;}
  confirm();
}
const relay=data=>{for(let i=0;i<frames.length;i++)frames[i].postMessage(data,'*')};
window.addEventListener('message',event=>{
  const d=event.data;
  if(d?.type!=='noor:floating-command'||d.key!==key)return;
  if(d.command==='system-fullscreen'){
    if(event.source!==(window===window.top?window:window.parent))return;
    relay(d);
    enterSystemFullscreen(d.request);
    return;
  }
  relay(d);
  if(d.command==='resume')window.noorResume?.();
  if(d.command==='play')window.noorPlay?.();
  if(snapchat&&(d.command==='snap-autonext-on'||d.command==='snap-autonext-off')){window.noorSnapchatAutoAdvance=d.command==='snap-autonext-on';videos().forEach(updateLoop)}
  if(d.command==='compact'||d.command==='restore'){['noor-controls','playback-status'].forEach(id=>{const el=document.getElementById(id);if(el)el.style.display=d.command==='compact'?'none':''})}
  if(d.command==='controls')window.noorToggleControls?.();
  if(d.command==='fullscreen'||d.command==='inline')document.documentElement?.classList.toggle('native-fullscreen',d.command==='fullscreen');
  if(d.command==='fullscreen')window.noorShowControls?.();
  if(d.command==='enter')enter();
  if(d.command==='pause')pause();
});
let touch=null;
document.addEventListener?.('pointerdown',e=>{touch=e.isPrimary&&!e.target.closest?.('button,input,select,a,nav,#noor-controls')?{x:e.clientX,y:e.clientY,t:Date.now()}:null},{passive:true});
document.addEventListener?.('pointerup',e=>{if(touch&&Date.now()-touch.t<350&&Math.hypot(e.clientX-touch.x,e.clientY-touch.y)<20)send({controlsTap:true});touch=null},{passive:true});
document.addEventListener?.('pointercancel',()=>{touch=null},{passive:true});
function scan(){videos().forEach(v=>{updateLoop(v);if(bound.has(v))return;bound.add(v);const playback=()=>send({playing:!v.paused&&!v.ended,mediaReady:v.readyState>=3});v.addEventListener('loadstart',()=>send({requestingMedia:true}));if(v.networkState===2)send({requestingMedia:true});let wasFloating=floating(v);const mode=()=>{const active=floating(v),exited=wasFloating&&!active;wasFloating=active;send({active,closed:exited&&document.hidden});if(exited&&document.hidden)v.pause()};['play','playing','pause','ended'].forEach(t=>v.addEventListener(t,playback));if(snapchat)v.addEventListener('ended',()=>{if(window.noorSnapchatAutoAdvance&&!floating(v))send({ended:true})});['enterpictureinpicture','leavepictureinpicture','webkitpresentationmodechanged'].forEach(t=>v.addEventListener(t,mode));playback()})}
new MutationObserver(scan).observe(document,{childList:true,subtree:true,...(snapchat?{attributes:true,attributeFilter:['loop']}:{})});scan();
})();true;`;
}
export function floatingCommand(
  key: string,
  command:
    | "enter"
    | "play"
    | "resume"
    | "pause"
    | "compact"
    | "snap-autonext-on"
    | "snap-autonext-off"
    | "restore"
    | "controls"
    | "fullscreen"
    | "system-fullscreen"
    | "inline",
  request?: number,
) {
  return `window.postMessage(${JSON.stringify({ type: "noor:floating-command", key, command, request })},'*');true;`;
}
