import type { Video } from './api';
export type StartupFeed = {scope: string; savedAt: number; items: Video[]};
type PlaybackMetadata = {remoteId: string; video: Video};
export type StartupValidation = {
  scope: string;
  candidate: Video;
  metadata: Promise<PlaybackMetadata | null>;
};
// Metadata only. A cached item must be revalidated by the server before it is
// displayed or played. Local/server watched keys continue to exclude repeats.
export function chooseStartupVideo(snapshot: StartupFeed | null, scope: string, seen: Set<string>, blocked: Set<string>, now=Date.now()): Video | null {
  if(!snapshot || snapshot.scope !== scope || now-snapshot.savedAt > 86400000 || snapshot.savedAt > now) return null;
  return snapshot.items.find(v=>v && typeof v.id === 'string' && /^[a-f0-9-]{36}$/.test(v.id) && v.platform==='youtube' && !v.demo && !v.isLive && !seen.has(v.id) && !seen.has(v.watchKey || '') && !blocked.has(v.id) && !blocked.has(v.watchKey || '')) || null;
}
export function mergeStartupVideo(startup: Video, incoming: Video[], blocked: Set<string>): Video[] {
  if(blocked.has(startup.id)||blocked.has(startup.watchKey||'')) return incoming.filter(v=>v.id!==startup.id && (!startup.watchKey || v.watchKey!==startup.watchKey));
  return [startup,...incoming.filter(v=>v.id!==startup.id && (!startup.watchKey || v.watchKey!==startup.watchKey))];
}

// Start only the metadata request while preferences load. The stored scope
// may no longer match, so the first player must still wait for acceptance.
export function beginStartupValidation(
  snapshot: StartupFeed | null,
  seen: Set<string>,
  blocked: Set<string>,
  request: (id: string) => Promise<PlaybackMetadata>,
): StartupValidation | null {
  if (!snapshot) return null;
  const candidate = chooseStartupVideo(snapshot, snapshot.scope, seen, blocked);
  if (!candidate) return null;
  return {scope: snapshot.scope, candidate, metadata: request(candidate.id).catch(() => null)};
}

export function acceptStartupMetadata(
  validation: StartupValidation,
  metadata: PlaybackMetadata | null,
  scope: string,
  seen: Set<string>,
  blocked: Set<string>,
  language: string,
  countries: readonly string[],
): Video | null {
  if (validation.scope !== scope || !metadata) return null;
  const {candidate} = validation;
  const {remoteId, video} = metadata;
  if (video?.id !== candidate.id || video.platform !== 'youtube' || video.demo || video.isLive ||
      typeof remoteId !== 'string' || !/^[-_a-zA-Z0-9]{11}$/.test(remoteId)) return null;
  if (language !== 'all' && (language === 'unknown' ? video.audioLanguage : video.audioLanguage !== language)) return null;
  if (countries.length && !countries.includes(video.sourceCountry || '')) return null;
  if ([candidate.id, candidate.watchKey, video.watchKey].some(key => key && (seen.has(key) || blocked.has(key)))) return null;
  return {...video, startupRemoteId: remoteId};
}

// Use only on a freshly returned feed item, after local seen/removal checks.
// Cached metadata still needs the server's current eligibility check.
export function withStartupPlaybackId(video: Video): Video {
  if (video.platform !== 'youtube' || video.demo || video.isLive) return video;
  // Match the canonical URL written by our YouTube importer. Legacy and
  // alternate URLs keep the existing playback-ID lookup.
  const match = /^https:\/\/www\.youtube\.com\/watch\?v=([-_a-zA-Z0-9]{11})$/.exec(video.url);
  return match ? { ...video, startupRemoteId: match[1] } : video;
}
