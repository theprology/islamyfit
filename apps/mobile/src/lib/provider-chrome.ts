// Native WebKit runs this in each frame. Hide only provider chrome, never
// video pixels or caption containers. Web cross-origin iframes cannot use it.
export function providerChromeScript() {
  return `(()=>{if(!/(^|\\.)youtube(?:-nocookie)?\\.com$/.test(location.hostname))return;
const id='islamyfit-provider-chrome';
function apply(){if(document.getElementById(id)||!document.documentElement)return;const style=document.createElement('style');style.id=id;style.textContent='.ytp-bezel,.ytp-bezel-text-wrapper,.ytp-large-play-button,.ytmCuedOverlayPlayButton,.player-control-play-pause-icon,.ytp-watermark,.ytp-youtube-button,.ytp-share-button,.ytp-share-icon,.ytp-share-panel,.icon-share_arrow,.watch-on-youtube-button{display:none!important}';(document.head||document.documentElement).appendChild(style)}
new MutationObserver(apply).observe(document,{childList:true,subtree:true});apply();})();true;`;
}

export function nativeVideoFitScript() {
  return `(()=>{if(!/(^|\\.)youtube(?:-nocookie)?\\.com$/.test(location.hostname))return;
const id='islamyfit-video-fit';
function apply(){if(document.getElementById(id)||!document.documentElement)return;const style=document.createElement('style');style.id=id;style.textContent='.html5-main-video{width:100vw!important;height:100vh!important;left:0!important;top:0!important;max-width:none!important;max-height:none!important;object-fit:contain!important}';(document.head||document.documentElement).appendChild(style)}
new MutationObserver(apply).observe(document,{childList:true,subtree:true});apply();})();true;`;
}

// Target only the two Spotlight outbound controls; leave the video and captions intact.
export function snapchatChromeScript() {
  return `(()=>{if(!/(^|\\.)snapchat\\.com$/.test(location.hostname)||!location.pathname.endsWith('/embed'))return;
const id='islamyfit-snapchat-chrome';
function apply(){if(!document.documentElement)return;if(!document.getElementById(id)){const style=document.createElement('style');style.id=id;style.textContent='a[class*="spotlight-embed-"][class*="__viewProfile"],a[data-testid="spotlight-embed-view-more"],button[data-testid="spotlight-embed-view-more"]{display:none!important}';(document.head||document.documentElement).appendChild(style)}for(const control of document.querySelectorAll('a,button')){const label=(control.textContent||'').replace(/\\s+/g,' ').trim();if(/^(view more on snapchat|view profile)$/i.test(label))control.style.setProperty('display','none','important')}}
new MutationObserver(apply).observe(document,{childList:true,subtree:true});apply();})();true;`;
}
