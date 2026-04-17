import React, { useEffect, useRef, useMemo, useCallback, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  FlatList,
  Animated,
  PanResponder,
  Dimensions,
  Easing as RNEasing,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AnimatedReanimated, {
  useSharedValue,
  useAnimatedStyle,
  withRepeat,
  withSequence,
  withTiming,
  Easing,
  cancelAnimation,
} from 'react-native-reanimated';
import { Theme } from '../constants/Theme';
import { s, ms } from '../utils/scale';
import { formatDriveTimeDuration } from '../utils/dateTime';
import { ListingCardData } from './ListingCard';
import { AvailableOwner, AvailableListing } from '../services/mapAvailabilityService';
import { formatTime } from '../utils/dateTime';
import { Image } from 'expo-image';
import { getDrivingTimeFromCurrentLocation, getCachedDriveTimeForDestination } from '../services/drivingTimeService';
import { useHapticPress } from '../hooks/useHapticPress';

interface OwnerListingsBottomSheetProps {
  visible: boolean;
  onClose: () => void;
  owner: AvailableOwner | null;
  startTime: string;
  endTime: string;
  userLocation: { lat: number; lng: number } | null;
  onSelectListing: (owner: AvailableOwner, listing: AvailableListing) => void;
}

const ANIMATION_DURATION = 450;
const SLIDE_OFFSET = 600;
const { height: SCREEN_HEIGHT } = Dimensions.get('window');
const MAX_SHEET_HEIGHT = SCREEN_HEIGHT * 0.55; // 55% of screen height (between 50-60%)
const SWIPE_THRESHOLD = 100; // Minimum swipe distance to close

/** Same width on both sides of the title so “Select a ride” stays screen-centered with the bolt beside it. */
const headerTitleBoltSlotWidth = s(28) + s(8);

// Calculate dynamic sheet height based on number of listings
const calculateSheetHeight = (listingCount: number, insetsBottom: number, hasTimeRange: boolean): number => {
  const handleHeight = s(8) * 2 + s(4) + s(8);
  const headerPadding = s(16);
  const headerTitleHeight = s(22) * 1.25;
  const subtitleBlock = s(56) + s(8);
  const headerMarginBottom = s(8);
  const timeContainerHeight = hasTimeRange ? s(18) + s(4) : 0;
  const headerBorder = StyleSheet.hairlineWidth;
  const headerPaddingBottom = s(12);
  const headerTotal =
    handleHeight +
    headerPadding +
    headerTitleHeight +
    subtitleBlock +
    headerMarginBottom +
    timeContainerHeight +
    headerBorder +
    headerPaddingBottom;
  
  const listPaddingTop = s(16);
  const listPaddingBottom = s(20);
  
  const cardHeight = s(88);
  const cardMargin = s(8);
  
  // For 1-2 listings: calculate exact height needed
  if (listingCount === 0) {
    return headerTotal + s(120) + listPaddingBottom + insetsBottom;
  } else if (listingCount === 1) {
    return headerTotal + listPaddingTop + cardHeight + listPaddingBottom + insetsBottom;
  } else if (listingCount === 2) {
    return headerTotal + listPaddingTop + (cardHeight * 2) + cardMargin + listPaddingBottom + insetsBottom;
  } else {
    // 3+ listings: use max height and allow scrolling
    return MAX_SHEET_HEIGHT;
  }
};

// Transform listing data for compact listing component
const transformListing = (listing: AvailableListing): ListingCardData => ({
  id: listing.listing_id,
  name: listing.name || 'Unnamed Listing',
  description: '',
  photos: Array.isArray(listing.photos) ? listing.photos : [],
  pricePerHour: listing.price_per_hour || '0',
  tier: listing.tier || 'standard',
});

// Compact listing card component for bottom sheet - memoized for FlatList performance
function tierAccentColor(tier: string | undefined): string {
  switch (tier?.toLowerCase()) {
    case 'lux':
      return Theme.colors.lightGold;
    case 'grande':
      return '#39FF14';
    default:
      return Theme.colors.neonBlue;
  }
}

const CompactListingCard = React.memo(function CompactListingCard({
  listing,
  onPress,
}: {
  listing: ListingCardData;
  onPress: () => void;
}) {
  const accent = tierAccentColor(listing.tier);
  const getTierDisplayName = (tier: string) => {
    switch (tier?.toLowerCase()) {
      case 'lux':
        return 'Lux';
      case 'grande':
        return 'Grande';
      case 'standard':
      default:
        return 'Standard';
    }
  };

  const handlePress = useHapticPress(onPress);

  const tierLabel = listing.tier ? getTierDisplayName(listing.tier) : '';

  return (
    <TouchableOpacity
      style={styles.compactCard}
      activeOpacity={0.88}
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityLabel={`${listing.name}, ${getTierDisplayName(listing.tier || 'standard')}, ${listing.pricePerHour} dollars per hour`}
    >
      <View style={styles.compactCardInner}>
        <View style={styles.compactImageContainer}>
          {listing.photos.length > 0 ? (
            <Image
              source={{ uri: listing.photos[0] }}
              style={styles.compactImage}
              contentFit="cover"
            />
          ) : (
            <View style={styles.compactImagePlaceholder}>
              <Ionicons name="water-outline" size={s(22)} color="rgba(0, 212, 255, 0.5)" />
            </View>
          )}
        </View>

        <View style={styles.compactInfo}>
          <Text style={styles.compactName} numberOfLines={2}>
            {listing.name}
          </Text>
          <Text style={styles.compactMetaLine} numberOfLines={2}>
            {tierLabel ? (
              <Text style={[styles.compactTierText, { color: accent }]}>{tierLabel}</Text>
            ) : null}
            {tierLabel ? <Text style={styles.compactMetaSep}> · </Text> : null}
            <Text style={styles.compactPriceValue}>${listing.pricePerHour}</Text>
            <Text style={styles.compactPriceSuffix}>/hr</Text>
          </Text>
        </View>
      </View>
    </TouchableOpacity>
  );
});

export function OwnerListingsBottomSheet({
  visible,
  onClose,
  owner,
  startTime,
  endTime,
  userLocation,
  onSelectListing,
}: OwnerListingsBottomSheetProps) {
  const insets = useSafeAreaInsets();
  const [drivingResult, setDrivingResult] = useState<{ durationMinutes: number; distanceMiles: number } | null | 'loading'>('loading');
  const [arrivalTick, setArrivalTick] = useState(0);
  const slideAnim = useRef(new Animated.Value(0)).current;
  const shimmerOpacity = useSharedValue(0.85);
  /** 1 = rest, >1 = inhale (scale up) */
  const boltBreathScale = useSharedValue(1);

  const BOLT_BREATH_HALF_MS = 1400;

  useEffect(() => {
    shimmerOpacity.value = withRepeat(
      withTiming(1, { duration: 1500, easing: Easing.inOut(Easing.ease) }),
      -1,
      true
    );
  }, [shimmerOpacity]);

  useEffect(() => {
    if (!visible) {
      cancelAnimation(boltBreathScale);
      boltBreathScale.value = 1;
      return;
    }
    boltBreathScale.value = 1;
    boltBreathScale.value = withRepeat(
      withSequence(
        withTiming(1.1, {
          duration: BOLT_BREATH_HALF_MS,
          easing: Easing.inOut(Easing.sin),
        }),
        withTiming(1, {
          duration: BOLT_BREATH_HALF_MS,
          easing: Easing.inOut(Easing.sin),
        })
      ),
      -1,
      false
    );
  }, [visible, boltBreathScale]);

  // Update arrival time display every clock minute (2:00, 2:01, 2:02, ...)
  useEffect(() => {
    if (!visible || drivingResult === null || drivingResult === 'loading') return;
    let intervalId: ReturnType<typeof setInterval> | null = null;
    const msUntilNextMinute = 60000 - (Date.now() % 60000);
    const timeoutId = setTimeout(() => {
      setArrivalTick((t) => t + 1);
      intervalId = setInterval(() => setArrivalTick((t) => t + 1), 60000);
    }, msUntilNextMinute);
    return () => {
      clearTimeout(timeoutId);
      if (intervalId) clearInterval(intervalId);
    };
  }, [visible, drivingResult]);

  const drivingShimmerStyle = useAnimatedStyle(() => ({
    opacity: shimmerOpacity.value,
  }));

  const boltBreathStyle = useAnimatedStyle(() => ({
    transform: [{ scale: boltBreathScale.value }],
  }));

  const fetchIdRef = useRef(0);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fetchDrivingTime = useCallback(() => {
    if (!owner) return;
    const destLat = Number(owner.pickup_lat ?? (owner as any).pickupLocation?.lat ?? (owner as any).lat);
    const destLng = Number(owner.pickup_lng ?? (owner as any).pickupLocation?.lng ?? (owner as any).lng);
    if (!Number.isFinite(destLat) || !Number.isFinite(destLng)) return;
    const id = ++fetchIdRef.current;
    const dest = { lat: destLat, lng: destLng };
    const cached = getCachedDriveTimeForDestination(dest);
    if (cached) setDrivingResult(cached);
    else setDrivingResult('loading');
    getDrivingTimeFromCurrentLocation(dest)
      .then((r) => {
        if (id === fetchIdRef.current) setDrivingResult(r ?? null);
      })
      .catch(() => {
        if (id === fetchIdRef.current) setDrivingResult(null);
      });
  }, [owner]);

  // Fetch driving time: immediate on owner change, debounced on userLocation change, + every clock minute
  const LOCATION_DEBOUNCE_MS = 15000;
  useEffect(() => {
    if (!owner || !visible) {
      return;
    }
    if (debounceRef.current) clearTimeout(debounceRef.current);
    let intervalId: ReturnType<typeof setInterval> | null = null;
    fetchDrivingTime();
    const msUntilNextMinute = 60000 - (Date.now() % 60000);
    const timeoutId = setTimeout(() => {
      fetchDrivingTime();
      intervalId = setInterval(fetchDrivingTime, 60000);
    }, msUntilNextMinute);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      clearTimeout(timeoutId);
      if (intervalId) clearInterval(intervalId);
    };
  }, [owner?.owner_id, owner?.pickup_lat, owner?.pickup_lng, visible, fetchDrivingTime]);

  useEffect(() => {
    if (!owner || !visible) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      debounceRef.current = null;
      fetchDrivingTime();
    }, LOCATION_DEBOUNCE_MS);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [userLocation?.lat, userLocation?.lng, owner, visible, fetchDrivingTime]);
  const opacityAnim = useRef(new Animated.Value(0)).current;
  const panY = useRef(new Animated.Value(0)).current;
  const lastPanY = useRef(0);

  // Animated close - runs animation then calls onClose (so parent doesn't unmount before animation)
  const animateClose = useCallback(() => {
    panY.stopAnimation();
    slideAnim.stopAnimation();
    opacityAnim.stopAnimation();
    const easing = RNEasing.out(RNEasing.cubic);
    Animated.parallel([
      Animated.timing(panY, { toValue: 0, duration: ANIMATION_DURATION, easing, useNativeDriver: true }),
      Animated.timing(slideAnim, { toValue: 0, duration: ANIMATION_DURATION, easing, useNativeDriver: true }),
      Animated.timing(opacityAnim, { toValue: 0, duration: ANIMATION_DURATION, easing, useNativeDriver: true }),
    ]).start(({ finished }) => {
      panY.setValue(0);
      slideAnim.setValue(0);
      opacityAnim.setValue(0);
      lastPanY.current = 0;
      if (finished) onClose();
    });
  }, [onClose, panY, slideAnim, opacityAnim]);

  // PanResponder for swipe-down gesture
  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_, gestureState) => {
          // Only respond to downward swipes
          return gestureState.dy > 5;
        },
        onPanResponderGrant: () => {
          panY.setOffset(lastPanY.current);
          panY.setValue(0);
        },
        onPanResponderMove: (_, gestureState) => {
          // Only allow downward movement
          if (gestureState.dy > 0) {
            panY.setValue(gestureState.dy);
          }
        },
        onPanResponderRelease: (_, gestureState) => {
          panY.flattenOffset();
          const currentY = gestureState.dy;

          // If swiped down enough, close the sheet
          if (currentY > SWIPE_THRESHOLD || gestureState.vy > 0.5) {
            animateClose();
          } else {
            // Spring back to original position
            Animated.spring(panY, {
              toValue: 0,
              useNativeDriver: true,
              tension: 50,
              friction: 8,
            }).start();
            lastPanY.current = 0;
          }
        },
      }),
    [animateClose]
  );

  // Animate bottom sheet visibility
  useEffect(() => {
    // Stop any running animations first
    slideAnim.stopAnimation();
    opacityAnim.stopAnimation();
    panY.stopAnimation();

    const duration = ANIMATION_DURATION;
    const toValue = visible ? 1 : 0;
    const easing = RNEasing.out(RNEasing.cubic);

    // Reset values to ensure clean start
    if (visible) {
      slideAnim.setValue(0);
      opacityAnim.setValue(0);
      panY.setValue(0);
      lastPanY.current = 0;
    }

    Animated.parallel([
      Animated.timing(slideAnim, { 
        toValue, 
        duration, 
        easing,
        useNativeDriver: true 
      }),
      Animated.timing(opacityAnim, { 
        toValue, 
        duration, 
        easing,
        useNativeDriver: true 
      }),
    ]).start(() => {
      if (!visible) {
        // Reset pan values when sheet closes
        slideAnim.setValue(0);
        opacityAnim.setValue(0);
        panY.setValue(0);
        lastPanY.current = 0;
      }
    });
  }, [visible, slideAnim, opacityAnim, panY]);

  // Filter and validate listings - single source of truth
  const availableListings = useMemo(() => {
    return (
      owner?.available_listings?.filter((listing) => listing?.listing_id && listing?.name) ?? []
    );
  }, [owner?.available_listings]);

  const arrivalTimeLabel = useMemo(() => {
    if (!drivingResult || drivingResult === 'loading') return '';
    const t = new Date(Date.now() + drivingResult.durationMinutes * 60 * 1000);
    return t.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
  }, [drivingResult, arrivalTick]);

  // Format time display
  const timeRange = useMemo(() => {
    if (!startTime || !endTime) return null;
    return {
      start: formatTime(startTime),
      end: formatTime(endTime),
    };
  }, [startTime, endTime]);

  // Calculate dynamic sheet height based on listing count
  const sheetHeight = useMemo(() => {
    // Pass whether time range is shown to calculate header height accurately
    const hasTimeRange = timeRange !== null;
    return calculateSheetHeight(availableListings.length, insets.bottom, hasTimeRange);
  }, [availableListings.length, insets.bottom, timeRange]);

  // Animation styles
  const animatedStyles = useMemo(() => {
    const baseTranslateY = slideAnim.interpolate({
      inputRange: [0, 1],
      outputRange: [SLIDE_OFFSET, 0],
    });

    // Combine slide animation with pan gesture using Animated.add
    const combinedTranslateY = Animated.add(baseTranslateY, panY);

    return {
      bottomSheet: { transform: [{ translateY: combinedTranslateY }] },
      overlay: { opacity: opacityAnim },
    };
  }, [slideAnim, panY, opacityAnim]);

  // Handle listing selection
  const handleListingPress = useCallback(
    (listing: AvailableListing) => {
      if (owner) {
        onSelectListing(owner, listing);
      }
    },
    [owner, onSelectListing]
  );

  if (!owner) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      onRequestClose={animateClose}
      statusBarTranslucent
    >
      <View style={styles.modalContainer}>
        <Animated.View style={[styles.overlay, animatedStyles.overlay]}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={animateClose}
          />
        </Animated.View>

        <Animated.View 
          style={[styles.bottomSheetContainer, { height: sheetHeight }, animatedStyles.bottomSheet]}
        >
          <LinearGradient
            colors={Theme.gradients.miamiOcean as [string, string, string]}
            style={[styles.bottomSheet, { paddingBottom: insets.bottom + s(20), height: sheetHeight }]}
          >
            <View style={styles.contentWrapper}>
              <View style={styles.handleContainer} {...panResponder.panHandlers}>
                <LinearGradient
                  colors={['#00D4FF', '#00B4DB', '#7DD3FC', '#00D4FF']}
                  locations={[0, 0.35, 0.7, 1]}
                  start={{ x: 0, y: 0.5 }}
                  end={{ x: 1, y: 0.5 }}
                  style={styles.handleGlowCapsule}
                />
                <View style={styles.handleBar} />
              </View>

                <View style={styles.header}>
                <View style={styles.headerTitleRow}>
                  <View style={[styles.headerTitleSide, styles.headerTitleSideLead]}>
                    <AnimatedReanimated.View style={[styles.boltWrap, boltBreathStyle]}>
                      <Ionicons name="flash" size={s(22)} color={Theme.colors.neonBlue} />
                    </AnimatedReanimated.View>
                  </View>
                  <Text style={styles.headerTitleMerged} accessibilityRole="header">
                    <Text style={styles.headerTitlePlain}>Select a </Text>
                    <Text style={styles.headerTitlePop}>ride</Text>
                  </Text>
                  <View style={[styles.headerTitleSide, styles.headerTitleSideTrail]} />
                </View>
                {availableListings.length > 0 ? (
                  <Text style={styles.headerCount} numberOfLines={1}>
                    {availableListings.length}{' '}
                    {availableListings.length === 1 ? 'ski' : 'skis'}{' '}
                    <Text style={styles.headerCountEm}>ready</Text>
                  </Text>
                ) : null}
                <View style={styles.drivingTimeBlock}>
                  {drivingResult === 'loading' && (
                    <AnimatedReanimated.Text
                      style={[styles.headerDriveMuted, drivingShimmerStyle]}
                      numberOfLines={1}
                    >
                      Drive time…
                    </AnimatedReanimated.Text>
                  )}
                  {drivingResult && drivingResult !== 'loading' && (
                    <Text style={styles.headerDriveLine} numberOfLines={2}>
                      <Text style={styles.headerDrivePop}>
                        {formatDriveTimeDuration(drivingResult.durationMinutes)}
                      </Text>
                      <Text style={styles.headerDriveMuted}>
                        {' '}
                        · {drivingResult.distanceMiles.toFixed(1)} mi
                      </Text>
                      {arrivalTimeLabel ? (
                        <>
                          <Text style={styles.headerDriveMuted}> · </Text>
                          <Text style={styles.headerDriveEta}>ETA {arrivalTimeLabel}</Text>
                        </>
                      ) : null}
                    </Text>
                  )}
                  {drivingResult === null ? (
                    <Text style={styles.headerDriveMuted}>Drive time unavailable</Text>
                  ) : null}
                </View>
                {timeRange ? (
                  <View style={styles.headerTimeRow}>
                    <Ionicons name="time" size={s(13)} color={Theme.colors.neonBlue} />
                    <Text style={styles.headerTimeLine} numberOfLines={1}>
                      {timeRange.start} – {timeRange.end}
                    </Text>
                  </View>
                ) : null}
              </View>

              {availableListings.length === 0 ? (
                <View style={styles.emptyContainer}>
                  <View style={styles.emptyIconRing}>
                    <Ionicons name="water-outline" size={s(28)} color="rgba(255, 255, 255, 0.35)" />
                  </View>
                  <Text style={styles.emptyTitle}>Nothing open here</Text>
                  <Text style={styles.emptyText}>
                    Try another pin or adjust your time — hosts update availability often.
                  </Text>
                </View>
              ) : (
                <FlatList
                  data={availableListings}
                  keyExtractor={(item) => item.listing_id}
                  renderItem={({ item }) => (
                    <View style={styles.listingWrapper}>
                      <CompactListingCard
                        listing={transformListing(item)}
                        onPress={() => handleListingPress(item)}
                      />
                    </View>
                  )}
                  contentContainerStyle={styles.listContent}
                  style={styles.list}
                  showsVerticalScrollIndicator={false}
                  bounces
                  initialNumToRender={5}
                  windowSize={6}
                  maxToRenderPerBatch={5}
                  removeClippedSubviews={false}
                  getItemLayout={(_, index) => ({
                    length: s(88) + s(8),
                    offset: (s(88) + s(8)) * index,
                    index,
                  })}
                />
              )}
            </View>
          </LinearGradient>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalContainer: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
  },
  bottomSheetContainer: {
    width: '100%',
  },
  bottomSheet: {
    borderTopLeftRadius: s(24),
    borderTopRightRadius: s(24),
    paddingTop: s(4),
    width: '100%',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(0, 212, 255, 0.35)',
    shadowColor: '#00B4DB',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.35,
    shadowRadius: 14,
    elevation: 14,
  },
  contentWrapper: {
    flex: 1,
  },
  handleContainer: {
    alignItems: 'center',
    paddingVertical: s(8),
  },
  handleGlowCapsule: {
    width: '42%',
    maxWidth: s(160),
    height: s(4),
    borderRadius: s(100),
    marginBottom: s(6),
  },
  handleBar: {
    width: s(36),
    height: s(4),
    backgroundColor: 'rgba(255, 255, 255, 0.45)',
    borderRadius: s(2),
  },
  header: {
    paddingHorizontal: s(20),
    paddingBottom: s(12),
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(0, 212, 255, 0.12)',
  },
  boltWrap: {
    width: s(28),
    height: s(28),
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'visible',
  },
  headerTitleRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitleSide: {
    width: headerTitleBoltSlotWidth,
    flexDirection: 'row',
    alignItems: 'center',
  },
  headerTitleSideLead: {
    justifyContent: 'flex-end',
  },
  headerTitleSideTrail: {
    justifyContent: 'flex-start',
  },
  headerTitleMerged: {
    flexShrink: 1,
    textAlign: 'center',
  },
  headerTitlePlain: {
    fontSize: ms(24),
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: -0.5,
  },
  headerTitlePop: {
    fontSize: ms(24),
    fontWeight: '800',
    color: Theme.colors.neonBlue,
    letterSpacing: -0.5,
    textShadowColor: 'rgba(0, 212, 255, 0.2)',
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: s(3),
  },
  headerCount: {
    marginTop: s(6),
    fontSize: ms(15),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.2,
    textAlign: 'center',
    width: '100%',
  },
  headerCountEm: {
    color: Theme.colors.neonBlue,
    fontWeight: '800',
  },
  drivingTimeBlock: {
    marginTop: s(10),
    width: '100%',
    alignItems: 'center',
  },
  headerDriveLine: {
    fontSize: ms(14),
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.1,
    lineHeight: ms(14) * 1.4,
    textAlign: 'center',
  },
  headerDrivePop: {
    fontSize: ms(15),
    fontWeight: '800',
    color: Theme.colors.neonBlue,
    letterSpacing: -0.2,
  },
  headerDriveMuted: {
    fontSize: ms(14),
    fontWeight: '500',
    color: Theme.colors.textTertiary,
    textAlign: 'center',
  },
  headerDriveEta: {
    fontSize: ms(14),
    fontWeight: '800',
    color: Theme.colors.lightGold,
    letterSpacing: 0.2,
  },
  headerTimeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: s(6),
    marginTop: s(10),
    width: '100%',
  },
  headerTimeLine: {
    fontSize: ms(12),
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    letterSpacing: 0.2,
    textAlign: 'center',
  },
  list: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: s(20),
    paddingTop: s(12),
    paddingBottom: s(18),
  },
  listingWrapper: {
    marginBottom: s(8),
  },
  compactCard: {
    borderRadius: s(14),
    borderWidth: 1,
    borderColor: Theme.colors.neonBlue,
    overflow: 'hidden',
    minHeight: s(88),
    backgroundColor: 'rgba(0, 0, 0, 0.25)',
    shadowColor: '#00D4FF',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 5,
  },
  compactCardInner: {
    flexDirection: 'row',
    alignItems: 'stretch',
    flex: 1,
    minHeight: s(88),
  },
  compactImageContainer: {
    width: s(88),
    height: s(88),
    backgroundColor: 'rgba(0, 0, 0, 0.2)',
  },
  compactImage: {
    width: '100%',
    height: '100%',
  },
  compactImagePlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.15)',
  },
  compactInfo: {
    flex: 1,
    paddingVertical: s(10),
    paddingHorizontal: s(14),
    justifyContent: 'center',
  },
  compactName: {
    fontSize: ms(15),
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.15,
    lineHeight: ms(15) * 1.28,
    marginBottom: s(6),
  },
  compactMetaLine: {
    fontSize: ms(14),
    fontWeight: '500',
    color: Theme.colors.textSecondary,
  },
  compactTierText: {
    fontSize: ms(13),
    fontWeight: '600',
  },
  compactMetaSep: {
    fontSize: ms(14),
    color: Theme.colors.textTertiary,
  },
  compactPriceValue: {
    fontSize: ms(15),
    fontWeight: '800',
    color: Theme.colors.neonBlue,
    letterSpacing: -0.25,
  },
  compactPriceSuffix: {
    fontSize: ms(13),
    fontWeight: '500',
    color: Theme.colors.textTertiary,
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: s(28),
    paddingHorizontal: s(24),
  },
  emptyIconRing: {
    width: s(64),
    height: s(64),
    borderRadius: s(32),
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 212, 255, 0.1)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(0, 212, 255, 0.4)',
    marginBottom: s(14),
  },
  emptyTitle: {
    fontSize: ms(17),
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: -0.2,
    marginBottom: s(6),
    textAlign: 'center',
  },
  emptyText: {
    fontSize: ms(13),
    fontWeight: '400',
    color: Theme.colors.textTertiary,
    textAlign: 'center',
    lineHeight: ms(13) * 1.5,
    maxWidth: s(272),
  },
});

