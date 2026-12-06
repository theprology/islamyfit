import { youtubePlayer } from "./youtube-player.js";
const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
export function websitePlayer(video, base, autoplay = true) {
  let media;
  try {
    media = JSON.parse(video.playback_json || "null");
  } catch {
    return "";
  }
  if (!media || typeof media.url !== "string") return "";
  let url;
  try {
    url = new URL(media.url);
    if (url.protocol !== "https:" || url.username || url.password || url.port)
      return "";
  } catch {
    return "";
  }
  if (media.kind === "youtube" && /^[\w-]{11}$/.test(media.id || ""))
    return youtubePlayer(media.id, base, autoplay);
  if (
    media.kind === "iframe" &&
    url.hostname === "player.vimeo.com" &&
    /^\/video\/\d+$/.test(url.pathname)
  )
    return `<iframe title="${escape(video.title)}" src="${escape(url.href)}?autoplay=1&playsinline=1" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
  if (media.kind !== "video") return "";
  const target = JSON.stringify(base).replace(/</g, "\\u003c");
  return `<section style="width:100%;height:100%;display:flex;flex-direction:column"><video id="web-video" src="${escape(url.href)}" controls ${autoplay ? "autoplay" : ""} playsinline preload="${autoplay ? "metadata" : "auto"}" style="width:100%;flex:1;min-height:0;object-fit:contain"></video><nav style="display:flex;justify-content:center;gap:16px;padding:10px;background:#111"><button id="back" aria-label="Back 10 seconds">−10s</button><select id="speed" aria-label="Playback speed"><option value="0.75">0.75×</option><option value="1" selected>1×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option><option value="2">2×</option></select><button id="forward" aria-label="Forward 10 seconds">+10s</button></nav><p id="web-status" role="status" style="font-size:12px;text-align:center"></p></section><script>(()=>{const v=document.getElementById('web-video');const send=data=>{if(window.ReactNativeWebView)window.ReactNativeWebView.postMessage(JSON.stringify(data));else window.parent.postMessage(data,${target})};v.onended=()=>send({type:'noor:ended'});v.onerror=()=>send({type:'noor:playback-error',code:100});document.getElementById('back').onclick=()=>{v.currentTime=Math.max(0,v.currentTime-10)};document.getElementById('forward').onclick=()=>{if(Number.isFinite(v.duration))v.currentTime=Math.min(v.duration,v.currentTime+10)};const speed=document.getElementById('speed');speed.onchange=()=>{v.playbackRate=Number(speed.value);try{localStorage.setItem('islamyfit-speed',speed.value)}catch{}};try{const saved=localStorage.getItem('islamyfit-speed');if(['0.75','1','1.25','1.5','2'].includes(saved)){speed.value=saved;v.playbackRate=Number(saved)}}catch{}window.noorPlay=()=>{if(v.paused)v.play().catch(()=>document.getElementById('web-status').textContent='Tap play to start.')};if(${autoplay})window.noorPlay();})();</script>`;
}
