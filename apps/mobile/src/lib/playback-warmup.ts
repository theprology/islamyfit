// Connections only: no hidden Snapchat playback or downloaded video copies.
export function playbackOrigins(platform?: string): string[] {
  if (platform === "youtube") return ["https://www.youtube.com", "https://s.ytimg.com"];
  if (platform === "snapchat") return ["https://www.snapchat.com", "https://static.snapchat.com", "https://bolt-gcdn.sc-cdn.net"];
  if (platform === "tiktok") return ["https://www.tiktok.com", "https://www.tiktokcdn.com"];
  return [];
}
export function playbackWarmupScript(platform?: string) {
  return `(()=>{const origins=${JSON.stringify(playbackOrigins(platform))};for(const origin of origins){const id='islamyfit-warm-'+new URL(origin).hostname;if(document.getElementById(id)||!document.head)continue;const link=document.createElement('link');link.id=id;link.rel='preconnect';link.href=origin;link.crossOrigin='anonymous';document.head.appendChild(link)}})();true;`;
}
