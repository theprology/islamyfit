import { useConstrainedPlayback } from "../lib/playback-budget";
import { acceptStartupMetadata, beginStartupValidation, mergeStartupVideo, withStartupPlaybackId, type StartupValidation } from "../lib/startup-feed";
import { readStartupFeed, saveStartupFeed } from "../lib/startup-feed-storage";
import { requireOptionalNativeModule } from "expo-modules-core";
import { useFullscreen, isFullscreen } from "../lib/fullscreen-mode";
import {
  useFloatingPlayback,
  isFloatingPlayback,
} from "../lib/floating-playback";
import SourcePage from "../components/SourcePage";
import { countries } from "../lib/countries";
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Platform,
  Animated,
  AppState,
  FlatList,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Modal,
  Pressable,
  StyleSheet,
  ScrollView,
  Switch,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import Shell from "../components/Shell";
import Player from "../components/Player";
import { exclusivePlayback } from "../lib/exclusive-playback";
import PlaybackLoading from "../components/PlaybackLoading";
import { canPrepareNext, inPlaybackLookahead, inYoutubePreparationWindow, PLAYBACK_WINDOW_SIZE } from "../lib/native-player-url";
import { Button } from "../components/ui";
import { api, message, Reaction, Video, warmGuestSession } from "../lib/api";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { creatorLabel, mixFeed, unseenFeedItems, pruneRemovedFeed } from "../lib/feed";
import { readWatchedVideos, rememberWatchedVideo } from "../lib/watched-videos";
import {
  defaults,
  languages,
  readPreferences,
  readFavorites,
  saveFavorites,
  FavoriteCreator,
  readRecentVideos,
  saveRecentVideos,
  savePreferences,
  Preferences,
} from "../lib/preferences";
const startupVideo: Video = {id:"__startup__",platform:"youtube",demo:false,url:"about:blank",embedPath:"",title:"",description:"",thumbnail:null,creator:"",handle:"",publishedAt:0,reactions:{},myReaction:null};
const reactions = [
  { kind: "love", icon: "heart-outline", active: "heart", label: "Love" },
  {
    kind: "inspired",
    icon: "sparkles-outline",
    active: "sparkles",
    label: "Inspired",
  },
] as const;
export default function Feed() {
  const fullscreen = useFullscreen();
  const rotatingPlayback = useRef(false);
  useEffect(() => {
    if (fullscreen) rotatingPlayback.current = true;
  }, [fullscreen]);
  const floatingActive = useFloatingPlayback();
  const floating = floatingActive && Platform.OS === "android";
  const { width, height: screenHeight } = useWindowDimensions(),
    wide = width >= 900;
  const insets = useSafeAreaInsets();
  const frameWidth = fullscreen
    ? width
    : wide
      ? Math.min(560, Math.round((screenHeight * 9) / 16), width - 170)
      : width;
  const startupId = useRef<string | null>(null);
  const startupAttempted = useRef(false);
  const startupPreview = useRef<Video | null>(null);
  const startupValidation = useRef<Promise<StartupValidation | null> | null>(null);
  const [initialMediaRequested,setInitialMediaRequested] = useState(false);
  const [videos, setVideos] = useState<Video[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [activeIndex, setActive] = useState(0),
    [preparedThrough, setPreparedThrough] = useState(1),
    [settledPlaybackIndex, setSettledPlaybackIndex] = useState(0),
    [settledPageIndex, setSettledPageIndex] = useState<number | null>(0),
    [height, setHeight] = useState(500),
    [cursor, setCursor] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [report, setReport] = useState<Video | null>(null),
    [focused, setFocused] = useState(true),
    [appActive, setAppActive] = useState(true),
    [notice, setNotice] = useState(""),
    [hasSkipped, setHasSkipped] = useState(false);
  const [preferences, setPreferences] = useState(defaults);
  const [preferencesReady, setPreferencesReady] = useState(false);
  const [settings, setSettings] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"language" | "countries">(
    "countries",
  );
  const [countrySearch, setCountrySearch] = useState("");
  const [live, setLive] = useState(false);
  const [favorites, setFavorites] = useState<FavoriteCreator[]>([]);
  const [favoritesOpen, setFavoritesOpen] = useState(false);
  const [creatorDetails, setCreatorDetails] = useState<Video | null>(null);
  const [selectedCreator, setSelectedCreator] =
    useState<FavoriteCreator | null>(null);
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const constrainedPlayback = useConstrainedPlayback(focused && appActive);
  const [allocatedVideos,setAllocatedVideos] = useState<Set<string>>(()=>new Set());
  const ownsAudioSession = focused && (videos.length > 0 || (loading && Platform.OS === "ios")) && !sourceUrl;
  useEffect(() => {
    if (Platform.OS !== "ios" || !ownsAudioSession) return;
    // Keep audio active across clips so a swipe never restarts the session.
    const audio = requireOptionalNativeModule("FloatingPlayback");
    void audio?.configure(true).catch(() => {});
    return () => { void audio?.configure(false).catch(() => {}); };
  }, [ownsAudioSession]);
  const [likeFeedback, setLikeFeedback] = useState<string | null>(null);
  const likeScale = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 3500);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(""), 6000);
    return () => clearTimeout(timer);
  }, [error]);
  const reactionLock = useRef(false);
  const recentVideos = useRef<string[]>([]);
  const feedExclusions = useRef<string[]>([]);
  const watchedVideos = useRef(new Set<string>());
  const blockedVideos = useRef(new Set<string>());
  const removalCursor = useRef(0);
  const pendingSeen = useRef(new Set<string>());
  const writingSeen = useRef(false);
  const sharedPass = useRef(false);
  const [mediaPrepared, setMediaPrepared] = useState<Set<string>>(() => new Set());
  const [playingVideoId, setPlayingVideoId] = useState<string | null>(null);
  const feedGeneration = useRef(0);
  const advanceWhenLoaded = useRef(false);
  useEffect(() => {
    void warmGuestSession();
    const freshPreferences = readPreferences();
    const freshRecent = readRecentVideos();
    const freshFavorites = readFavorites();
    const watched = readWatchedVideos();
    if (Platform.OS === "ios") {
      startupValidation.current ??= Promise.all([readStartupFeed(), freshRecent]).then(([cached, recent]) =>
        beginStartupValidation(cached, new Set([...watched, ...recent]), blockedVideos.current, (id) =>
          api(`/api/playback/youtube/${id}?startup=1`),
        ),
      );
    }
    void Promise.all([freshPreferences, freshRecent, freshFavorites]).then(([value, recent, savedFavorites]) => {
      setFavorites(savedFavorites);
      recentVideos.current = recent;
      watchedVideos.current = new Set([...watched, ...recent]);
      setPreferences(value);
      setPreferencesReady(true);
    });
  }, []);
  const updatePreferences = (value: Preferences) => {
    setPreferences(value);
    void savePreferences(value);
  };
  const platform = "all";
  const filters = `platform=${platform}&language=${selectedCreator ? "all" : preferences.language}&countries=${encodeURIComponent(!selectedCreator && preferences.countries.length ? [...preferences.countries].sort().join(",") : "worldwide")}&live=${live}&favorites=${favorites
    .map((c) => c.id)
    .sort()
    .join(",")}${selectedCreator ? `&creator=${selectedCreator.id}` : ""}`;
  const requestFeed = useCallback((url: string) => api<{
    items: Video[]; nextCursor: string | null; sharedPass?: boolean;
  }>(url, !live && !selectedCreator ? {
    method: "POST", body: JSON.stringify({ watched: [...watchedVideos.current, ...skipped.current].slice(-100000) }),
  } : {}, true), [live, selectedCreator]);
  const active = Math.min(activeIndex, Math.max(0, videos.length - 1));
  const list = useRef<FlatList<Video>>(null),
    loadingMore = useRef<number | null>(null);
  const skipped = useRef(new Set<string>());
  const dragStart = useRef<number | null>(null);
  const committedReel = useRef<number | null>(null);
  const currentFeed = useRef({ videos, active, height });
  useLayoutEffect(() => { currentFeed.current = { videos, active, height }; }, [videos, active, height]);
  const load = useCallback(
    async (quiet = false) => {
      if (!preferencesReady) return;
      const generation = ++feedGeneration.current;
      if (!quiet) setLoading(true);
      let acceptPreview = true;
      try {
        if (!quiet) {
          feedExclusions.current = selectedCreator ? [] : [...recentVideos.current];
        }
        if(Platform.OS === 'ios' && !quiet && !live && !selectedCreator && !startupAttempted.current) {
          startupAttempted.current=true;
          const validation = startupValidation.current;
          startupValidation.current = null;
          void (async()=>{
            const candidate = await validation;
            if (!candidate || candidate.scope !== filters) return;
            const metadata = await candidate.metadata;
            if (!acceptPreview || feedGeneration.current !== generation || startupId.current) return;
            const first = acceptStartupMetadata(candidate, metadata, filters, watchedVideos.current,
              blockedVideos.current, preferences.language, preferences.countries);
            if (!first) return;
            startupPreview.current=first;startupId.current=first.id;
            setVideos([first]);setLoading(false);setError("");
          })();
        }
        const feed = await requestFeed(
          `/api/feed?${filters}&exclude=${feedExclusions.current.join(",")}`,
        );
        acceptPreview = false;
        if (generation !== feedGeneration.current) return;
        if (quiet) {
          setVideos((old) => {
            const incoming = new Map(feed.items.map((v) => [v.id, v]));
            return old
              .filter((v) => !skipped.current.has(v.id))
              .map((v) => incoming.get(v.id) || v);
          });
        } else {
          sharedPass.current = feed.sharedPass === true;
          let incoming=mixFeed(unseenFeedItems(feed.items, selectedCreator ? new Set<string>() : watchedVideos.current, new Set([...blockedVideos.current, ...skipped.current])));
          let preview=startupPreview.current;
          if(preview && (blockedVideos.current.has(preview.id) || blockedVideos.current.has(preview.watchKey||''))) preview=null;
          if(preview) incoming=mergeStartupVideo(preview,incoming,blockedVideos.current);
          if (Platform.OS === "ios" && !preview && (startupId.current || !incoming.length || incoming[0].platform !== "youtube")) await exclusivePlayback.stopForNavigation();
          if (generation !== feedGeneration.current) return;
          if (Platform.OS === "ios" && !startupId.current && incoming[0]?.platform === "youtube") {
            startupId.current = incoming[0].id;
            incoming[0] = withStartupPlaybackId(incoming[0]);
          }
          startupPreview.current=null;
          if(Platform.OS === 'ios' && !live && !selectedCreator) void saveStartupFeed({scope:filters,savedAt:Date.now(),items:feed.items.filter(v=>v.platform==='youtube'&&!v.isLive&&!v.demo).slice(0,30)});
          setVideos(incoming);
          setCursor(feed.nextCursor);
          dragStart.current = null;
          committedReel.current = null;
          setActive(0);
          if(!preview) setPlayingVideoId(null);
          setMediaPrepared(new Set());
          setPreparedThrough(1);
          setSettledPlaybackIndex(0);
          setSettledPageIndex(0);
          list.current?.scrollToOffset({ offset: 0, animated: false });
        }
        setError("");
      } catch (e) {
        setError(message(e));
      } finally {
        acceptPreview = false;
        if (!quiet && generation === feedGeneration.current) setLoading(false);
      }
    },
    [filters, preferencesReady, requestFeed, selectedCreator, live, preferences.language, preferences.countries],
  );
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      void load();
      return () => setFocused(false);
    }, [load]),
  );
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) =>
      setAppActive(s === "active"),
    );
    return () => sub.remove();
  }, []);
  const removeBlocked = useCallback((identities: ReadonlySet<string>) => {
    const previous = currentFeed.current;
    const result = pruneRemovedFeed(previous.videos, previous.active, identities);
    if (result.items === previous.videos) return;
    committedReel.current = null;
    dragStart.current = null;
    setVideos(result.items);
    setActive(result.active);
    requestAnimationFrame(() => list.current?.scrollToOffset({ offset: result.active * previous.height, animated: false }));
    if (result.exhausted) void load();
  }, [load]);
  const hasFeedItems = videos.length > 0;
  useEffect(() => {
    // Both entry paths check current server visibility before exposing a clip.
    // An empty iOS feed does not need to replay all historical removals first.
    if (!focused || !appActive || (Platform.OS === "ios" && !hasFeedItems)) return;
    let cancelled = false, checking = false;
    const refreshRemovals = async () => {
      if (checking) return;
      checking = true;
      try {
        let hasMore = true;
        while (hasMore && !cancelled) {
          const result = await api<{ items: { watchKey: string; id: string | null }[]; cursor: number; hasMore: boolean }>(`/api/removals?after=${removalCursor.current}`);
          if (cancelled) return;
          result.items.forEach(v => { blockedVideos.current.add(v.watchKey); if (v.id) blockedVideos.current.add(v.id); });
          removalCursor.current = result.cursor;
          hasMore = result.hasMore;
          if (result.items.length) removeBlocked(blockedVideos.current);
        }
      } catch { /* Retry without discarding already known global exclusions. */ }
      finally { checking = false; }
    };
    void refreshRemovals();
    const timer = setInterval(() => void refreshRemovals(), 2000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [focused, appActive, hasFeedItems, removeBlocked]);
  useEffect(() => {
    if (!focused || !appActive) return;
    const flush = async () => {
      if (writingSeen.current || !pendingSeen.current.size) return;
      const keys = [...pendingSeen.current].slice(0, 128);
      writingSeen.current = true;
      try {
        await api("/api/watched", { method: "POST", body: JSON.stringify({ keys }) }, true);
        keys.forEach(key => pendingSeen.current.delete(key));
      } catch { /* Local history remains durable and is also sent with feed requests. */ }
      finally { writingSeen.current = false; }
    };
    const timer = setInterval(() => void flush(), 2000);
    return () => clearInterval(timer);
  }, [focused, appActive]);
  // Recheck all currently loaded identities, including pages beyond the first page.
  useEffect(() => {
    if (!focused || !appActive) return;
    const timer = setInterval(async () => {
      try {
        const generation = feedGeneration.current;
        const unavailable = new Set<string>();
        const refreshed = new Map<string, Video>();
        for (let i = 0; i < videos.length; i += 100) {
          const result = await api<{ unavailable: string[]; videos?: Video[] }>(
            `/api/availability?ids=${videos
              .slice(i, i + 100)
              .map((v) => v.id)
              .join(",")}`,
          );
          result.videos?.forEach((v) => refreshed.set(v.id, v));
          result.unavailable.forEach((id) => unavailable.add(id));
        }
        if (generation !== feedGeneration.current) return;
        if (unavailable.size) { unavailable.forEach(id => blockedVideos.current.add(id)); removeBlocked(blockedVideos.current); }
        if (refreshed.size) setVideos(old => old.map(v => refreshed.get(v.id) || v).filter(v => !live || v.isLive));
      } catch {
        /* Keep the current feed during a temporary connection failure. */
      }
    }, 15000);
    return () => clearInterval(timer);
  }, [videos, focused, appActive, live, removeBlocked]);
  const more = useCallback(async () => {
    const generation = feedGeneration.current;
    if (!cursor || loadingMore.current === generation) return;
    loadingMore.current = generation;
    try {
      const feed = await requestFeed(
        `/api/feed?${filters}&exclude=${feedExclusions.current.join(",")}&cursor=${encodeURIComponent(cursor)}`,
      );
      if (generation !== feedGeneration.current) return;
      setVideos(old => [...old, ...mixFeed(unseenFeedItems(feed.items, selectedCreator ? new Set<string>() : watchedVideos.current, new Set([...blockedVideos.current, ...skipped.current]), old))]);
      setCursor(feed.nextCursor);
      setError("");
    } catch (e) {
      if (generation === feedGeneration.current) setError(message(e));
    } finally {
      if (loadingMore.current === generation) loadingMore.current = null;
    }
  }, [cursor, filters, requestFeed, selectedCreator]);
  const nearFeedEnd = videos.length - active <= 7;
  useEffect(() => {
    if (focused && appActive && !loading && !fullscreen && nearFeedEnd)
      void more();
  }, [focused, appActive, loading, fullscreen, nearFeedEnd, active, more]);
  const moveToReel = useCallback((index: number) => {
    if (!list.current) return;
    list.current.scrollToIndex({ index, animated: true });
  }, []);
  useEffect(() => {
    if (advanceWhenLoaded.current && active + 1 < videos.length) {
      advanceWhenLoaded.current = false;
      moveToReel(active + 1);
    }
  }, [videos.length, active, moveToReel]);
  const activeVideo = videos[active];
  const activeVideoId = activeVideo?.id;
  useEffect(() => {
    if (Platform.OS !== "ios" || playingVideoId !== activeVideoId || !activeVideoId || settledPageIndex !== active) return;
    // Constructing or destroying a WebView during native paging can delay the
    // audio handoff. Wait for playback AND the completed scroll, not a fixed
    // timer measured from a provider playback event.
    const timer = setTimeout(() => setSettledPlaybackIndex(active), 0);
    return () => clearTimeout(timer);
  }, [active, activeVideoId, playingVideoId, settledPageIndex]);
  const activeWatchKey = activeVideo?.watchKey || activeVideoId;
  useEffect(() => {
    if (!activeWatchKey || playingVideoId !== activeVideoId || !focused || !appActive ||
        watchedVideos.current.has(activeWatchKey)) return;
      watchedVideos.current.add(activeWatchKey);
      pendingSeen.current.add(activeWatchKey);
      rememberWatchedVideo(activeWatchKey);
      if (activeVideoId) {
        recentVideos.current = [
          ...recentVideos.current.filter((id) => id !== activeVideoId),
          activeVideoId,
        ].slice(-200);
        void saveRecentVideos(recentVideos.current);
      }
  }, [activeWatchKey, activeVideoId, playingVideoId, focused, appActive]);
  const toggleFavorite = (v: Video) => {
    if (!v.creatorId) return;
    const exists = favorites.some((c) => c.id === v.creatorId);
    if (!exists && favorites.length >= 100) {
      setNotice("You can save up to 100 favourite creators.");
      return;
    }
    const next = exists
      ? favorites.filter((c) => c.id !== v.creatorId)
      : [
          ...favorites,
          { id: v.creatorId, name: creatorLabel(v), platform: v.platform },
        ];
    setFavorites(next);
    void saveFavorites(next);
  };
  const showLikeFeedback = (id: string) => {
    setLikeFeedback(id);
    likeScale.setValue(1);
    Animated.sequence([
      Animated.timing(likeScale, {
        toValue: 1.35,
        duration: 130,
        useNativeDriver: true,
      }),
      Animated.timing(likeScale, {
        toValue: 1,
        duration: 180,
        useNativeDriver: true,
      }),
    ]).start(() => setLikeFeedback(null));
  };
  const react = async (v: Video, kind: Reaction, ensureLoved = false) => {
    if (busy || reactionLock.current) return;
    if (ensureLoved && (v.myReactions || [v.myReaction]).includes("love")) {
      showLikeFeedback(v.id);
      return;
    }
    reactionLock.current = true;
    setBusy(true);
    try {
      setError("");
      const updated = await api<Video>(
        `/api/videos/${v.id}/reactions`,
        {
          method: "PUT",
          body: JSON.stringify({
            kind,
            selected: ensureLoved || !(v.myReactions || [v.myReaction]).includes(kind),
          }),
        },
        true,
      );
      setVideos((old) => old.map((x) => (x.id === updated.id ? updated : x)));
      if ((updated.myReactions || [updated.myReaction]).includes("love")) showLikeFeedback(v.id);
    } catch (e) {
      setError(message(e));
    } finally {
      reactionLock.current = false;
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!report || busy) return;
    setBusy(true);
    try {
      await api(
        `/api/videos/${report.id}/non-islamic`,
        { method: "POST", body: JSON.stringify({ confirmed: true, watchKey: report.watchKey }) },
        true,
      );
      blockedVideos.current.add(report.id);
      if (report.watchKey) blockedVideos.current.add(report.watchKey);
      skipped.current.add(report.id);
      removeBlocked(blockedVideos.current);
      setNotice(
        "Removed from everyone’s feed. Thank you for helping keep Islamyfit relevant.",
      );
      setReport(null);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  const next = () => {
    if (isFullscreen()) return;
    if (active + 1 < videos.length) {
      committedReel.current = null;
      moveToReel(active + 1);
    }
    else if (cursor) {
      advanceWhenLoaded.current = true;
      void more();
    } else if (sharedPass.current) {
      void load();
    } else setNotice("You’re all caught up. Refresh to check for new videos.");
  };
  const skipUnavailable = (id: string) => {
    if (skipped.current.has(id)) return;
    skipped.current.add(id);
    committedReel.current = null;
    setHasSkipped(true);
    setVideos((old) => old.filter((v) => v.id !== id));
    const removedIndex = videos.findIndex((video) => video.id === id);
    // A failed preload ahead of the viewer must never reset an active swipe.
    if (removedIndex >= 0 && removedIndex <= active) {
      const index = Math.min(
        removedIndex < active ? active - 1 : active,
        Math.max(0, videos.length - 2),
      );
      setActive(index);
      if (index !== active) {
        requestAnimationFrame(() =>
          list.current?.scrollToOffset({ offset: index * height, animated: false }),
        );
      }
    }
    if (videos.length <= 2 && cursor) void more();
  };
  const viewChanged = useCallback(
    ({
      viewableItems,
    }: {
      viewableItems: { index?: number | null; isViewable: boolean }[];
    }) => {
      if (isFloatingPlayback() || isFullscreen()) return;
      const index = viewableItems.find((v) => v.isViewable)?.index;
      if (index == null || dragStart.current != null) return;
      if (committedReel.current != null && committedReel.current !== index) return;
      committedReel.current = null;
      setActive(index);
    },
    [],
  );
  const beginReelDrag = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    setSettledPageIndex(null);
    committedReel.current = null;
    dragStart.current = nativeEvent.contentOffset.y;
  };
  const endReelDrag = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    const start = dragStart.current;
    dragStart.current = null;
    if (start == null || !videos.length || !height || isFullscreen() || isFloatingPlayback()) return;

    const from = Math.max(0, Math.min(videos.length - 1, Math.round(start / height)));
    const predicted = nativeEvent.targetContentOffset?.y ?? nativeEvent.contentOffset.y;
    const travel = nativeEvent.contentOffset.y - start;
    const direction = Math.abs(travel) >= 44
      ? Math.sign(travel)
      : Math.sign(Math.round(predicted / height) - from);
    const to = Math.max(0, Math.min(videos.length - 1, from + direction));

    if (to === from) setSettledPageIndex(from);
    // Start the prepared player as the swipe commits, while the page settles.
    if (to !== from) {
      committedReel.current = to;
      setActive(to);
    }

    // A short but intentional drag should advance one reel. Keep native snapping
    // when it's already headed there, and correct snapback or multi-page flings.
    if (Math.round(predicted / height) !== to) {
      requestAnimationFrame(() => moveToReel(to));
    }
  };
  const card = ({ item: v, index }: { item: Video; index: number }) => {
    if (v.id === startupVideo.id) return (
      <View testID="reel-frame" style={{height,width:"100%",backgroundColor:"#000"}}>
        <View testID="reel-player" style={StyleSheet.absoluteFill}><Player video={v} active={focused && !sourceUrl} /></View>
        <View pointerEvents="none" style={[StyleSheet.absoluteFill,s.empty]}><PlaybackLoading label="Loading videos" /></View>
      </View>
    );
    // Give the initial provider bootstrap priority until it requests media.
    // The next clip still prepares before the first frame, rather than waiting
    // for foreground playback to finish starting.
    // After a swipe settles, start preparing the next clip even if the
    // foreground video is buffering. The second waits for both to be ready.
    const foregroundAvailable=playingVideoId===videos[active]?.id || videos[active]?.platform!=='youtube';
    const inLookahead = Platform.OS === "ios" && v.platform === "youtube"
      ? inYoutubePreparationWindow(index, active, foregroundAvailable, mediaPrepared.has(videos[active + 1]?.id), active !== 0 || initialMediaRequested || foregroundAvailable, {constrained:constrainedPlayback,settled:settledPageIndex===active,alreadyPreparing:allocatedVideos.has(v.id)})
      : inPlaybackLookahead(index, active, preparedThrough);
    const prepare = (Platform.OS === "web"
      ? v.platform === "youtube" && !v.demo && !v.isLive && index === active + 1
      : inLookahead && canPrepareNext(v, Platform.OS)) &&
      focused && appActive && !fullscreen && !floating && !sourceUrl;
    const retain = (!constrainedPlayback || index >= settledPlaybackIndex) && Platform.OS === "ios" && v.platform === "youtube" && index < active && index >= Math.min(active - 1, settledPlaybackIndex - 1) && focused && appActive && !fullscreen && !floating && !sourceUrl;
    return (
    <View
      testID="reel-frame"
      style={{ height, width: "100%", backgroundColor: "#000" }}
    >
      <View testID="reel-player" style={fullscreen && index === active
        ? { position: "absolute", top: 0, left: 0, right: 0, height: screenHeight }
        : StyleSheet.absoluteFill}>
        <Player
          video={v}
          nextPlatform={videos[index + 1]?.platform}
          nextEmbedPath={videos[index + 1]?.embedPath}
          preload={prepare}
          retain={retain}
          active={index === active && focused && !sourceUrl}
          onMediaPrepared={(ready) => setMediaPrepared(prior => { if(prior.has(v.id) === ready) return prior; const next = new Set(prior); if(ready) next.add(v.id); else next.delete(v.id); return next; })}
          onPreparing={() => setAllocatedVideos(prior=>{if(prior.has(v.id)) return prior;const next=new Set(prior);next.add(v.id);return next;})}
          onMediaRequested={() => { if(index === 0) setInitialMediaRequested(true); }}
          onPlaybackStarted={() => {
            setPlayingVideoId(v.id);
            setPreparedThrough((prior) => Math.max(prior, index + PLAYBACK_WINDOW_SIZE - 1));
          }}
          onDoubleTap={() => void react(v, "love", true)}
          onSourceLink={setSourceUrl}
          onNext={next}
          onEnded={preferences.autoplay && appActive ? next : undefined}
          onUnavailable={(code) => {
            skipUnavailable(v.id);
            if ([100, 101, 150].includes(code ?? 0))
              void api(`/api/videos/${v.id}/verify-playback`, { method: "POST" }).catch(() => {});
          }}
          onPrevious={() => moveToReel(Math.max(0, active - 1))}
        />
      </View>
      {!floating && !fullscreen && (
        <LinearGradient
          pointerEvents="none"
          colors={["#00000066", "transparent", "transparent", "#000000E8"]}
          locations={[0, 0.22, 0.5, 1]}
          style={StyleSheet.absoluteFill}
        />
      )}
      {index === active && likeFeedback === v.id && !floating && !fullscreen && (
        <View pointerEvents="none" style={s.likeBurst}>
          <Animated.View style={{ transform: [{ scale: likeScale }, { rotate: "-12deg" }] }}>
            <Ionicons name="heart" size={92} color="#ff4268" />
          </Animated.View>
        </View>
      )}
      <View
        style={[
          s.actionRail,
          height < 600 && { bottom: 80, gap: 6 },
          (floating || fullscreen) && { display: "none" },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="View creator"
          onPress={() => setCreatorDetails(v)}
          style={s.creatorAvatar}
        >
          <Text style={s.avatarLetter}>{v.creator.slice(0, 1)}</Text>
        </Pressable>
        {reactions.map((r) => (
          <Pressable
            key={r.kind}
            accessibilityRole="button"
            accessibilityLabel={`${r.label} video`}
            aria-pressed={(v.myReactions || [v.myReaction]).includes(r.kind)}
            accessibilityState={{
              selected: (v.myReactions || [v.myReaction]).includes(r.kind),
              disabled: busy,
            }}
            disabled={busy}
            onPress={() => void react(v, r.kind)}
            style={s.railAction}
          >
            <Animated.View
              style={
                likeFeedback === v.id && r.kind === "love"
                  ? { transform: [{ scale: likeScale }] }
                  : undefined
              }
            >
              <Ionicons
                name={
                  likeFeedback === v.id && r.kind === "love"
                    ? "heart"
                    : (v.myReactions || [v.myReaction]).includes(r.kind)
                      ? r.active
                      : r.icon
                }
                size={height < 600 ? 26 : 31}
                color={
                  (v.myReactions || [v.myReaction]).includes(r.kind)
                    ? r.kind === "love"
                      ? "#FE365D"
                      : "#45D6C5"
                    : "#fff"
                }
              />
            </Animated.View>
            <Text style={s.railLabel}>{v.reactions[r.kind] || 0}</Text>
            <Text style={s.railLabel}>{r.label}</Text>
          </Pressable>
        ))}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Report non-Islamic content"
          onPress={() => setReport(v)}
          style={s.railAction}
        >
          <Ionicons name="flag-outline" size={25} color="#fff" />
          <Text style={s.railLabel}>Report</Text>
        </Pressable>
      </View>
      <View
        pointerEvents="box-none"
        style={[
          s.caption,
          height < 600 && { bottom: 24, gap: 5, right: 70 },
          (floating || fullscreen) && { display: "none" },
        ]}
      >
        {v.isLive && (
          <Text style={{ color: "#45D6C5", fontWeight: "800" }}>● LIVE</Text>
        )}
        <Text style={s.creatorName} numberOfLines={1}>
          {creatorLabel(v)}
        </Text>
        <Text style={s.videoTitle} numberOfLines={height < 600 ? 1 : 2}>
          {v.title}
        </Text>
        <View style={s.attribution}>
          <Ionicons
            name={v.demo ? "videocam-outline" : "play-circle-outline"}
            size={14}
            color="#d1d1d5"
          />
          <Text style={s.sourceLabel}>
            {v.demo
              ? "Illustrated preview · No social source connected"
              : `From ${v.platform} · ${v.creator}`}
          </Text>
        </View>
      </View>
    </View>
    );
  };
  const beforeNavigate = async () => {
    setFocused(false);
    try {
      await exclusivePlayback.stopForNavigation();
    } catch (error) {
      setFocused(true);
      setNotice("Couldn’t stop this video yet. Please try opening that page again.");
      throw error;
    }
  };
  return (
    <Shell beforeNavigate={beforeNavigate}>
      <View style={s.page}>
        <View
          testID="reels-stage"
          style={[s.stage, { width: frameWidth }]}
          onLayout={(e) => {
            // Keep paged row offsets fixed during rotation. Resizing every row
            // can recycle the active WebView before the scroll offset catches up.
            if (isFullscreen()) return;
            // Exit first removes fullscreen UI while the window can still be
            // landscape. Do not shrink rows for that intermediate layout.
            if (rotatingPlayback.current && width > screenHeight) return;
            rotatingPlayback.current = false;
            const nextHeight = Math.max(1, e.nativeEvent.layout.height);
            if (nextHeight === height) return;
            setHeight(nextHeight);
            requestAnimationFrame(() =>
              list.current?.scrollToOffset({
                offset: active * nextHeight,
                animated: false,
              }),
            );
          }}
        >
          {loading && Platform.OS !== "ios" ? (
            <View style={s.empty}>
              <PlaybackLoading label="Loading videos" />
            </View>
          ) : (videos.length || (loading && Platform.OS === "ios")) ? (
            <FlatList
              ref={list}
              data={videos.length ? videos : [startupVideo]}
              renderItem={card}
              keyExtractor={(v) => Platform.OS === "ios" && (v.id === startupVideo.id || v.id === startupId.current) ? "first-player" : v.id}
              scrollEnabled={!loading && !fullscreen && !floating}
              removeClippedSubviews={false}
              pagingEnabled
              snapToInterval={height}
              disableIntervalMomentum={Platform.OS !== "web"}
              decelerationRate="fast"
              showsVerticalScrollIndicator={false}
              onScrollBeginDrag={Platform.OS === "ios" ? beginReelDrag : undefined}
              onScrollEndDrag={Platform.OS === "ios" ? endReelDrag : undefined}
              onMomentumScrollEnd={Platform.OS === "ios" ? ({ nativeEvent }) => {
                const index = Math.max(0, Math.min(videos.length - 1, Math.round(nativeEvent.contentOffset.y / height)));
                setSettledPageIndex(index);
              } : undefined}
              onViewableItemsChanged={viewChanged}
              viewabilityConfig={{ itemVisiblePercentThreshold: Platform.OS === "ios" ? 51 : 60 }}
              getItemLayout={(_, index) => ({
                length: height,
                offset: height * index,
                index,
              })}
              onEndReached={() => { if (!isFullscreen()) void more(); }}
              onEndReachedThreshold={1}
              windowSize={Platform.OS === "web" ? 3 : 2 * PLAYBACK_WINDOW_SIZE - 1}
              initialNumToRender={Platform.OS === "web" ? 2 : PLAYBACK_WINDOW_SIZE}
              extraData={{ active, constrainedPlayback, allocatedVideos, initialMediaRequested, mediaPrepared, playingVideoId, preparedThrough, settledPlaybackIndex, height, busy, focused, appActive, floating, fullscreen }}
            />
          ) : (
            <View style={s.empty}>
              <Ionicons name="play-circle-outline" size={48} color="#fff" />
              <Text style={s.emptyTitle}>
                {error
                  ? "Let’s reconnect"
                  : hasSkipped
                    ? "More videos are on the way"
                    : live
                      ? "No live videos right now"
                      : preferences.language !== "all" ||
                          preferences.countries.length > 0
                        ? "No videos match your choices yet"
                        : "Your feed starts here"}
              </Text>
              <Text style={s.emptyBody}>
                {error
                  ? "Check your connection and try again."
                  : hasSkipped
                    ? "These clips aren’t playable here. Refresh to check for more videos."
                    : live
                      ? "Approved Islamic live streams appear here while they are broadcasting."
                      : preferences.language !== "all" ||
                          preferences.countries.length > 0
                        ? "Try Worldwide or another language in viewing settings. Videos with unknown country or language may be excluded by your choices."
                        : "Add an Islamic creator. Their connected videos will appear here."}
              </Text>
              <Button
                title={
                  error || hasSkipped
                    ? "Try again"
                    : preferences.language !== "all" ||
                        preferences.countries.length
                      ? "Change viewing settings"
                      : "Add a creator"
                }
                onPress={() =>
                  error || hasSkipped
                    ? void load()
                    : preferences.language !== "all" ||
                        preferences.countries.length
                      ? setSettings(true)
                      : router.push("/creators")
                }
              />
            </View>
          )}
          <View
            pointerEvents="box-none"
            style={[
              s.reelHeader,
              { paddingTop: Math.max(insets.top, 18) },
              (floating || fullscreen) && { display: "none" },
            ]}
          >
            <View pointerEvents="none">
              <Text style={[s.brand, frameWidth < 360 && { fontSize: 18 }]}>
                Islamyfit<Text style={{ color: "#45D6C5" }}>.</Text>
              </Text>
              {videos[active]?.demo && (
                <Text style={s.demoLabel}>DEMO MODE</Text>
              )}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Refresh feed"
              onPress={() => {
                if (selectedCreator) setSelectedCreator(null);
                else if (live) setLive(false);
                else void load();
              }}
              style={s.forYou}
            >
              <Text
                style={[s.forYouText, frameWidth < 360 && { fontSize: 14 }]}
              >
                {selectedCreator ? "For you ↩" : "For you"}
              </Text>
              {!live && <View style={s.tabLine} />}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Live videos"
              onPress={() => setLive(true)}
              style={s.forYou}
            >
              <Text
                style={[s.forYouText, frameWidth < 360 && { fontSize: 14 }]}
              >
                Live
              </Text>
              {live && <View style={s.tabLine} />}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Favourite creators"
              onPress={() => setFavoritesOpen(true)}
              style={s.topButton}
            >
              <Ionicons name="star-outline" size={22} color="#fff" />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Viewing settings"
              onPress={() => setSettings(true)}
              style={s.topButton}
            >
              <Ionicons name="options-outline" size={24} color="#fff" />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add a creator"
              onPress={() => router.push("/creators")}
              style={s.topButton}
            >
              <Ionicons name="add-outline" size={28} color="#fff" />
            </Pressable>
          </View>
          {!!selectedCreator && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Return to For you"
              onPress={() => setSelectedCreator(null)}
              style={s.toast}
            >
              <Text style={s.toastText}>
                {selectedCreator.name} · Tap to return to For you
              </Text>
            </Pressable>
          )}
          {!!error && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Dismiss error"
              onPress={() => setError("")}
              style={s.toast}
            >
              <Text style={s.toastText}>{error}</Text>
            </Pressable>
          )}
          {!!notice && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Dismiss message"
              onPress={() => setNotice("")}
              style={s.toast}
            >
              <Text style={s.toastText}>{notice}</Text>
            </Pressable>
          )}
        </View>
      </View>
      <Modal
        visible={!!sourceUrl}
        animationType="slide"
        onRequestClose={() => setSourceUrl(null)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: "#111",
            paddingTop: insets.top,
            paddingBottom: insets.bottom,
          }}
        >
          <View style={{ padding: 12 }}>
            <Button title="Back to video" onPress={() => setSourceUrl(null)} />
          </View>
          {!!sourceUrl && (
            <SourcePage url={sourceUrl} onNavigate={setSourceUrl} />
          )}
        </View>
      </Modal>
      <Modal
        visible={favoritesOpen || !!creatorDetails}
        transparent
        animationType="slide"
        onRequestClose={() => {
          setFavoritesOpen(false);
          setCreatorDetails(null);
        }}
      >
        <View style={s.modalBackdrop}>
          <View style={[s.modal, { maxHeight: screenHeight - 80 }]}>
            <Text style={s.modalTitle}>
              {creatorDetails
                ? creatorLabel(creatorDetails)
                : "Favourite creators"}
            </Text>
            <Text style={s.modalBody}>
              Save a scholar or creator to return to their videos. In For you,
              favourites are mixed in about once every 75 videos when enough
              matching videos are available.
            </Text>
            {creatorDetails ? (
              <>
                {creatorDetails.creatorId ? (
                  <>
                    <Button
                      title={
                        favorites.some((c) => c.id === creatorDetails.creatorId)
                          ? "Remove from favourites"
                          : "Add to favourites"
                      }
                      onPress={() => toggleFavorite(creatorDetails)}
                    />
                    <Button
                      title="Watch creator’s videos"
                      onPress={() => {
                        setSelectedCreator({
                          id: creatorDetails.creatorId!,
                          name: creatorLabel(creatorDetails),
                          platform: creatorDetails.platform,
                        });
                        setLive(false);
                        setCreatorDetails(null);
                      }}
                    />
                  </>
                ) : (
                  <Text style={s.modalBody}>
                    Favourites are available on imported creators.
                  </Text>
                )}
              </>
            ) : (
              <ScrollView style={{ maxHeight: screenHeight * 0.45 }}>
                {!favorites.length && (
                  <Text style={s.modalBody}>
                    Tap a creator’s picture on a video, then choose Add to
                    favourites.
                  </Text>
                )}
                {favorites.map((c) => (
                  <View key={c.id} style={{ paddingVertical: 10, gap: 8 }}>
                    <Button
                      title={`Watch ${c.name}`}
                      onPress={() => {
                        setSelectedCreator(c);
                        setLive(false);
                        setFavoritesOpen(false);
                      }}
                    />
                    <Button
                      title={`Remove ${c.name}`}
                      onPress={() => {
                        const next = favorites.filter((v) => v.id !== c.id);
                        setFavorites(next);
                        void saveFavorites(next);
                      }}
                    />
                  </View>
                ))}
              </ScrollView>
            )}
            <Button
              title="Close"
              onPress={() => {
                setFavoritesOpen(false);
                setCreatorDetails(null);
              }}
            />
          </View>
        </View>
      </Modal>
      <Modal
        visible={settings}
        transparent
        animationType="slide"
        onRequestClose={() => setSettings(false)}
      >
        <View style={s.modalBackdrop}>
          <View style={[s.modal, { maxHeight: screenHeight - 80 }]}>
            <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled">
              <Text style={s.modalTitle}>Viewing settings</Text>
              <View
                style={{ flexDirection: "row", gap: 10, marginVertical: 12 }}
              >
                {(["countries", "language"] as const).map((tab) => (
                  <Pressable
                    key={tab}
                    accessibilityRole="button"
                    accessibilityLabel={
                      tab === "countries"
                        ? "Choose countries"
                        : "Choose language"
                    }
                    accessibilityState={{ selected: settingsTab === tab }}
                    onPress={() => setSettingsTab(tab)}
                    style={{
                      flex: 1,
                      padding: 12,
                      borderRadius: 12,
                      backgroundColor:
                        settingsTab === tab ? "#245c50" : "#26332f",
                    }}
                  >
                    <Text
                      style={{
                        color: "#fff",
                        textAlign: "center",
                        fontWeight: "600",
                      }}
                    >
                      {tab === "countries" ? "Countries" : "Language"}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <Text style={s.modalBody}>
                {preferences.countries.length
                  ? preferences.countries
                      .slice(0, 3)
                      .map(
                        (code) =>
                          countries.find(([c]) => c === code)?.[1] || code,
                      )
                      .join(" · ") +
                    (preferences.countries.length > 3
                      ? ` +${preferences.countries.length - 3} more`
                      : "")
                  : "Worldwide"}
                {" · "}
                {languages.find(
                  ([code]) => code === preferences.language,
                )?.[1] || "All languages"}
              </Text>
              {settingsTab === "countries" ? (
                <>
                  <Text style={s.modalBody}>
                    Choose multiple countries, or Worldwide for posts from
                    everywhere. Uses the creator country supplied by the source;
                    Worldwide also includes unknown countries.
                  </Text>
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityLabel="Worldwide"
                    aria-checked={!preferences.countries.length}
                    accessibilityState={{
                      checked: !preferences.countries.length,
                    }}
                    onPress={() =>
                      updatePreferences({ ...preferences, countries: [] })
                    }
                    style={{ paddingVertical: 12 }}
                  >
                    <Text
                      style={{
                        color: !preferences.countries.length
                          ? "#45D6C5"
                          : "#fff",
                        fontSize: 16,
                      }}
                    >
                      {!preferences.countries.length ? "☑ " : "☐ "}Worldwide
                    </Text>
                  </Pressable>
                  <TextInput
                    accessibilityLabel="Search countries"
                    placeholder="Search countries"
                    placeholderTextColor="#a7bab2"
                    value={countrySearch}
                    onChangeText={setCountrySearch}
                    autoCorrect={false}
                    style={{
                      color: "#fff",
                      backgroundColor: "#26332f",
                      borderRadius: 10,
                      padding: 12,
                    }}
                  />
                  <ScrollView
                    style={{
                      maxHeight: Math.min(240, screenHeight * 0.3),
                      marginVertical: 8,
                    }}
                  >
                    {countries
                      .filter(([code, label]) =>
                        (label + " " + code)
                          .toLowerCase()
                          .includes(countrySearch.trim().toLowerCase()),
                      )
                      .map(([code, label]) => {
                        const checked = preferences.countries.includes(code);
                        return (
                          <Pressable
                            key={code}
                            accessibilityRole="checkbox"
                            accessibilityLabel={label}
                            aria-checked={checked}
                            accessibilityState={{ checked }}
                            onPress={() =>
                              updatePreferences({
                                ...preferences,
                                countries: checked
                                  ? preferences.countries.filter(
                                      (c) => c !== code,
                                    )
                                  : [...preferences.countries, code].sort(),
                              })
                            }
                            style={{ paddingVertical: 12 }}
                          >
                            <Text
                              style={{
                                color: checked ? "#45D6C5" : "#fff",
                                fontSize: 16,
                              }}
                            >
                              {checked ? "☑ " : "☐ "}
                              {label}
                            </Text>
                          </Pressable>
                        );
                      })}
                  </ScrollView>
                </>
              ) : (
                <>
                  <Text style={s.modalBody}>
                    Choose a video language, including English or Albanian. Uses
                    available audio-language tags; it does not translate videos.
                    Untagged videos are listed separately.
                  </Text>
                  <ScrollView
                    style={{
                      maxHeight: Math.min(300, screenHeight * 0.4),
                      marginVertical: 12,
                    }}
                  >
                    {languages.map(([code, label]) => (
                      <Pressable
                        key={code}
                        accessibilityRole="radio"
                        aria-checked={preferences.language === code}
                        accessibilityState={{
                          checked: preferences.language === code,
                        }}
                        onPress={() =>
                          updatePreferences({ ...preferences, language: code })
                        }
                        style={{ paddingVertical: 12 }}
                      >
                        <Text
                          style={{
                            color:
                              preferences.language === code
                                ? "#45D6C5"
                                : "#fff",
                            fontSize: 16,
                          }}
                        >
                          {preferences.language === code ? "● " : "○ "}
                          {label}
                        </Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                </>
              )}
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <Text style={s.modalBody}>Autoplay next video</Text>
                <Switch
                  accessibilityLabel="Autoplay next video"
                  value={preferences.autoplay}
                  onValueChange={(autoplay) =>
                    updatePreferences({ ...preferences, autoplay })
                  }
                />
              </View>
              <Text style={s.modalBody}>
                Playback speed and skip controls are beneath the video. Live
                broadcasts may not support seeking or faster playback.
              </Text>
            </ScrollView>
            <Button title="Done" onPress={() => setSettings(false)} />
          </View>
        </View>
      </Modal>
      <Modal
        visible={!!report}
        transparent
        animationType="slide"
        onRequestClose={() => setReport(null)}
      >
        <View style={s.modalBackdrop}>
          <View style={s.modal}>
            <View style={s.sheetHandle} />
            <Ionicons name="flag-outline" size={28} color="#fff" />
            <Text style={s.modalTitle}>Not Islamic content?</Text>
            <Text style={s.modalBody}>
              Confirm this video is unrelated to Islam. It will be removed from
              everyone’s feed and blocked from being imported again. The
              original stays on its source platform.
            </Text>
            <View style={{ gap: 10, marginTop: 22 }}>
              <Button
                title={busy ? "Removing…" : "Confirm removal for everyone"}
                disabled={busy}
                onPress={() => void remove()}
              />
              <Button
                title="Cancel"
                secondary
                disabled={busy}
                onPress={() => setReport(null)}
              />
            </View>
          </View>
        </View>
      </Modal>
    </Shell>
  );
}
const s = StyleSheet.create({
  page: {
    flex: 1,
    flexDirection: "row",
    justifyContent: "center",
    backgroundColor: "#09090B",
  },
  likeBurst: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
  },
  stage: { height: "100%", backgroundColor: "#000", overflow: "hidden" },
  reelHeader: {
    position: "absolute",
    left: 16,
    right: 12,
    top: 0,
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
  },
  brand: {
    color: "#fff",
    fontSize: 23,
    fontWeight: "800",
    letterSpacing: -1.5,
    textShadowColor: "#00000066",
    textShadowRadius: 8,
  },
  demoLabel: {
    color: "#e2e2e6",
    fontSize: 8,
    letterSpacing: 1.4,
    marginTop: 4,
  },
  forYou: { alignItems: "center", paddingTop: 7, paddingHorizontal: 6 },
  forYouText: {
    color: "#fff",
    fontSize: 17,
    fontWeight: "700",
    textShadowColor: "#000",
    textShadowRadius: 8,
  },
  tabLine: {
    width: 25,
    height: 3,
    borderRadius: 2,
    backgroundColor: "#fff",
    marginTop: 10,
  },
  topButton: { padding: 5 },
  actionRail: {
    position: "absolute",
    right: 8,
    bottom: 118,
    width: 54,
    alignItems: "center",
    gap: 12,
  },
  creatorAvatar: {
    width: 44,
    height: 44,
    borderRadius: 24,
    borderWidth: 2,
    borderColor: "#fff",
    backgroundColor: "#21483E",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 2,
  },
  avatarLetter: { color: "#fff", fontSize: 19, fontWeight: "700" },
  railAction: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 47,
    minWidth: 48,
    gap: 5,
  },
  railLabel: {
    color: "#fff",
    fontSize: 11,
    fontWeight: "600",
    textShadowColor: "#000",
    textShadowRadius: 5,
  },
  caption: { position: "absolute", bottom: 37, left: 16, right: 80, gap: 9 },
  creatorName: {
    fontSize: 16,
    fontWeight: "700",
    color: "#fff",
    textShadowColor: "#00000088",
    textShadowRadius: 5,
  },
  videoTitle: {
    fontSize: 14,
    lineHeight: 21,
    color: "#fff",
    textShadowColor: "#000",
    textShadowRadius: 4,
  },
  attribution: { flexDirection: "row", gap: 6, alignItems: "center" },
  sourceLabel: { fontSize: 10, color: "#d1d1d5", flex: 1 },
  empty: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 30,
    gap: 18,
  },
  emptyTitle: {
    color: "#fff",
    fontSize: 24,
    fontWeight: "700",
    textAlign: "center",
  },
  emptyBody: {
    color: "#b3b3bb",
    fontSize: 14,
    lineHeight: 22,
    textAlign: "center",
  },
  toast: {
    position: "absolute",
    top: 95,
    left: 16,
    right: 16,
    padding: 14,
    borderRadius: 12,
    backgroundColor: "#25252BF2",
  },
  toastText: { color: "#fff", fontSize: 13, lineHeight: 20 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "#000000AA",
    justifyContent: "flex-end",
    alignItems: "center",
  },
  modal: {
    width: "100%",
    maxWidth: 500,
    backgroundColor: "#202024",
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 26,
    paddingBottom: 40,
  },
  sheetHandle: {
    width: 34,
    height: 4,
    borderRadius: 3,
    backgroundColor: "#65656c",
    alignSelf: "center",
    marginBottom: 24,
  },
  modalTitle: { fontSize: 24, fontWeight: "700", color: "#fff", marginTop: 16 },
  modalBody: { fontSize: 14, lineHeight: 23, color: "#c2c2ca", marginTop: 12 },
});
