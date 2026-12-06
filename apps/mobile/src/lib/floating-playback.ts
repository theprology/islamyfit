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
// Runs in each WebView frame. The nonce limits commands to this mounted player.
export function floatingPlaybackScript(key: string, snapchat = false) {
  return `(()=>{const key=${JSON.stringify(key)},bound=new WeakSet(),loops=new WeakMap();window.noorNativeFullscreenEnabled=true;const snapchat=${JSON.stringify(snapchat)};
const updateLoop=v=>{if(!snapchat)return;if(window.noorSnapchatAutoAdvance){if(!loops.has(v))loops.set(v,v.loop);if(v.loop)v.loop=false}else if(loops.has(v)){const original=loops.get(v);loops.delete(v);v.loop=original}};
const send=data=>{const value=JSON.stringify({...data,type:'noor:floating',key});if(window.webkit?.messageHandlers?.ReactNativeWebView)window.webkit.messageHandlers.ReactNativeWebView.postMessage(value);else window.ReactNativeWebView?.postMessage(value)};
const floating=v=>document.pictureInPictureElement===v||v.webkitPresentationMode==='picture-in-picture';
const videos=()=>[...document.querySelectorAll('video')];
const pause=()=>videos().forEach(v=>{if(!floating(v))v.pause()});
async function enter(){for(const v of videos()){if(v.paused||v.readyState<2)continue;try{if(v.webkitSupportsPresentationMode?.('picture-in-picture'))v.webkitSetPresentationMode('picture-in-picture');else if(v.requestPictureInPicture&&document.pictureInPictureEnabled)await v.requestPictureInPicture();else send({error:'This video source does not offer floating playback.'});}catch{send({error:'Floating playback could not start. Try the video’s fullscreen controls.'})}}}
const relay=data=>{for(let i=0;i<frames.length;i++)frames[i].postMessage(data,'*')};
window.addEventListener('message',e=>{const d=e.data;if(d?.type!=='noor:floating-command'||d.key!==key)return;relay(d);if(d.command==='play')window.noorPlay?.();if(snapchat&&(d.command==='snap-autonext-on'||d.command==='snap-autonext-off')){window.noorSnapchatAutoAdvance=d.command==='snap-autonext-on';videos().forEach(updateLoop)}if(d.command==='compact'||d.command==='restore'){['noor-controls','playback-status'].forEach(id=>{const el=document.getElementById(id);if(el)el.style.display=d.command==='compact'?'none':''})}if(d.command==='controls')window.noorToggleControls?.();if(d.command==='fullscreen'||d.command==='inline')document.documentElement?.classList.toggle('native-fullscreen',d.command==='fullscreen');if(d.command==='fullscreen')window.noorShowControls?.();if(d.command==='enter')enter();if(d.command==='pause')pause()});
let touch=null;
document.addEventListener?.('pointerdown',e=>{touch=e.isPrimary&&!e.target.closest?.('button,input,select,a,nav,#noor-controls')?{x:e.clientX,y:e.clientY,t:Date.now()}:null},{passive:true});
document.addEventListener?.('pointerup',e=>{if(touch&&Date.now()-touch.t<350&&Math.hypot(e.clientX-touch.x,e.clientY-touch.y)<20)send({controlsTap:true});touch=null},{passive:true});
document.addEventListener?.('pointercancel',()=>{touch=null},{passive:true});
function scan(){videos().forEach(v=>{updateLoop(v);if(bound.has(v))return;bound.add(v);const playback=()=>send({playing:!v.paused&&!v.ended});let wasFloating=floating(v);const mode=()=>{const active=floating(v),exited=wasFloating&&!active;wasFloating=active;send({active});if(exited&&document.hidden)v.pause()};['play','pause','ended'].forEach(t=>v.addEventListener(t,playback));if(snapchat)v.addEventListener('ended',()=>{if(window.noorSnapchatAutoAdvance&&!floating(v))send({ended:true})});['enterpictureinpicture','leavepictureinpicture','webkitpresentationmodechanged'].forEach(t=>v.addEventListener(t,mode));playback()})}
new MutationObserver(scan).observe(document,{childList:true,subtree:true,...(snapchat?{attributes:true,attributeFilter:['loop']}:{})});scan();
})();true;`;
}
export function floatingCommand(
  key: string,
  command:
    | "enter"
    | "play"
    | "pause"
    | "compact"
    | "snap-autonext-on"
    | "snap-autonext-off"
    | "restore"
    | "controls"
    | "fullscreen"
    | "inline",
) {
  return `window.postMessage(${JSON.stringify({ type: "noor:floating-command", key, command })},'*');true;`;
}
