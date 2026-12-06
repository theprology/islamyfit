// Keep source pages within the app; never hand custom schemes to the OS.
export function sourcePage(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}
export function isEmbeddedLoad(
  request: { url: string; isTopFrame?: boolean; navigationType?: string },
  embedUrl: string,
) {
  if (request.url === embedUrl || request.url === "about:blank") return true;
  // Source iframe documents must load, but a user-followed link gets a separate
  // in-app source page rather than replacing the current video.
  if (
    request.navigationType === "click" ||
    request.navigationType === "formsubmit"
  )
    return false;
  return request.isTopFrame === false && sourcePage(request.url) !== null;
}
