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
  initialForeground = false,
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
  if (platform === "ios" && video.platform === "youtube" && !video.demo && initialForeground) return `${api}${video.embedPath}?autoplay=0&initial=1`;
  const query = deferredPlayback
    ? video.platform === "snapchat" ? "?player=web&autoplay=0" : platform === "ios" && video.platform === "youtube" ? "?autoplay=0&prepareBuffer=1" : "?autoplay=0"
    : "";
  return `${api}${video.embedPath}${query}`;
}

// Prepare the actual next clip immediately. Start a second upcoming download only
// once the immediately next clip has actually decoded media, not iframe ready.
export function inYoutubePreparationWindow(index: number, active: number, foregroundStarted: boolean, nextDecoded: boolean, foregroundRequested = true, budget: {constrained?: boolean; settled?: boolean; alreadyPreparing?: boolean} = {}): boolean {
  if(index<=active || index>active+2) return false;
  // Keep an existing request alive through a handoff; never remount it simply
  // because the foreground has not delivered its playing event yet.
  if(budget.alreadyPreparing) return true;
  if(budget.settled===false) return false;
  if(index===active+1) return foregroundRequested;
  return foregroundStarted && nextDecoded;
}
