// Snapchat embeds autoplay muted even in a native WebView that permits audio.
// Enable sound once per clip, using its own control to keep its UI in sync.
export function snapchatAudioScript() {
  return `(()=>{if(!/(^|\\.)snapchat\\.com$/.test(location.hostname)||!location.pathname.endsWith('/embed'))return;
const bound=new WeakSet(),attempted=new WeakSet();let userChoseSound=false;
document.addEventListener('click',e=>{if(e.isTrusted&&e.target.closest?.('button[aria-label="Mute"],button[aria-label="Unmute"]'))userChoseSound=true},true);
function startSound(v){if(attempted.has(v)||userChoseSound||v.paused||v.readyState<2)return;attempted.add(v);const control=document.querySelector('button[aria-label="Unmute"]');if(control)control.click();if(v.muted){v.defaultMuted=false;v.muted=false}}
function scan(){document.querySelectorAll('video').forEach(v=>{if(bound.has(v))return;bound.add(v);v.addEventListener('playing',()=>setTimeout(()=>startSound(v),0));setTimeout(()=>startSound(v),0)})}
new MutationObserver(scan).observe(document,{childList:true,subtree:true});scan();})();true;`;
}
