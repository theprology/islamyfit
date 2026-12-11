import { snapchatPlayer } from "./snapchat-source.js";
import { youtubePlayer } from "./youtube-player.js";
import { websitePlayer } from "./website-player.js";
import { demoScene } from "./demo-scene.js";
const escape = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
function safeUrl(value, hosts) {
  try {
    const u = new URL(value);
    return u.protocol === "https:" && hosts.includes(u.hostname)
      ? u.href
      : null;
  } catch {
    return null;
  }
}
export function embedHtml(v, cfg) {
  const id = encodeURIComponent(v.remote_id),
    parent = new URL(cfg.publicBase).hostname;
  let body = "", head = "";
  const iframe = (src) =>
    `<iframe title="${escape(v.title)}" src="${escape(src)}" allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
  switch (v.platform) {
    case "snapchat":
      body = cfg.snapchatWebBody || snapchatPlayer(v);
      break;
    case "website":
      body = websitePlayer(v, cfg.publicBase, cfg.autoplay !== false);
      break;
    case "youtube":
      head = '<link rel="preconnect" href="https://www.youtube.com"><link rel="preconnect" href="https://s.ytimg.com" crossorigin><link rel="preload" as="script" href="https://www.youtube.com/iframe_api">';
      body = youtubePlayer(v.remote_id, cfg.publicBase, cfg.autoplay !== false, v.id, cfg.initialYoutube === true, cfg.warmYoutube === true, cfg.continuePreparedBuffer === true);
      break;
    case "tiktok":
      body = iframe(`https://www.tiktok.com/player/v1/${id}?autoplay=${cfg.autoplay === false ? 0 : 1}`);
      if (cfg.autoplay === false)
        body += `<script>(()=>{const frame=document.querySelector('iframe'),origin='https://www.tiktok.com';let ready=false,requested=false,started=false,retry;const command=()=>frame.contentWindow.postMessage({'x-tiktok-player':true,type:'play'},origin);const play=()=>{command();retry=setTimeout(()=>{if(!started)command()},1000)};window.addEventListener('pagehide',()=>clearTimeout(retry));window.noorPlay=()=>{if(requested)return;requested=true;if(ready)play()};window.addEventListener('message',event=>{if(event.source!==frame.contentWindow||event.origin!==origin||event.data?.['x-tiktok-player']!==true)return;if(event.data.type==='onPlayerReady'&&!ready){ready=true;if(requested)play()}if(event.data.type==='onStateChange'&&event.data.value===1){started=true;clearTimeout(retry)}})})();</script>`;
      break;
    case "instagram": {
      const url = safeUrl(v.url, ["instagram.com", "www.instagram.com"]);
      if (url) body = iframe(`${url.replace(/\/$/, "")}/embed/`);
      break;
    }
    case "facebook":
      body = iframe(
        `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(v.url)}&show_text=false&autoplay=true`,
      );
      break;
    case "vimeo":
      body = iframe(
        `https://player.vimeo.com/video/${id}?autoplay=1&playsinline=1`,
      );
      break;
    case "twitch":
      body = iframe(
        `https://player.twitch.tv/?video=${id}&parent=${encodeURIComponent(parent)}&autoplay=true`,
      );
      break;
    case "x":
      body = `<blockquote class="twitter-tweet" data-theme="dark"><a href="https://x.com/i/status/${id}">View this video post</a></blockquote><script async src="https://platform.twitter.com/widgets.js"></script>`;
      break;
    case "dailymotion":
      body = iframe(
        `https://geo.dailymotion.com/player/${encodeURIComponent(cfg.env.DAILYMOTION_PLAYER_ID || "")}.html?video=${id}`,
      );
      break;
    case "bluesky": {
      if (
        /^at:\/\/did:[a-z]+:[a-zA-Z0-9.:%_-]+\/app\.bsky\.feed\.post\/[a-zA-Z0-9]+$/.test(
          v.remote_id,
        )
      )
        body = iframe(
          `https://embed.bsky.app/embed/${v.remote_id.slice(5)}?colorMode=dark`,
        );
      break;
    }
    case "threads": {
      const url = safeUrl(v.url, [
        "threads.com",
        "www.threads.com",
        "threads.net",
        "www.threads.net",
      ]);
      if (url)
        body = `<div class="post"><blockquote class="text-post-media" data-text-post-permalink="${escape(url)}" data-text-post-version="0"><a href="${escape(url)}">Watch on Threads</a></blockquote><script async src="https://www.threads.com/embed.js"></script></div>`;
      break;
    }
    case "reddit": {
      const url = safeUrl(v.url, ["www.reddit.com", "reddit.com"]);
      if (url)
        body = `<div class="post"><blockquote class="reddit-embed-bq" data-embed-theme="dark"><a href="${escape(url)}">${escape(v.title)}</a></blockquote><script async src="https://embed.reddit.com/widgets.js"></script></div>`;
      break;
    }
    case "telegram": {
      const url = safeUrl(v.url, ["t.me"]),
        match =
          url && new URL(url).pathname.match(/^\/([a-zA-Z0-9_]+)\/(\d+)$/);
      if (match)
        body = `<div class="post"><script async src="https://telegram.org/js/telegram-widget.js?22" data-telegram-post="${escape(match[1] + "/" + match[2])}" data-width="100%" data-userpic="false" data-dark="1"></script></div>`;
      break;
    }
    case "peertube": {
      const hosts = (cfg.env.PEERTUBE_ALLOWED_HOSTS || "")
          .split(",")
          .map((h) => h.trim().toLowerCase()),
        url = safeUrl(v.url, hosts);
      if (url) {
        const u = new URL(url),
          uuid = u.pathname.split("/").pop();
        if (/^[a-f0-9-]{36}$/.test(uuid))
          body = iframe(`https://${u.hostname}/videos/embed/${uuid}`);
      }
      break;
    }
    case "demo":
      body = demoScene(v.remote_id);
      break;
  }
  if (!body)
    body =
      "<main><h1>Playback unavailable</h1><p>This source does not have an enabled embedded player.</p></main>";
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="strict-origin-when-cross-origin"><title>${escape(v.title)}</title>${head}<style>
  *{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;background:#000;color:#fff;font-family:system-ui;overflow:hidden}iframe{border:0;width:100%;height:100%}body{display:flex;align-items:center;justify-content:center}.post{width:100%;height:100%;overflow:auto;padding:8px}main{padding:30px;text-align:center}h1{font-size:24px;font-weight:600}p{font-size:14px;color:#b6b6bd}
  </style></head><body>${body}<script>
(()=>{let down=null,last=null;const send=()=>{const data={type:'noor:double-tap'};if(window.ReactNativeWebView)window.ReactNativeWebView.postMessage(JSON.stringify(data));else parent.postMessage(data,"*");};
const ignored=e=>e.target.closest('button,input,select,a,nav,[role="button"]');
document.addEventListener('pointerdown',e=>{down=!ignored(e)&&e.isPrimary?{x:e.clientX,y:e.clientY,t:Date.now()}:null;});
document.addEventListener('pointerup',e=>{if(!down)return;const now=Date.now(),valid=now-down.t<250&&Math.hypot(e.clientX-down.x,e.clientY-down.y)<20;down=null;if(!valid){last=null;return;}if(last&&now-last.t<320&&Math.hypot(e.clientX-last.x,e.clientY-last.y)<28){last=null;send();}else last={x:e.clientX,y:e.clientY,t:now};});
document.addEventListener('dblclick',e=>{if(!ignored(e))send();});
document.addEventListener('pointercancel',()=>{down=null;last=null;});})();
</script><script>setInterval(async()=>{try{const id=${cfg.warmYoutube ? 'window.noorCurrentVideoId' : JSON.stringify(v.id).replace(/</g,"\\u003c")};if(!id)return;const r=await fetch('/api/videos/'+encodeURIComponent(id)+'/availability');if(r.status===404){document.querySelectorAll('video').forEach(v=>v.pause());document.body.innerHTML='<main><h1>This video has been removed.</h1><p>Swipe to continue.</p></main>'}}catch{}},15000)</script></body></html>`;
}
