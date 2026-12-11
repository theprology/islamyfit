import { initialYoutubeShell } from "../lib/initial-youtube-shell";
import { audioOwnershipScript, createAudioSurface } from "../lib/audio-ownership";
import { exclusivePlayback } from "../lib/exclusive-playback";
import PlaybackLoading from "./PlaybackLoading";
import { nativePlayerUrl } from "../lib/native-player-url";
import { playbackWarmupScript } from "../lib/playback-warmup";
import { snapchatAudioScript } from "../lib/snapchat-audio";
import * as ScreenOrientation from "expo-screen-orientation";
import {
  useFullscreen,
  setFullscreen,
  isFullscreen,
} from "../lib/fullscreen-mode";
import { requireOptionalNativeModule } from "expo-modules-core";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import {
  floatingPlaybackScript,
  floatingCommand,
  SYSTEM_FULLSCREEN_TIMEOUT,
  setFloatingPlayback,
  isFloatingPlayback,
  useFloatingPlayback,
} from "../lib/floating-playback";
import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import {
  Image,
  StyleSheet,
  BackHandler,
  View,
  Platform,
  AppState,
  Pressable,
  Text,
} from "react-native";
import { WebView } from "react-native-webview";
import {
  PanGestureHandler,
  TapGestureHandler,
} from "react-native-gesture-handler";
import {
  nativeVideoFitScript,
  snapchatChromeScript,
  providerChromeScript,
} from "../lib/provider-chrome";
import { doubleTapScript } from "../lib/double-tap";
import { isEmbeddedLoad, sourcePage } from "../lib/player-navigation";
import { API, Video } from "../lib/api";
const floatingNative = requireOptionalNativeModule("FloatingPlayback");
export default function Player({
  video,
  active,
  preload = false,
  retain = false,
  nextPlatform,
  onNext,
  onPrevious,
  onUnavailable,
  onEnded,
  onDoubleTap,
  onPlaybackStarted,
  onMediaRequested,
  onPreparing,
  onMediaPrepared,
  onSourceLink,
}: {
  video: Video;
  active: boolean;
  preload?: boolean;
  retain?: boolean;
  nextPlatform?: string;
  nextEmbedPath?: string;
  onNext?: () => void;
  onPrevious?: () => void;
  onUnavailable?: (code?: number) => void;
  onEnded?: () => void;
  onDoubleTap?: () => void;
  onPlaybackStarted?: () => void;
  onMediaRequested?: () => void;
  onPreparing?: () => void;
  onMediaPrepared?: (ready: boolean) => void;
  onSourceLink?: (url: string) => void;
}) {
  const [tapKey] = useState(
    () =>
      `${video.id}:${Math.random().toString(36).slice(2)}:${Math.random().toString(36).slice(2)}`,
  );
  const exclusiveAudio = Platform.OS === "ios";
  const [deferredPlayback] = useState(!active);
  const [wasActive, setWasActive] = useState(active);
  if (active && !wasActive) setWasActive(true);
  const [useOfficialSnapchat, setUseOfficialSnapchat] = useState(false);
  const preparePlayer = (deferredPlayback || (exclusiveAudio && video.platform === "youtube")) && !useOfficialSnapchat;
  const warming = video.id === "__startup__";
  const embedUrl = nativePlayerUrl(video, API, Platform.OS, preparePlayer, exclusiveAudio && video.platform === "youtube" && !deferredPlayback && !warming);
  const [initialShell] = useState(warming);
  const source = useMemo(() => ({uri: embedUrl}), [embedUrl]);
  const shellSource = useMemo(() => ({html: initialYoutubeShell.replaceAll("https://islamyfit.com",API),baseUrl: `${API}/embed/youtube-shell`}), []);
  const loadInitialVideo = () => {
    if(initialShell && !warming && video.platform==='youtube') web.current?.injectJavaScript(`window.noorLoadYoutube?.(${JSON.stringify(video.id)},${JSON.stringify(video.startupRemoteId)});true;`);
  };
  const [shownSource, setShownSource] = useState("");
  const thumbnail = video.thumbnail?.startsWith("https://") ? video.thumbnail : null;
  const floating = useFloatingPlayback();
  const fullscreen = useFullscreen();
  const insets = useSafeAreaInsets();
  const web = useRef<WebView<object>>(null);
  const audio = useMemo(() => {
    return createAudioSurface(tapKey, async () => {
    if (floatingNative) {
      await floatingNative.configure(true);
    }
  }, exclusiveAudio && floatingNative?.suspendMedia ? {
    async suspend() {
      await floatingNative.suspendMedia(tapKey,true);
    },
    async resume() {
      await floatingNative.suspendMedia(tapKey,false);
    },
  } : undefined);
  }, [tapKey,exclusiveAudio]);
  const attachWeb = useCallback((value: WebView<object> | null) => {
    web.current = value;
    if (value) audio.attach(script => value.injectJavaScript(script));
  }, [audio]);
  useEffect(() => {
    if(initialShell && !warming && video.platform==='youtube') web.current?.injectJavaScript(`window.noorLoadYoutube?.(${JSON.stringify(video.id)},${JSON.stringify(video.startupRemoteId)});true;`);
  },[initialShell,warming,video.id,video.platform,video.startupRemoteId]);
  const [retired, setRetired] = useState(false);
  if (active && retired) setRetired(false);
  const playing = useRef(false);
  const resumeAfterInterruption = useRef(false);
  const [loadFailure, setLoadFailure] = useState("");
  const stopped = useRef(false);
  const [closed, setClosed] = useState(false);
  const [floatingError, setFloatingError] = useState("");
  const systemFullscreen = useRef<{ request: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const clearSystemFullscreenRequest = useCallback(() => {
    const pending = systemFullscreen.current;
    if (pending) clearTimeout(pending.timer);
    systemFullscreen.current = null;
  }, []);
  const changeFullscreen = (value: boolean) => {
    setFullscreen(value);
    void ScreenOrientation.lockAsync(
      value
        ? ScreenOrientation.OrientationLock.LANDSCAPE
        : ScreenOrientation.OrientationLock.PORTRAIT_UP,
    ).catch(() =>
      setFloatingError(
        "Please turn your phone sideways for landscape playback.",
      ),
    );
  };
  const finishSystemFullscreen = (request: number, started: boolean) => {
    if (systemFullscreen.current?.request !== request) return;
    clearSystemFullscreenRequest();
    if (!started && active && AppState.currentState === "active") changeFullscreen(true);
  };
  const toggleFullscreen = () => {
    if (Platform.OS !== "ios" || video.platform !== "youtube" || fullscreen) {
      changeFullscreen(!fullscreen);
      return;
    }
    if (!active || AppState.currentState !== "active" || systemFullscreen.current) return;
    if (!web.current) {
      changeFullscreen(true);
      return;
    }
    const request = Date.now();
    setFloatingError("");
    systemFullscreen.current = {
      request,
      timer: setTimeout(() => {
        if (systemFullscreen.current?.request !== request) return;
        clearSystemFullscreenRequest();
        // WebKit can start fullscreen after its bridge acknowledgement is
        // delayed. Only an explicit refusal may start landscape fullscreen.
        if (active && AppState.currentState === "active") {
          setFloatingError("Fullscreen didn’t respond. Try the video’s fullscreen controls.");
        }
      }, SYSTEM_FULLSCREEN_TIMEOUT),
    };
    web.current.injectJavaScript(floatingCommand(tapKey, "system-fullscreen", request));
  };
  useEffect(() => {
    if (!active) return;
    web.current?.injectJavaScript(
      floatingCommand(tapKey, fullscreen ? "fullscreen" : "inline"),
    );
    if (!fullscreen) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      setFullscreen(false);
      void ScreenOrientation.lockAsync(
        ScreenOrientation.OrientationLock.PORTRAIT_UP,
      );
      return true;
    });
    return () => back.remove();
  }, [active, fullscreen, tapKey]);
  useEffect(() => {
    let cancelled = false;
    if (!exclusiveAudio) {
      if (active && (preparePlayer || video.platform === "youtube")) web.current?.injectJavaScript("window.noorPlay?.();true;");
      return;
    }
    if (active) {
      void exclusivePlayback.claim(audio).catch(error => setFloatingError(String(error.message)));
    } else if (wasActive) {
      void exclusivePlayback.release(tapKey).then(() => {
        if (!cancelled) setRetired(true);
      }).catch(error => setFloatingError(String(error.message)));
    }
    return () => { cancelled = true; void exclusivePlayback.release(tapKey).catch(() => {}); };
  }, [active, audio, tapKey, wasActive, exclusiveAudio, preparePlayer, video.platform]);
  useEffect(() => {
    if (active)
      web.current?.injectJavaScript(playbackWarmupScript(nextPlatform));
  }, [active, nextPlatform]);
  const snapAutoAdvance = video.platform === "snapchat" && active && Boolean(onEnded);
  useEffect(() => {
    if (video.platform === "snapchat")
      web.current?.injectJavaScript(floatingCommand(tapKey, snapAutoAdvance ? "snap-autonext-on" : "snap-autonext-off"));
  }, [snapAutoAdvance, tapKey, video.platform]);
  const command = (value: "enter" | "pause") =>
    web.current?.injectJavaScript(floatingCommand(tapKey, value));
  useEffect(() => {
    if (!active) return;
    if (Platform.OS === "android")
      void floatingNative?.configure(true).catch(() => {});
    let timer: ReturnType<typeof setTimeout> | undefined;
    const app = AppState.addEventListener("change", (state) => {
      if (timer) clearTimeout(timer);
      if (state !== "active") clearSystemFullscreenRequest();
      if (state === "inactive") resumeAfterInterruption.current = playing.current;
      if (state === "active" && resumeAfterInterruption.current && !stopped.current) {
        resumeAfterInterruption.current = false;
        web.current?.injectJavaScript(floatingCommand(tapKey, "resume"));
      }
      if (state === "active" && stopped.current) {
        stopped.current = false;
        setClosed(false);
        if (Platform.OS === "android")
          void floatingNative?.configure(true).catch(() => {});
      }
      if (state === "inactive" && playing.current && Platform.OS === "ios") {
        web.current?.injectJavaScript(floatingCommand(tapKey, "enter"));
      }
      if (state === "background")
        timer = setTimeout(() => {
          if (AppState.currentState === "background" && !isFloatingPlayback())
            web.current?.injectJavaScript(floatingCommand(tapKey, "pause"));
        }, 1200);
    });
    const pip =
      Platform.OS === "android"
        ? floatingNative?.addListener(
            "onChange",
            (event: { active: boolean; closed?: boolean }) => {
              setFloatingPlayback(event.active);
              if (event.closed) {
                // Destroy every source iframe, then release the WebView. This also
                // stops providers whose cross-origin media cannot receive commands.
                stopped.current = true;
                web.current?.injectJavaScript(
                  "document.body.replaceChildren();true;",
                );
                setClosed(true);
                void floatingNative?.configure(false).catch(() => {});
              }
              if (
                !event.active &&
                (event.closed || AppState.currentState !== "active")
              )
                web.current?.injectJavaScript(floatingCommand(tapKey, "pause"));
            },
          )
        : undefined;
    return () => {
      if (timer) clearTimeout(timer);
      clearSystemFullscreenRequest();
      app.remove();
      pip?.remove();
      playing.current = false;
      setFloatingPlayback(false);
      if (isFullscreen()) {
        setFullscreen(false);
        void ScreenOrientation.lockAsync(
          ScreenOrientation.OrientationLock.PORTRAIT_UP,
        ).catch(() => {});
      }
      if (Platform.OS === "android")
        void floatingNative?.configure(false).catch(() => {});
    };
  }, [active, tapKey, audio, exclusiveAudio, clearSystemFullscreenRequest]);
  useEffect(() => {
    if (active)
      web.current?.injectJavaScript(
        floatingCommand(tapKey, floating ? "compact" : "restore"),
      );
  }, [active, floating, tapKey]);
  const setupScript = useMemo(
    () => (exclusiveAudio ? audioOwnershipScript(tapKey) : "") + `window.noorHoldYoutubeFrame=${Platform.OS === "ios" && video.platform === "youtube"};window.noorPrepareYoutubeMedia=${Platform.OS === "ios" && video.platform === "youtube"};` + providerChromeScript() +
              snapchatChromeScript() +
              snapchatAudioScript() +
              nativeVideoFitScript() +
              doubleTapScript(tapKey) +
              floatingPlaybackScript(tapKey, video.platform === "snapchat"),
    [tapKey, video.platform, exclusiveAudio],
  );
  // Keep a departing surface until its stop acknowledgement, and retain
  // only the adjacent cached clips. The audio gate keeps them silent.
  if ((!active && (exclusiveAudio
    ? (wasActive ? (retired && !preload && !retain) : (!preload || useOfficialSnapchat))
    : (!preload || useOfficialSnapchat || wasActive))) || closed) return null;
  return (
    <PanGestureHandler
      enabled={Platform.OS !== "ios" && active && !floating && !fullscreen}
      enableTrackpadTwoFingerGesture
      activeOffsetY={[-35, 35]}
      failOffsetX={[-45, 45]}
      onEnded={({ nativeEvent }) => {
        if (
          typeof nativeEvent.translationY !== "number" ||
          Math.abs(nativeEvent.translationY) < 55
        )
          return;
        if (nativeEvent.translationY < 0) onNext?.();
        else onPrevious?.();
      }}
    >
      <TapGestureHandler
        enabled={Platform.OS === "android"}
        numberOfTaps={2}
        maxDelayMs={300}
        maxDist={20}
        cancelsTouchesInView={false}
        onActivated={() => onDoubleTap?.()}
      >
        <View collapsable={false} pointerEvents={active ? "auto" : "none"} style={{ flex: 1 }}>
          <WebView<object>
            ref={attachWeb}
            testID={`noor-webview:${tapKey}`}
            source={initialShell && video.platform === "youtube" ? shellSource : source}
            onLoadStart={({ nativeEvent }) => {
              setLoadFailure("");
              onPreparing?.();
              if (nativeEvent.url === embedUrl) {
                setShownSource("");
                onMediaPrepared?.(false);
              }
            }}
            onHttpError={(event) => {
              if (event.nativeEvent.url === embedUrl && video.platform !== "snapchat")
                setLoadFailure(event.nativeEvent.statusCode === 404 ? "This video is no longer available. Swipe to another video." : "The video server could not load this video. Try again.");
              if (preparePlayer && video.platform === "snapchat" && event.nativeEvent.url === embedUrl)
                setUseOfficialSnapchat(true);
            }}
            onError={() => {
              setLoadFailure("The video connection was interrupted. Try loading it again.");
              setShownSource(embedUrl);
              if (preparePlayer && video.platform === "snapchat") setUseOfficialSnapchat(true);
            }}
            scrollEnabled={Platform.OS !== "ios"}
            onLoadEnd={({ nativeEvent }) => {
              loadInitialVideo();
              if (nativeEvent.url === embedUrl) setShownSource(embedUrl);
              if (active)
                web.current?.injectJavaScript(
                  playbackWarmupScript(nextPlatform),
                );
              if (video.platform === "snapchat")
                web.current?.injectJavaScript(floatingCommand(tapKey, snapAutoAdvance ? "snap-autonext-on" : "snap-autonext-off"));
              if (exclusiveAudio) {
                web.current?.injectJavaScript("window.noorAudioReady?.();true;");
                if (active) void exclusivePlayback.claim(audio).catch(error => setFloatingError(String(error.message)));
              } else if (active && (preparePlayer || video.platform === "youtube")) web.current?.injectJavaScript("window.noorPlay?.();true;");
            }}
            injectedJavaScriptBeforeContentLoaded={setupScript}
            injectedJavaScriptBeforeContentLoadedForMainFrameOnly={false}
            style={{
              flex: 1,
              backgroundColor: "#10271f",
              // The list clips the offscreen reel. Keep the prepared WebView
              // drawable so it doesn't first become visible at activation.
              opacity: active || (Platform.OS === "ios" && video.platform === "youtube" && (preload || retain || (wasActive && !retired))) ? 1 : 0,
            }}
            allowsPictureInPictureMediaPlayback
            allowsInlineMediaPlayback
            mediaPlaybackRequiresUserAction={false}
            javaScriptEnabled
            domStorageEnabled
            originWhitelist={["*"]}
            javaScriptCanOpenWindowsAutomatically={false}
            setSupportMultipleWindows
            onOpenWindow={(event) => {
              const url = sourcePage(event.nativeEvent.targetUrl);
              if (active && url) onSourceLink?.(url);
            }}
            onMessage={(event) => {
              try {
                const data = JSON.parse(event.nativeEvent.data);
                if(data.type === "noor:prepared" && ((data.key === tapKey && data.decoderHeld === true && data.rate === 0) || (event.nativeEvent.url === embedUrl && data.complete === true && data.buffered > 0))) onMediaPrepared?.(true);
                if(initialShell && data.type==='noor:shell-ready' && (event.nativeEvent.url===`${API}/embed/youtube-shell` || event.nativeEvent.url==='about:blank')){loadInitialVideo();return;}
                if (audio.message(data)) {
                  if (data.type === "noor:audio-ready" && exclusiveAudio && active) void exclusivePlayback.claim(audio).catch(error => setFloatingError(String(error.message)));
                  return;
                }
                if (preparePlayer && video.platform === "snapchat" &&
                    event.nativeEvent.url === embedUrl && data.type === "noor:playback-error") {
                  setUseOfficialSnapchat(true);
                  return;
                }
                if (!active) return;
                if (data.type === "noor:floating" && data.key === tapKey) {
                  if (typeof data.systemFullscreen === "boolean" && typeof data.request === "number") {
                    finishSystemFullscreen(data.request, data.systemFullscreen);
                    return;
                  }
                  if (video.platform === "snapchat" && data.ended === true && onEnded && !isFloatingPlayback()) {
                    if (isFullscreen()) changeFullscreen(false);
                    onEnded();
                    return;
                  }
                  if (data.requestingMedia === true) onMediaRequested?.();
                  if (typeof data.playing === "boolean") {
                    playing.current = data.playing;
                    if (data.playing && data.mediaReady === true) {
                      setShownSource(embedUrl);
                      onPlaybackStarted?.();
                    }
                  }
                  if (
                    typeof data.active === "boolean" &&
                    Platform.OS === "ios"
                  ) {
                    const wasFloating = isFloatingPlayback();
                    setFloatingPlayback(data.active);
                    if (data.closed === true) resumeAfterInterruption.current = false;
                    if (
                      wasFloating &&
                      !data.active &&
                      AppState.currentState === "background"
                    )
                      command("pause");
                  }
                  if (data.controlsTap)
                    web.current?.injectJavaScript(
                      floatingCommand(tapKey, "controls"),
                    );
                  if (data.error) setFloatingError(String(data.error));
                  return;
                }
                if (
                  data.type === "noor:native-double-tap" &&
                  data.key === tapKey
                ) {
                  onDoubleTap?.();
                  return;
                }
                if (event.nativeEvent.url !== embedUrl && !(initialShell && (event.nativeEvent.url===`${API}/embed/youtube-shell` || event.nativeEvent.url==='about:blank'))) return;
                if (data.type === "noor:fullscreen") {
                  changeFullscreen(!isFullscreen());
                  return;
                }
                if (
                  data.type === "noor:playback-state" &&
                  typeof data.playing === "boolean"
                ) {
                  playing.current = data.playing;
                  if (data.playing) {
                    setLoadFailure("");
                    setShownSource(embedUrl);
                    onPlaybackStarted?.();
                  }
                  return;
                }
                if (
                  data.type === "noor:playback-error" &&
                  [2, 5, 100, 101, 150].includes(data.code)
                )
                  onUnavailable?.(data.code);
                if (
                  data.type === "noor:ended" && video.platform !== "snapchat" &&
                  !(Platform.OS === "android" && isFloatingPlayback())
                ) {
                  if (onEnded && isFullscreen()) changeFullscreen(false);
                  onEnded?.();
                }
                // The native pan handler owns YouTube swipes. The embedded
                // browser player can report the same gesture independently.
                if (
                  data.type === "noor:gesture" &&
                  Platform.OS !== "ios" &&
                  video.platform !== "youtube" &&
                  !isFullscreen()
                ) {
                  if (data.direction === "next") onNext?.();
                  else if (data.direction === "previous") onPrevious?.();
                }
              } catch {}
            }}
            onShouldStartLoadWithRequest={(request) => {
              if (isEmbeddedLoad(request, initialShell && video.platform === "youtube" ? `${API}/embed/youtube-shell` : embedUrl)) return true;
              const url = sourcePage(request.url);
              if (active && url) onSourceLink?.(url);
              return false;
            }}
          />
          {active && !!loadFailure && (
            <View style={[StyleSheet.absoluteFill, { backgroundColor: "#10271f", alignItems: "center", justifyContent: "center", padding: 28, zIndex: 5 }]}>
              <Text style={{ color: "white", textAlign: "center", marginBottom: 16 }}>{loadFailure}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Retry video" onPress={() => { setLoadFailure(""); web.current?.reload(); }} style={{ padding: 16 }}>
                <Text style={{ color: "#45D6C5", fontWeight: "700" }}>Retry video</Text>
              </Pressable>
            </View>
          )}

          {active && shownSource !== embedUrl && (
            <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: "#000", alignItems: "center", justifyContent: "center" }]}>
              {thumbnail && <Image source={{ uri: thumbnail }} resizeMode="contain" style={[StyleSheet.absoluteFill, { opacity: 0.45 }]} />}
              <PlaybackLoading />
            </View>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              fullscreen
                ? "Exit landscape fullscreen"
                : "Enter fullscreen"
            }
            style={{
              position: "absolute",
              top: fullscreen
                ? Math.max(insets.top, 8)
                : Math.max(insets.top, 18) + 62,
              left: fullscreen ? Math.max(insets.left, 8) : undefined,
              right: fullscreen ? undefined : 64,
              padding: 10,
              borderRadius: 22,
              backgroundColor: "#111C",
              display: !active || floating ? "none" : "flex",
            }}
            onPress={toggleFullscreen}
          >
            <Ionicons
              name={fullscreen ? "contract-outline" : "expand-outline"}
              size={22}
              color="#fff"
            />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Float video over other apps"
            style={{
              display: !active || floating || fullscreen ? "none" : "flex",
              position: "absolute",
              top: Math.max(insets.top, 18) + 62,
              right: 8,
              padding: 10,
              borderRadius: 22,
              backgroundColor: "#111C",
            }}
            onPress={() => {
              setFloatingError("");
              if (Platform.OS === "android")
                void floatingNative
                  ?.enter()
                  .then((ok: boolean) => {
                    if (!ok)
                      setFloatingError(
                        "Floating video is unavailable on this device.",
                      );
                  })
                  .catch(() =>
                    setFloatingError("Floating video could not start."),
                  );
              else if (floatingNative && !floatingNative.isSupported())
                setFloatingError(
                  "Floating playback is unavailable on this device.",
                );
              else command("enter");
            }}
          >
            <Ionicons name="albums-outline" size={22} color="#fff" />
          </Pressable>
          {floatingError ? (
            <Text
              accessibilityLiveRegion="polite"
              style={{
                position: "absolute",
                bottom: 55,
                left: 8,
                right: 8,
                color: "white",
                backgroundColor: "#111E",
                padding: 8,
              }}
              onPress={() => setFloatingError("")}
            >
              {floatingError}
            </Text>
          ) : null}
        </View>
      </TapGestureHandler>
    </PanGestureHandler>
  );
}
