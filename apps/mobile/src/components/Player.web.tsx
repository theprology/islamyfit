import { playbackOrigins } from "../lib/playback-warmup";
import React, { useEffect, useState, useRef } from "react";
import { API, Video } from "../lib/api";
export default function Player({
  video,
  active,
  preload = false,
  nextPlatform,
  nextEmbedPath,
  onNext,
  onPrevious,
  onUnavailable,
  onEnded,
  onDoubleTap,
  onPlaybackStarted,
}: {
  video: Video;
  active: boolean;
  preload?: boolean;
  nextPlatform?: string;
  nextEmbedPath?: string;
  onNext?: () => void;
  onPrevious?: () => void;
  onUnavailable?: (code?: number) => void;
  onEnded?: () => void;
  onDoubleTap?: () => void;
  onPlaybackStarted?: () => void;
  onSourceLink?: (url: string) => void;
}) {
  const [visible, setVisible] = useState(true);
  const [initialAutoNext] = useState(!!onEnded);
  const [deferred] = useState(preload && video.platform === "youtube");
  const [hasBeenActive, setHasBeenActive] = useState(active);
  if (active && !hasBeenActive) setHasBeenActive(true);
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    if (!active) return;
    const receive = (event: MessageEvent) => {
      if (
        event.origin !== new URL(API).origin ||
        event.source !== frame.current?.contentWindow
      )
        return;
      if (
        event.data?.type === "noor:playback-error" &&
        [2, 5, 100, 101, 150].includes(event.data.code)
      ) {
        onUnavailable?.(event.data.code);
        return;
      }
      if (event.data?.type === "noor:playback-state" && event.data.playing === true) {
        onPlaybackStarted?.();
        return;
      }
      if (event.data?.type === "noor:double-tap") {
        onDoubleTap?.();
        return;
      }
      if (event.data?.type === "noor:ended") {
        onEnded?.();
        return;
      }
      if (event.data?.type !== "noor:gesture") return;
      if (event.data.direction === "next") onNext?.();
      else if (event.data.direction === "previous") onPrevious?.();
    };
    const keyboard = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('input,textarea,[contenteditable="true"]')) return;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        onNext?.();
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        onPrevious?.();
      }
    };
    window.addEventListener("message", receive);
    window.addEventListener("keydown", keyboard);
    return () => {
      window.removeEventListener("message", receive);
      window.removeEventListener("keydown", keyboard);
    };
  }, [active, onNext, onPrevious, onUnavailable, onEnded, onDoubleTap, onPlaybackStarted]);
  useEffect(() => {
    if (!active) return;
    const restoreSound = (event: Event) => {
      if (!event.isTrusted) return;
      const playerWindow = frame.current?.contentWindow;
      if (!playerWindow) return;
      try {
        // The production feed and embed share an origin. Call during the
        // actual gesture; postMessage runs later, after Safari's gesture ends.
        const player = playerWindow as Window & { noorRestoreSound?: () => void };
        if (player.location.origin === window.location.origin && player.noorRestoreSound) {
          player.noorRestoreSound();
          return;
        }
      } catch {
        // Development may serve the player on a different origin.
      }
      playerWindow.postMessage(
        { type: "noor:restore-sound" },
        new URL(API).origin,
      );
    };
    window.addEventListener("pointerdown", restoreSound, true);
    window.addEventListener("pointerup", restoreSound, true);
    window.addEventListener("keydown", restoreSound, true);
    return () => {
      window.removeEventListener("pointerdown", restoreSound, true);
      window.removeEventListener("pointerup", restoreSound, true);
      window.removeEventListener("keydown", restoreSound, true);
    };
  }, [active]);
  useEffect(() => {
    const changed = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  }, []);
  useEffect(() => {
    if (!active) return;
    for (const origin of new Set([
      ...playbackOrigins(video.platform),
      ...playbackOrigins(nextPlatform),
    ])) {
      const id = `islamyfit-warm-${new URL(origin).hostname}`;
      if (document.getElementById(id)) continue;
      const link = document.createElement("link");
      link.id = id;
      link.rel = "preconnect";
      link.href = origin;
      link.crossOrigin = "anonymous";
      document.head.appendChild(link);
    }
  }, [active, video.platform, nextPlatform]);
  useEffect(() => {
    if (!active || !visible || nextPlatform !== "snapchat" || !nextEmbedPath) return;
    // Warm the server's public player metadata without mounting a second player.
    const controller = new AbortController();
    void fetch(`${API}${nextEmbedPath}?player=web`, { signal: controller.signal })
      .then((response) => response.body?.cancel()).catch(() => {});
    return () => controller.abort();
  }, [active, visible, nextPlatform, nextEmbedPath]);
  useEffect(() => {
    frame.current?.contentWindow?.postMessage(
      { type: "noor:autonext", enabled: !!onEnded },
      new URL(API).origin,
    );
  }, [onEnded]);
  useEffect(() => {
    if (active && visible && deferred) {
      frame.current?.contentWindow?.postMessage({ type: "noor:play" }, new URL(API).origin);
    }
  }, [active, visible, deferred]);
  if (!visible || (!active && (!preload || hasBeenActive))) return null;
  const query = deferred ? "?autoplay=0"
    : video.platform === "snapchat" ? `?player=web&autonext=${initialAutoNext ? 1 : 0}` : "";
  const iframe = React.createElement("iframe", {
    ref: frame,
    onLoad: () => {
      const player = frame.current?.contentWindow;
      const origin = new URL(API).origin;
      player?.postMessage({ type: "noor:autonext", enabled: !!onEnded }, origin);
      if (active && deferred) player?.postMessage({ type: "noor:play" }, origin);
    },
    src: `${API}${video.embedPath}${query}`,
    title: video.title,
    allow: "autoplay; fullscreen; encrypted-media; picture-in-picture",
    allowFullScreen: true,
    referrerPolicy: "strict-origin-when-cross-origin",
    style: {
      width: "100%", height: "100%", border: 0, background: "#10271f",
      opacity: active ? 1 : 0, pointerEvents: active ? "auto" : "none",
    },
    tabIndex: active ? 0 : -1,
    "aria-hidden": !active,
  });
  return iframe;
}
