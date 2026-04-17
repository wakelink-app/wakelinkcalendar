/**
 * Isolated stream **media** render path (no reel chrome, gradients, blur, or extra layers).
 * Open from Streams (__DEV__ long-press title) or: `/stream-media-debug?streamId=&mediaType=video&mediaUrl=&expiresAt=&mediaPath=`
 *
 * Compare appearance vs the feed on two phones to separate **player/HDR** vs **composition**.
 */

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, Platform, Dimensions, ActivityIndicator } from 'react-native';
import { Image } from 'expo-image';
import { Video, ResizeMode, type AVPlaybackStatus } from 'expo-av';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import {
  buildStreamReelFeedSessionKey,
  getCachedReelPlayback,
  peekReelPlaybackInflight,
  reelExtFromUrl,
  resolveReelPlayback,
} from '../services/streamReelPlayback';
import { ensureReelAudioMode } from '../utils/streamReelAudio';
import {
  fileExtFromUri,
  logStreamMediaMount,
  logStreamMediaUnmount,
  nextStreamMediaInstanceId,
} from '../utils/streamMediaLayerDebug';
const { width: SCREEN_W, height: SCREEN_H } = Dimensions.get('window');

type ResolveMode = 'disk' | 'remote' | 'none';

function PlainExpoAvVideo({ uri, streamId }: { uri: string; streamId: string }) {
  const ref = useRef<Video | null>(null);
  const instanceId = useRef(nextStreamMediaInstanceId());
  const renderCountRef = useRef(0);
  renderCountRef.current += 1;

  useLayoutEffect(() => {
    logStreamMediaMount({
      streamId,
      uri,
      componentType: 'expo-av Video (isolated)',
      layer: 'foreground',
      instanceId: instanceId.current,
      renderCount: renderCountRef.current,
    });
    return () =>
      logStreamMediaUnmount({
        streamId,
        instanceId: instanceId.current,
        componentType: 'expo-av Video (isolated)',
        layer: 'foreground',
      });
  }, [streamId, uri]);

  const ext = reelExtFromUrl(uri);
  const source =
    Platform.OS === 'android'
      ? { uri, overrideFileExtensionAndroid: ext === 'mov' ? 'mov' : 'mp4' }
      : { uri };

  const onLoad = useCallback((status: AVPlaybackStatus) => {
    if (!status.isLoaded) return;
    void ref.current?.playAsync().catch(() => undefined);
  }, []);

  return (
    <View style={styles.mediaBox}>
      <Video
        ref={ref}
        style={styles.fill}
        videoStyle={styles.fill}
        source={source}
        resizeMode={ResizeMode.COVER}
        shouldPlay
        isLooping
        useNativeControls={false}
        isMuted={false}
        volume={1}
        onLoad={onLoad}
      />
    </View>
  );
}

function PlainExpoImage({ uri, streamId }: { uri: string; streamId: string }) {
  const instanceId = useRef(nextStreamMediaInstanceId());
  const renderCountRef = useRef(0);
  renderCountRef.current += 1;

  useLayoutEffect(() => {
    logStreamMediaMount({
      streamId,
      uri,
      componentType: 'expo-image Image (isolated)',
      layer: 'foreground',
      instanceId: instanceId.current,
      renderCount: renderCountRef.current,
    });
    return () =>
      logStreamMediaUnmount({
        streamId,
        instanceId: instanceId.current,
        componentType: 'expo-image Image (isolated)',
        layer: 'foreground',
      });
  }, [streamId, uri]);

  return (
    <View style={styles.mediaBox}>
      <Image source={{ uri }} style={styles.fill} contentFit="cover" transition={0} />
    </View>
  );
}

export default function StreamMediaDebugScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const p = useLocalSearchParams<{
    streamId?: string;
    mediaType?: string;
    mediaUrl?: string;
    expiresAt?: string;
    mediaPath?: string;
  }>();

  const streamId = typeof p.streamId === 'string' ? p.streamId : 'debug-unknown';
  const mediaType = p.mediaType === 'image' ? 'image' : 'video';
  const mediaUrl = typeof p.mediaUrl === 'string' ? p.mediaUrl : '';
  const expiresAt = typeof p.expiresAt === 'string' ? p.expiresAt : new Date(Date.now() + 3600000).toISOString();
  const storagePath = typeof p.mediaPath === 'string' && p.mediaPath.length > 0 ? p.mediaPath : null;

  const [resolvedPlayUri, setResolvedPlayUri] = useState<string | null>(null);
  const [resolveMode, setResolveMode] = useState<ResolveMode>('none');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const feedKey = buildStreamReelFeedSessionKey({
    cacheKey: streamId,
    feedUrl: mediaUrl,
    storagePath,
    streamExpiresAtIso: expiresAt,
  });

  useEffect(() => {
    if (mediaType !== 'video' || !mediaUrl) return;
    let cancelled = false;
    void (async () => {
      setErr(null);
      const cached = getCachedReelPlayback(feedKey);
      if (cached) {
        setResolvedPlayUri(cached.resolvedPlayUri);
        setResolveMode(cached.resolveMode);
        setLoading(false);
        void ensureReelAudioMode();
        return;
      }
      const inflight = peekReelPlaybackInflight(feedKey);
      if (inflight) {
        setLoading(true);
        try {
          const r = await inflight;
          if (cancelled) return;
          setResolvedPlayUri(r.resolvedPlayUri);
          setResolveMode(r.resolveMode);
        } catch (e) {
          if (!cancelled) setErr(e instanceof Error ? e.message : String(e));
        } finally {
          if (!cancelled) setLoading(false);
        }
        return;
      }
      setLoading(true);
      try {
        const r = await resolveReelPlayback({
          feedUrl: mediaUrl,
          storagePath,
          cacheKey: streamId,
          streamExpiresAtIso: expiresAt,
        });
        if (cancelled) return;
        setResolvedPlayUri(r.resolvedPlayUri);
        setResolveMode(r.resolveMode);
      } catch (e) {
        if (!cancelled) setErr(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mediaType, mediaUrl, feedKey, streamId, storagePath, expiresAt]);

  /** Layers drawn strictly above the `Video`/`Image` rect (this screen: debug HUD + close only). */
  const debugChromeAboveMedia = 2;
  const mountedVisibleMedia = mediaType === 'image' && mediaUrl ? 1 : resolvedPlayUri ? 1 : 0;
  const ext = mediaUrl ? fileExtFromUri(mediaUrl) : '—';
  const playerLabel = mediaType === 'image' ? 'expo-image Image' : 'expo-av Video';

  return (
    <View style={styles.root}>
      <StatusBar style="light" hidden />
      {mediaType === 'image' && mediaUrl ? (
        <PlainExpoImage uri={mediaUrl} streamId={streamId} />
      ) : mediaType === 'video' && resolvedPlayUri && !err ? (
        <PlainExpoAvVideo uri={resolvedPlayUri} streamId={streamId} />
      ) : (
        <View style={[styles.mediaBox, styles.center]}>
          {loading ? <ActivityIndicator color="#fff" size="large" /> : null}
          {!loading && err ? <Text style={styles.errText}>{err}</Text> : null}
          {!loading && !err && mediaType === 'video' && !resolvedPlayUri ? (
            <Text style={styles.errText}>Resolving video…</Text>
          ) : null}
        </View>
      )}

      <Pressable
        onPress={() => router.back()}
        style={[styles.closeBtn, { top: insets.top + 8 }]}
        hitSlop={16}
        accessibilityRole="button"
        accessibilityLabel="Close isolated media debug"
      >
        <Text style={styles.closeBtnText}>Close</Text>
      </Pressable>

      <View style={[styles.hud, { top: insets.top + 48 }]} pointerEvents="none">
        <Text style={styles.hudLine}>ISOLATED MEDIA DEBUG</Text>
        <Text style={styles.hudLine}>type: {mediaType}</Text>
        <Text style={styles.hudLine}>player: {playerLabel}</Text>
        <Text style={styles.hudLine}>ext: {ext}</Text>
        <Text style={styles.hudLine}>resolve: {resolveMode}</Text>
        <Text style={styles.hudLine}>debugChromeAboveMedia: {debugChromeAboveMedia}</Text>
        <Text style={styles.hudLine}>visibleMediaInstances: {mountedVisibleMedia}</Text>
        <Text style={styles.hudLine} numberOfLines={3}>
          uri: {resolvedPlayUri || mediaUrl || '—'}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#000000',
  },
  mediaBox: {
    flex: 1,
    width: SCREEN_W,
    minHeight: SCREEN_H,
    backgroundColor: '#000000',
  },
  fill: {
    width: '100%',
    height: '100%',
  },
  center: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  errText: {
    color: '#ffb4b4',
    paddingHorizontal: 24,
    textAlign: 'center',
  },
  closeBtn: {
    position: 'absolute',
    left: 12,
    zIndex: 100,
    paddingVertical: 8,
    paddingHorizontal: 12,
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: 8,
  },
  closeBtnText: {
    color: '#9fdfb0',
    fontSize: 14,
    fontWeight: '600',
  },
  hud: {
    position: 'absolute',
    left: 8,
    right: 8,
    zIndex: 99,
    padding: 8,
    backgroundColor: 'rgba(0,0,0,0.72)',
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(0,255,160,0.35)',
  },
  hudLine: {
    color: '#9fdfb0',
    fontSize: 10,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    marginBottom: 2,
  },
});
