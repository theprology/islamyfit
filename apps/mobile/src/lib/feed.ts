import type { Video } from "./api";
// Channel IDs and legacy URL paths are source identifiers, not usernames.
export function creatorLabel(video: Video) {
  if (video.platform === "website") return video.creator;
  if (video.demo) return "@islamyfit.studio";
  const handle = video.handle.trim();
  if (handle.startsWith("@") && !/[\s/]/.test(handle)) return handle;
  if (video.platform !== "youtube" && /^[\p{L}\p{N}_.-]+$/u.test(handle))
    return `@${handle}`;
  const name = video.creator.trim();
  return name && !/^(?:@?channel\/|UC[\w-]{22}$)/.test(name)
    ? name
    : "YouTube creator";
}
// The server mixes the full library across creators before pagination.
// Preserve that order so client-side shuffling cannot put one creator together.
export function mixFeed(items: Video[]) {
  return items;
}

// Correct iOS targets that skip a reel or snap back after a deliberate swipe.
export function shortSwipeDestination(
  start: number,
  end: number,
  nativeTarget: number,
  height: number,
  count: number,
): number | null {
  if (height <= 0 || count <= 0 || !Number.isFinite(nativeTarget)) return null;
  const origin = Math.round(start / height);
  const distance = end - start;
  const target = Math.round(nativeTarget / height);
  if (Math.abs(target - origin) > 1)
    return Math.max(0, Math.min(count - 1, origin + Math.sign(target - origin)));
  if (target !== origin || Math.abs(distance) < Math.max(42, height * 0.09))
    return null;
  const destination = origin + Math.sign(distance);
  return destination >= 0 && destination < count ? destination : null;
}

export function isKnownVideo(video: Video, identities: ReadonlySet<string>) {
  return identities.has(video.id) || Boolean(video.watchKey && identities.has(video.watchKey));
}

// Apply the newest history to responses that may have been requested earlier.
// Existing timeline entries remain available for deliberate back navigation.
export function unseenFeedItems(items: Video[], seen: ReadonlySet<string>, blocked: ReadonlySet<string>, existing: Video[] = []) {
  const known = new Set<string>();
  existing.forEach(v => { known.add(v.id); if (v.watchKey) known.add(v.watchKey); });
  return items.filter(v => {
    if (isKnownVideo(v, seen) || isKnownVideo(v, blocked) || isKnownVideo(v, known)) return false;
    known.add(v.id); if (v.watchKey) known.add(v.watchKey);
    return true;
  });
}

export function pruneRemovedFeed(items: Video[], active: number, blocked: ReadonlySet<string>) {
  const current = items[active];
  const kept = items.filter(v => !isKnownVideo(v, blocked));
  if (kept.length === items.length) return { items, active, exhausted: false };
  const preserved = current ? kept.findIndex(v => v.id === current.id) : -1;
  if (preserved >= 0) return { items: kept, active: preserved, exhausted: false };
  const before = items.slice(0, active).filter(v => !isKnownVideo(v, blocked)).length;
  if (before >= kept.length) return { items: [], active: 0, exhausted: true };
  return { items: kept, active: before, exhausted: false };
}
