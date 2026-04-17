import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  Pressable,
  FlatList,
  ActivityIndicator,
  useWindowDimensions,
  TouchableOpacity,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image } from 'expo-image';
import * as MediaLibrary from 'expo-media-library';
import { Ionicons } from '@expo/vector-icons';
import { StreamsUiColors } from '../constants/streamsUiColors';
import { materializeLibraryMediaFromCandidates } from '../services/streamsService';
import { alert } from '../utils/alert';

export type StreamLibraryPick = {
  localUri: string;
  mediaType: 'image' | 'video';
  mimeType: string;
};

type Props = {
  visible: boolean;
  onClose: () => void;
  onPick: (pick: StreamLibraryPick) => void;
  maxVideoSeconds: number;
};

function guessMime(uri: string, isVideo: boolean): string {
  const u = uri.toLowerCase();
  if (!isVideo) return 'image/jpeg';
  if (u.endsWith('.mov') || u.includes('quicktime')) return 'video/quicktime';
  return 'video/mp4';
}

function formatDuration(sec: number): string {
  if (!sec || sec <= 0) return '';
  const s = Math.round(sec);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m > 0 ? `${m}:${r.toString().padStart(2, '0')}` : `0:${r.toString().padStart(2, '0')}`;
}

export function StreamLibraryPickerModal({ visible, onClose, onPick, maxVideoSeconds }: Props) {
  const U = StreamsUiColors;
  const insets = useSafeAreaInsets();
  const { width: winW } = useWindowDimensions();
  const pad = 16;
  const gap = 4;
  const cols = 3;
  const tile = useMemo(() => (winW - pad * 2 - gap * (cols - 1)) / cols, [winW]);

  const [assets, setAssets] = useState<MediaLibrary.Asset[]>([]);
  const [endCursor, setEndCursor] = useState<string | undefined>(undefined);
  const [hasNextPage, setHasNextPage] = useState(true);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [pickingId, setPickingId] = useState<string | null>(null);

  const reset = useCallback(() => {
    setAssets([]);
    setEndCursor(undefined);
    setHasNextPage(true);
    setLoading(false);
    setLoadingMore(false);
    setPickingId(null);
  }, []);

  const loadPage = useCallback(
    async (after?: string) => {
      const page = await MediaLibrary.getAssetsAsync({
        first: 48,
        after,
        mediaType: [MediaLibrary.MediaType.photo, MediaLibrary.MediaType.video],
        sortBy: [[MediaLibrary.SortBy.creationTime, false]],
      });
      setAssets((prev) => (after ? [...prev, ...page.assets] : page.assets));
      setEndCursor(page.endCursor);
      setHasNextPage(page.hasNextPage);
    },
    []
  );

  useEffect(() => {
    if (!visible) {
      reset();
      return;
    }
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const perm = await MediaLibrary.getPermissionsAsync();
        if (perm.status !== 'granted') {
          const req = await MediaLibrary.requestPermissionsAsync();
          if (req.status !== 'granted') {
            alert('Permission needed', 'Allow photo library access to add a stream.');
            onClose();
            return;
          }
        }
        if (cancelled) return;
        await new Promise<void>((r) => {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => r());
          });
        });
        if (cancelled) return;
        await loadPage(undefined);
      } catch {
        if (!cancelled) alert('Library', 'Could not load your photos and videos.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [visible, loadPage, reset]);

  const onEndReached = useCallback(async () => {
    if (!visible || !hasNextPage || loading || loadingMore || !endCursor) return;
    setLoadingMore(true);
    try {
      await loadPage(endCursor);
    } catch {
      /* ignore */
    } finally {
      setLoadingMore(false);
    }
  }, [visible, hasNextPage, loading, loadingMore, endCursor, loadPage]);

  const videoTooLong = useCallback(
    (a: MediaLibrary.Asset) =>
      a.mediaType === MediaLibrary.MediaType.video &&
      a.duration > 0 &&
      a.duration > maxVideoSeconds + 0.25,
    [maxVideoSeconds]
  );

  const handlePick = useCallback(
    async (asset: MediaLibrary.Asset) => {
      if (videoTooLong(asset)) return;
      setPickingId(asset.id);
      try {
        const info = await MediaLibrary.getAssetInfoAsync(asset, {
          /** iCloud / network-backed assets need this or `copyAsync` / reads often fail. */
          shouldDownloadFromNetwork: true,
        });
        const candidates = [info.localUri, info.uri, asset.uri].filter(
          (u): u is string => typeof u === 'string' && u.length > 0,
        );
        if (candidates.length === 0) {
          alert('Unavailable', 'Could not read this file. Try another clip.');
          return;
        }
        const isVideo = asset.mediaType === MediaLibrary.MediaType.video;
        if (isVideo && asset.duration > 0 && asset.duration > maxVideoSeconds + 0.25) {
          return;
        }
        const fileHit = candidates.find((u) => u.toLowerCase().startsWith('file:'));
        let pickUri: string;
        try {
          pickUri = fileHit ?? (await materializeLibraryMediaFromCandidates(candidates, isVideo));
        } catch (e) {
          const msg = e instanceof Error ? e.message : 'Could not read this item from your library.';
          alert('Unavailable', msg);
          return;
        }
        onPick({
          localUri: pickUri,
          mediaType: isVideo ? 'video' : 'image',
          mimeType: guessMime(pickUri, isVideo),
        });
        onClose();
      } catch {
        alert('Unavailable', 'Could not open this item.');
      } finally {
        setPickingId(null);
      }
    },
    [maxVideoSeconds, onClose, onPick, videoTooLong]
  );

  const renderItem = useCallback(
    ({ item }: { item: MediaLibrary.Asset }) => {
      const isVideo = item.mediaType === MediaLibrary.MediaType.video;
      const tooLong = videoTooLong(item);
      const dim = tooLong || pickingId === item.id;

      return (
        <TouchableOpacity
          style={[styles.cell, { width: tile, height: tile, marginBottom: gap }]}
          onPress={() => {
            void handlePick(item);
          }}
          activeOpacity={tooLong ? 1 : 0.88}
          disabled={tooLong || pickingId !== null}
          accessibilityLabel={isVideo ? 'Video' : 'Photo'}
          accessibilityState={{ disabled: tooLong }}
        >
          <Image source={{ uri: item.uri }} style={StyleSheet.absoluteFillObject} contentFit="cover" />
          {isVideo && item.duration > 0 ? (
            <View style={styles.durationBadge}>
              <Text style={styles.durationBadgeText}>{formatDuration(item.duration)}</Text>
            </View>
          ) : null}
          {tooLong ? (
            <View style={[styles.blockOverlay, { backgroundColor: 'rgba(0,0,0,0.62)' }]}>
              <Text style={[styles.blockLabel, { color: 'rgba(255,255,255,0.55)' }]}>
                {`>${maxVideoSeconds}s`}
              </Text>
            </View>
          ) : null}
          {dim && !tooLong ? (
            <View style={[styles.blockOverlay, { backgroundColor: 'rgba(0,0,0,0.35)' }]}>
              <ActivityIndicator color={U.accent} />
            </View>
          ) : null}
        </TouchableOpacity>
      );
    },
    [U.accent, gap, handlePick, pickingId, tile, videoTooLong, maxVideoSeconds]
  );

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
      <View style={[styles.root, { backgroundColor: U.voidBg, paddingTop: insets.top }]}>
        <View style={[styles.toolbar, { borderBottomColor: U.borderSoft }]}>
          <Pressable onPress={onClose} hitSlop={12} style={styles.toolbarBtn} accessibilityRole="button">
            <Text style={[styles.toolbarAction, { color: U.text }]}>Cancel</Text>
          </Pressable>
          <Text style={[styles.toolbarTitle, { color: U.textTitle }]}>Library</Text>
          <View style={styles.toolbarBtn} />
        </View>

        {loading ? (
          <View style={styles.centered}>
            <ActivityIndicator size="large" color={U.accent} />
          </View>
        ) : (
          <FlatList
            data={assets}
            keyExtractor={(a) => a.id}
            numColumns={cols}
            columnWrapperStyle={cols > 1 ? { gap } : undefined}
            contentContainerStyle={{ padding: pad, paddingBottom: insets.bottom + 24 }}
            renderItem={renderItem}
            onEndReached={onEndReached}
            onEndReachedThreshold={0.35}
            ListFooterComponent={
              loadingMore ? (
                <ActivityIndicator style={{ marginVertical: 16 }} color={U.accent} />
              ) : null
            }
            ListEmptyComponent={
              <View style={styles.centered}>
                <Ionicons name="images-outline" size={48} color={U.textMuted} />
                <Text style={[styles.empty, { color: U.textMuted }]}>No photos or videos found</Text>
              </View>
            }
          />
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  toolbarBtn: { minWidth: 72, paddingVertical: 8, paddingHorizontal: 8 },
  toolbarAction: { fontSize: 16, fontWeight: '500' },
  toolbarTitle: { fontSize: 17, fontWeight: '600' },
  cell: {
    borderRadius: 4,
    overflow: 'hidden',
  },
  durationBadge: {
    position: 'absolute',
    right: 6,
    bottom: 6,
    backgroundColor: 'rgba(0,0,0,0.65)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  durationBadgeText: { color: '#fff', fontSize: 11, fontWeight: '600' },
  blockOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  blockLabel: { fontSize: 12, fontWeight: '700', letterSpacing: 0.5 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  empty: { marginTop: 12, fontSize: 15 },
});
