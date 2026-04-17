import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AVPlaybackSourceObject } from 'expo-av';
import {
  View,
  Text,
  StyleSheet,
  Dimensions,
  Pressable,
  Platform,
  ActivityIndicator,
  Animated,
  type ImageStyle,
  type StyleProp,
} from 'react-native';
import { Image } from 'expo-image';
import { Video, ResizeMode, type AVPlaybackStatus } from 'expo-av';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  StreamsUiColors,
  STREAMS_REEL_SCRIM,
  streamsNeonTitleGlow,
  streamsNeonBodyGlow,
} from '../constants/streamsUiColors';
import type { StreamFeedItem } from '../services/streamsService';
import { debugReelStorageSource, isZeroByteMediaResponseError } from '../services/streamsService';
import {
  buildStreamReelFeedSessionKey,
  feedLooksLikeStorageReel,
  getCachedReelPlayback,
  peekReelPlaybackInflight,
  reelExtFromUrl,
  resolveReelPlayback,
} from '../services/streamReelPlayback';
import {
  STREAMS_DEBUG_DISABLE_REEL_OVERLAYS,
  STREAMS_DEBUG_FORCE_PUBLIC_VIDEO_URL,
} from '../constants/streamsDebug';
import {
  STREAM_REEL_MEDIA_SDR_FLATTEN,
  STREAM_REEL_VIDEO_SDR_FLATTEN_Z_INDEX,
} from '../constants/streamReelVideoSdr';
import {
  logStreamMediaMount,
  logStreamMediaUnmount,
  nextStreamMediaInstanceId,
  type StreamMediaLayerKind,
} from '../utils/streamMediaLayerDebug';
import { OrbitingRing } from './OrbitingRing';
import { MeetHostSheet, defaultMeetHostProfile, type MeetHostProfile } from './MeetHostSheet';
import { getUserProfile } from '../services/profileService';
import { triggerLightPress, triggerMediumPress } from '../utils/haptics';
import { ensureReelAudioMode } from '../utils/streamReelAudio';
import { useStreamReelImageAmbient } from '../hooks/useStreamReelImageAmbient';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import { StreamWakeDoubleTapBurst } from './StreamWakeDoubleTapBurst';
import { alert } from '../utils/alert';
import { getStreamPublishNormalizeDebugForStream } from '../utils/streamPublishNormalizeDebug';
import { tweakPlaybackHttpUri } from '../utils/streamPlaybackCacheBust';
import {
  feedUrlStoragePathMatches,
  logStreamReelRenderTrace,
  normStreamStorageKey,
} from '../utils/streamReelRenderTrace';

const { width: SCREEN_W, height: SCREEN_H } = Dimensions.get('window');

/** Reel meta row avatar — must match `OrbitingRing` `size` prop. */
const STREAM_REEL_OWNER_AVATAR = 42;

declare const __DEV__: boolean;

function StreamReelTrackedImage({
  streamId,
  uri,
  httpHeaders,
  layer,
  recyclingKey,
  style,
  contentFit,
  pointerEvents,
  enforceEarlyResizing,
}: {
  streamId: string;
  uri: string;
  httpHeaders?: Record<string, string>;
  layer: StreamMediaLayerKind;
  recyclingKey?: string;
  style: StyleProp<ImageStyle>;
  contentFit: 'cover' | 'contain';
  pointerEvents?: 'none' | 'box-none' | 'box-only' | 'auto';
  /**
   * Main reel still: resize-at-decode on iOS so SDWebImage path is less likely to keep
   * extended-range buffers that composite “hot” vs the overlay.
   */
  enforceEarlyResizing?: boolean;
}) {
  const instanceIdRef = useRef<number | null>(null);
  if (instanceIdRef.current == null) instanceIdRef.current = nextStreamMediaInstanceId();
  const renderCountRef = useRef(0);
  renderCountRef.current += 1;

  const source = useMemo(() => {
    if (httpHeaders && Object.keys(httpHeaders).length > 0) {
      return { uri, headers: httpHeaders };
    }
    return { uri };
  }, [uri, httpHeaders]);

  useLayoutEffect(() => {
    logStreamMediaMount({
      streamId,
      uri: source.uri,
      componentType: 'expo-image Image',
      layer,
      instanceId: instanceIdRef.current!,
      renderCount: renderCountRef.current,
    });
    return () =>
      logStreamMediaUnmount({
        streamId,
        instanceId: instanceIdRef.current!,
        componentType: 'expo-image Image',
        layer,
      });
  }, [streamId, source.uri, layer]);

  return (
    <Image
      recyclingKey={recyclingKey ?? `${streamId}-${layer}`}
      source={source}
      style={style}
      contentFit={contentFit}
      transition={0}
      {...(Platform.OS === 'ios' && enforceEarlyResizing ? { enforceEarlyResizing: true } : {})}
      {...(pointerEvents != null ? { pointerEvents } : {})}
    />
  );
}

/** User-visible hint when the Storage object is empty — not an expo-av playback bug. */
const STREAM_REEL_ZERO_BYTE_HINT =
  'No video data in storage (0 bytes). Check the upload, bucket path, or signed URL.';

type ResolveMode = 'disk' | 'remote' | 'none';

function formatTimeLeft(expiresAt: string): string {
  const ms = new Date(expiresAt).getTime() - Date.now();
  if (ms <= 0) return 'Ended';
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  if (h >= 1) return `${h}h ${m}m left`;
  if (m >= 1) return `${m}m left`;
  return '<1m left';
}

/**
 * Single reel decoder: **`expo-av` only** for `file://` and `https://` (no `expo-video` split / black `file://`).
 */
function formatAvError(e: unknown): string {
  if (e == null) return 'unknown';
  if (typeof e === 'string') return e.length ? e : '(empty string)';
  if (e instanceof Error) return e.message || String(e);
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
}

function ReelExpoAvVideo({
  playback,
  streamId,
  slotWidth,
  slotHeight,
  isActive,
  userPaused,
  onFatalError,
  posterCrossfadeUri,
}: {
  playback: Pick<AVPlaybackSourceObject, 'uri' | 'headers'>;
  streamId: string;
  slotWidth: number;
  slotHeight: number;
  isActive: boolean;
  userPaused: boolean;
  /** Native / AV status message — show in HUD and Metro. */
  onFatalError: (detail: string) => void;
  /** Uploaded poster — fades out after first frame so HDR-ish decode does not “pop” vs still. */
  posterCrossfadeUri?: string | null;
}) {
  const ref = useRef<Video | null>(null);
  const posterOpacity = useRef(new Animated.Value(posterCrossfadeUri ? 1 : 0)).current;
  const instanceIdRef = useRef<number | null>(null);
  if (instanceIdRef.current == null) instanceIdRef.current = nextStreamMediaInstanceId();
  const renderCountRef = useRef(0);
  renderCountRef.current += 1;

  useLayoutEffect(() => {
    logStreamMediaMount({
      streamId,
      uri: playback.uri,
      componentType: 'expo-av Video',
      layer: 'foreground',
      instanceId: instanceIdRef.current!,
      renderCount: renderCountRef.current,
    });
    return () =>
      logStreamMediaUnmount({
        streamId,
        instanceId: instanceIdRef.current!,
        componentType: 'expo-av Video',
        layer: 'foreground',
      });
  }, [streamId, playback.uri]);

  const isActiveRef = useRef(isActive);
  const userPausedRef = useRef(userPaused);
  /** Ignore spurious `!isLoaded` errors right after mount (common with HTTPS / remote). */
  const mountAtRef = useRef(Date.now());
  useEffect(() => {
    mountAtRef.current = Date.now();
  }, [playback.uri]);

  useEffect(() => {
    posterOpacity.setValue(posterCrossfadeUri ? 1 : 0);
  }, [playback.uri, posterCrossfadeUri, posterOpacity]);

  useEffect(() => {
    isActiveRef.current = isActive;
  }, [isActive]);
  useEffect(() => {
    userPausedRef.current = userPaused;
  }, [userPaused]);

  const syncPlayback = useCallback(async () => {
    const v = ref.current;
    if (!v) return;
    const wantPlay = isActiveRef.current && !userPausedRef.current;
    try {
      if (wantPlay) {
        await v.playAsync();
      } else {
        await v.pauseAsync();
      }
    } catch {
      if (wantPlay) void v.playAsync().catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    if (!isActive) {
      void ref.current?.pauseAsync().catch(() => undefined);
      return;
    }
    void syncPlayback();
  }, [isActive, syncPlayback]);

  useEffect(() => {
    if (!isActive) return;
    void syncPlayback();
  }, [userPaused, isActive, syncPlayback]);

  const onLoad = useCallback(
    (status: AVPlaybackStatus) => {
      if (!status.isLoaded) return;
      if (isActiveRef.current && !userPausedRef.current) {
        void ref.current?.playAsync().catch(() => undefined);
      }
    },
    [],
  );

  const onReadyForDisplay = useCallback(() => {
    if (isActiveRef.current && !userPausedRef.current) {
      void ref.current?.playAsync().catch(() => undefined);
    }
    if (posterCrossfadeUri) {
      Animated.timing(posterOpacity, {
        toValue: 0,
        duration: 420,
        useNativeDriver: true,
      }).start();
    }
  }, [posterCrossfadeUri, posterOpacity]);

  const onPlaybackStatusUpdate = useCallback(
    (status: AVPlaybackStatus) => {
      if (!status.isLoaded) {
        const err =
          'error' in status && typeof status.error === 'string' ? status.error.trim() : '';
        if (!err) return;
        if (Date.now() - mountAtRef.current < 1800) return;
        onFatalError(`AVPlaybackStatus (!loaded): ${err}`);
        return;
      }
      if ('error' in status && status.error) {
        const err = typeof status.error === 'string' ? status.error.trim() : String(status.error);
        if (err) onFatalError(`AVPlaybackStatus (loaded err): ${err}`);
      }
    },
    [onFatalError],
  );

  const ext = reelExtFromUrl(playback.uri);
  const source: AVPlaybackSourceObject =
    Platform.OS === 'android'
      ? {
          uri: playback.uri,
          headers: playback.headers,
          overrideFileExtensionAndroid: ext === 'mov' ? 'mov' : 'mp4',
        }
      : { uri: playback.uri, headers: playback.headers };

  return (
    <View
      style={{
        width: slotWidth,
        height: slotHeight,
        backgroundColor: '#000000',
        overflow: 'hidden',
      }}
    >
      <View
        style={{
          width: slotWidth,
          height: slotHeight,
          backgroundColor: 'transparent',
          justifyContent: 'center',
          alignItems: 'center',
          overflow: 'hidden',
        }}
      >
        <Video
          ref={ref}
          style={StyleSheet.absoluteFillObject}
          videoStyle={StyleSheet.absoluteFillObject}
          source={source}
          resizeMode={ResizeMode.COVER}
          shouldPlay={isActive && !userPaused}
          isLooping
          useNativeControls={false}
          isMuted={false}
          volume={1}
          rate={1}
          shouldCorrectPitch={false}
          progressUpdateIntervalMillis={250}
        onLoad={onLoad}
        onReadyForDisplay={onReadyForDisplay}
        onError={(e) => onFatalError(`Video onError: ${formatAvError(e)}`)}
        onPlaybackStatusUpdate={onPlaybackStatusUpdate}
        />
        <View
          collapsable={false}
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFillObject,
            STREAM_REEL_MEDIA_SDR_FLATTEN,
            { zIndex: STREAM_REEL_VIDEO_SDR_FLATTEN_Z_INDEX },
          ]}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
        {posterCrossfadeUri ? (
          <Animated.View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFillObject,
              { opacity: posterOpacity, zIndex: 2 },
            ]}
          >
            <Image
              source={{ uri: posterCrossfadeUri }}
              style={StyleSheet.absoluteFillObject}
              contentFit="cover"
              transition={0}
            />
          </Animated.View>
        ) : null}
      </View>
    </View>
  );
}

/**
 * Resolves **feedUrl** (+ **`storagePath`**) → **`resolvedPlayUri`** (`file://` or `https://`), then **`expo-av`**.
 * Uses **only** normalized assets from Storage (`item.media_url` / `media_path`); never a local picker URI.
 */
function StreamReelVideoSurface({
  uri: feedUrl,
  cacheKey,
  isActive,
  thumbUrl,
  storagePath,
  streamExpiresAtIso,
  slotHeight,
  onDoubleTapBurst,
  debugForceFeedVideoUrl,
}: {
  uri: string;
  cacheKey: string;
  isActive: boolean;
  thumbUrl: string | null;
  storagePath: string | null;
  streamExpiresAtIso: string;
  slotHeight: number;
  onDoubleTapBurst: (x: number, y: number) => void;
  debugForceFeedVideoUrl: boolean;
}) {
  const [resolvedPlayUri, setResolvedPlayUri] = useState<string | null>(null);
  const [resolveMode, setResolveMode] = useState<ResolveMode>('none');
  const [loading, setLoading] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const [failed, setFailed] = useState(false);
  const [failureDetail, setFailureDetail] = useState<string | null>(null);

  const isActiveRef = useRef(isActive);
  const prevActiveRef = useRef(false);
  const sessionKeyRef = useRef(
    buildStreamReelFeedSessionKey({
      cacheKey,
      feedUrl,
      storagePath,
      streamExpiresAtIso,
    }),
  );
  /** Session cache: same reel revisit skips re-download. */
  const settledUriRef = useRef<string | null>(null);
  const settledModeRef = useRef<Exclude<ResolveMode, 'none'> | null>(null);
  /** After disk decode error, retry once with original HTTPS `feedUrl`. */
  const triedRemoteAfterLocalFailRef = useRef(false);
  const playUriRef = useRef<string | null>(null);
  const resolveModeRef = useRef<ResolveMode>('none');

  useEffect(() => {
    playUriRef.current = resolvedPlayUri;
  }, [resolvedPlayUri]);
  useEffect(() => {
    resolveModeRef.current = resolveMode;
  }, [resolveMode]);

  useEffect(() => {
    isActiveRef.current = isActive;
  }, [isActive]);

  useEffect(() => {
    if (isActive && !prevActiveRef.current) setUserPaused(false);
    prevActiveRef.current = isActive;
  }, [isActive]);

  const feedKey = buildStreamReelFeedSessionKey({
    cacheKey,
    feedUrl,
    storagePath,
    streamExpiresAtIso,
  });

  const videoPlaybackTweak = useMemo(() => {
    if (!resolvedPlayUri) return null;
    return tweakPlaybackHttpUri(resolvedPlayUri);
  }, [resolvedPlayUri]);

  const reelRenderTraceKeyRef = useRef<string>('');
  useEffect(() => {
    if (!__DEV__) return;
    if (!resolvedPlayUri || resolveMode === 'none' || !videoPlaybackTweak) return;
    const tw = videoPlaybackTweak;
    const sig = `${feedKey}|${resolvedPlayUri}|${tw.uri}|${tw.strategy}|${resolveMode}`;
    if (reelRenderTraceKeyRef.current === sig) return;
    reelRenderTraceKeyRef.current = sig;
    const pub = getStreamPublishNormalizeDebugForStream(cacheKey);
    logStreamReelRenderTrace({
      streamId: cacheKey,
      mediaKind: 'video',
      feedMediaUrl: feedUrl,
      feedStoragePath: storagePath,
      isDebugForcedVideoUrl: debugForceFeedVideoUrl,
      publishTrace: pub,
      feedUrlMatchesStoragePath: feedUrlStoragePathMatches(feedUrl, storagePath),
      originalPickedUri: pub?.originalPickedUri ?? null,
      normalizedOutputUri: pub?.normalizedLocalUriBeforeUpload ?? null,
      uploadedMediaPathFromPublish: pub?.uploadedMediaPath ?? null,
      decoderUriBeforeCacheTweak: resolvedPlayUri,
      finalPlaybackUri: tw.uri,
      finalPlaybackCacheStrategy: tw.strategy,
      finalPlaybackHeaders: tw.headers ?? null,
      hdrMetadataFromPublish: pub?.video?.sourceMetadata ?? null,
      publishPathMatchesCurrentFeedPath:
        pub?.uploadedMediaPath && storagePath
          ? normStreamStorageKey(pub.uploadedMediaPath) === normStreamStorageKey(storagePath)
          : null,
    });
  }, [
    cacheKey,
    debugForceFeedVideoUrl,
    feedKey,
    feedUrl,
    storagePath,
    resolvedPlayUri,
    resolveMode,
    videoPlaybackTweak,
  ]);

  /** Reset on reel identity change, then apply cache **before paint** so scroll does not flash. */
  useLayoutEffect(() => {
    if (feedKey !== sessionKeyRef.current) {
      sessionKeyRef.current = feedKey;
      settledUriRef.current = null;
      settledModeRef.current = null;
      triedRemoteAfterLocalFailRef.current = false;
      setResolvedPlayUri(null);
      setResolveMode('none');
      setFailed(false);
      setFailureDetail(null);
      setLoading(false);
    }
    if (!isActive) return;
    const hit = getCachedReelPlayback(feedKey);
    if (!hit) return;
    settledUriRef.current = hit.resolvedPlayUri;
    settledModeRef.current = hit.resolveMode;
    setResolvedPlayUri(hit.resolvedPlayUri);
    setResolveMode(hit.resolveMode);
    setLoading(false);
  }, [isActive, feedKey]);

  useEffect(() => {
    if (!isActive) return;

    let cancelled = false;
    void (async () => {
      setFailed(false);
      setFailureDetail(null);

      const applyResult = (r: { resolvedPlayUri: string; resolveMode: Exclude<ResolveMode, 'none'> }) => {
        settledUriRef.current = r.resolvedPlayUri;
        settledModeRef.current = r.resolveMode;
        setResolvedPlayUri(r.resolvedPlayUri);
        setResolveMode(r.resolveMode);
      };

      const g0 = getCachedReelPlayback(feedKey);
      if (g0) {
        applyResult(g0);
        setLoading(false);
        void ensureReelAudioMode();
        return;
      }

      const inflight = peekReelPlaybackInflight(feedKey);
      if (inflight) {
        setLoading(false);
        try {
          const r = await inflight;
          if (cancelled || !isActiveRef.current) return;
          applyResult(r);
        } catch (e) {
          if (__DEV__) console.warn('[StreamReel] inflight resolve failed', e);
          if (cancelled || !isActiveRef.current) return;
          const diskLike = !!storagePath || feedLooksLikeStorageReel(feedUrl);
          setResolveMode(diskLike ? 'disk' : 'remote');
          if (
            __DEV__ &&
            storagePath &&
            (isZeroByteMediaResponseError(e) ||
              (e instanceof Error && e.message.includes('ZERO_BYTE_MEDIA_RESPONSE')))
          ) {
            void debugReelStorageSource({
              storagePath,
              feedUrl,
              streamExpiresAtIso,
            }).catch(() => undefined);
          }
          if (isZeroByteMediaResponseError(e)) {
            setFailureDetail(`${e.message}\n${JSON.stringify(e.meta, null, 2)}`);
          } else {
            setFailureDetail(e instanceof Error ? e.message : String(e));
          }
          setFailed(true);
        }
        void ensureReelAudioMode();
        return;
      }

      if (settledUriRef.current && settledModeRef.current) {
        setResolvedPlayUri(settledUriRef.current);
        setResolveMode(settledModeRef.current);
        setLoading(false);
        void ensureReelAudioMode();
        return;
      }

      void ensureReelAudioMode();
      if (cancelled || !isActiveRef.current) return;

      const g1 = getCachedReelPlayback(feedKey);
      if (g1) {
        applyResult(g1);
        setLoading(false);
        return;
      }

      const inflight2 = peekReelPlaybackInflight(feedKey);
      if (inflight2) {
        setLoading(false);
        try {
          const r = await inflight2;
          if (cancelled || !isActiveRef.current) return;
          applyResult(r);
        } catch (e) {
          if (__DEV__) console.warn('[StreamReel] inflight resolve failed', e);
          if (cancelled || !isActiveRef.current) return;
          const diskLike = !!storagePath || feedLooksLikeStorageReel(feedUrl);
          setResolveMode(diskLike ? 'disk' : 'remote');
          if (isZeroByteMediaResponseError(e)) {
            setFailureDetail(`${e.message}\n${JSON.stringify(e.meta, null, 2)}`);
          } else {
            setFailureDetail(e instanceof Error ? e.message : String(e));
          }
          setFailed(true);
        }
        return;
      }

      setLoading(true);
      try {
        const [{ resolvedPlayUri: nextUri, resolveMode: nextMode }] = await Promise.all([
          resolveReelPlayback({
            feedUrl,
            storagePath,
            cacheKey,
            streamExpiresAtIso,
          }),
          ensureReelAudioMode(),
        ]);
        if (cancelled || !isActiveRef.current) return;
        settledUriRef.current = nextUri;
        settledModeRef.current = nextMode;
        setResolvedPlayUri(nextUri);
        setResolveMode(nextMode);
      } catch (e) {
        if (__DEV__) console.warn('[StreamReel] resolveReelPlayback failed', e);
        if (cancelled || !isActiveRef.current) return;
        const diskLike = !!storagePath || feedLooksLikeStorageReel(feedUrl);
        setResolveMode(diskLike ? 'disk' : 'remote');
        if (
          __DEV__ &&
          storagePath &&
          (isZeroByteMediaResponseError(e) ||
            (e instanceof Error && e.message.includes('ZERO_BYTE_MEDIA_RESPONSE')))
        ) {
          void debugReelStorageSource({
            storagePath,
            feedUrl,
            streamExpiresAtIso,
          }).catch(() => undefined);
        }
        if (isZeroByteMediaResponseError(e)) {
          setFailureDetail(`${e.message}\n${JSON.stringify(e.meta, null, 2)}`);
        } else {
          setFailureDetail(e instanceof Error ? e.message : String(e));
        }
        setFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isActive, feedKey, feedUrl, storagePath, cacheKey, streamExpiresAtIso]);

  const onFatalError = useCallback(
    (detail: string) => {
      if (__DEV__) {
        console.error('[StreamReel] playback fatal', detail, {
          feedUrl,
          resolvedPlayUri: playUriRef.current,
          resolveMode: resolveModeRef.current,
        });
      }
      if (!isActiveRef.current) return;
      const mode = resolveModeRef.current;
      if (
        mode === 'disk' &&
        feedUrl.startsWith('https://') &&
        !triedRemoteAfterLocalFailRef.current
      ) {
        triedRemoteAfterLocalFailRef.current = true;
        settledUriRef.current = feedUrl;
        settledModeRef.current = 'remote';
        setResolvedPlayUri(feedUrl);
        setResolveMode('remote');
        setFailureDetail(null);
        setFailed(false);
        return;
      }
      setFailureDetail(detail);
      setFailed(true);
    },
    [feedUrl],
  );

  const onVideoAreaPress = useCallback(() => {
    setUserPaused((p) => !p);
  }, []);

  const reelVideoTapGestures = useMemo(() => {
    const singleTap = Gesture.Tap()
      .numberOfTaps(1)
      .onEnd(() => {
        runOnJS(onVideoAreaPress)();
      });
    const doubleTap = Gesture.Tap()
      .numberOfTaps(2)
      .maxDistance(26)
      .onEnd((e) => {
        runOnJS(onDoubleTapBurst)(e.x, e.y);
      });
    return Gesture.Exclusive(doubleTap, singleTap);
  }, [onDoubleTapBurst, onVideoAreaPress]);

  const showPlayer = isActive && !!resolvedPlayUri && !failed && !loading;
  const showLoading = isActive && loading;
  /** Waiting on resolve / inflight: show thumb without blocking spinner when we have a poster. */
  const showAmbientThumb = isActive && !failed && !resolvedPlayUri && !!thumbUrl;
  const showPoster = isActive && failed && !!thumbUrl;
  const showError = isActive && failed && !thumbUrl;
  const showStorageZeroByteHint =
    failed && !!failureDetail?.includes('ZERO_BYTE_MEDIA_RESPONSE');

  return (
    <View style={styles.mediaSlot} collapsable={false}>
      {showPlayer && videoPlaybackTweak ? (
        <>
          <ReelExpoAvVideo
            key={`${cacheKey}-${resolvedPlayUri}`}
            playback={{ uri: videoPlaybackTweak.uri, headers: videoPlaybackTweak.headers }}
            streamId={cacheKey}
            slotWidth={SCREEN_W}
            slotHeight={slotHeight}
            isActive={isActive}
            userPaused={userPaused}
            onFatalError={onFatalError}
            posterCrossfadeUri={thumbUrl}
          />
          {userPaused ? (
            <View style={styles.reelPauseHint} pointerEvents="none">
              <View style={styles.reelPauseHintCircle}>
                <Ionicons name="pause" size={44} color="rgba(255,255,255,0.95)" />
              </View>
            </View>
          ) : null}
          <GestureDetector gesture={reelVideoTapGestures}>
            <View
              style={styles.reelVideoTapShield}
              collapsable={false}
              accessibilityRole="button"
              accessibilityLabel={userPaused ? 'Resume video' : 'Pause video'}
            />
          </GestureDetector>
        </>
      ) : null}
      {showAmbientThumb ? (
        <StreamReelTrackedImage
          streamId={cacheKey}
          uri={thumbUrl!}
          layer="ambient_thumb"
          recyclingKey={cacheKey}
          style={styles.reelThumbCover}
          contentFit="cover"
          pointerEvents="none"
        />
      ) : null}
      {showLoading && !thumbUrl ? (
        <View style={styles.reelFetchOverlay} pointerEvents="none">
          <ActivityIndicator size="large" color="#FFFFFF" />
        </View>
      ) : null}
      {showPoster ? (
        <View style={styles.posterFallbackWrap} pointerEvents="none">
          <StreamReelTrackedImage
            streamId={cacheKey}
            uri={thumbUrl!}
            layer="poster"
            recyclingKey={cacheKey}
            style={styles.media}
            contentFit="cover"
            pointerEvents="none"
          />
          {showStorageZeroByteHint ? (
            <View style={styles.reelStorageHintBanner} pointerEvents="none">
              <Text style={styles.reelStorageHintText}>{STREAM_REEL_ZERO_BYTE_HINT}</Text>
            </View>
          ) : null}
        </View>
      ) : null}
      {showError ? (
        <View style={styles.reelErrorFallback} pointerEvents="none">
          <Text style={[styles.reelErrorFallbackText, streamsNeonBodyGlow]}>Video unavailable</Text>
          {showStorageZeroByteHint ? (
            <Text style={[styles.reelStorageHintTextOnDark, streamsNeonBodyGlow]}>
              {STREAM_REEL_ZERO_BYTE_HINT}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

type StreamReelItemProps = {
  item: StreamFeedItem;
  height: number;
  isActive: boolean;
  /** This row is the vertically focused reel (independent of screen blur). */
  isFocusedInFeed: boolean;
  /** Streams screen focused — false e.g. on create-stream so ambient can pause in place. */
  feedPlaybackActive: boolean;
};

function streamReelItemPropsEqual(a: StreamReelItemProps, b: StreamReelItemProps): boolean {
  if (
    a.isActive !== b.isActive ||
    a.height !== b.height ||
    a.isFocusedInFeed !== b.isFocusedInFeed ||
    a.feedPlaybackActive !== b.feedPlaybackActive
  ) {
    return false;
  }
  const x = a.item;
  const y = b.item;
  if (x.id !== y.id || x.owner_id !== y.owner_id) return false;
  if (
    x.expires_at !== y.expires_at ||
    x.media_url !== y.media_url ||
    x.media_path !== y.media_path ||
    x.thumb_url !== y.thumb_url ||
    x.caption !== y.caption ||
    x.media_type !== y.media_type ||
    x.photo_ambient_index !== y.photo_ambient_index
  ) {
    return false;
  }
  const xo = x.owner;
  const yo = y.owner;
  return (
    (xo?.full_name ?? '') === (yo?.full_name ?? '') &&
    (xo?.photo_url ?? '') === (yo?.photo_url ?? '') &&
    (xo?.total_bookings ?? 0) === (yo?.total_bookings ?? 0)
  );
}

/**
 * Stream reel: images and video always load **`item.media_url`** (signed/public Storage) or a
 * cache file downloaded from **`item.media_path`** — never the uploader’s original camera/library file.
 */
export const StreamReelItem = React.memo(function StreamReelItem({
  item,
  height,
  isActive,
  isFocusedInFeed,
  feedPlaybackActive,
}: StreamReelItemProps) {
  const U = StreamsUiColors;
  const insets = useSafeAreaInsets();
  const [remaining, setRemaining] = useState(() => formatTimeLeft(item.expires_at));
  const [captionExpanded, setCaptionExpanded] = useState(false);
  const [meetHostVisible, setMeetHostVisible] = useState(false);
  const [meetHostProfile, setMeetHostProfile] = useState<MeetHostProfile>(() => defaultMeetHostProfile());
  const [ambientUserMuted, setAmbientUserMuted] = useState(false);
  const [ambientMuteHintVisible, setAmbientMuteHintVisible] = useState(false);
  const [ambientMuteHintShowsMuted, setAmbientMuteHintShowsMuted] = useState(false);
  const ambientHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [wakeBurst, setWakeBurst] = useState<{ key: number; x: number; y: number } | null>(null);
  const [rippleCount, setRippleCount] = useState(0);

  const feedDebugVideo =
    !!STREAMS_DEBUG_FORCE_PUBLIC_VIDEO_URL && item.media_type === 'video';
  const reelVideoUrl = feedDebugVideo ? STREAMS_DEBUG_FORCE_PUBLIC_VIDEO_URL! : item.media_url;

  const imagePlaybackTweak = useMemo(() => {
    if (item.media_type !== 'image') return null;
    return tweakPlaybackHttpUri(item.media_url);
  }, [item.media_type, item.media_url]);

  const imageReelTraceKeyRef = useRef<string>('');
  useEffect(() => {
    if (!__DEV__ || item.media_type !== 'image' || !imagePlaybackTweak) return;
    const tw = imagePlaybackTweak;
    const sig = `${item.id}|${item.media_url}|${tw.uri}|${tw.strategy}`;
    if (imageReelTraceKeyRef.current === sig) return;
    imageReelTraceKeyRef.current = sig;
    const pub = getStreamPublishNormalizeDebugForStream(item.id);
    logStreamReelRenderTrace({
      streamId: item.id,
      mediaKind: 'image',
      feedMediaUrl: item.media_url,
      feedStoragePath: item.media_path,
      isDebugForcedVideoUrl: false,
      publishTrace: pub,
      feedUrlMatchesStoragePath: feedUrlStoragePathMatches(item.media_url, item.media_path),
      originalPickedUri: pub?.originalPickedUri ?? null,
      normalizedOutputUri: pub?.normalizedLocalUriBeforeUpload ?? null,
      uploadedMediaPathFromPublish: pub?.uploadedMediaPath ?? null,
      decoderUriBeforeCacheTweak: item.media_url,
      finalPlaybackUri: tw.uri,
      finalPlaybackCacheStrategy: tw.strategy,
      finalPlaybackHeaders: tw.headers ?? null,
      hdrMetadataFromPublish: pub?.video?.sourceMetadata ?? null,
      publishPathMatchesCurrentFeedPath:
        pub?.uploadedMediaPath && item.media_path
          ? normStreamStorageKey(pub.uploadedMediaPath) === normStreamStorageKey(item.media_path)
          : null,
    });
  }, [imagePlaybackTweak, item.id, item.media_path, item.media_type, item.media_url]);

  useStreamReelImageAmbient(
    item.media_type === 'image',
    feedPlaybackActive,
    isFocusedInFeed,
    item.id,
    item.photo_ambient_index,
    ambientUserMuted,
  );

  useEffect(() => {
    const t = setInterval(() => setRemaining(formatTimeLeft(item.expires_at)), 15000);
    return () => clearInterval(t);
  }, [item.expires_at]);

  useEffect(() => {
    setRemaining(formatTimeLeft(item.expires_at));
  }, [item.expires_at]);

  useEffect(() => {
    setMeetHostVisible(false);
  }, [item.id]);

  useEffect(() => {
    setAmbientUserMuted(false);
    setAmbientMuteHintVisible(false);
    setWakeBurst(null);
    setRippleCount(0);
    if (ambientHintTimerRef.current) {
      clearTimeout(ambientHintTimerRef.current);
      ambientHintTimerRef.current = null;
    }
  }, [item.id]);

  useEffect(() => {
    return () => {
      if (ambientHintTimerRef.current) {
        clearTimeout(ambientHintTimerRef.current);
        ambientHintTimerRef.current = null;
      }
    };
  }, []);

  const onImageAmbientTap = useCallback(() => {
    triggerLightPress();
    setAmbientUserMuted((prev) => {
      const next = !prev;
      setAmbientMuteHintShowsMuted(next);
      setAmbientMuteHintVisible(true);
      if (ambientHintTimerRef.current) {
        clearTimeout(ambientHintTimerRef.current);
      }
      ambientHintTimerRef.current = setTimeout(() => {
        setAmbientMuteHintVisible(false);
        ambientHintTimerRef.current = null;
      }, 1500);
      return next;
    });
  }, []);

  const fireWakeBurst = useCallback((x: number, y: number) => {
    triggerMediumPress();
    setRippleCount((c) => c + 1);
    setWakeBurst({ key: Date.now(), x, y });
  }, []);

  const onRippleCounterPress = useCallback(() => {
    triggerLightPress();
    alert('This is the ripple counter', undefined, [], { autoDismissAfterMs: 1500 });
  }, []);

  useEffect(() => {
    if (!wakeBurst) return;
    const t = setTimeout(() => setWakeBurst(null), 1100);
    return () => clearTimeout(t);
  }, [wakeBurst]);

  const streamPhotoTapGestures = useMemo(() => {
    const singleTap = Gesture.Tap()
      .numberOfTaps(1)
      .onEnd(() => {
        runOnJS(onImageAmbientTap)();
      });
    const doubleTap = Gesture.Tap()
      .numberOfTaps(2)
      .maxDistance(26)
      .onEnd((e) => {
        runOnJS(fireWakeBurst)(e.x, e.y);
      });
    return Gesture.Exclusive(doubleTap, singleTap);
  }, [fireWakeBurst, onImageAmbientTap]);

  const ownerName = item.owner.full_name || 'Creator';
  const caption = item.caption?.trim() || '';

  const openMeetHost = useCallback(() => {
    triggerLightPress();
    const base = defaultMeetHostProfile({
      full_name: ownerName,
      photo_url: item.owner.photo_url,
      total_bookings: item.owner.total_bookings,
    });
    // Open immediately with feed data so taps never feel "dead" while profile loads.
    setMeetHostProfile(base);
    setMeetHostVisible(true);
    if (!item.owner_id) return;
    void (async () => {
      try {
        const p = await getUserProfile(item.owner_id);
        if (p) {
          setMeetHostProfile({
            full_name: p.full_name || ownerName,
            photo_url: p.photo_url ?? item.owner.photo_url,
            total_bookings:
              typeof p.total_bookings === 'number' ? p.total_bookings : item.owner.total_bookings,
            username: p.username,
            vibe_emoji: p.vibe_emoji ?? null,
            created_at: p.created_at ?? null,
          });
        }
      } catch {
        /* keep base profile already shown */
      }
    })();
  }, [item.owner_id, item.owner.photo_url, item.owner.total_bookings, ownerName]);

  return (
    <>
    <View
      style={[
        styles.page,
        {
          height,
          backgroundColor: STREAMS_DEBUG_DISABLE_REEL_OVERLAYS ? '#000000' : U.voidBg,
        },
      ]}
    >
      {item.media_type === 'video' ? (
        <StreamReelVideoSurface
          key={item.id}
          uri={reelVideoUrl}
          cacheKey={item.id}
          isActive={isActive}
          thumbUrl={item.thumb_url}
          storagePath={feedDebugVideo ? null : item.media_path}
          streamExpiresAtIso={item.expires_at}
          slotHeight={height}
          onDoubleTapBurst={fireWakeBurst}
          debugForceFeedVideoUrl={feedDebugVideo}
        />
      ) : (
        <View style={[styles.media, styles.mediaClip]} collapsable={false}>
          <StreamReelTrackedImage
            streamId={item.id}
            uri={imagePlaybackTweak?.uri ?? item.media_url}
            httpHeaders={imagePlaybackTweak?.headers}
            layer="foreground"
            recyclingKey={`${item.id}-photo`}
            style={StyleSheet.absoluteFillObject}
            contentFit="cover"
            enforceEarlyResizing
          />
          <View
            collapsable={false}
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFillObject,
              STREAM_REEL_MEDIA_SDR_FLATTEN,
              { zIndex: STREAM_REEL_VIDEO_SDR_FLATTEN_Z_INDEX },
            ]}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          />
          <GestureDetector gesture={streamPhotoTapGestures}>
            <View
              style={styles.reelVideoTapShield}
              collapsable={false}
              accessibilityRole="button"
              accessibilityLabel={ambientUserMuted ? 'Unmute stream music' : 'Mute stream music'}
            />
          </GestureDetector>
          {ambientMuteHintVisible ? (
            <View style={styles.ambientMuteHintWrap} pointerEvents="none">
              <View style={styles.ambientMuteHintCircle}>
                <Ionicons
                  name={ambientMuteHintShowsMuted ? 'volume-mute' : 'volume-high'}
                  size={44}
                  color="rgba(255,255,255,0.95)"
                />
              </View>
            </View>
          ) : null}
        </View>
      )}

      {!STREAMS_DEBUG_DISABLE_REEL_OVERLAYS ? (
        <>
          <LinearGradient
            colors={[...STREAMS_REEL_SCRIM]}
            locations={[0, 0.42, 1]}
            style={styles.bottomGradient}
            pointerEvents="none"
          />

          <View
            style={[styles.rightRail, { bottom: Math.max(insets.bottom, 6) + 10 }]}
            pointerEvents="box-none"
          >
            {isFocusedInFeed ? (
              <Pressable
                onPress={onRippleCounterPress}
                style={({ pressed }) => [
                  styles.rippleCounterPill,
                  {
                    borderColor: U.borderSoft,
                    backgroundColor: U.chromeFallback,
                    opacity: pressed ? 0.88 : 1,
                  },
                ]}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                accessibilityRole="button"
                accessibilityLabel={`Ripples ${rippleCount}`}
                accessibilityHint="Explains what this counter is"
              >
                <Ionicons name="water-outline" size={15} color={U.textTitle} style={styles.rippleCounterIcon} />
                <Text style={[styles.rippleCounterValue, { color: U.textTitle }, streamsNeonBodyGlow]}>
                  {rippleCount}
                </Text>
              </Pressable>
            ) : null}
            <Text
              style={[
                styles.timePill,
                {
                  color: U.textTitle,
                  borderColor: U.borderSoft,
                  backgroundColor: U.chromeFallback,
                },
                streamsNeonBodyGlow,
              ]}
            >
              {remaining}
            </Text>
          </View>

          <View style={styles.bottomMeta} pointerEvents="box-none">
            <Pressable
              style={styles.ownerRow}
              onPress={openMeetHost}
              hitSlop={{ top: 14, bottom: 12, left: 8, right: 14 }}
              pressRetentionOffset={{ top: 32, bottom: 32, left: 24, right: 24 }}
              accessibilityRole="button"
              accessibilityLabel={`Meet ${ownerName}`}
            >
              <View style={styles.ownerAvatarOuter} pointerEvents="box-none">
                <View
                  style={[styles.ownerAvatarInner, { width: STREAM_REEL_OWNER_AVATAR, height: STREAM_REEL_OWNER_AVATAR }]}
                  pointerEvents="box-none"
                >
                  <OrbitingRing
                    passThroughTouches
                    bookingCount={item.owner.total_bookings}
                    size={STREAM_REEL_OWNER_AVATAR}
                  />
                  {item.owner.photo_url ? (
                    <StreamReelTrackedImage
                      streamId={item.id}
                      uri={item.owner.photo_url}
                      layer="avatar"
                      recyclingKey={`${item.id}-avatar`}
                      style={[styles.avatar, { borderColor: U.borderSoft }]}
                      contentFit="cover"
                    />
                  ) : (
                    <View
                      style={[
                        styles.avatarPlaceholder,
                        {
                          borderColor: U.borderSoft,
                          backgroundColor: U.surface,
                        },
                      ]}
                    >
                      <Text style={[styles.avatarLetter, { color: U.textTitle }, streamsNeonTitleGlow]}>
                        {ownerName.charAt(0).toUpperCase()}
                      </Text>
                    </View>
                  )}
                </View>
              </View>
              <View style={styles.ownerNamePress} pointerEvents="box-none">
                <Text
                  style={[styles.ownerName, { color: U.textTitle }, streamsNeonTitleGlow]}
                  numberOfLines={1}
                >
                  {ownerName}
                </Text>
              </View>
            </Pressable>
            {caption.length > 0 && (
              <Pressable onPress={() => setCaptionExpanded((e) => !e)}>
                <Text
                  style={[styles.caption, { color: U.text }, streamsNeonBodyGlow]}
                  numberOfLines={captionExpanded ? undefined : 2}
                >
                  {caption}
                </Text>
              </Pressable>
            )}
          </View>

          {wakeBurst ? (
            <StreamWakeDoubleTapBurst burstKey={wakeBurst.key} x={wakeBurst.x} y={wakeBurst.y} />
          ) : null}
        </>
      ) : null}
    </View>
    <MeetHostSheet
      visible={meetHostVisible}
      onClose={() => setMeetHostVisible(false)}
      profile={meetHostProfile}
      title={`Meet ${meetHostProfile.full_name.trim() || 'creator'}`}
    />
    </>
  );
}, streamReelItemPropsEqual);

export function StreamEndCard({ height }: { height: number }) {
  const U = StreamsUiColors;
  return (
    <View style={[styles.endPage, { height, backgroundColor: U.voidBg }]}>
      <Text style={[styles.endTitle, { color: U.textTitle }, streamsNeonTitleGlow]}>
        No more streams
      </Text>
      <Text style={[styles.endSub, { color: U.textMuted }, streamsNeonBodyGlow]}>
        You've reached the end of the stream.
      </Text>
    </View>
  );
}

export function StreamEmptyCard({ height }: { height: number }) {
  const U = StreamsUiColors;
  return (
    <View style={[styles.endPage, { height, backgroundColor: U.voidBg }]}>
      <Text style={[styles.endTitle, { color: U.textTitle }, streamsNeonTitleGlow]}>
        No streams yet
      </Text>
      <Text style={[styles.endSub, { color: U.text }, streamsNeonBodyGlow]}>
        Tap + in the top corner to start one.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: {
    width: '100%',
    overflow: 'visible',
  },
  mediaSlot: {
    ...StyleSheet.absoluteFillObject,
  },
  media: {
    ...StyleSheet.absoluteFillObject,
  },
  mediaClip: {
    overflow: 'hidden',
  },
  reelThumbCover: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 2,
  },
  reelFetchOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    zIndex: 5,
  },
  posterFallbackWrap: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 8,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#000000',
  },
  reelErrorFallback: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 8,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
    paddingHorizontal: 24,
  },
  reelErrorFallbackText: {
    color: StreamsUiColors.textMuted,
    fontSize: 14,
    letterSpacing: 0.3,
    textAlign: 'center',
  },
  reelStorageHintBanner: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: SCREEN_H * 0.2,
    paddingVertical: 10,
    paddingHorizontal: 12,
    backgroundColor: 'rgba(0,0,0,0.82)',
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.22)',
    zIndex: 12,
  },
  reelStorageHintText: {
    color: '#ffbdbd',
    fontSize: 12,
    lineHeight: 17,
    textAlign: 'center',
    fontWeight: '600',
  },
  reelStorageHintTextOnDark: {
    marginTop: 12,
    color: '#ffbdbd',
    fontSize: 12,
    lineHeight: 17,
    textAlign: 'center',
    fontWeight: '600',
  },
  reelPauseHint: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 45,
  },
  reelPauseHintCircle: {
    width: 92,
    height: 92,
    borderRadius: 46,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.28)',
  },
  /** Full reel — double-tap / pause; bottom chrome stays above via higher z-index. */
  reelVideoTapShield: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 50,
    elevation: 50,
    backgroundColor: 'transparent',
  },
  ambientMuteHintWrap: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 55,
  },
  ambientMuteHintCircle: {
    width: 92,
    height: 92,
    borderRadius: 46,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.28)',
  },
  bottomGradient: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: SCREEN_H * 0.42,
  },
  rightRail: {
    position: 'absolute',
    right: 12,
    alignItems: 'flex-end',
    flexDirection: 'column',
    gap: 8,
    zIndex: 85,
    elevation: 85,
  },
  rippleCounterPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
  rippleCounterIcon: {
    marginTop: 1,
    opacity: 0.95,
  },
  rippleCounterValue: {
    fontSize: 15,
    fontWeight: '600',
    letterSpacing: 0.3,
    minWidth: 18,
    textAlign: 'center',
  },
  timePill: {
    fontSize: 12,
    fontWeight: '500',
    letterSpacing: 0.6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
  bottomMeta: {
    position: 'absolute',
    left: 0,
    right: 72,
    bottom: Platform.OS === 'ios' ? 48 : 36,
    paddingHorizontal: 16,
    overflow: 'visible',
    zIndex: 80,
    elevation: 80,
  },
  ownerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
    gap: 10,
    overflow: 'visible',
  },
  ownerAvatarOuter: {
    overflow: 'visible',
  },
  ownerAvatarInner: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'visible',
  },
  avatar: {
    width: STREAM_REEL_OWNER_AVATAR,
    height: STREAM_REEL_OWNER_AVATAR,
    borderRadius: STREAM_REEL_OWNER_AVATAR / 2,
    borderWidth: StyleSheet.hairlineWidth,
    zIndex: 1,
    overflow: 'hidden',
  },
  avatarPlaceholder: {
    width: STREAM_REEL_OWNER_AVATAR,
    height: STREAM_REEL_OWNER_AVATAR,
    borderRadius: STREAM_REEL_OWNER_AVATAR / 2,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    zIndex: 1,
  },
  avatarLetter: {
    fontSize: 17,
    fontWeight: '500',
  },
  /** Fills row beside avatar; outer `Pressable` owns the tap target. */
  ownerNamePress: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
  },
  ownerName: {
    fontSize: 16,
    fontWeight: '500',
    letterSpacing: 0.2,
  },
  caption: {
    fontSize: 14,
    lineHeight: 21,
    letterSpacing: 0.15,
  },
  endPage: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 40,
  },
  endTitle: {
    fontSize: 20,
    fontWeight: '400',
    letterSpacing: 0.8,
    textAlign: 'center',
    marginBottom: 12,
  },
  endSub: {
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 22,
    letterSpacing: 0.2,
  },
});
