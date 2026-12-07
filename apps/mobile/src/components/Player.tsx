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
  const embedUrl = nativePlayerUrl(video, API, Platform.OS, preparePlayer);
  const source = useMemo(() => ({ uri: embedUrl }), [embedUrl]);
  const [shownSource, setShownSource] = useState("");
  const thumbnail = video.thumbnail?.startsWith("https://") ? video.thumbnail : null;
  const floating = useFloatingPlayback();
  const fullscreen = useFullscreen();
  const insets = useSafeAreaInsets();
  const web = useRef<WebView<object>>(null);
  const audio = useMemo(() => createAudioSurface(tapKey, async () => {
    if (floatingNative) {
      await floatingNative.configure(true);
    }
  }), [tapKey]);
  const attachWeb = useCallback((value: WebView<object> | null) => {
    web.current = value;
    if (value) audio.attach(script => value.injectJavaScript(script));
  }, [audio]);
  const [retired, setRetired] = useState(false);
  if (active && retired) setRetired(false);
  const playing = useRef(false);
  const stopped = useRef(false);
  const [closed, setClosed] = useState(false);
  const [floatingError, setFloatingError] = useState("");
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
  }, [active, tapKey]);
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
            source={source}
            onLoadStart={({ nativeEvent }) => {
              if (nativeEvent.url === embedUrl) {
                setShownSource("");
              }
            }}
            onHttpError={(event) => {
              if (preparePlayer && video.platform === "snapchat" && event.nativeEvent.url === embedUrl)
                setUseOfficialSnapchat(true);
            }}
            onError={() => {
              setShownSource(embedUrl);
              if (preparePlayer && video.platform === "snapchat") setUseOfficialSnapchat(true);
            }}
            scrollEnabled={Platform.OS !== "ios"}
            onLoadEnd={({ nativeEvent }) => {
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
                if (audio.message(data)) return;
                if (preparePlayer && video.platform === "snapchat" &&
                    event.nativeEvent.url === embedUrl && data.type === "noor:playback-error") {
                  setUseOfficialSnapchat(true);
                  return;
                }
                if (!active) return;
                if (data.type === "noor:floating" && data.key === tapKey) {
                  if (video.platform === "snapchat" && data.ended === true && onEnded && !isFloatingPlayback()) {
                    if (isFullscreen()) changeFullscreen(false);
                    onEnded();
                    return;
                  }
                  if (typeof data.playing === "boolean") {
                    playing.current = data.playing;
                    if (data.playing) {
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
                if (event.nativeEvent.url !== embedUrl) return;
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
              if (isEmbeddedLoad(request, embedUrl)) return true;
              const url = sourcePage(request.url);
              if (active && url) onSourceLink?.(url);
              return false;
            }}
          />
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
                : "Enter landscape fullscreen"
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
            onPress={() => changeFullscreen(!fullscreen)}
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
