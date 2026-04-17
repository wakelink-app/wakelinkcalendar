import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  Dimensions,
  Pressable,
  ActivityIndicator,
  Platform,
  RefreshControl,
  InteractionManager,
  Animated,
  Easing,
  type ViewToken,
} from 'react-native';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import {
  getStreamsSnapshot,
  loadMoreStreams,
  revalidateStreamsSession,
  subscribeStreamsSession,
  type StreamsSessionSnapshot,
} from '../utils/streamsSessionStore';
import {
  consumeSkipNextStreamsFeedRevalidate,
  consumeStreamsFeedScrollToTop,
} from '../utils/streamsFeedRevalidateGate';
import type { StreamFeedItem } from '../services/streamsService';
import {
  prefetchStreamReelNeighbors,
  prefetchStreamReelsAggressive,
} from '../services/streamReelPlayback';
import { StreamReelItem, StreamEndCard, StreamEmptyCard } from '../components/StreamReelItem';
import {
  StreamsUiColors,
  streamsNeonBodyGlow,
  streamsNeonHalo,
} from '../constants/streamsUiColors';

import { Audio } from 'expo-av';
import { StreamOverlayIconButton } from '../components/StreamOverlayIconButton';

const { height: WINDOW_HEIGHT } = Dimensions.get('window');

/** Hint dismisses after exactly this long (overlay unmounts, bounce stops). */
const PULL_RELOAD_HINT_MS = 2000;

/** Avoid re-rendering the whole feed when `notify()` fires with identical visible data. */
function streamsVisualSignature(s: StreamsSessionSnapshot): string {
  const orderSig = s.items
    .map((x) => `${x.id}:${x.expires_at}:${x.media_url.slice(0, 28)}`)
    .join('\u001f');
  return [
    s.initialized,
    s.loading,
    s.loadingMore,
    s.revalidating,
    s.emptyCatalog,
    s.items.length,
    s.hasMoreBatches ? '1' : '0',
    orderSig,
  ].join('|');
}

type ListEntry =
  | { type: 'stream'; item: StreamFeedItem }
  | { type: 'end' }
  | { type: 'empty' };

export default function StreamsScreen() {
  const U = StreamsUiColors;
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const listHeight = WINDOW_HEIGHT;
  const [snap, setSnap] = useState(() => getStreamsSnapshot());
  const [activeIndex, setActiveIndex] = useState(0);
  /** False while this screen is blurred (e.g. **Create stream**) so reels pause and resume on return. */
  const [feedPlaybackActive, setFeedPlaybackActive] = useState(true);
  const listRef = useRef<FlatList<ListEntry>>(null);
  const lastSnapSigRef = useRef('');
  const activeIndexRef = useRef(0);
  /** Bumps on each focus so the pull hint can run again next time you open Streams. */
  const [streamsVisitNonce, setStreamsVisitNonce] = useState(0);
  const pullHintPlayedForVisitRef = useRef<number | null>(null);
  const [pullReloadHintVisible, setPullReloadHintVisible] = useState(false);
  const pullHintBounce = useRef(new Animated.Value(0)).current;
  const pullHintLoopRef = useRef<Animated.CompositeAnimation | null>(null);
  const pullHintHideTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const pullHintBounceY = useMemo(
    () =>
      pullHintBounce.interpolate({
        inputRange: [0, 1],
        outputRange: [0, 14],
      }),
    [pullHintBounce]
  );

  useEffect(() => {
    activeIndexRef.current = activeIndex;
  }, [activeIndex]);

  useEffect(() => {
    Audio.setAudioModeAsync({ playsInSilentModeIOS: true }).catch(() => {});
    const unsub = subscribeStreamsSession(() => {
      const next = getStreamsSnapshot();
      const sig = streamsVisualSignature(next);
      if (sig === lastSnapSigRef.current) return;
      lastSnapSigRef.current = sig;
      setSnap(next);
    });
    const initial = getStreamsSnapshot();
    lastSnapSigRef.current = streamsVisualSignature(initial);
    setSnap(initial);
    return unsub;
  }, []);

  useFocusEffect(
    useCallback(() => {
      setFeedPlaybackActive(true);
      return () => setFeedPlaybackActive(false);
    }, [])
  );

  useFocusEffect(
    useCallback(() => {
      setStreamsVisitNonce((n) => n + 1);
      return () => {
        if (pullHintHideTimeoutRef.current) {
          clearTimeout(pullHintHideTimeoutRef.current);
          pullHintHideTimeoutRef.current = null;
        }
        pullHintLoopRef.current?.stop();
        pullHintLoopRef.current = null;
        pullHintBounce.stopAnimation(() => pullHintBounce.setValue(0));
        setPullReloadHintVisible(false);
      };
    }, [pullHintBounce])
  );

  // Do not refetch the catalog on every focus (avoids “video then swap” a second later).
  // Feed is warmed at app open via preloadStreamsSession; use pull-to-refresh to reload.
  useFocusEffect(
    useCallback(() => {
      consumeSkipNextStreamsFeedRevalidate();
      const scrollToTopAfter = consumeStreamsFeedScrollToTop();
      if (scrollToTopAfter) {
        requestAnimationFrame(() => {
          listRef.current?.scrollToOffset({ offset: 0, animated: false });
          activeIndexRef.current = 0;
          setActiveIndex(0);
        });
      }
    }, [])
  );

  useEffect(() => {
    if (snap.initialized && snap.items.length === 0 && snap.hasMoreBatches && !snap.loadingMore) {
      loadMoreStreams().catch(() => {});
    }
  }, [snap.initialized, snap.items.length, snap.hasMoreBatches, snap.loadingMore]);

  /** Background-resolve reels (up to 50 parallel) so scrolling rarely hits per-reel loading. */
  const catalogPrefetchKey = useMemo(() => {
    if (!snap.initialized || snap.items.length === 0) return '';
    return snap.items
      .map((x) => `${x.id}:${x.expires_at}`)
      .slice()
      .sort()
      .join(',');
  }, [snap.initialized, snap.items]);

  useEffect(() => {
    if (!catalogPrefetchKey) return;
    const ac = new AbortController();
    const items = getStreamsSnapshot().items;
    /** First reel first — avoids starving the visible row when 50 downloads start at once after a cold start. */
    void prefetchStreamReelNeighbors(items, 0, 5);
    let delayed: ReturnType<typeof setTimeout> | undefined;
    const handle = InteractionManager.runAfterInteractions(() => {
      delayed = setTimeout(() => {
        if (ac.aborted) return;
        void prefetchStreamReelsAggressive(getStreamsSnapshot().items, ac.signal, 12, 0);
      }, 320);
    });
    return () => {
      ac.abort();
      handle.cancel?.();
      if (delayed) clearTimeout(delayed);
    };
  }, [catalogPrefetchKey]);

  /** Re-prioritize around the focused reel — debounced so fast swipes do not pile work. */
  useEffect(() => {
    if (!snap.initialized || snap.items.length === 0) return;
    let cancelled = false;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const handle = InteractionManager.runAfterInteractions(() => {
      if (cancelled) return;
      timeoutId = setTimeout(() => {
        if (cancelled) return;
        const items = getStreamsSnapshot().items;
        if (items.length === 0) return;
        const ci = Math.min(activeIndexRef.current, items.length - 1);
        void prefetchStreamReelNeighbors(items, ci, 12);
      }, 72);
    });
    return () => {
      cancelled = true;
      handle.cancel();
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [snap.initialized, snap.items.length, activeIndex, catalogPrefetchKey]);

  const onPullRefresh = useCallback(() => {
    void revalidateStreamsSession({ keepExistingUntilLoaded: true, silent: false });
  }, []);

  const entries: ListEntry[] = useMemo(() => {
    if (!snap.initialized) return [];
    if (snap.emptyCatalog && snap.items.length === 0) {
      return [{ type: 'empty' as const }];
    }
    const rows: ListEntry[] = snap.items.map((item) => ({ type: 'stream' as const, item }));
    if (snap.initialized && !snap.hasMoreBatches && !snap.loadingMore && snap.items.length > 0) {
      rows.push({ type: 'end' as const });
    }
    return rows;
  }, [snap]);

  const firstStreamId = useMemo(() => {
    const e = entries[0];
    return e?.type === 'stream' ? e.item.id : null;
  }, [entries]);

  useEffect(() => {
    if (!firstStreamId) return;
    if (pullHintPlayedForVisitRef.current === streamsVisitNonce) return;
    pullHintPlayedForVisitRef.current = streamsVisitNonce;
    if (pullHintHideTimeoutRef.current) {
      clearTimeout(pullHintHideTimeoutRef.current);
      pullHintHideTimeoutRef.current = null;
    }
    setPullReloadHintVisible(true);
    pullHintHideTimeoutRef.current = setTimeout(() => {
      pullHintHideTimeoutRef.current = null;
      pullHintLoopRef.current?.stop();
      pullHintLoopRef.current = null;
      pullHintBounce.stopAnimation(() => pullHintBounce.setValue(0));
      setPullReloadHintVisible(false);
    }, PULL_RELOAD_HINT_MS);
    return () => {
      if (pullHintHideTimeoutRef.current) {
        clearTimeout(pullHintHideTimeoutRef.current);
        pullHintHideTimeoutRef.current = null;
      }
    };
  }, [firstStreamId, streamsVisitNonce, pullHintBounce]);

  useEffect(() => {
    if (!pullReloadHintVisible) {
      pullHintLoopRef.current?.stop();
      pullHintLoopRef.current = null;
      pullHintBounce.stopAnimation(() => pullHintBounce.setValue(0));
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pullHintBounce, {
          toValue: 1,
          duration: 400,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(pullHintBounce, {
          toValue: 0,
          duration: 400,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
        }),
      ]),
      { resetBeforeIteration: true }
    );
    pullHintLoopRef.current = loop;
    loop.start();
    return () => {
      loop.stop();
      if (pullHintLoopRef.current === loop) pullHintLoopRef.current = null;
    };
  }, [pullReloadHintVisible, pullHintBounce]);

  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: ViewToken<ListEntry>[] }) => {
      const first = viewableItems.find((v) => v.isViewable && typeof v.index === 'number');
      if (first && typeof first.index === 'number') {
        const idx = first.index;
        if (idx !== activeIndexRef.current) {
          activeIndexRef.current = idx;
          setActiveIndex(idx);
        }
      }

      let maxI = 0;
      for (const t of viewableItems) {
        if (typeof t.index === 'number') maxI = Math.max(maxI, t.index);
      }
      const s = getStreamsSnapshot();
      const streamCount = s.items.length;
      if (streamCount > 0 && maxI >= streamCount - 3) {
        loadMoreStreams().catch(() => {});
      }
    }
  ).current;

  const viewabilityConfig = useRef({
    itemVisiblePercentThreshold: 55,
    minimumViewTime: 200,
  }).current;

  const renderItem = useCallback(
    ({ item, index }: { item: ListEntry; index: number }) => {
      if (item.type === 'empty') {
        return <StreamEmptyCard height={listHeight} />;
      }
      if (item.type === 'end') {
        return <StreamEndCard height={listHeight} />;
      }
      return (
        <StreamReelItem
          item={item.item}
          height={listHeight}
          isActive={feedPlaybackActive && index === activeIndex}
          isFocusedInFeed={index === activeIndex}
          feedPlaybackActive={feedPlaybackActive}
        />
      );
    },
    [listHeight, activeIndex, feedPlaybackActive]
  );

  const keyExtractor = useCallback((e: ListEntry, i: number) => {
    if (e.type === 'stream') return e.item.id;
    return `${e.type}-${i}`;
  }, []);

  const getItemLayout = useCallback(
    (_data: ArrayLike<ListEntry> | null | undefined, index: number) => ({
      length: listHeight,
      offset: listHeight * index,
      index,
    }),
    [listHeight]
  );

  /** Full-screen loader only when there is nothing to show yet (never cover an already-cached first page). */
  const showBlockingLoader =
    snap.items.length === 0 &&
    (!snap.initialized || (snap.loading && !snap.revalidating));

  const openStreamMediaDebug = useCallback(() => {
    if (typeof __DEV__ === 'undefined' || !__DEV__) return;
    const e = entries[activeIndex];
    if (!e || e.type !== 'stream') return;
    const it = e.item;
    router.push({
      pathname: '/stream-media-debug',
      params: {
        streamId: it.id,
        mediaType: it.media_type,
        mediaUrl: it.media_url,
        expiresAt: it.expires_at,
        mediaPath: it.media_path ?? '',
      },
    });
  }, [entries, activeIndex, router]);

  return (
    <View style={[styles.root, { backgroundColor: U.voidBg }]}>
      <StatusBar style="light" hidden />
      <View
        style={[styles.streamsHeader, { paddingTop: insets.top + 8 }]}
        pointerEvents="box-none"
      >
        <View style={styles.headerColLeft}>
          <View style={[styles.closeBubbleGlow, streamsNeonHalo]}>
            <Pressable
              onPress={() => router.back()}
              style={styles.closeBubbleTouch}
              accessibilityRole="button"
              accessibilityLabel="Close streams"
            >
              <BlurView
                intensity={Platform.OS === 'ios' ? 42 : 28}
                tint="dark"
                style={styles.closeBubbleBlur}
              >
                <View style={[styles.closeBubbleBorder, { borderColor: U.borderSoft }]} pointerEvents="none" />
                <Text style={styles.closeBubbleLabel}>Close</Text>
                <Ionicons name="chevron-down" size={19} color={U.textTitle} />
              </BlurView>
            </Pressable>
          </View>
        </View>
        <View style={styles.headerColCenter} pointerEvents="box-none">
          {typeof __DEV__ !== 'undefined' && __DEV__ ? (
            <Pressable
              onLongPress={openStreamMediaDebug}
              delayLongPress={480}
              accessibilityLabel="Streams. Long press opens isolated media debug."
            >
              <Text style={styles.streamsHeaderTitle}>Streams</Text>
            </Pressable>
          ) : (
            <Text style={styles.streamsHeaderTitle}>Streams</Text>
          )}
        </View>
        <View style={styles.headerColRight}>
          <StreamOverlayIconButton
            icon="add"
            iconSize={26}
            onPress={() =>
              router.push({ pathname: '/stream-create', params: { streamsFeedReturn: '1' } })
            }
            accessibilityLabel="Create stream"
          />
        </View>
      </View>

      {showBlockingLoader ? (
        <View style={[styles.loading, { height: listHeight, backgroundColor: U.voidBg }]}>
          <ActivityIndicator size="large" color={U.accent} />
          <Text style={[styles.loadingText, { color: U.textMuted }, streamsNeonBodyGlow]}>
            Loading streams…
          </Text>
        </View>
      ) : (
        <View style={styles.listWrap}>
          {pullReloadHintVisible ? (
            <View
              pointerEvents="none"
              style={[styles.pullReloadHintLayer, { height: listHeight }]}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              <LinearGradient
                colors={['rgba(0,0,0,0.72)', 'rgba(0,0,0,0.4)', 'transparent']}
                locations={[0, 0.22, 0.5]}
                style={StyleSheet.absoluteFill}
              />
              <View style={[styles.pullReloadHintContent, { paddingTop: insets.top + 56 }]}>
                <Animated.View
                  style={[styles.pullReloadHintBounceWrap, { transform: [{ translateY: pullHintBounceY }] }]}
                >
                  <Ionicons name="chevron-down" size={36} color="rgba(255,255,255,0.92)" />
                  <Text style={[styles.pullReloadHintTitle, { color: U.textTitle }, streamsNeonBodyGlow]}>
                    Pull down to reload
                  </Text>
                </Animated.View>
              </View>
            </View>
          ) : null}
          <FlatList
            ref={listRef}
            data={entries}
            extraData={`${activeIndex}:${feedPlaybackActive ? 1 : 0}:${snap.revalidating ? 1 : 0}`}
            keyExtractor={keyExtractor}
            renderItem={renderItem}
            pagingEnabled
            /** Full-screen pages: allow overscroll so pull-to-refresh can fire (especially short feeds). */
            alwaysBounceVertical
            overScrollMode="always"
            showsVerticalScrollIndicator={false}
            decelerationRate="fast"
            snapToInterval={listHeight}
            snapToAlignment="start"
            disableIntervalMomentum
            scrollEventThrottle={16}
            getItemLayout={getItemLayout}
            onViewableItemsChanged={onViewableItemsChanged}
            viewabilityConfig={viewabilityConfig}
            refreshControl={
              <RefreshControl
                refreshing={snap.revalidating}
                onRefresh={onPullRefresh}
                tintColor={U.accent}
                colors={[U.accent]}
                progressBackgroundColor="rgba(24, 28, 36, 0.94)"
                progressViewOffset={Platform.OS === 'android' ? insets.top + 56 : 0}
              />
            }
            // Native views inside rows: avoid clipping/recycling glitches.
            removeClippedSubviews={false}
            windowSize={5}
            maxToRenderPerBatch={3}
            initialNumToRender={3}
            updateCellsBatchingPeriod={50}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  listWrap: {
    flex: 1,
  },
  pullReloadHintLayer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
    justifyContent: 'flex-start',
  },
  pullReloadHintContent: {
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  pullReloadHintBounceWrap: {
    alignItems: 'center',
  },
  pullReloadHintTitle: {
    marginTop: 10,
    fontSize: 17,
    fontWeight: '800',
    letterSpacing: 0.35,
    textAlign: 'center',
  },
  streamsHeader: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingBottom: 8,
    paddingHorizontal: 10,
    zIndex: 20,
  },
  headerColLeft: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'flex-start',
    alignItems: 'center',
  },
  headerColCenter: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerColRight: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  streamsHeaderTitle: {
    color: '#FFFFFF',
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: 2.2,
    textShadowColor: 'rgba(32, 136, 232, 0.26)',
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 9,
  },
  closeBubbleGlow: {
    borderRadius: 999,
  },
  closeBubbleTouch: {
    borderRadius: 999,
    overflow: 'hidden',
    backgroundColor: StreamsUiColors.chromeFallback,
  },
  closeBubbleBlur: {
    paddingHorizontal: 13,
    paddingTop: 6,
    paddingBottom: 5,
    borderRadius: 999,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 56,
  },
  closeBubbleBorder: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  closeBubbleLabel: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.45,
    color: StreamsUiColors.textTitle,
    marginBottom: 1,
  },
  loading: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    marginTop: 16,
    fontSize: 13,
    letterSpacing: 0.4,
  },
});
