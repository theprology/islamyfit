// Installed by the native WebView in each frame. Observe taps without covering
// the official player or canceling its controls, branding or navigation.
export function doubleTapScript(key: string) {
  return `(()=>{let down=null,last=null,lastDoubleTap=0;const key=${JSON.stringify(key)};
const ignored=e=>e.target.closest&&e.target.closest('input,select,a,nav,#noor-controls,[role="slider"]');
const send=()=>{if(Date.now()-lastDoubleTap<350)return;lastDoubleTap=Date.now();const value=JSON.stringify({type:'noor:native-double-tap',key});if(window.webkit&&window.webkit.messageHandlers&&window.webkit.messageHandlers.ReactNativeWebView)window.webkit.messageHandlers.ReactNativeWebView.postMessage(value);else if(window.ReactNativeWebView)window.ReactNativeWebView.postMessage(value);};
document.addEventListener('dblclick',e=>{if(!ignored(e))send();},true);
document.addEventListener('pointerdown',e=>{
  if(ignored(e)||!e.isPrimary){down=null;return;}
  const video=e.target.closest?.('video')||document.querySelector?.('video');
  down={x:e.clientX,y:e.clientY,t:Date.now(),video,playing:!!video&&!video.paused};
},true);
document.addEventListener('pointerup',e=>{if(!down)return;const now=Date.now(),valid=now-down.t<250&&Math.hypot(e.clientX-down.x,e.clientY-down.y)<20;const tap=down;down=null;if(!valid){last=null;return;}if(last&&now-last.t<350&&Math.hypot(e.clientX-last.x,e.clientY-last.y)<28){
  const first=last;last=null;send();
  if(first.playing&&first.video?.isConnected){
    // Let any click handling from the second tap finish before resuming.
    setTimeout(()=>{if(first.video.paused&&!first.video.ended)void first.video.play().catch(()=>{});},0);
  }
}else last={...tap,x:e.clientX,y:e.clientY,t:now};},true);
document.addEventListener('pointercancel',()=>{down=null;last=null;},true);})();true;`;
}
