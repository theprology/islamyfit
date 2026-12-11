import * as FileSystem from 'expo-file-system/legacy';
import type { StartupFeed } from './startup-feed';
const path = FileSystem.cacheDirectory+'startup-feed.json';
export async function readStartupFeed(): Promise<StartupFeed | null> {
  try { const v=JSON.parse(await FileSystem.readAsStringAsync(path)); return typeof v?.scope==='string' && Number.isFinite(v.savedAt) && Array.isArray(v.items) ? v : null; } catch { return null; }
}
export async function saveStartupFeed(value: StartupFeed) {
  try { await FileSystem.writeAsStringAsync(path,JSON.stringify(value)); } catch { /* Optional metadata cache. */ }
}
