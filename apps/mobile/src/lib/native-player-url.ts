// One visible reel plus four prepared reels. Keep this aligned with FlatList's
// initial render count and forward render window.
export const PLAYBACK_WINDOW_SIZE = 5;
export function inPlaybackLookahead(
  index: number,
  active: number,
  preparedThrough = active + PLAYBACK_WINDOW_SIZE - 1,
): boolean {
  return index > active && index < active + PLAYBACK_WINDOW_SIZE &&
    index <= Math.max(active + 1, preparedThrough);
}

export function canPrepareNext(
  video: { platform: string; demo: boolean; isLive?: boolean; preparePlayback?: boolean },
  platform: string,
): boolean {
  return !video.demo && !video.isLive && (
    video.platform === "youtube" ||
    video.platform === "tiktok" ||
    (video.platform === "snapchat" && platform === "ios") ||
    (video.platform === "website" && video.preparePlayback === true)
  );
}

// Android WebView only injects into its main document. Loading the official
// Snapchat embed directly makes its sound and outbound-control handlers work
// in that document. Other platforms retain their existing playback wrapper.
export function nativePlayerUrl(
  video: { platform: string; url: string; embedPath: string; demo: boolean },
  api: string,
  platform: string,
  deferredPlayback: boolean,
): string {
  if (platform === "android" && video.platform === "snapchat" && !video.demo) {
    try {
      const u = new URL(video.url);
      const id = u.pathname.match(
        /^\/(?:@[a-zA-Z0-9_.-]{1,64}\/)?spotlight\/([a-zA-Z0-9_-]{16,200})(?:\/embed)?\/?$/,
      )?.[1];
      if (
        u.protocol === "https:" &&
        !u.username &&
        !u.password &&
        !u.port &&
        ["snapchat.com", "www.snapchat.com"].includes(u.hostname) &&
        id
      )
        return `https://www.snapchat.com/spotlight/${id}/embed`;
    } catch {}
  }
  const query = deferredPlayback
    ? video.platform === "snapchat" ? "?player=web&autoplay=0" : "?autoplay=0"
    : "";
  return `${api}${video.embedPath}${query}`;
}
