import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  ScrollView,
  FlatList,
  Platform,
  ActivityIndicator,
  useWindowDimensions,
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  runOnJS,
  cancelAnimation,
  Easing,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Theme } from '../constants/Theme';
import { s, ms } from '../utils/scale';
import { triggerLightPress } from '../utils/haptics';
import type { OwnerListing } from '../services/ownerListingsService';
import { prefetchListingPhotos } from '../utils/ownerListingsImagePrefetch';
import {
  ThemedAlertBanner,
  type ThemedAlertButton,
} from './ThemedAlertBanner';
import { updateListingGoogleCalendarBusyRanges } from '../services/ownerListingsService';
import { getGoogleCalendarOAuthClientId } from '../constants/googleCalendarOAuth';
import { buildApiUrl, isApiConfigured } from '../constants/apiConfig';

const SWIPE_THRESHOLD = 100;
/** Match `SkiDetailSheet` (Quick Picks): same spring + slightly shorter sheet so the top sits lower. */
const SHEET_HEIGHT_FRACTION = 0.8;
const QP_SHEET_SPRING = { damping: 25, stiffness: 200, mass: 1.2 } as const;
const QP_PAN_SPRING_BACK = { damping: 20, stiffness: 300 } as const;
const OPEN_OVERLAY_MS = 500;
const OPEN_OVERLAY_EASING = Easing.out(Easing.quad);
const CLOSE_TRANSLATE_MS = 250;
const CLOSE_OPACITY_MS = 200;
const CLOSE_SCALE_MS = 250;
const HERO_H = s(320);
const HERO_PLACEHOLDER_BLURHASH = 'LEHV6nWB2yk8pyo0adR*.7kCMdnj';
const HERO_IMAGE_TRANSITION_MS = 0;

function tierDisplayName(tier?: string) {
  switch (tier?.toLowerCase()) {
    case 'lux':
      return 'Luxury Class';
    case 'grande':
      return 'Grande Class';
    case 'standard':
    default:
      return 'Standard Class';
  }
}

function tierColor(tier?: string) {
  switch (tier?.toLowerCase()) {
    case 'lux':
      return Theme.colors.lightGold;
    case 'grande':
      return '#39FF14';
    default:
      return Theme.colors.neonBlue;
  }
}

export interface OwnerListingDetailSheetProps {
  visible: boolean;
  listing: OwnerListing;
  onClose: () => void;
  isDeletingListing: boolean;
  onPressDelete: () => void;
  deleteConfirm: { id: string; name: string } | null;
  onDeleteBannerPress: (btn: ThemedAlertButton) => void;
  onDeleteBackdropPress: () => void;
  /** After busy ranges are saved — refresh listing row / cache. */
  onGoogleCalendarSynced?: (listingId: string) => void | Promise<void>;
}

export function OwnerListingDetailSheet({
  visible,
  listing,
  onClose,
  isDeletingListing,
  onPressDelete,
  deleteConfirm,
  onDeleteBannerPress,
  onDeleteBackdropPress,
  onGoogleCalendarSynced,
}: OwnerListingDetailSheetProps) {
  const insets = useSafeAreaInsets();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const sheetHeight = winHeight * SHEET_HEIGHT_FRACTION;
  const offscreenY = sheetHeight + insets.bottom;
  const offscreenYShared = useSharedValue(offscreenY);
  offscreenYShared.value = offscreenY;
  const translateY = useSharedValue(offscreenY);
  const opacity = useSharedValue(0);
  const scale = useSharedValue(0.95);
  const [photoIndex, setPhotoIndex] = useState(0);
  const [isSyncingCalendar, setIsSyncingCalendar] = useState(false);
  /** In-sheet alerts: root `alert()` sits under this listing `Modal` and is easy to miss. */
  const [calendarBanner, setCalendarBanner] = useState<{
    variant: 'success' | 'error';
    title: string;
    message: string;
  } | null>(null);
  const heroListRef = useRef<FlatList<string>>(null);
  const listingRef = useRef(listing);
  listingRef.current = listing;

  useLayoutEffect(() => {
    const o = offscreenYShared.value;
    const L = listingRef.current;
    if (visible && L) {
      setCalendarBanner(null);
      queueMicrotask(() => prefetchListingPhotos(L.photos));
      cancelAnimation(translateY);
      cancelAnimation(opacity);
      cancelAnimation(scale);
      translateY.value = o;
      opacity.value = 0;
      scale.value = 0.95;
      translateY.value = withSpring(0, QP_SHEET_SPRING);
      opacity.value = withTiming(1, { duration: OPEN_OVERLAY_MS, easing: OPEN_OVERLAY_EASING });
      scale.value = withSpring(1, QP_SHEET_SPRING);
      setPhotoIndex(0);
      const scrollHeroToStart = () =>
        heroListRef.current?.scrollToOffset({ offset: 0, animated: false });
      scrollHeroToStart();
      requestAnimationFrame(scrollHeroToStart);
    } else if (!visible) {
      cancelAnimation(translateY);
      cancelAnimation(opacity);
      cancelAnimation(scale);
      translateY.value = withTiming(o, { duration: CLOSE_TRANSLATE_MS });
      opacity.value = withTiming(0, { duration: CLOSE_OPACITY_MS });
      scale.value = withTiming(0.95, { duration: CLOSE_SCALE_MS });
    }
  }, [visible, listing.id]);

  const getPhotoItemLayout = useCallback(
    (_: unknown, index: number) => ({
      length: winWidth,
      offset: winWidth * index,
      index,
    }),
    [winWidth]
  );

  const renderPhotoItem = useCallback(
    ({ item: uri }: { item: string }) => (
      <View style={[styles.photoContainer, { width: winWidth }]}>
        <Image
          source={{ uri }}
          style={styles.heroImage}
          contentFit="cover"
          placeholder={{ blurhash: HERO_PLACEHOLDER_BLURHASH, width: 32, height: 24 }}
          placeholderContentFit="cover"
          cachePolicy="memory-disk"
          recyclingKey={uri}
          priority="high"
          transition={HERO_IMAGE_TRANSITION_MS}
        />
      </View>
    ),
    [winWidth]
  );

  const photoKeyExtractor = useCallback((uri: string, index: number) => `${index}-${uri}`, []);

  const panGesture = Gesture.Pan()
    .activeOffsetY(10)
    .failOffsetX([-24, 24])
    .onUpdate((event) => {
      if (event.translationY > 0) {
        translateY.value = event.translationY;
      }
    })
    .onEnd((event) => {
      if (event.translationY > SWIPE_THRESHOLD || event.velocityY > 500) {
        runOnJS(triggerLightPress)();
        opacity.value = withTiming(0, { duration: CLOSE_OPACITY_MS });
        scale.value = withTiming(0.95, { duration: CLOSE_SCALE_MS });
        translateY.value = withTiming(offscreenYShared.value, { duration: CLOSE_TRANSLATE_MS }, (finished) => {
          if (finished) runOnJS(onClose)();
        });
      } else {
        translateY.value = withSpring(0, QP_PAN_SPRING_BACK);
      }
    });

  const overlayStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
  }));

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }, { scale: scale.value }],
  }));

  const dismissCalendarBanner = useCallback(() => setCalendarBanner(null), []);

  const onCalendarBannerButtonPress = useCallback(
    (_btn: ThemedAlertButton) => {
      setCalendarBanner(null);
    },
    []
  );

  const handleSyncGoogleCalendar = useCallback(async () => {
    if (isSyncingCalendar) return;
    const oauthClientId = getGoogleCalendarOAuthClientId();
    if (!oauthClientId?.trim()) {
      const httpsRedirect = isApiConfigured()
        ? buildApiUrl('/api/oauth/google-calendar-callback') || null
        : null;
      const redirectHint = httpsRedirect
        ? `In Google Cloud → that Web client → Authorized redirect URIs, add exactly:\n\n${httpsRedirect}\n\n(Deploy latest payments-api so this URL exists.)`
        : 'Set EXPO_PUBLIC_API_URL to your payments API URL, deploy payments-api, then add its /api/oauth/google-calendar-callback URL in Google Cloud → Authorized redirect URIs.';
      setCalendarBanner({
        variant: 'error',
        title: 'Calendar not configured',
        message: `Set EXPO_PUBLIC_GOOGLE_CALENDAR_OAUTH_CLIENT_ID in .env (Web OAuth client, *.apps.googleusercontent.com).\n\n${redirectHint}\n\nRestart Expo after changing .env.`,
      });
      return;
    }
    setCalendarBanner(null);
    setIsSyncingCalendar(true);
    try {
      // Lazy-load: keeps startup free of heavy calendar + crypto paths.
      const { fetchGooglePrimaryCalendarBusyRanges } = await import('../services/googleCalendarSync');
      const ranges = await fetchGooglePrimaryCalendarBusyRanges();
      await updateListingGoogleCalendarBusyRanges(listing.id, ranges);
      await onGoogleCalendarSynced?.(listing.id);
      setCalendarBanner({
        variant: 'success',
        title: 'Google Calendar',
        message: `Synced ${ranges.length} busy block(s). This jet ski will be hidden from renters during those times (same rules as bookings).`,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Could not sync Google Calendar.';
      setCalendarBanner({
        variant: 'error',
        title: 'Calendar sync failed',
        message,
      });
    } finally {
      setIsSyncingCalendar(false);
    }
  }, [isSyncingCalendar, listing.id, onGoogleCalendarSynced]);

  const handleClose = useCallback(() => {
    cancelAnimation(translateY);
    cancelAnimation(opacity);
    cancelAnimation(scale);
    opacity.value = withTiming(0, { duration: CLOSE_OPACITY_MS });
    scale.value = withTiming(0.95, { duration: CLOSE_SCALE_MS });
    translateY.value = withTiming(offscreenYShared.value, { duration: CLOSE_TRANSLATE_MS }, (finished) => {
      if (finished) runOnJS(onClose)();
    });
  }, [onClose, translateY, opacity, scale, offscreenYShared]);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      onRequestClose={handleClose}
      statusBarTranslucent
      hardwareAccelerated={Platform.OS === 'android'}
    >
      <View style={styles.modalContainer}>
        <Animated.View style={[styles.overlay, overlayStyle]}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={handleClose}
          />
        </Animated.View>

        <Animated.View
          style={[
            styles.sheetContainer,
            { height: sheetHeight + insets.bottom },
            sheetStyle,
          ]}
        >
          <LinearGradient
            colors={Theme.gradients.miamiOcean as [string, string, string]}
            style={styles.sheet}
          >
            <GestureDetector gesture={panGesture}>
              <View style={styles.heroPanRegion}>
                <View style={styles.heroImageContainer}>
                  {listing.photos.length > 0 ? (
                    <>
                      <FlatList
                        ref={heroListRef}
                        key={`detail-hero-${listing.id}`}
                        data={listing.photos}
                        renderItem={renderPhotoItem}
                        keyExtractor={photoKeyExtractor}
                        horizontal
                        pagingEnabled
                        showsHorizontalScrollIndicator={false}
                        style={styles.photoScroll}
                        getItemLayout={getPhotoItemLayout}
                        onMomentumScrollEnd={(e) => {
                          const index = Math.round(
                            e.nativeEvent.contentOffset.x / winWidth
                          );
                          setPhotoIndex(index);
                        }}
                        decelerationRate="fast"
                        initialNumToRender={1}
                        maxToRenderPerBatch={2}
                        windowSize={3}
                        removeClippedSubviews={Platform.OS === 'android'}
                      />
                      {listing.photos.length > 1 ? (
                        <View style={styles.photoIndicator}>
                          {listing.photos.map((_, index) => (
                            <View
                              key={index}
                              style={[
                                styles.photoDot,
                                index === photoIndex && styles.photoDotActive,
                              ]}
                            />
                          ))}
                        </View>
                      ) : null}
                    </>
                  ) : (
                    <View style={styles.heroImagePlaceholder}>
                      <Ionicons
                        name="image-outline"
                        size={s(80)}
                        color="rgba(255, 255, 255, 0.4)"
                      />
                    </View>
                  )}
                </View>

                <View style={styles.handleContainer}>
                  <View style={styles.handleBar} />
                </View>
              </View>
            </GestureDetector>

            <ScrollView
              style={styles.scrollView}
              contentContainerStyle={styles.scrollContent}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              <View style={styles.content}>
                <View style={styles.titleSection}>
                  <Text style={styles.title}>{listing.name}</Text>
                  <TouchableOpacity
                    style={[
                      styles.deleteButton,
                      isDeletingListing && styles.deleteButtonDisabled,
                    ]}
                    onPress={onPressDelete}
                    disabled={isDeletingListing}
                    activeOpacity={0.7}
                  >
                    {isDeletingListing ? (
                      <ActivityIndicator size="small" color="#FF6B6B" />
                    ) : (
                      <Ionicons name="trash-outline" size={s(20)} color="#FF6B6B" />
                    )}
                  </TouchableOpacity>
                </View>

                {listing.tier ? (
                  <View
                    style={[
                      styles.typeBadge,
                      { borderColor: tierColor(listing.tier) },
                    ]}
                  >
                    <Text
                      style={[
                        styles.typeText,
                        { color: tierColor(listing.tier) },
                      ]}
                    >
                      {tierDisplayName(listing.tier)}
                    </Text>
                  </View>
                ) : null}

                <View style={styles.pricingRow}>
                  <View style={styles.priceContainer}>
                    <Text style={styles.price}>${listing.pricePerHour}</Text>
                    <Text style={styles.priceUnit}>/hr</Text>
                  </View>
                </View>

                <View style={styles.section}>
                  <Text style={styles.sectionTitle}>Description</Text>
                  <Text style={styles.description}>{listing.description}</Text>
                </View>
              </View>
            </ScrollView>

            <View
              style={[
                styles.sheetFooter,
                { paddingBottom: Math.max(insets.bottom, s(16)) },
              ]}
            >
              <TouchableOpacity
                style={[styles.theButton, isSyncingCalendar && styles.theButtonDisabled]}
                activeOpacity={0.85}
                onPress={handleSyncGoogleCalendar}
                disabled={isSyncingCalendar}
                accessibilityLabel="Sync Google Calendar"
              >
                {isSyncingCalendar ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.theButtonText}>Sync Google Calendar</Text>
                )}
              </TouchableOpacity>
              {listing.googleCalendarSyncedAt ? (
                <Text style={styles.calendarSyncHint}>
                  Last synced{' '}
                  {new Date(listing.googleCalendarSyncedAt).toLocaleString(undefined, {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}
                </Text>
              ) : (
                <Text style={styles.calendarSyncHint}>
                  Sign in with Google to block rental times that match your primary calendar.
                </Text>
              )}
            </View>
          </LinearGradient>
        </Animated.View>

        {deleteConfirm ? (
          <ThemedAlertBanner
            variant="embedded"
            title="Delete Listing"
            message={`Are you sure you want to delete "${deleteConfirm.name}"? This action cannot be undone.`}
            buttons={[
              { text: 'Cancel', style: 'cancel' },
              { text: 'Delete', style: 'destructive' },
            ]}
            onButtonPress={onDeleteBannerPress}
            onBackdropPress={onDeleteBackdropPress}
          />
        ) : null}

        {calendarBanner ? (
          <View style={styles.calendarBannerLayer} pointerEvents="box-none">
            <ThemedAlertBanner
              variant="embedded"
              title={calendarBanner.title}
              message={calendarBanner.message}
              buttons={[{ text: 'OK', style: 'default' }]}
              onButtonPress={onCalendarBannerButtonPress}
              onBackdropPress={dismissCalendarBanner}
            />
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  calendarBannerLayer: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 2100,
    elevation: 28,
  },
  modalContainer: {
    flex: 1,
    position: 'relative',
  },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
  },
  sheetContainer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    borderTopLeftRadius: s(32),
    borderTopRightRadius: s(32),
    overflow: 'hidden',
    ...Theme.shadows.glass,
  },
  sheet: {
    flex: 1,
    borderTopLeftRadius: s(32),
    borderTopRightRadius: s(32),
  },
  sheetFooter: {
    paddingHorizontal: s(32),
    paddingTop: s(12),
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255, 255, 255, 0.12)',
  },
  theButton: {
    backgroundColor: '#22C55E',
    paddingVertical: s(16),
    borderRadius: s(16),
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.25)',
  },
  theButtonText: {
    fontSize: ms(16),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
  },
  theButtonDisabled: {
    opacity: 0.65,
  },
  calendarSyncHint: {
    marginTop: s(10),
    fontSize: ms(12),
    fontWeight: '500',
    color: Theme.colors.textTertiary,
    textAlign: 'center',
    lineHeight: ms(12) * 1.35,
  },
  heroPanRegion: {
    width: '100%',
    height: HERO_H,
    position: 'relative',
  },
  handleContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
    paddingTop: s(12),
    paddingBottom: s(8),
    zIndex: 10,
  },
  handleBar: {
    width: s(40),
    height: s(4),
    borderRadius: s(2),
    backgroundColor: 'rgba(255, 255, 255, 0.4)',
  },
  heroImageContainer: {
    width: '100%',
    height: HERO_H,
    position: 'relative',
  },
  photoScroll: {
    width: '100%',
    height: '100%',
  },
  photoContainer: {
    height: HERO_H,
  },
  heroImage: {
    width: '100%',
    height: '100%',
  },
  heroImagePlaceholder: {
    width: '100%',
    height: '100%',
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoIndicator: {
    position: 'absolute',
    bottom: s(20),
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: s(8),
    zIndex: 5,
  },
  photoDot: {
    width: s(8),
    height: s(8),
    borderRadius: s(4),
    backgroundColor: 'rgba(255, 255, 255, 0.5)',
  },
  photoDotActive: {
    backgroundColor: Theme.colors.textPrimary,
    width: s(24),
    height: s(8),
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: s(40),
  },
  content: {
    paddingHorizontal: s(32),
    paddingTop: s(24),
    gap: s(24),
  },
  titleSection: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: s(12),
  },
  title: {
    fontSize: ms(32),
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    flex: 1,
    lineHeight: ms(32) * 1.2,
  },
  deleteButton: {
    padding: s(8),
    borderRadius: s(12),
    backgroundColor: 'rgba(255, 107, 107, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255, 107, 107, 0.3)',
  },
  deleteButtonDisabled: {
    opacity: 0.45,
  },
  typeBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: s(12),
    paddingVertical: s(6),
    borderRadius: s(8),
    borderWidth: s(1.5),
    backgroundColor: 'rgba(0, 0, 0, 0.3)',
  },
  typeText: {
    fontSize: ms(12),
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  pricingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(16),
    paddingVertical: s(16),
    borderTopWidth: s(1),
    borderBottomWidth: s(1),
    borderColor: 'rgba(255, 255, 255, 0.15)',
  },
  priceContainer: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  price: {
    fontSize: ms(28),
    fontWeight: '800',
    color: Theme.colors.neonBlue,
    lineHeight: ms(28) * 1.2,
  },
  priceUnit: {
    fontSize: ms(14),
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    marginLeft: s(4),
    lineHeight: ms(14) * 1.2,
  },
  section: {
    gap: s(8),
  },
  sectionTitle: {
    fontSize: ms(18),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    lineHeight: ms(18) * 1.3,
  },
  description: {
    fontSize: ms(16),
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    lineHeight: ms(16) * 1.5,
    opacity: 0.9,
  },
});
