import { useSyncExternalStore } from "react";
let fullscreen = false;
const listeners = new Set<() => void>();
export function setFullscreen(value: boolean) {
  if (fullscreen === value) return;
  fullscreen = value;
  [...listeners].forEach((listener) => listener());
}
export function isFullscreen() {
  return fullscreen;
}
export function subscribeFullscreen(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function useFullscreen() {
  return useSyncExternalStore(subscribeFullscreen, () => fullscreen, () => false);
}
