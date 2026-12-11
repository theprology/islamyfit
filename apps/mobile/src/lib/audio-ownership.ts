// Installed in every WebView frame, before provider code can start media.
// Provider mute preferences alone are insufficient: inactive media is fenced
// even if a delayed provider command tries to unmute it after a swipe.
export function audioOwnershipScript(key: string): string {
  return `(()=>{
const key=${JSON.stringify(key)},root=window===window.top;
if(window.noorAudioGateKey===key)return;window.noorAudioGateKey=key;
let owned=false,retired=false,currentRequest=null;
const bound=new WeakSet(),children=new Set(),pending=new Map(),heldRates=new WeakMap(),holdAttempts=new WeakSet();
// Enforce at the native property setter, before a provider's delayed unmute
// can reach the audio output. Event handlers below also cover new elements.
if(typeof HTMLMediaElement!=='undefined'){
 const proto=HTMLMediaElement.prototype;
 for(const property of ['muted','volume']){
  const descriptor=Object.getOwnPropertyDescriptor(proto,property);
  if(descriptor?.set&&descriptor.configurable){
   Object.defineProperty(proto,property,{...descriptor,set(value){descriptor.set.call(this,owned?value:property==='muted'?true:0)}});
  }
 }
 const play=proto.play;
 proto.play=function(){if(!owned){this.muted=true;this.volume=0;if(retired){this.pause();return Promise.reject(new DOMException('Inactive video','AbortError'))}}return play.call(this)};
}

const send=data=>{const value=JSON.stringify({...data,key});if(window.webkit?.messageHandlers?.ReactNativeWebView)window.webkit.messageHandlers.ReactNativeWebView.postMessage(value);else window.ReactNativeWebView?.postMessage(value)};
function fence(v){if(owned)return;
if(!retired&&window.noorHoldYoutubeFrame&&v.tagName==='VIDEO'&&v.readyState>=2&&!v.paused){
 if(!heldRates.has(v)&&!holdAttempts.has(v)){
  holdAttempts.add(v);const rate=v.playbackRate||1;let held=false;
  try{v.playbackRate=0;if(v.playbackRate===0){heldRates.set(v,rate);held=true}}catch{}
  send({type:'noor:prepared',decoderHeld:held,rate:v.playbackRate,position:v.currentTime,paused:v.paused});
  if(root)window.noorPreparedHeld?.(held);else window.parent.postMessage({type:'noor:audio-held',key,held},'*');
 }else if(heldRates.has(v)&&v.playbackRate!==0){try{v.playbackRate=0}catch{}}
}
if(!v.muted)v.muted=true;if(v.volume!==0)v.volume=0;if(retired&&!v.paused)v.pause()}
function scan(){document.querySelectorAll('video,audio').forEach(v=>{if(!bound.has(v)){bound.add(v);['volumechange','play','playing','ratechange'].forEach(t=>v.addEventListener(t,()=>fence(v)))}fence(v)})}
function reply(request){
  if(root)send({type:'noor:audio-ack',request});
  else window.parent.postMessage({type:'noor:audio-child-ack',key,request},'*');
}
function acknowledge(request){const waiting=pending.get(request);if(waiting&&waiting.size===0){pending.delete(request);if(root&&owned&&request===currentRequest)window.noorPlay?.();reply(request)}}
function apply(active,request){
  const changed=owned!==active;owned=active;currentRequest=request;window.noorPlaybackOwned=active;
  if(!active&&String(request).startsWith('revoke-'))retired=true;if(active)retired=false;
  scan();
  if(active&&changed)document.querySelectorAll('video,audio').forEach(v=>{if(heldRates.has(v)){v.playbackRate=heldRates.get(v);heldRates.delete(v)}v.volume=1;v.muted=false});
  if(root&&!active)window.noorSuspend?.(true)
  const live=[...children].filter(child=>{try{return Array.from(window.frames).includes(child)}catch{return false}});
  pending.set(request,new Set(live));
  live.forEach(child=>child.postMessage({type:'noor:audio-command',key,active,request},'*'));
  acknowledge(request);
}
window.noorSetPlaybackOwnership=(active,request)=>apply(active,request);
window.addEventListener('message',e=>{
 const d=e.data;if(d?.key!==key)return;
 if(d.type==='noor:audio-hello'){
   if(!Array.from(window.frames).includes(e.source))return;
   children.add(e.source);
   e.source.postMessage({type:'noor:audio-command',key,active:owned,request:currentRequest||'hello-'+d.frame},'*');
 }else if(d.type==='noor:audio-held'&&root&&children.has(e.source)){window.noorPreparedHeld?.(d.held===true);
 }else if(d.type==='noor:audio-command'&&!root&&e.source===window.parent)apply(d.active,d.request);
 else if(d.type==='noor:audio-child-ack'){
   const waiting=pending.get(d.request);if(waiting){waiting.delete(e.source);acknowledge(d.request)}
 }
});
function reconcileFrames(){
 scan();
 const live=Array.from(window.frames);
 for(const child of children)if(!live.includes(child))children.delete(child);
 for(const [request,waiting] of pending){
  for(const child of waiting)if(!live.includes(child))waiting.delete(child);
  acknowledge(request);
 }
}
new MutationObserver(reconcileFrames).observe(document,{childList:true,subtree:true});scan();
window.noorAudioReady=()=>{if(root)send({type:'noor:audio-ready'});else window.parent.postMessage({type:'noor:audio-hello',key,frame:Math.random().toString(36)},'*')};
window.noorAudioReady();
})();true;`;
}

export function createAudioSurface(key: string, prepare: () => Promise<void> = async () => {}, nativeControl?: {
  suspend(): Promise<void>;
  resume(): Promise<void>;
}) {
  let inject: (script: string) => void = () => {};
  let ready!: () => void;
  const readiness = new Promise<void>(resolve => { ready = resolve; });
  let serial = 0;
  const acknowledgements = new Map<string, { resolve(): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }>();
  return {
    key,
    async prepare() { await prepare(); await nativeControl?.resume(); },
    cancelPreparation: nativeControl ? () => nativeControl.suspend() : undefined,
    attach(send: (script: string) => void) { inject = send; },
    ready: readiness,
    message(data: { type?: string; key?: string; request?: string }) {
      if (data.key !== key) return false;
      if (data.type === 'noor:audio-ready') { ready(); return true; }
      if (data.type === 'noor:audio-ack') {
        const pending = acknowledgements.get(data.request ?? '');
        if (pending) { clearTimeout(pending.timer); acknowledgements.delete(data.request!); pending.resolve(); }
        return true;
      }
      return false;
    },
    grant() { inject(`window.noorSetPlaybackOwnership?.(true,${JSON.stringify('grant-')}+${++serial});true;`); },
    revoke() {
      const request = 'revoke-' + ++serial;
      if (nativeControl) {
        // Native WebKit suspension prevents every frame from restarting, even
        // while its background JavaScript is delayed. No timeout grants sound.
        inject(`window.noorSetPlaybackOwnership?.(false,${JSON.stringify(request)});true;`);
        return nativeControl.suspend();
      }
      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => { acknowledgements.delete(request); reject(new Error('The previous player did not confirm it stopped.')); }, 2000);
        acknowledgements.set(request, { resolve, reject, timer });
        inject(`window.noorSetPlaybackOwnership?.(false,${JSON.stringify(request)});true;`);
      });
    },
  };
}
