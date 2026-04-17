import React, { useState, useEffect, useLayoutEffect, useCallback, useRef, useMemo } from 'react';
import Animated, { useSharedValue, useAnimatedStyle, withTiming, withSpring, Easing, runOnJS } from 'react-native-reanimated';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Dimensions,
  Modal,
  InteractionManager,
} from 'react-native';
import { alert, REFUND_SETTLEMENT_NOTE } from '../../utils/alert';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Theme } from '../../constants/Theme';
import { WaveAnimation } from '../../components/WaveAnimation';
import { AnimatedLoadingSpinner } from '../../components/AnimatedLoadingSpinner';
import { EmptyBookingsSkeleton, BookingsListSkeleton } from '../../components/SkeletonLoader';
import { getRenterBookings, BookingRequest, removeCompletedBookingFromRenterTab } from '../../services/bookingService';
import { getCachedRenterBookings } from '../../services/cacheService';
import { useFocusEffect, router } from 'expo-router';
import { supabase } from '../../utils/supabase';
import { getUserProfile } from '../../services/profileService';
import { cancelBookingRequest } from '../../services/bookingService';
import { HapticTouchableOpacity } from '../../components/HapticTouchableOpacity';
import { formatTimeRange, formatTime } from '../../utils/dateTime';
import { formatPhoneNumber } from '../../utils/validation';
import { getUserStorageKey } from '../../utils/auth';
import { useScrollToTop } from '../../contexts/ScrollToTopContext';
import { s, ms, hit } from '../../utils/scale';
import { getListingByIdPublic } from '../../services/listingsService';
import { openAppleMaps as openAppleMapsUtil, openGoogleMaps as openGoogleMapsUtil, openWhatsApp } from '../../utils/linkingUtils';
import { triggerLightPress, triggerNotification } from '../../utils/haptics';
import { DrivingTimeBox } from '../../components/DrivingTimeBox';
import { useSyncedBookingTimer } from '../../hooks/useSyncedBookingTimer';
import {
  computeBookingOvertimePer15MinUsd,
  computeBookingLiveActivityTimes,
} from '../../utils/bookingTimerCore';
import { liveActivityService } from '../../services/liveActivityService';
import { useTabFirstEnterFade } from '../../hooks/useTabFirstEnterFade';
import { subscribeToBookingStatusChanges } from '../../services/bookingStatusSyncService';
import { invalidateAvailabilityAfterBookingChange } from '../../utils/availabilityCacheInvalidation';
import { copyToClipboard } from '../../utils/clipboard';
import { formatWhatsAppMessage } from '../../utils/whatsapp';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');

interface BookingDisplay {
  requestId: string;
  ownerId?: string;
  ownerName: string;
  ownerPhoneNumber?: string;
  jetSkiName: string;
  listingId?: string;
  listingTier?: string | null; // 'standard', 'lux', 'grande'
  listingPhotos?: string[];
  listingDescription?: string;
  timeSlot: string;
  address: string;
  specialNotes?: string;
  status: 'pending' | 'confirmed' | 'completed' | 'in_progress' | 'cancelled';
  refundRequested?: boolean;
  startTime?: string;
  endTime?: string;
  pickupLatitude?: number;
  pickupLongitude?: number;
  /** Mirrors owner ride timer (Supabase). */
  bookingStartedAt?: string | null;
  timerTotalPausedMs?: number;
  timerPausedAt?: string | null;
  bookingHours?: number;
  /** Exact ride length in ms (host snapshot); matches owner timer. */
  timerDurationMs?: number | null;
  /** Booking total in USD (for overtime rate copy); from `total_price` when available. */
  bookingTotalPriceUsd?: number;
}

function parseBookingTotalPriceUsd(raw: unknown): number | undefined {
  if (raw == null || raw === '') return undefined;
  const n = parseFloat(String(raw));
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** `total_price` when set; else listing hourly × booked hours (legacy requests); else listing map PPH × hours (instant). */
function resolveBookingTotalPriceUsd(input: {
  totalPrice?: unknown;
  listingPricePerHour?: unknown;
  hours: number;
  /** Instant-book path: batch-fetched listing `price_per_hour` when row `total_price` is empty. */
  listingMapPricePerHour?: number | null;
}): number | undefined {
  const fromTotal = parseBookingTotalPriceUsd(input.totalPrice);
  if (fromTotal != null) return fromTotal;
  const h = input.hours > 0 ? input.hours : 1;
  let pph = NaN;
  if (input.listingPricePerHour != null && input.listingPricePerHour !== '') {
    pph =
      typeof input.listingPricePerHour === 'number'
        ? input.listingPricePerHour
        : parseFloat(String(input.listingPricePerHour));
  } else if (
    input.listingMapPricePerHour != null &&
    Number.isFinite(input.listingMapPricePerHour) &&
    input.listingMapPricePerHour > 0
  ) {
    pph = input.listingMapPricePerHour;
  }
  if (Number.isFinite(pph) && pph > 0) {
    return pph * h;
  }
  return undefined;
}

function hoursBetweenStartEnd(start?: string | null, end?: string | null): number {
  if (!start || !end) return 1;
  const diffMs = new Date(end).getTime() - new Date(start).getTime();
  return Math.max(1, Math.round((diffMs / (1000 * 60 * 60)) * 10) / 10);
}

/** Load timer sync fields from DB (instant bookings + legacy requests). */
async function fetchBookingTimerSyncRow(bookingId: string): Promise<{
  booking_started_at?: string | null;
  booking_timer_total_paused_ms?: number | null;
  booking_timer_paused_at?: string | null;
  booking_timer_duration_ms?: number | null;
} | null> {
  try {
    const { data: inst, error: instErr } = await supabase
      .from('bookings')
      .select(
        'booking_started_at, booking_timer_total_paused_ms, booking_timer_paused_at, booking_timer_duration_ms'
      )
      .eq('id', bookingId)
      .maybeSingle();
    if (instErr && __DEV__) {
      console.warn('[Bookings] timer row bookings:', instErr.message);
    }
    if (inst?.booking_started_at) {
      return inst;
    }

    const { data: req, error: reqErr } = await supabase
      .from('booking_requests')
      .select(
        'booking_started_at, booking_timer_total_paused_ms, booking_timer_paused_at, booking_timer_duration_ms'
      )
      .eq('id', bookingId)
      .maybeSingle();
    if (reqErr && __DEV__) {
      console.warn('[Bookings] timer row booking_requests:', reqErr.message);
    }
    if (req?.booking_started_at) {
      return req;
    }
    return null;
  } catch (e) {
    if (__DEV__) {
      console.warn('[Bookings] fetchBookingTimerSyncRow', e);
    }
    return null;
  }
}

function mergeRentalTimerFromRow(booking: BookingDisplay, row: any): BookingDisplay {
  const next: BookingDisplay = { ...booking };
  // Use `in` so explicit null from Supabase/realtime clears fields (e.g. unpause sets booking_timer_paused_at to null).
  if ('booking_started_at' in row) {
    next.bookingStartedAt = row.booking_started_at == null ? undefined : String(row.booking_started_at);
  }
  if ('booking_timer_total_paused_ms' in row) {
    const v = row.booking_timer_total_paused_ms;
    if (v != null && v !== '') {
      next.timerTotalPausedMs = Number(v) || 0;
    }
  }
  if ('booking_timer_paused_at' in row) {
    const p = row.booking_timer_paused_at;
    next.timerPausedAt = p == null || p === '' ? undefined : String(p);
  }
  if ('booking_timer_duration_ms' in row) {
    const d = Number(row.booking_timer_duration_ms);
    // Never clear a good snapshot on null/0 from a partial payload — wrong D makes frozen time jump.
    if (Number.isFinite(d) && d > 0) {
      next.timerDurationMs = Math.round(d);
    }
  }
  if (row.hours != null && row.hours !== '') {
    const h = typeof row.hours === 'number' ? row.hours : Number(row.hours);
    if (Number.isFinite(h) && h > 0) next.bookingHours = h;
  }
  if ('total_price' in row) {
    const p = parseBookingTotalPriceUsd(row.total_price);
    if (p != null) next.bookingTotalPriceUsd = p;
  }
  return next;
}

function bookingTimerVisualEqual(a: BookingDisplay, b: BookingDisplay): boolean {
  return (
    a.status === b.status &&
    a.bookingStartedAt === b.bookingStartedAt &&
    (a.timerTotalPausedMs ?? 0) === (b.timerTotalPausedMs ?? 0) &&
    a.timerPausedAt === b.timerPausedAt &&
    (a.timerDurationMs ?? 0) === (b.timerDurationMs ?? 0)
  );
}

async function endStoredBookingLiveActivity(bookingId: string): Promise<void> {
  try {
    const key = `live_activity_active_${bookingId}`;
    const v = await AsyncStorage.getItem(key);
    if (v !== 'true') return;
    await liveActivityService.endLiveActivity(bookingId);
    await AsyncStorage.removeItem(key);
  } catch {
    // non-fatal
  }
}

function BookingLiveTimerCard({ booking }: { booking: BookingDisplay }) {
  const timer = useSyncedBookingTimer({
    bookingStartedAt: booking.bookingStartedAt,
    bookingHours: booking.bookingHours ?? 1,
    timerDurationMs: booking.timerDurationMs,
    timerTotalPausedMs: booking.timerTotalPausedMs ?? 0,
    timerPausedAt: booking.timerPausedAt,
  });
  const overtimePer15Usd = useMemo(
    () =>
      computeBookingOvertimePer15MinUsd({
        bookingPrice: booking.bookingTotalPriceUsd,
        bookingHours: booking.bookingHours ?? 1,
      }),
    [booking.bookingTotalPriceUsd, booking.bookingHours]
  );
  return (
    <View style={styles.liveTimerCard}>
      <Text style={styles.liveTimerHeadline}>{timer.headline}</Text>
      <View style={styles.liveTimerValueBox}>
        <Text
          style={[
            styles.liveTimerValue,
            timer.isPaused && styles.liveTimerValuePaused,
            timer.isOvertime && styles.liveTimerValueOvertime,
          ]}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.28}
        >
          {timer.value}
        </Text>
      </View>
      <Text style={styles.liveTimerHint}>Same timer as your host</Text>
      {!timer.isOvertime ? (
        <Text style={styles.liveTimerOvertimePricing}>
          Every 15 min overtime adds another ${overtimePer15Usd.toFixed(2)}.
        </Text>
      ) : null}
    </View>
  );
}

// Helper to convert booking request to display format (synchronous, no owner lookup)
const convertBookingToDisplay = (r: any): BookingDisplay => {
  const timeSlot = formatTimeRange(r.start_time || null, r.end_time || null);
  
  // Check if booking is in progress by checking booking_started_at column
  let isInProgress = false;
  if (r.booking_started_at) {
    // Check if booking hasn't ended (if end_time exists)
    if (r.end_time) {
      const endTime = new Date(r.end_time);
      const now = new Date();
      if (endTime > now) {
        isInProgress = true;
      }
    } else {
      // If no end_time, assume it's in progress if booking_started_at exists
      isInProgress = true;
    }
  }
  
  let status: 'pending' | 'confirmed' | 'completed' | 'in_progress' = 'confirmed';
  if (isInProgress) {
    status = 'in_progress';
  } else if (r.status === 'COMPLETED') {
    if (r.end_time) {
      const endTime = new Date(r.end_time);
      const now = new Date();
      if (endTime < now) {
        status = 'completed';
      } else {
        status = 'confirmed';
      }
    } else {
      status = 'confirmed';
    }
  } else if (r.status === 'RENTER_ACCEPTED' || r.status === 'DETAILS_SENT' || r.status === 'DOC_SIGNED') {
    status = 'confirmed';
  }
  
  // Extract photos from listing_photos (can be JSONB array or null)
  let photos: string[] = [];
  if (r.listing_photos) {
    try {
      if (Array.isArray(r.listing_photos)) {
        photos = r.listing_photos;
      } else if (typeof r.listing_photos === 'string') {
        photos = JSON.parse(r.listing_photos);
      }
    } catch {
      // Ignore parsing errors
    }
  }

  return {
    requestId: r.id,
    ownerName: 'Owner', // Placeholder - will be updated in background
    jetSkiName: r.listing_name || 'Jet Ski',
    listingId: r.listing_id || undefined,
    listingTier: null, // Will be populated when listing is fetched asynchronously
    listingPhotos: photos.length > 0 ? photos : undefined,
    listingDescription: r.listing_description || undefined,
    timeSlot,
    address: (r.address && r.address.trim().length > 0 && r.address !== 'Address TBD') 
      ? r.address.trim() 
      : 'Address TBD',
    specialNotes: r.special_notes || undefined,
    status,
    refundRequested: r.refund_requested || false,
    startTime: r.start_time || undefined,
    endTime: r.end_time || undefined,
    bookingHours: (() => {
      const h = typeof r.hours === 'number' ? r.hours : Number(r.hours);
      return Number.isFinite(h) && h > 0 ? h : 1;
    })(),
    bookingStartedAt: r.booking_started_at || undefined,
    timerTotalPausedMs: Number(r.booking_timer_total_paused_ms) || 0,
    timerPausedAt: r.booking_timer_paused_at || undefined,
    timerDurationMs: (() => {
      const d = Number(r.booking_timer_duration_ms);
      return Number.isFinite(d) && d > 0 ? Math.round(d) : undefined;
    })(),
    bookingTotalPriceUsd: resolveBookingTotalPriceUsd({
      totalPrice: r.total_price,
      listingPricePerHour: r.listing_price_per_hour,
      hours:
        typeof r.hours === 'number'
          ? r.hours
          : Number(r.hours) > 0
            ? Number(r.hours)
            : 1,
    }),
  };
};

export default function BookingsScreen() {
  const initialCachedRaw = getCachedRenterBookings();
  const [bookings, setBookings] = useState<BookingDisplay[]>(() =>
    initialCachedRaw.length > 0 ? initialCachedRaw.map(convertBookingToDisplay) : []
  );
  /** True when the list already has rows in React state (may be ahead of bootstrap cache). */
  const hasUiBookingsRef = useRef(initialCachedRaw.length > 0);
  useLayoutEffect(() => {
    hasUiBookingsRef.current = bookings.length > 0;
  }, [bookings.length]);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  /** Skeleton only when we have nothing to show yet (no in-memory cache). */
  const [isLoading, setIsLoading] = useState(() => initialCachedRaw.length === 0);
  /** While hydrating from cache or fetching, hide placeholder rows until real owner/listing names load. */
  const [isRefreshingBookingsList, setIsRefreshingBookingsList] = useState(
    () => initialCachedRaw.length > 0
  );
  const [selectedBooking, setSelectedBooking] = useState<BookingDisplay | null>(null);
  const [showBottomSheet, setShowBottomSheet] = useState(false);
  const [listingDetails, setListingDetails] = useState<any>(null);
  const [loadingListing, setLoadingListing] = useState(false);
  const [photoIndex, setPhotoIndex] = useState(0);
  const [pickupLocation, setPickupLocation] = useState<{ latitude: number; longitude: number } | null>(null);
  const [liveTimerHydrateGaveUp, setLiveTimerHydrateGaveUp] = useState(false);
  const [renterLiveActivitySupported, setRenterLiveActivitySupported] = useState(false);
  const [renterLiveActivityActive, setRenterLiveActivityActive] = useState(false);
  const selectedBookingRef = useRef<BookingDisplay | null>(null);
  selectedBookingRef.current = selectedBooking;
  const scrollViewRef = useRef<ScrollView>(null);
  const hasReopenedRef = useRef(false); // Prevent multiple reopen attempts
  /** True while the details sheet is open — avoids re-running open Reanimated animations on every realtime timer merge. */
  const sheetOpenAnimationCommittedRef = useRef(false);
  const { registerScrollRef, registerScrollPosition } = useScrollToTop();
  const insets = useSafeAreaInsets();
  const { tabShellAnimatedStyle } = useTabFirstEnterFade();
  
  // Memoize constants to avoid recalculation on every render
  const SHEET_HEIGHT = useMemo(() => SCREEN_HEIGHT * 0.85, []);
  const SWIPE_THRESHOLD = 100;
  const ANIMATION_DURATION_OPEN = 450;
  const ANIMATION_DURATION_CLOSE = 250;
  const translateY = useSharedValue(SHEET_HEIGHT);
  const opacity = useSharedValue(0);
  const scale = useSharedValue(0.95);
  
  const contentOpacity = useSharedValue(1);

  useEffect(() => {
    if (!isLoading) {
      contentOpacity.value = withTiming(1, {
        duration: 280,
        easing: Easing.out(Easing.ease),
      });
    } else {
      contentOpacity.value = 0;
    }
  }, [isLoading]);
  
  const contentAnimatedStyle = useAnimatedStyle(() => ({
    opacity: contentOpacity.value,
  }));

  useEffect(() => {
    void liveActivityService.isSupported().then(setRenterLiveActivitySupported);
  }, []);

  useEffect(() => {
    if (!selectedBooking) {
      setRenterLiveActivityActive(false);
      return;
    }
    const id = selectedBooking.requestId;
    void AsyncStorage.getItem(`live_activity_active_${id}`).then((v) => {
      setRenterLiveActivityActive(v === 'true');
    });
  }, [selectedBooking?.requestId, showBottomSheet]);

  useEffect(() => {
    registerScrollRef('bookings', scrollViewRef);
  }, [registerScrollRef]);

  /** After a successful `loadBookings` run for a logged-in user; focus skips network until invalidated. */
  const renterBookingsListHydratedFromNetworkRef = useRef(false);
  // Ref to track if we're currently refreshing - prevents showing stale data
  const isRefreshingRef = useRef(false);
  // Ref to store loadBookings function so it's accessible in useFocusEffect
  const loadBookingsRef = useRef<
    ((forceRefresh?: boolean, options?: { silent?: boolean }) => Promise<void>) | null
  >(null);
  // Ref to store handleOpenBookingDetails function so it's accessible in useFocusEffect
  const handleOpenBookingDetailsRef = useRef<((booking: BookingDisplay) => Promise<void>) | null>(null);

  useFocusEffect(
    useCallback(() => {
      const checkAndLoad = async () => {
        try {
          const skipReload = await AsyncStorage.getItem('skip_bookings_reload');
          if (skipReload === 'true') {
            await AsyncStorage.removeItem('skip_bookings_reload');
            return;
          }
        } catch {
          // Ignore errors, continue with normal load
        }

        const refreshKey = await getUserStorageKey('force_refresh_bookings').catch(() => null);
        let forceRefreshFromStorage = false;
        if (refreshKey) {
          try {
            forceRefreshFromStorage = (await AsyncStorage.getItem(refreshKey)) === 'true';
            if (forceRefreshFromStorage) {
              await AsyncStorage.removeItem(refreshKey);
            }
          } catch {
            // continue
          }
        }

        // Already synced once this session; use `force_refresh_bookings` or realtime for updates.
        // (Avoid silent reload on every tab focus — it caused a visible "flash" a second later.)
        if (renterBookingsListHydratedFromNetworkRef.current && !forceRefreshFromStorage) {
          isRefreshingRef.current = false;
          return;
        }

        isRefreshingRef.current = true;
        const cached = getCachedRenterBookings();
        const hasBootstrapCache = cached.length > 0;
        const keepVisibleList = hasUiBookingsRef.current;
        if (hasBootstrapCache) {
          setIsRefreshingBookingsList(true);
          setBookings(cached.map(convertBookingToDisplay));
          setIsLoading(false);
        } else if (keepVisibleList) {
          // Bootstrap cache can be empty while this screen already merged instant bookings, or
          // updateAllCaches may not have run yet — do not wipe the list or show full skeleton.
          setIsRefreshingBookingsList(true);
          setIsLoading(false);
        } else {
          setBookings([]);
          setIsLoading(true);
        }

        const userResult = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
        
        // Wait for loadBookingsRef to be available (optimized retry - faster checks)
        let retries = 0;
        const maxRetries = 10;
        while (!loadBookingsRef.current && retries < maxRetries) {
          await new Promise(resolve => setTimeout(resolve, 5));
          retries++;
        }
        
        if (loadBookingsRef.current) {
          loadBookingsRef.current(true, { silent: hasBootstrapCache || keepVisibleList });
        } else if (userResult.data?.user) {
          // Fallback: if ref not ready but we have user, trigger load directly
          // This shouldn't happen but provides safety
          console.warn('[Bookings] loadBookingsRef not ready, but user exists');
        }
      };
      
      checkAndLoad();
    }, [])
  );

  // Check if we should reopen the bottom sheet after returning from map
  useFocusEffect(
    useCallback(() => {
      const checkAndReopenSheet = async () => {
        // Skip if we've already reopened in this session
        if (hasReopenedRef.current) {
          return;
        }
        
        try {
          const shouldReopen = await AsyncStorage.getItem('should_reopen_booking_sheet');
          if (shouldReopen && bookings.length > 0) {
            const data = JSON.parse(shouldReopen);
            const timeDiff = Date.now() - data.timestamp;
            
            // Only reopen if it's been less than 5 minutes (to avoid stale data)
            if (timeDiff < 5 * 60 * 1000) {
              const booking = bookings.find(b => b.requestId === data.bookingId);
              if (booking) {
                // Mark as reopened to prevent duplicate attempts
                hasReopenedRef.current = true;
                
                // Clear the flag immediately to prevent race conditions
                await AsyncStorage.removeItem('should_reopen_booking_sheet');
                
                // Longer delay for smoother, less jarring reopening
                setTimeout(() => {
                  if (handleOpenBookingDetailsRef.current) {
                    handleOpenBookingDetailsRef.current(booking);
                  }
                  // Reset ref after a delay to allow future reopens
                  setTimeout(() => {
                    hasReopenedRef.current = false;
                  }, 1000);
                }, 600);
              } else {
                // Booking not found, clear stale flag
                await AsyncStorage.removeItem('should_reopen_booking_sheet');
              }
            } else {
              // Clear stale flag
              await AsyncStorage.removeItem('should_reopen_booking_sheet');
            }
          }
        } catch (error) {
          // Ignore errors, but reset ref
          hasReopenedRef.current = false;
        }
      };
      
      checkAndReopenSheet();
    }, [bookings])
  );

  const loadBookings = useCallback(async (forceRefresh = false, options?: { silent?: boolean }) => {
    const silent = options?.silent === true;
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        renterBookingsListHydratedFromNetworkRef.current = false;
        setBookings([]);
        setIsLoading(false);
        setIsRefreshingBookingsList(false);
        isRefreshingRef.current = false;
        return;
      }

      if (!silent) {
        setIsLoading(true);
        setIsRefreshingBookingsList(true);
      }

      // Pre-calculate now timestamp once (reused in query)
      const now = new Date().toISOString();

      const deletedCompletedKey = await getUserStorageKey('deleted_completed_bookings');
      const deletedCompletedRaw = await AsyncStorage.getItem(deletedCompletedKey);
      const hiddenCompletedRenterIds = new Set<string>();
      if (deletedCompletedRaw) {
        try {
          const parsed = JSON.parse(deletedCompletedRaw);
          if (Array.isArray(parsed)) {
            for (let hi = 0; hi < parsed.length; hi++) {
              const id = parsed[hi];
              if (typeof id === 'string') hiddenCompletedRenterIds.add(id);
            }
          }
        } catch {
          /* ignore */
        }
      }

      // Fetch both data sources in parallel - optimized queries
      const [requests, instantBookingsResult] = await Promise.all([
        getRenterBookings(user.id),
        (async () => {
          // Fetch bookings with status 'confirmed', 'in_progress', or 'completed'
          // Optimized: only select needed fields, use index-friendly query
          // OPTIMIZED: Use composite index (renter_id, status, start_time) for faster query
          const { data, error } = await supabase
            .from('bookings')
            .select('id, listing_id, owner_id, start_time, end_time, status, total_price, pickup_address, pickup_latitude, pickup_longitude, booking_started_at, booking_timer_total_paused_ms, booking_timer_paused_at, booking_timer_duration_ms')
            .eq('renter_id', user.id)
            .in('status', ['confirmed', 'in_progress', 'completed']) // Include confirmed, in_progress, and completed
            .order('start_time', { ascending: true }) // Show all bookings, not just upcoming
            .limit(100); // Limit for performance
          if (error) {
            console.error('[Bookings] Error fetching from bookings table:', error);
          }
          return data || [];
        })(),
      ]);
      
      const instantBookings = instantBookingsResult;
      
      // OPTIMIZATION: Run all batch fetches in parallel for maximum speed
      // Pre-allocate arrays for better performance
      const requestIds = new Array<string>(requests.length);
      // Collect all unique owner IDs and listing IDs for batch fetching
      // Use Set for O(1) lookups and automatic deduplication
      const ownerIds = new Set<string>();
      const listingIds = new Set<string>();
      
      // OPTIMIZATION: Single combined pass through both arrays
      for (let i = 0; i < requests.length; i++) {
        const r = requests[i];
        requestIds[i] = r.id;
        if (r.claimed_by_owner_id) ownerIds.add(r.claimed_by_owner_id);
        if (r.listing_id) listingIds.add(r.listing_id);
      }
      
      // Single pass through instantBookings
      for (let i = 0; i < instantBookings.length; i++) {
        const b = instantBookings[i];
        if (b.owner_id) ownerIds.add(b.owner_id);
        if (b.listing_id) listingIds.add(b.listing_id);
      }

      // Run all batch fetches in parallel
      const [refundDataResult, profilesResult, listingsResult] = await Promise.all([
        // Batch fetch refund_requested statuses
        requestIds.length > 0
          ? (async () => {
              try {
                return await supabase
                  .from('booking_requests')
                  .select('id, refund_requested')
                  .in('id', requestIds);
              } catch {
                return { data: null, error: null };
              }
            })()
          : Promise.resolve({ data: null, error: null }),
        
        // Batch fetch all owner profiles
        ownerIds.size > 0
          ? (async () => {
              try {
                return await supabase
                  .from('user_profiles')
                  .select('id, username, full_name, email, phone_number')
                  .in('id', Array.from(ownerIds));
              } catch {
                return { data: null, error: null };
              }
            })()
          : Promise.resolve({ data: null, error: null }),
        
        // Batch fetch all listing data
        listingIds.size > 0
          ? (async () => {
              try {
                return await supabase
                  .from('owner_listings')
                  .select('id, name, tier, photos, description, price_per_hour')
                  .in('id', Array.from(listingIds));
              } catch {
                return { data: null, error: null };
              }
            })()
          : Promise.resolve({ data: null, error: null }),
      ]);

      // OPTIMIZATION: Process all maps in parallel for better performance
      const [refundStatusMap, ownerProfilesMap, listingsMap] = await Promise.all([
        // Process refund statuses
        (() => {
          const map: Record<string, boolean> = {};
          if (refundDataResult.data) {
            for (let i = 0; i < refundDataResult.data.length; i++) {
              const item = refundDataResult.data[i];
              map[item.id] = item.refund_requested || false;
            }
          }
          return map;
        })(),
        // Process owner profiles
        (() => {
          const map: Record<string, { username?: string | null; full_name?: string | null; email?: string; phone_number?: string | null }> = {};
          if (profilesResult.data) {
            for (let i = 0; i < profilesResult.data.length; i++) {
              const profile = profilesResult.data[i];
              map[profile.id] = profile;
            }
          }
          return map;
        })(),
        // Process listings
        (() => {
          const map: Record<
            string,
            {
              name?: string;
              tier?: string | null;
              photos?: string[];
              description?: string;
              price_per_hour?: string | number | null;
            }
          > = {};
          if (listingsResult.data) {
            for (let i = 0; i < listingsResult.data.length; i++) {
              const listing = listingsResult.data[i];
              map[listing.id] = {
                name: listing.name,
                tier: listing.tier || null,
                photos: listing.photos || undefined,
                description: listing.description || undefined,
                price_per_hour: (listing as any).price_per_hour,
              };
            }
          }
          return map;
        })(),
      ]);
      
      // Pre-allocate array for better performance
      const requestsWithRefundStatus = new Array(requests.length);
      for (let i = 0; i < requests.length; i++) {
        const r = requests[i];
        requestsWithRefundStatus[i] = {
          ...r,
          refund_requested: refundStatusMap[r.id] || false,
        };
      }

      // OPTIMIZATION: Batch check booking_requests for instant bookings in progress status
      const instantBookingInProgressMap: Record<string, boolean> = {};
      if (instantBookings.length > 0) {
        try {
          // Collect all unique listing_id + start_time combinations
          const bookingKeys = instantBookings
            .filter(b => b.listing_id && b.start_time)
            .map(b => ({ listing_id: b.listing_id!, start_time: b.start_time! }));
          
          if (bookingKeys.length > 0) {
            // Fetch all matching booking_requests in one query
            const listingIdsForCheck = [...new Set(bookingKeys.map(k => k.listing_id))];
            const { data: matchingRequests } = await supabase
              .from('booking_requests')
              .select('listing_id, start_time, booking_started_at, end_time')
              .eq('renter_id', user.id)
              .in('listing_id', listingIdsForCheck);
            
            if (matchingRequests) {
              const now = new Date();
              bookingKeys.forEach(key => {
                const matching = matchingRequests.find(
                  mr => mr.listing_id === key.listing_id && mr.start_time === key.start_time
                );
                if (matching?.booking_started_at) {
                  // Check if booking hasn't ended
                  if (matching.end_time) {
                    const endTime = new Date(matching.end_time);
                    if (endTime > now) {
                      // Find the instant booking ID that matches
                      const instantBooking = instantBookings.find(
                        b => b.listing_id === key.listing_id && b.start_time === key.start_time
                      );
                      if (instantBooking) {
                        instantBookingInProgressMap[instantBooking.id] = true;
                      }
                    }
                  } else {
                    const instantBooking = instantBookings.find(
                      b => b.listing_id === key.listing_id && b.start_time === key.start_time
                    );
                    if (instantBooking) {
                      instantBookingInProgressMap[instantBooking.id] = true;
                    }
                  }
                }
              });
            }
          }
        } catch (error) {
          if (__DEV__) {
            console.error('[Bookings] Error batch checking booking_requests:', error);
          }
        }
      }
      
      // Cache Date object once for all comparisons (performance optimization)
      const nowDate = new Date();
      
      // Convert BookingRequest to BookingDisplay format (now synchronous, using batch-fetched data)
      const bookingDisplaysFromRequests: BookingDisplay[] = requestsWithRefundStatus.map((r) => {
        const timeSlot = formatTimeRange(r.start_time || null, r.end_time || null);
        
        // Check if booking is in progress by checking booking_started_at column (same logic as convertBookingToDisplay)
        let isInProgress = false;
        if (r.booking_started_at) {
          // Check if booking hasn't ended (if end_time exists)
          if (r.end_time) {
            const endTime = new Date(r.end_time);
            if (endTime > nowDate) {
              isInProgress = true;
            }
          } else {
            // If no end_time, assume it's in progress if booking_started_at exists
            isInProgress = true;
          }
        }
        
        let status: 'pending' | 'confirmed' | 'completed' | 'in_progress' = 'confirmed';
        // If in progress, set status to in_progress
        if (isInProgress) {
          status = 'in_progress';
        } else if (r.status === 'COMPLETED') {
          // Only mark as completed if the ride end time has passed
          if (r.end_time) {
            const endTime = new Date(r.end_time);
            if (endTime < nowDate) {
              status = 'completed';
            } else {
              status = 'confirmed'; // Still upcoming
            }
          } else {
            status = 'confirmed'; // No end time, treat as confirmed/upcoming
          }
        } else if (r.status === 'RENTER_ACCEPTED' || r.status === 'DETAILS_SENT' || r.status === 'DOC_SIGNED') {
          status = 'confirmed';
        }
        
        // Get owner name and phone number from batch-fetched profile
        let ownerName = 'Owner';
        let ownerPhoneNumber: string | undefined;
        if (r.claimed_by_owner_id && ownerProfilesMap[r.claimed_by_owner_id]) {
          const ownerProfile = ownerProfilesMap[r.claimed_by_owner_id];
          if (ownerProfile.username) {
            ownerName = ownerProfile.username;
          } else if (ownerProfile.full_name) {
            ownerName = ownerProfile.full_name;
          } else if (ownerProfile.email) {
            ownerName = ownerProfile.email.split('@')[0];
          }
          ownerPhoneNumber = ownerProfile.phone_number || undefined;
        }
        
        // Extract photos from listing_photos (can be JSONB array or null)
        // Prioritize listingsMap (fresh data) over booking_request data (might be stale)
        let photos: string[] = [];
        if (r.listing_id && listingsMap[r.listing_id]?.photos) {
          // Use photos from listingsMap first (most reliable, fresh data)
          photos = listingsMap[r.listing_id].photos || [];
        } else if (r.listing_photos) {
          // Fallback to booking_request photos if listingsMap doesn't have them
          try {
            if (Array.isArray(r.listing_photos)) {
              photos = r.listing_photos;
            } else if (typeof r.listing_photos === 'string') {
              photos = JSON.parse(r.listing_photos);
            }
          } catch {
            // Ignore parsing errors
          }
        }

        // Get listing tier from batch-fetched listing data
        let listingTier: string | null = null;
        if (r.listing_id && listingsMap[r.listing_id]) {
          listingTier = listingsMap[r.listing_id].tier || null;
        }

        let jetSkiName = 'Jet Ski';
        if (r.listing_id && listingsMap[r.listing_id]?.name) {
          const n = String(listingsMap[r.listing_id].name).trim();
          if (n.length > 0) jetSkiName = n;
        } else if (r.listing_name && String(r.listing_name).trim().length > 0) {
          jetSkiName = String(r.listing_name).trim();
        }

        return {
          requestId: r.id,
          ownerId: r.claimed_by_owner_id || undefined,
          ownerName,
          ownerPhoneNumber,
          jetSkiName,
          listingId: r.listing_id || undefined,
          listingTier,
          // Always set photos as array (even if empty) for consistent checking
          listingPhotos: photos.length > 0 ? photos : undefined,
          // Prioritize listingsMap description (fresh data) over booking_request description
          listingDescription: (r.listing_id && listingsMap[r.listing_id]?.description) 
            ? listingsMap[r.listing_id].description 
            : (r.listing_description && r.listing_description.trim().length > 0)
              ? r.listing_description.trim()
              : undefined,
          timeSlot,
          address: (r.address && r.address.trim().length > 0 && r.address !== 'Address TBD') 
            ? r.address.trim() 
            : 'Address TBD',
          specialNotes: r.special_notes || undefined,
          status,
          refundRequested: r.refund_requested || false,
          startTime: r.start_time || undefined,
          endTime: r.end_time || undefined,
          pickupLatitude: (r as any).pickup_latitude ? Number((r as any).pickup_latitude) : undefined,
          pickupLongitude: (r as any).pickup_longitude ? Number((r as any).pickup_longitude) : undefined,
          bookingHours: (() => {
            const h = typeof r.hours === 'number' ? r.hours : Number(r.hours);
            return Number.isFinite(h) && h > 0 ? h : 1;
          })(),
          bookingStartedAt: r.booking_started_at || undefined,
          timerTotalPausedMs: Number((r as any).booking_timer_total_paused_ms) || 0,
          timerPausedAt: (r as any).booking_timer_paused_at || undefined,
          timerDurationMs: (() => {
            const d = Number((r as any).booking_timer_duration_ms);
            return Number.isFinite(d) && d > 0 ? Math.round(d) : undefined;
          })(),
          bookingTotalPriceUsd: resolveBookingTotalPriceUsd({
            totalPrice: (r as any).total_price,
            listingPricePerHour: (r as any).listing_price_per_hour,
            hours: (() => {
              const hh = typeof r.hours === 'number' ? r.hours : Number(r.hours);
              return Number.isFinite(hh) && hh > 0 ? hh : 1;
            })(),
          }),
        };
      });

      // Convert bookings table entries to BookingDisplay format (now synchronous, using batch-fetched data)
      const bookingDisplaysFromBookings: BookingDisplay[] = instantBookings.map((b) => {
        const timeSlot = formatTimeRange(b.start_time || null, b.end_time || null);
        
        // Get listing name and tier from batch-fetched listing data
        let listingName = 'Jet Ski';
        let listingTier: string | null = null;
        if (b.listing_id && listingsMap[b.listing_id]) {
          const listing = listingsMap[b.listing_id];
          listingName = listing.name || 'Jet Ski';
          listingTier = listing.tier || null;
        }

        // Get owner name and phone number from batch-fetched profile
        let ownerName = 'Owner';
        let ownerPhoneNumber: string | undefined;
        if (b.owner_id && ownerProfilesMap[b.owner_id]) {
          const ownerProfile = ownerProfilesMap[b.owner_id];
          if (ownerProfile.username) {
            ownerName = ownerProfile.username;
          } else if (ownerProfile.full_name) {
            ownerName = ownerProfile.full_name;
          } else if (ownerProfile.email) {
            ownerName = ownerProfile.email.split('@')[0];
          }
          ownerPhoneNumber = ownerProfile.phone_number || undefined;
        }
        
        // Get photos and description from batch-fetched listing data
        // Always ensure we have the data from listingsMap (most reliable source)
        let listingPhotos: string[] | undefined;
        let listingDescription: string | undefined;
        if (b.listing_id && listingsMap[b.listing_id]) {
          const listing = listingsMap[b.listing_id];
          listingPhotos = listing.photos && listing.photos.length > 0 ? listing.photos : undefined;
          listingDescription = listing.description && listing.description.trim().length > 0 
            ? listing.description.trim() 
            : undefined;
        }

        // Read status directly from database (single source of truth)
        // Map database status to display status
        let status: 'pending' | 'confirmed' | 'completed' | 'in_progress' = 'confirmed';
        if (b.status === 'in_progress') {
          status = 'in_progress';
        } else if (b.status === 'completed') {
          status = 'completed';
        } else if (b.status === 'cancelled') {
          status = 'cancelled' as any; // Will be filtered out later
        } else {
          // 'confirmed' or 'hold' -> 'confirmed'
          status = 'confirmed';
        }

        const instHours = hoursBetweenStartEnd(b.start_time, b.end_time);

        return {
          requestId: b.id,
          ownerId: b.owner_id,
          ownerName,
          ownerPhoneNumber,
          jetSkiName: listingName,
          listingId: b.listing_id || undefined,
          listingTier,
          listingPhotos,
          listingDescription,
          timeSlot,
          address: (b.pickup_address && b.pickup_address.trim().length > 0 && b.pickup_address !== 'Address TBD')
            ? b.pickup_address.trim()
            : 'Address TBD',
          status,
          startTime: b.start_time,
          endTime: b.end_time,
          pickupLatitude: b.pickup_latitude ? Number(b.pickup_latitude) : undefined,
          pickupLongitude: b.pickup_longitude ? Number(b.pickup_longitude) : undefined,
          bookingHours: instHours,
          bookingStartedAt: (b as any).booking_started_at || undefined,
          timerTotalPausedMs: Number((b as any).booking_timer_total_paused_ms) || 0,
          timerPausedAt: (b as any).booking_timer_paused_at || undefined,
          timerDurationMs: (() => {
            const d = Number((b as any).booking_timer_duration_ms);
            return Number.isFinite(d) && d > 0 ? Math.round(d) : undefined;
          })(),
          bookingTotalPriceUsd: resolveBookingTotalPriceUsd({
            totalPrice: (b as any).total_price,
            listingPricePerHour: undefined,
            hours: instHours,
            listingMapPricePerHour:
              b.listing_id && listingsMap[b.listing_id]?.price_per_hour != null
                ? parseFloat(String(listingsMap[b.listing_id].price_per_hour))
                : null,
          }),
        };
      });

      // OPTIMIZATION: Combine and filter in single pass with pre-allocated array
      const validStatuses = new Set(['confirmed', 'in_progress', 'completed']);
      const bookingDisplays: BookingDisplay[] = [];
      // Pre-allocate with estimated capacity for better performance
      bookingDisplays.length = bookingDisplaysFromRequests.length + bookingDisplaysFromBookings.length;
      let insertIndex = 0;
      
      // Single pass through both arrays - include completed bookings
      for (let i = 0; i < bookingDisplaysFromRequests.length; i++) {
        const b = bookingDisplaysFromRequests[i];
        if (validStatuses.has(b.status)) {
          if (b.status === 'completed' && hiddenCompletedRenterIds.has(b.requestId)) {
            continue;
          }
          bookingDisplays[insertIndex++] = b;
        }
      }

      for (let i = 0; i < bookingDisplaysFromBookings.length; i++) {
        const b = bookingDisplaysFromBookings[i];
        if (validStatuses.has(b.status)) {
          if (b.status === 'completed' && hiddenCompletedRenterIds.has(b.requestId)) {
            continue;
          }
          bookingDisplays[insertIndex++] = b;
        }
      }
      
      // Trim to actual length
      bookingDisplays.length = insertIndex;
      
      // OPTIMIZATION: Load metadata in parallel with main data processing (non-blocking)
      // This ensures we show in_progress status even if database migration hasn't been run
      const metadataPromise = (async () => {
        try {
          if (bookingDisplays.length === 0) return;
          
          // Optimize: Pre-allocate arrays
          const bookingIds = new Array<string>(bookingDisplays.length);
          const bookingMap = new Map<string, BookingDisplay>();
          for (let i = 0; i < bookingDisplays.length; i++) {
            const b = bookingDisplays[i];
            bookingIds[i] = b.requestId;
            bookingMap.set(b.requestId, b);
          }
          
          const metadataKeys = bookingIds.map(id => `booking_metadata_${id}`);
          const metadataItems = await AsyncStorage.multiGet(metadataKeys);
          
          const metadataMap: Record<string, boolean> = {};
          const now = new Date(); // Cache Date object
          
          for (let i = 0; i < metadataItems.length; i++) {
            const [key, value] = metadataItems[i];
            if (value) {
              try {
                const metadata = JSON.parse(value);
                const bookingId = key.replace('booking_metadata_', '');
                if (metadata?.bookingStartedAt) {
                  // Check if booking hasn't ended - optimized lookup
                  const booking = bookingMap.get(bookingId);
                  if (booking?.endTime) {
                    const endTime = new Date(booking.endTime);
                    if (endTime > now) {
                      metadataMap[bookingId] = true;
                    }
                  } else {
                    metadataMap[bookingId] = true;
                  }
                }
              } catch {
                // Ignore parse errors
              }
            }
          }
          
          // Update bookings with metadata status if any found - optimized
          if (Object.keys(metadataMap).length > 0) {
            setBookings(prevBookings => {
              // Only update if there are changes to avoid unnecessary re-renders
              let hasChanges = false;
              const updated = new Array<BookingDisplay>(prevBookings.length);
              
              for (let i = 0; i < prevBookings.length; i++) {
                const booking = prevBookings[i];
                const hasBookingStarted = metadataMap[booking.requestId] || booking.status === 'in_progress';
                if (hasBookingStarted && booking.status !== 'in_progress') {
                  updated[i] = { ...booking, status: 'in_progress' as const };
                  hasChanges = true;
                } else {
                  updated[i] = booking;
                }
              }
              
              return hasChanges ? updated : prevBookings;
            });
          }
        } catch (error) {
          if (__DEV__) {
            console.error('[Bookings] Error loading AsyncStorage metadata:', error);
          }
        }
      })();
      
      // Don't await - let it run in background
      metadataPromise.catch(() => {});
      
      // Sort function to prioritize: in_progress > confirmed > completed
      const sortBookingsByStatus = (a: BookingDisplay, b: BookingDisplay): number => {
        // Priority order: in_progress (0) > confirmed (1) > completed (2)
        const getStatusPriority = (status: BookingDisplay['status']): number => {
          if (status === 'in_progress') return 0;
          if (status === 'confirmed') return 1;
          if (status === 'completed') return 2;
          return 3; // pending or other statuses
        };
        
        const priorityA = getStatusPriority(a.status);
        const priorityB = getStatusPriority(b.status);
        
        // If different priorities, sort by priority
        if (priorityA !== priorityB) {
          return priorityA - priorityB;
        }
        
        // If same priority, sort by start_time (earliest first)
        if (a.startTime && b.startTime) {
          return new Date(a.startTime).getTime() - new Date(b.startTime).getTime();
        }
        if (a.startTime) return -1;
        if (b.startTime) return 1;
        return 0;
      };

      // Update bookings immediately with fresh data (non-blocking UI update)
      if (forceRefresh) {
        // When force refreshing, completely replace bookings (no merging with stale data)
        // Filter to only show bookings with complete data (no placeholders)
        const bookingsWithCompleteData: BookingDisplay[] = [];
        for (let i = 0; i < bookingDisplays.length; i++) {
          const booking = bookingDisplays[i];
          const hasRealOwnerName = booking.ownerName !== 'Owner';
          const hasRealListingName = booking.jetSkiName !== 'Jet Ski';
          
          // Only show bookings with complete data (no placeholders)
          if (hasRealOwnerName && hasRealListingName) {
            bookingsWithCompleteData.push(booking);
          }
        }
        
        // Sort bookings: in_progress first, then confirmed, then completed
        bookingsWithCompleteData.sort(sortBookingsByStatus);
        
        // Completely replace bookings - no merging with stale data
        setBookings(bookingsWithCompleteData);
      } else {
        // Normal refresh - merge with existing bookings to preserve names and avoid flicker
        setBookings(prevBookings => {
          // Optimize: Pre-filter and use Map for O(1) lookups
          const prevBookingsMap = new Map<string, BookingDisplay>();
          for (let i = 0; i < prevBookings.length; i++) {
            const booking = prevBookings[i];
            prevBookingsMap.set(booking.requestId, booking);
          }
          
          // Filter out bookings with placeholder data - optimized with single pass
          const bookingsWithCompleteData: BookingDisplay[] = [];
          for (let i = 0; i < bookingDisplays.length; i++) {
            const booking = bookingDisplays[i];
            const hasRealOwnerName = booking.ownerName !== 'Owner';
            const hasRealListingName = booking.jetSkiName !== 'Jet Ski';
            const existsInState = prevBookingsMap.has(booking.requestId);
            
            // Allow existing bookings to show (to avoid flicker)
            if ((hasRealOwnerName && hasRealListingName) || existsInState) {
              bookingsWithCompleteData.push(booking);
            }
          }
          
          // Merge bookings - optimized with Map
          const bookingMap = new Map<string, BookingDisplay>(prevBookingsMap);
          
          // Merge in fresh data, but preserve existing names if they're not placeholders
          for (let i = 0; i < bookingsWithCompleteData.length; i++) {
            const freshBooking = bookingsWithCompleteData[i];
            const existing = bookingMap.get(freshBooking.requestId);
            
            if (existing) {
              // Merge: use fresh data but preserve existing names if they're real (not placeholders)
              // IMPORTANT: Preserve in_progress status if it was set via instant update
              const preserveStatus = existing.status === 'in_progress' && freshBooking.status !== 'in_progress';
              
              bookingMap.set(freshBooking.requestId, {
                ...freshBooking,
                // Preserve in_progress status if it was set via instant update
                status: preserveStatus ? 'in_progress' : freshBooking.status,
                // Preserve existing owner name if it's not a placeholder, otherwise use fresh
                ownerName: existing.ownerName !== 'Owner' ? existing.ownerName : freshBooking.ownerName,
                // Use fresh listing name if it's real, otherwise preserve existing if it's real
                jetSkiName: freshBooking.jetSkiName !== 'Jet Ski' ? freshBooking.jetSkiName : (existing.jetSkiName !== 'Jet Ski' ? existing.jetSkiName : 'Jet Ski'),
                // Preserve other existing data if fresh data is missing
                ownerPhoneNumber: existing.ownerPhoneNumber || freshBooking.ownerPhoneNumber,
                listingPhotos: existing.listingPhotos || freshBooking.listingPhotos,
                listingDescription: existing.listingDescription || freshBooking.listingDescription,
              });
            } else {
              // New booking, add it (only if it has real owner data)
              bookingMap.set(freshBooking.requestId, freshBooking);
            }
          }
          
          // Convert Map to array and sort - optimized
          const sortedBookings = Array.from(bookingMap.values());
          sortedBookings.sort(sortBookingsByStatus);
          // Drop rows the server/filter no longer returns (e.g. completed hidden, legacy cancelled)
          // so merge-with-previous cannot resurrect stale cards without a force refresh.
          const visibleIds = new Set(bookingDisplays.map((b) => b.requestId));
          return sortedBookings.filter(
            (b) =>
              visibleIds.has(b.requestId) && !hiddenCompletedRenterIds.has(b.requestId)
          );
        });
      }
      
      // Update caches in background (non-blocking - fire and forget)
      // Don't await - let UI update immediately for maximum speed
      // Use setImmediate or setTimeout(0) to ensure it runs after current execution
      Promise.resolve().then(async () => {
        try {
          // Import cache service (non-blocking)
          const { updateAllCaches } = await import('../../services/cacheService');
          const { getCachedProfileData, getCachedOwnerBookings, getCachedNotifications, getCachedStripeStatus, getCachedLicenses } = await import('../../services/cacheService');
          
          // Update renter bookings cache with fresh data (combine raw requests + instant bookings)
          // Pre-allocate array for better performance
          const rawRenterBookings = new Array(requestsWithRefundStatus.length + instantBookings.length);
          let idx = 0;
          
          // Copy requests
          for (let i = 0; i < requestsWithRefundStatus.length; i++) {
            rawRenterBookings[idx++] = requestsWithRefundStatus[i];
          }
          
          // Map instant bookings
          for (let i = 0; i < instantBookings.length; i++) {
            const b = instantBookings[i];
            rawRenterBookings[idx++] = {
              id: b.id,
              listing_id: b.listing_id,
              claimed_by_owner_id: b.owner_id,
              start_time: b.start_time,
              end_time: b.end_time,
              status: b.status,
              address: (b.pickup_address && b.pickup_address.trim().length > 0 && b.pickup_address !== 'Address TBD')
                ? b.pickup_address.trim()
                : 'Address TBD',
            };
          }
          
          updateAllCaches({
            profile: getCachedProfileData(),
            renterBookings: rawRenterBookings,
            ownerBookings: getCachedOwnerBookings(),
            notifications: getCachedNotifications(),
            stripeStatus: getCachedStripeStatus(),
            licenses: getCachedLicenses(),
          });
          
          // Save to AsyncStorage cache for future instant loading (non-blocking)
          const cacheKey = await getUserStorageKey('cached_renter_bookings');
          AsyncStorage.setItem(cacheKey, JSON.stringify(bookingDisplays)).catch(() => {
            // Silently fail - cache update is not critical
          });
        } catch (cacheError) {
          // Silently fail - cache update is not critical for UI speed
          if (__DEV__) {
            console.error('Error updating cache:', cacheError);
          }
        }
      });
      renterBookingsListHydratedFromNetworkRef.current = true;
    } catch (error) {
      if (__DEV__) {
        console.error('Error loading bookings:', error);
      }
      // Ensure we always have a valid state even on error
      // Only clear bookings if we don't have any cached data
      setBookings(prevBookings => {
        // If we have cached bookings, keep them; otherwise clear
        return prevBookings.length > 0 ? prevBookings : [];
      });
    } finally {
      // Always reset loading state, even on error
      setIsLoading(false);
      setIsRefreshingBookingsList(false);
      // Clear refreshing flag so bookings can be displayed
      isRefreshingRef.current = false;
    }
  }, [bookings.length]);

  // Store loadBookings in ref so it's accessible in useFocusEffect
  // Set immediately (synchronously) to avoid waiting in useFocusEffect
  loadBookingsRef.current = loadBookings;
  
  // Also update in useEffect to keep it current
  useEffect(() => {
    loadBookingsRef.current = loadBookings;
  }, [loadBookings]);

  // Subscribe to real-time booking status changes
  useEffect(() => {
    let unsubscribe: (() => void) | null = null;

    const setupSubscription = async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) {
          return;
        }

        // Subscribe to booking status changes
        unsubscribe = subscribeToBookingStatusChanges(user.id, (bookingId, newStatus, table, bookingData) => {
          // INSTANT UPDATE: Handle status changes directly from database (single source of truth)
          // For bookings table, read status directly from bookingData.status
          if (table === 'bookings' && bookingData) {
            const dbStatus = bookingData.status;
            if (dbStatus === 'completed' || dbStatus === 'cancelled') {
              void endStoredBookingLiveActivity(bookingId).then(() => {
                if (selectedBookingRef.current?.requestId === bookingId) {
                  setRenterLiveActivityActive(false);
                }
              });
            }

            // Map database status to display status
            let displayStatus: BookingDisplay['status'] = 'confirmed';
            if (dbStatus === 'in_progress') {
              displayStatus = 'in_progress';
            } else if (dbStatus === 'completed') {
              displayStatus = 'completed';
            } else if (dbStatus === 'cancelled') {
              displayStatus = 'cancelled' as any; // Will be removed immediately
            } else {
              displayStatus = 'confirmed';
            }
            
            // Update booking instantly - REMOVE if cancelled, UPDATE otherwise
            // Optimize: Only update if status actually changed
            setBookings(prevBookings => {
              const bookingIndex = prevBookings.findIndex(b => b.requestId === bookingId);
              
              if (bookingIndex !== -1) {
                const booking = prevBookings[bookingIndex];
                
                // If cancelled, remove it immediately from the list
                if (dbStatus === 'cancelled') {
                  // Optimize: Only update if booking exists (avoid unnecessary re-render)
                  const updated = new Array<BookingDisplay>(prevBookings.length - 1);
                  let writeIndex = 0;
                  for (let i = 0; i < prevBookings.length; i++) {
                    if (prevBookings[i].requestId !== bookingId) {
                      updated[writeIndex++] = prevBookings[i];
                    }
                  }
                  
                  // Trigger background reload to ensure consistency
                  setTimeout(() => {
                    loadBookings(true).catch((error) => {
                      if (__DEV__) {
                        console.error('[Bookings] Error in background reload:', error);
                      }
                    });
                  }, 500);
                  
                  return updated;
                } else {
                  const merged = mergeRentalTimerFromRow(
                    { ...booking, status: displayStatus },
                    bookingData
                  );
                  if (bookingTimerVisualEqual(booking, merged)) {
                    return prevBookings;
                  }
                  const updated = [...prevBookings];
                  updated[bookingIndex] = merged;
                  queueMicrotask(() => {
                    setSelectedBooking((sel) => {
                      if (!sel || sel.requestId !== bookingId) return sel;
                      const m = mergeRentalTimerFromRow({ ...sel, status: displayStatus }, bookingData);
                      return bookingTimerVisualEqual(sel, m) ? sel : m;
                    });
                  });
                  return updated;
                }
              } else {
                // Booking not found in current list - this could be a new booking or one that was filtered out
                queueMicrotask(() => {
                  loadBookings(true).catch((error) => {
                    if (__DEV__) {
                      console.error('[Bookings] Error reloading:', error);
                    }
                  });
                });
                return prevBookings;
              }
            });
            return; // Exit early, already handled
          }
          
          if (table === 'booking_requests' && bookingData) {
            const legacyStatus = String(bookingData.status ?? '');
            if (legacyStatus === 'COMPLETED') {
              void endStoredBookingLiveActivity(bookingId).then(() => {
                if (selectedBookingRef.current?.requestId === bookingId) {
                  setRenterLiveActivityActive(false);
                }
              });
            }
            if (legacyStatus === 'CANCELLED' || legacyStatus === 'REJECTED') {
              void endStoredBookingLiveActivity(bookingId).then(() => {
                if (selectedBookingRef.current?.requestId === bookingId) {
                  setRenterLiveActivityActive(false);
                }
              });
              setBookings((prevBookings) => {
                const bookingIndex = prevBookings.findIndex((b) => b.requestId === bookingId);
                if (bookingIndex === -1) {
                  queueMicrotask(() => {
                    loadBookings(true).catch((error) => {
                      if (__DEV__) {
                        console.error('[Bookings] Error reloading:', error);
                      }
                    });
                  });
                  return prevBookings;
                }
                const updated = prevBookings.filter((b) => b.requestId !== bookingId);
                setTimeout(() => {
                  loadBookings(true).catch((error) => {
                    if (__DEV__) {
                      console.error('[Bookings] Error in background reload:', error);
                    }
                  });
                }, 400);
                return updated;
              });
              return;
            }

            setBookings((prevBookings) => {
              const bookingIndex = prevBookings.findIndex((b) => b.requestId === bookingId);
              if (bookingIndex === -1) {
                queueMicrotask(() => {
                  loadBookings(true).catch((error) => {
                    if (__DEV__) {
                      console.error('[Bookings] Error reloading:', error);
                    }
                  });
                });
                return prevBookings;
              }
              const booking = prevBookings[bookingIndex];
              let isInProgress = false;
              if (bookingData.booking_started_at) {
                if (bookingData.end_time) {
                  const endTime = new Date(bookingData.end_time);
                  if (endTime > new Date()) {
                    isInProgress = true;
                  }
                } else {
                  isInProgress = true;
                }
              }
              const newStatus: BookingDisplay['status'] = isInProgress ? 'in_progress' : booking.status;
              const merged = mergeRentalTimerFromRow({ ...booking, status: newStatus }, bookingData);
              if (bookingTimerVisualEqual(booking, merged) && booking.status === merged.status) {
                return prevBookings;
              }
              const updated = [...prevBookings];
              updated[bookingIndex] = merged;
              queueMicrotask(() => {
                setSelectedBooking((sel) => {
                  if (!sel || sel.requestId !== bookingId) return sel;
                  const m = mergeRentalTimerFromRow({ ...sel, status: newStatus }, bookingData);
                  return bookingTimerVisualEqual(sel, m) && sel.status === m.status ? sel : m;
                });
              });
              return updated;
            });
            return;
          }

          loadBookings(true).catch((error) => {
            if (__DEV__) {
              console.error('[Bookings] Error reloading after status change:', error);
            }
          });
        });
      } catch (error) {
        if (__DEV__) {
          console.error('[Bookings] Error setting up status subscription:', error);
        }
      }
    };

    setupSubscription();

    // Cleanup on unmount
    return () => {
      if (unsubscribe) {
        unsubscribe();
      }
    };
  }, []); // Only run once on mount

  const handleDeleteBooking = useCallback((requestId: string) => {
    alert(
      'Delete Booking',
      'Are you sure you want to delete this completed booking? This action cannot be undone.',
      [
        {
          text: 'Cancel',
          style: 'cancel',
        },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              setDeletingId(requestId);
              const del = await removeCompletedBookingFromRenterTab(requestId);
              if (!del.success) {
                alert('Error', del.error || 'Failed to delete booking.');
                return;
              }
              setBookings((prev) => prev.filter((b) => b.requestId !== requestId));
              if (selectedBooking?.requestId === requestId) {
                setShowBottomSheet(false);
              }
              setSelectedBooking((sel) => (sel?.requestId === requestId ? null : sel));
              triggerNotification('success');
              // Sync caches in the background — no loading spinner, no list flash (merge path now drops stale ids).
              InteractionManager.runAfterInteractions(() => {
                loadBookingsRef.current?.(true, { silent: true }).catch(() => {});
              });
            } catch (error: any) {
              if (__DEV__) {
                console.error('Error deleting booking:', error);
              }
              alert('Error', error.message || 'Failed to delete booking');
            } finally {
              setDeletingId(null);
            }
          },
        },
      ]
    );
  }, [selectedBooking]);

  const handleOpenBookingDetails = useCallback(async (booking: BookingDisplay) => {
    triggerLightPress();
    
    // Set pickup location immediately if available (instant display)
    if (booking.pickupLatitude && booking.pickupLongitude) {
      setPickupLocation({
        latitude: booking.pickupLatitude,
        longitude: booking.pickupLongitude,
      });
    } else {
      setPickupLocation(null);
    }
    
    // Show bottom sheet instantly - use booking data directly (already loaded)
    // No need to pre-populate listingDetails - booking object has everything we need
    setSelectedBooking(booking);
    setShowBottomSheet(true);
    setPhotoIndex(0);
    setLoadingListing(false);
    setLiveTimerHydrateGaveUp(false);

    // Renter timer: list/cache may omit timer columns; instant rows can be in_progress before
    // booking_started_at is written. Poll briefly so the live timer appears right after the host starts.
    if (booking.status === 'in_progress') {
      const bookingId = booking.requestId;
      let attempts = 0;
      const maxAttempts = 10;
      const tryHydrateTimer = async () => {
        const row = await fetchBookingTimerSyncRow(bookingId);
        if (row?.booking_started_at) {
          setBookings((prev) =>
            prev.map((b) => (b.requestId === bookingId ? mergeRentalTimerFromRow(b, row) : b))
          );
          setSelectedBooking((prev) =>
            prev && prev.requestId === bookingId ? mergeRentalTimerFromRow(prev, row) : prev
          );
          return true;
        }
        return false;
      };
      const poll = async () => {
        const ok = await tryHydrateTimer();
        if (ok) return;
        attempts += 1;
        if (attempts < maxAttempts) {
          setTimeout(poll, 1200);
        } else {
          setLiveTimerHydrateGaveUp(true);
        }
      };
      void poll();
    }
    
    // Pre-populate listingDetails from booking data for consistency
    // This ensures listingDetails matches booking data immediately
    if (booking.listingId) {
      setListingDetails({
        id: booking.listingId,
        name: booking.jetSkiName,
        photos: booking.listingPhotos || [],
        description: booking.listingDescription || '',
        tier: booking.listingTier || null,
      });
    } else {
      setListingDetails(null);
    }
    
    // Optionally refresh listing details in background (non-blocking) for any updates
    if (booking.listingId) {
      getListingByIdPublic(booking.listingId)
        .then((listing) => {
          // Only update if we got new data and sheet is still open for this booking
          setListingDetails((prev: any) => {
            if (prev && prev.id === booking.listingId) {
              return listing;
            }
            return prev;
          });
        })
        .catch((error) => {
          console.error('[Bookings] Error loading listing details:', error);
        });
    }
    
    // Fetch latest address in background (non-blocking)
    // Only fetch if address is missing or placeholder
    const needsAddressFetch = !booking.address || 
                              booking.address === 'Address TBD' || 
                              booking.address.trim().length === 0 ||
                              booking.address.toLowerCase() === 'address tbd';
    
    if (needsAddressFetch) {
      // Fetch address in background without blocking UI
      (async () => {
        try {
          let finalAddress = booking.address;
          
          // Check bookings table first (for instant bookings)
          const { data: bookingData } = await supabase
            .from('bookings')
            .select('pickup_address, pickup_latitude, pickup_longitude')
            .eq('id', booking.requestId)
            .single();
          
          if (bookingData?.pickup_address && bookingData.pickup_address.trim().length > 0) {
            finalAddress = bookingData.pickup_address.trim();
          } else {
            // Check booking_requests table (for legacy bookings)
            const { data: requestData } = await supabase
              .from('booking_requests')
              .select('address, pickup_latitude, pickup_longitude')
              .eq('id', booking.requestId)
              .single();
            
            if (requestData?.address && requestData.address.trim().length > 0 && requestData.address !== 'Address TBD') {
              finalAddress = requestData.address.trim();
            }
          }
          
          // If we have coordinates but no address, try to get from owner_pickup_locations
          if ((!finalAddress || finalAddress === 'Address TBD' || finalAddress.trim().length === 0) && 
              booking.ownerId && 
              booking.pickupLatitude && 
              booking.pickupLongitude) {
            try {
              const { data: pickupLocations } = await supabase
                .from('owner_pickup_locations')
                .select('address, name, lat, lng')
                .eq('owner_id', booking.ownerId)
                .eq('is_active', true);
              
              if (pickupLocations && pickupLocations.length > 0) {
                const matchingLocation = pickupLocations.find((loc) => {
                  if (!loc.lat || !loc.lng || !booking.pickupLatitude || !booking.pickupLongitude) return false;
                  const latDiff = Math.abs(Number(loc.lat) - booking.pickupLatitude);
                  const lngDiff = Math.abs(Number(loc.lng) - booking.pickupLongitude);
                  return latDiff < 0.0001 && lngDiff < 0.0001;
                });
                
                if (matchingLocation) {
                  finalAddress = (matchingLocation.address || matchingLocation.name || '').trim();
                }
              }
            } catch (error) {
              // Ignore errors
            }
          }
          
          // Update booking with final address if we have a valid one
          if (finalAddress && finalAddress !== 'Address TBD' && finalAddress.trim().length > 0) {
            setSelectedBooking((prev) => {
              if (prev && prev.requestId === booking.requestId) {
                return {
                  ...prev,
                  address: finalAddress.trim(),
                };
              }
              return prev;
            });
          }
        } catch (error) {
          // Ignore errors - use cached data
        }
      })();
    }
  }, []);

  // Store handleOpenBookingDetails in ref so it's accessible in useFocusEffect
  useEffect(() => {
    handleOpenBookingDetailsRef.current = handleOpenBookingDetails;
  }, [handleOpenBookingDetails]);

  const handleCloseBottomSheet = useCallback(() => {
    translateY.value = withTiming(SHEET_HEIGHT, {
      duration: ANIMATION_DURATION_CLOSE,
      easing: Easing.in(Easing.ease),
    });
    opacity.value = withTiming(0, { 
      duration: ANIMATION_DURATION_CLOSE,
      easing: Easing.in(Easing.ease),
    });
    scale.value = withTiming(0.95, { 
      duration: ANIMATION_DURATION_CLOSE,
      easing: Easing.in(Easing.ease),
    });
    setTimeout(() => {
      setShowBottomSheet(false);
      setSelectedBooking(null);
      setListingDetails(null);
      setPickupLocation(null);
      setLiveTimerHydrateGaveUp(false);
    }, ANIMATION_DURATION_CLOSE);
  }, [translateY, opacity, scale, SHEET_HEIGHT, ANIMATION_DURATION_CLOSE]);

  const handleToggleRenterLiveActivity = useCallback(async () => {
    const b = selectedBookingRef.current;
    if (!b || b.status !== 'in_progress' || !b.bookingStartedAt) {
      alert('Error', 'Ride timer must be running to show on the Lock Screen.');
      return;
    }
    const bookingId = b.requestId;
    const liveKey = `live_activity_active_${bookingId}`;
    try {
      const active = (await AsyncStorage.getItem(liveKey)) === 'true';
      if (active) {
        await liveActivityService.endLiveActivity(bookingId);
        await AsyncStorage.removeItem(liveKey);
        setRenterLiveActivityActive(false);
        alert('Success', 'Removed from Lock Screen');
      } else {
        const times = computeBookingLiveActivityTimes({
          bookingStartedAt: b.bookingStartedAt,
          bookingHours: b.bookingHours ?? 1,
          timerDurationMs: b.timerDurationMs,
          timerTotalPausedMs: b.timerTotalPausedMs ?? 0,
          timerPausedAt: b.timerPausedAt,
        });
        if (!times) {
          alert('Error', 'Booking times are not available.');
          return;
        }
        await liveActivityService.startLiveActivity({
          bookingId,
          startTime: times.startTimeMs,
          endTime: times.endTimeMs,
          jetSkiName: b.jetSkiName,
        });
        await AsyncStorage.setItem(liveKey, 'true');
        setRenterLiveActivityActive(true);
        alert('Success', 'Now showing on Lock Screen!');
      }
    } catch (e) {
      if (__DEV__) {
        console.error('[Bookings] Live Activity toggle', e);
      }
      alert(
        'Error',
        "Failed to update Lock Screen. On iOS, use a dev build with Live Activities configured (iOS 16.1+), not Expo Go."
      );
    }
  }, []);

  const openAddressInMaps = useCallback(() => {
    if (!selectedBooking || !selectedBooking.address || selectedBooking.address === 'Address TBD') {
      alert('Address Not Available', 'The pickup address is not available for this booking.');
      return;
    }
    triggerLightPress();
    openAppleMapsUtil(selectedBooking.address);
  }, [selectedBooking]);

  const openAppleMaps = useCallback(() => {
    if (!pickupLocation) {
      alert('Location Not Available', 'The pickup location coordinates are not available.');
      return;
    }
    const { latitude: lat, longitude: lng } = pickupLocation;
    openAppleMapsUtil(lat, lng);
    handleCloseBottomSheet();
  }, [pickupLocation, handleCloseBottomSheet]);

  const openGoogleMaps = useCallback(() => {
    if (!pickupLocation) {
      alert('Location Not Available', 'The pickup location coordinates are not available.');
      return;
    }
    const { latitude: lat, longitude: lng } = pickupLocation;
    openGoogleMapsUtil(lat, lng);
    handleCloseBottomSheet();
  }, [pickupLocation, handleCloseBottomSheet]);

  useEffect(() => {
    if (showBottomSheet && selectedBooking) {
      if (!sheetOpenAnimationCommittedRef.current) {
        sheetOpenAnimationCommittedRef.current = true;
        translateY.value = withTiming(0, {
          duration: ANIMATION_DURATION_OPEN,
          easing: Easing.out(Easing.cubic),
        });
        opacity.value = withTiming(1, {
          duration: ANIMATION_DURATION_OPEN,
          easing: Easing.out(Easing.cubic),
        });
        scale.value = withTiming(1, {
          duration: ANIMATION_DURATION_OPEN,
          easing: Easing.out(Easing.cubic),
        });
      }
    }
    if (!showBottomSheet) {
      sheetOpenAnimationCommittedRef.current = false;
    }
  }, [showBottomSheet, selectedBooking, translateY, opacity, scale, ANIMATION_DURATION_OPEN]);

  // Poll timer row while the details sheet is open on an active ride so pause/unpause matches the host
  // (realtime payloads sometimes omit null fields, which would otherwise leave stale pause state).
  useEffect(() => {
    if (!showBottomSheet || !selectedBooking || selectedBooking.status !== 'in_progress') return;
    const bookingId = selectedBooking.requestId;
    const syncOnce = async () => {
      try {
        const row = await fetchBookingTimerSyncRow(bookingId);
        if (!row) return;
        setBookings((prev) =>
          prev.map((b) => {
            if (b.requestId !== bookingId) return b;
            const m = mergeRentalTimerFromRow(b, row);
            return bookingTimerVisualEqual(b, m) ? b : m;
          })
        );
        setSelectedBooking((prev) => {
          if (!prev || prev.requestId !== bookingId) return prev;
          const m = mergeRentalTimerFromRow(prev, row);
          return bookingTimerVisualEqual(prev, m) ? prev : m;
        });

        const sel = selectedBookingRef.current;
        if (sel && sel.requestId === bookingId) {
          const merged = mergeRentalTimerFromRow(sel, row);
          const liveKey = `live_activity_active_${bookingId}`;
          const liveOn = await AsyncStorage.getItem(liveKey);
          if (liveOn === 'true') {
            const times = computeBookingLiveActivityTimes({
              bookingStartedAt: merged.bookingStartedAt,
              bookingHours: merged.bookingHours ?? 1,
              timerDurationMs: merged.timerDurationMs,
              timerTotalPausedMs: merged.timerTotalPausedMs ?? 0,
              timerPausedAt: merged.timerPausedAt,
            });
            if (times) {
              await liveActivityService.updateLiveActivity({
                bookingId,
                startTime: times.startTimeMs,
                endTime: times.endTimeMs,
                jetSkiName: merged.jetSkiName,
              });
            }
          }
        }
      } catch {
        // non-fatal
      }
    };
    void syncOnce();
    const iv = setInterval(() => {
      void syncOnce();
    }, 1000);
    return () => clearInterval(iv);
  }, [showBottomSheet, selectedBooking?.requestId, selectedBooking?.status]);

  const panGesture = Gesture.Pan()
    .onUpdate((event) => {
      if (event.translationY > 0) {
        translateY.value = event.translationY;
      }
    })
    .onEnd((event) => {
      if (event.translationY > SWIPE_THRESHOLD || event.velocityY > 500) {
        // Trigger haptic feedback when closing
        runOnJS(triggerLightPress)();
        translateY.value = withTiming(SHEET_HEIGHT, {
          duration: ANIMATION_DURATION_CLOSE,
          easing: Easing.in(Easing.ease),
        }, () => {
          runOnJS(handleCloseBottomSheet)();
        });
        opacity.value = withTiming(0, { 
          duration: ANIMATION_DURATION_CLOSE,
          easing: Easing.in(Easing.ease),
        });
      } else {
        translateY.value = withSpring(0, {
          damping: 25,
          stiffness: 200,
          mass: 1.2,
        });
      }
    });

  const sheetAnimatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: translateY.value },
      { scale: scale.value },
    ],
  }));

  const overlayAnimatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
  }));

  const handleCancelBooking = useCallback(async (requestId: string) => {
    try {
      setCancellingId(requestId);
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        alert('Error', 'You must be logged in to cancel a booking');
        setCancellingId(null);
        return;
      }

      // Check if booking is from bookings table (instant book) or booking_requests (legacy)
      const { data: instantBooking } = await supabase
        .from('bookings')
        .select('id, renter_id')
        .eq('id', requestId)
        .eq('renter_id', user.id)
        .single();

      if (instantBooking) {
        // Refund to card first (ride + deposit hold); only then mark cancelled so we never cancel without paying back.
        const { refundInstantBookingPayment } = await import('../../services/paymentService');
        const refundResult = await refundInstantBookingPayment(requestId);
        if (!refundResult.success) {
          alert(
            'Refund failed',
            refundResult.error ||
              'Your payment could not be returned. The booking was not cancelled. Please try again or contact support.'
          );
          return;
        }

        const { error } = await supabase
          .from('bookings')
          .update({
            status: 'cancelled',
            owner_payout_amount: 0,
            platform_fee_amount: 0,
            payment_transferred_at: null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', requestId)
          .eq('renter_id', user.id);

        if (error) {
          alert(
            'Partial error',
            'Your refund was processed, but we could not update the booking status. Please pull to refresh or contact support.'
          );
          return;
        }

        renterBookingsListHydratedFromNetworkRef.current = false;
        try {
          const refreshKey = await getUserStorageKey('force_refresh_bookings');
          await AsyncStorage.setItem(refreshKey, 'true');
        } catch {
          // non-blocking
        }
        await loadBookings();
        await invalidateAvailabilityAfterBookingChange();
        alert(
          'Success',
          `Booking cancelled and your payment was returned to your card.${REFUND_SETTLEMENT_NOTE}`
        );
      } else {
        // Cancel booking from booking_requests table (legacy)
        const result = await cancelBookingRequest(requestId, 'renter', user.id);

        if (result.success) {
          renterBookingsListHydratedFromNetworkRef.current = false;
          try {
            const refreshKey = await getUserStorageKey('force_refresh_bookings');
            await AsyncStorage.setItem(refreshKey, 'true');
          } catch {
            // non-blocking
          }
          await loadBookings();
          await invalidateAvailabilityAfterBookingChange();
          alert(
            'Success',
            `Booking cancelled and any payment on file was returned to your card.${REFUND_SETTLEMENT_NOTE}`
          );
        } else {
          alert('Error', result.error || 'Failed to cancel booking');
        }
      }
    } catch (error: any) {
      if (__DEV__) {
        console.error('Error cancelling booking:', error);
      }
      alert('Error', error.message || 'Failed to cancel booking');
    } finally {
      setCancellingId(null);
    }
  }, [loadBookings]);

  return (
    <LinearGradient
      colors={Theme.gradients.miamiOcean as [string, string, string]}
      style={styles.container}
    >
      <SafeAreaView style={[styles.safeArea, { paddingTop: insets.top }]}>
        <Animated.View style={[styles.tabShell, tabShellAnimatedStyle]} collapsable={false}>
        <WaveAnimation />

        <View style={styles.header}>
          <Text style={styles.title}>Bookings</Text>
        </View>

        <ScrollView
          ref={scrollViewRef}
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          onScroll={(event) => {
            registerScrollPosition('bookings', event.nativeEvent.contentOffset.y);
          }}
          scrollEventThrottle={32}
          directionalLockEnabled
          nestedScrollEnabled
        >
          {isLoading ? (
            <EmptyBookingsSkeleton />
          ) : bookings.length === 0 ? (
            <Animated.View style={contentAnimatedStyle}>
              <View style={styles.emptyContainer}>
                <Ionicons name="calendar-outline" size={s(64)} color="rgba(255, 255, 255, 0.5)" />
                <Text style={styles.emptyText}>No bookings yet</Text>
                <Text style={styles.emptySubtext}>Your upcoming rides will appear here</Text>
              </View>
            </Animated.View>
          ) : isRefreshingBookingsList &&
            bookings.some((b) => b.jetSkiName === 'Jet Ski' || b.ownerName === 'Owner') ? (
            <View style={styles.bookingsContainer}>
              <BookingsListSkeleton count={Math.min(bookings.length, 3)} />
            </View>
          ) : (
            <Animated.View style={[contentAnimatedStyle, styles.bookingsContainer]}>
              {bookings.map((booking) => (
                <TouchableOpacity 
                  key={booking.requestId} 
                  style={[
                    styles.bookingCard,
                    booking.status === 'in_progress' && styles.bookingCardInProgress,
                    booking.status === 'completed' && styles.bookingCardCompleted
                  ]}
                  onPress={() => handleOpenBookingDetails(booking)}
                  activeOpacity={0.9}
                >
                  <View style={styles.bookingHeader}>
                    <View style={styles.headerContent}>
                      <Text style={styles.jetSkiName} numberOfLines={1} ellipsizeMode="tail">{booking.jetSkiName}</Text>
                    </View>
                    <View style={styles.statusBadgeContainer}>
                      <View style={[
                        styles.statusBadge,
                        booking.status === 'in_progress' && styles.statusBadgeInProgress,
                        booking.status === 'completed' && styles.statusBadgeCompleted
                      ]}>
                        <Text style={[
                          styles.statusText,
                          booking.status === 'in_progress' && styles.statusTextInProgress,
                          booking.status === 'completed' && styles.statusTextCompleted
                        ]}>
                          {booking.status === 'in_progress' ? 'In Progress' : 
                           booking.status === 'completed' ? 'Completed' : 'Confirmed'}
                        </Text>
                      </View>
                      {booking.listingTier && (
                        <View style={[
                          styles.tierBadge,
                          booking.listingTier === 'grande' && styles.tierBadgeGrande,
                          booking.listingTier === 'lux' && styles.tierBadgeLux,
                          booking.listingTier === 'standard' && styles.tierBadgeStandard,
                        ]}>
                          <Text style={styles.tierBadgeText}>
                            {booking.listingTier === 'grande' ? 'Grande' : 
                             booking.listingTier === 'lux' ? 'Lux' : 'Sta'}
                          </Text>
                        </View>
                      )}
                    </View>
                  </View>

                  <View style={styles.bookingDetails}>
                    <View style={styles.detailRow}>
                      <View style={styles.iconGlowContainer}>
                        <Ionicons name="time-outline" size={s(18)} color="#FFFFFF" />
                      </View>
                      <Text style={styles.detailText}>{booking.timeSlot}</Text>
                    </View>
                    {booking.ownerPhoneNumber && (
                      <View style={styles.detailRow}>
                        <View style={styles.iconGlowContainer}>
                          <Ionicons name="call-outline" size={s(18)} color="#FFFFFF" />
                        </View>
                        <Text style={styles.detailText}>{formatPhoneNumber(booking.ownerPhoneNumber)}</Text>
                      </View>
                    )}
                    {booking.address && booking.address !== 'Address TBD' && (
                      <View style={styles.detailRow}>
                        <View style={styles.iconGlowContainer}>
                          <Ionicons name="location-outline" size={s(18)} color="#FFFFFF" />
                        </View>
                        <Text style={styles.detailText} numberOfLines={2}>{booking.address}</Text>
                      </View>
                    )}
                  </View>

                  <View style={styles.actionButtons}>
                    <HapticTouchableOpacity
                      style={styles.whatsappButton}
                      onPress={async () => {
                        if (!booking.ownerPhoneNumber) {
                          alert(
                            'Phone Number Not Available',
                            'The owner has not provided a phone number. Please contact support for assistance.',
                            [{ text: 'OK' }]
                          );
                          return;
                        }

                        try {
                          const cleanPhone = booking.ownerPhoneNumber.replace(/\D/g, '');
                          
                          // If phone doesn't start with country code, assume US (+1)
                          const phoneWithCountryCode = cleanPhone.startsWith('1') && cleanPhone.length === 11
                            ? cleanPhone
                            : cleanPhone.length === 10
                            ? `1${cleanPhone}` // Add US country code
                            : cleanPhone;

                          const message = formatWhatsAppMessage(booking.ownerName || 'Owner', booking.startTime, booking.endTime, 'renter_to_owner');
                          openWhatsApp(phoneWithCountryCode, message);
                        } catch (error) {
                          console.error('[Bookings] Error opening WhatsApp:', error);
                          alert('Error', 'Failed to open WhatsApp. Please try again.');
                        }
                      }}
                      activeOpacity={0.8}
                    >
                      <Ionicons name="logo-whatsapp" size={s(18)} color="#25D366" />
                      <Text style={styles.whatsappButtonText}>Message</Text>
                    </HapticTouchableOpacity>

                    {booking.status === 'completed' ? (
                      <HapticTouchableOpacity
                        style={[
                          styles.deleteButton,
                          deletingId === booking.requestId && styles.deleteButtonDisabled
                        ]}
                        onPress={() => {
                          if (deletingId === booking.requestId || !booking.requestId) {
                            return;
                          }
                          handleDeleteBooking(booking.requestId);
                        }}
                        activeOpacity={0.8}
                        disabled={deletingId === booking.requestId}
                      >
                        {deletingId === booking.requestId ? (
                          <View style={styles.deleteButtonSpinnerWrap}>
                            <AnimatedLoadingSpinner size={s(20)} color="#FF3B30" />
                          </View>
                        ) : (
                          <>
                            <Ionicons name="trash-outline" size={s(18)} color="#FF3B30" />
                            <Text style={styles.deleteButtonText}>Delete</Text>
                          </>
                        )}
                      </HapticTouchableOpacity>
                    ) : booking.status !== 'in_progress' ? (
                      <HapticTouchableOpacity
                        style={[
                          styles.cancelButton,
                          (cancellingId === booking.requestId || booking.status === 'cancelled') && styles.cancelButtonDisabled
                        ]}
                        onPress={() => {
                          // Don't allow canceling if already cancelled or currently cancelling
                          if (booking.status === 'cancelled' || cancellingId === booking.requestId) {
                            return;
                          }
                          
                          alert(
                            'Cancel Booking',
                            'Are you sure you want to cancel this booking? This action cannot be undone.',
                            [
                              { text: 'No', style: 'cancel' },
                              {
                                text: 'Yes, Cancel',
                                style: 'destructive',
                                onPress: async () => {
                                  if (booking.requestId) {
                                    await handleCancelBooking(booking.requestId);
                                  } else {
                                    alert('Error', 'Invalid booking ID. Please try again.');
                                  }
                                },
                              },
                            ]
                          );
                        }}
                        activeOpacity={0.8}
                        disabled={cancellingId === booking.requestId || booking.status === 'cancelled'}
                      >
                        {cancellingId === booking.requestId ? (
                          <ActivityIndicator size="small" color="#FF6B6B" />
                        ) : (
                          <>
                            <Ionicons name="close-circle-outline" size={s(18)} color="#FF6B6B" />
                            <Text style={styles.cancelButtonText}>Cancel</Text>
                          </>
                        )}
                      </HapticTouchableOpacity>
                    ) : null}
                  </View>
                </TouchableOpacity>
              ))}
            </Animated.View>
          )}
        </ScrollView>
        </Animated.View>
      </SafeAreaView>

      {/* Booking Details Bottom Sheet */}
      <Modal
        visible={showBottomSheet}
        transparent={true}
        animationType="none"
        onRequestClose={handleCloseBottomSheet}
        statusBarTranslucent={true}
      >
        <GestureDetector gesture={panGesture}>
          <View style={styles.modalContainer}>
            <Animated.View style={[styles.overlay, overlayAnimatedStyle]}>
              <TouchableOpacity
                style={StyleSheet.absoluteFill}
                activeOpacity={1}
                onPress={handleCloseBottomSheet}
              />
            </Animated.View>
            <Animated.View
              style={[
                styles.sheetContainer,
                { height: SHEET_HEIGHT + insets.bottom },
                sheetAnimatedStyle,
              ]}
            >
              <LinearGradient
                colors={Theme.gradients.miamiOcean as [string, string, string]}
                style={[styles.sheet, { paddingBottom: insets.bottom }]}
              >
                {/* Hero Image Carousel - Fixed at very top */}
                <View style={styles.heroImageContainer}>
                  {selectedBooking && (() => {
                    // Use selectedBooking photos directly - they're already loaded and ready
                    // The booking object has photos from the batch fetch, so use them immediately
                    const photos = selectedBooking.listingPhotos || [];
                    if (photos.length > 0) {
                      return (
                        <>
                          <ScrollView
                            horizontal
                            pagingEnabled
                            showsHorizontalScrollIndicator={false}
                            style={styles.photoScroll}
                            onMomentumScrollEnd={(e) => {
                              const index = Math.round(e.nativeEvent.contentOffset.x / SCREEN_WIDTH);
                              setPhotoIndex(index);
                            }}
                            decelerationRate="fast"
                          >
                            {photos.map((photo: string, index: number) => (
                              <View key={index} style={styles.photoContainer}>
                                <Image
                                  source={{ uri: photo }}
                                  style={styles.heroImage}
                                  contentFit="cover"
                                />
                              </View>
                            ))}
                          </ScrollView>
                          
                          {/* Photo Indicators */}
                          {photos.length > 1 && (
                            <View style={styles.photoIndicator}>
                              {photos.map((_: string, index: number) => (
                                <View
                                  key={index}
                                  style={[
                                    styles.photoDot,
                                    index === photoIndex && styles.photoDotActive,
                                  ]}
                                />
                              ))}
                            </View>
                          )}
                        </>
                      );
                    }
                    return (
                      <View style={styles.heroImagePlaceholder}>
                        <Ionicons name="boat-outline" size={s(80)} color="rgba(255, 255, 255, 0.4)" />
                      </View>
                    );
                  })()}
                </View>

                {/* Handle Bar - Overlay on top of photos */}
                <View style={styles.handleContainer}>
                  <View style={styles.handleBar} />
                </View>

                {/* Content Container with ScrollView and Button */}
                <View style={styles.sheetContentWrapper}>
                  {/* Scrollable Content */}
                  <ScrollView
                    style={styles.sheetScrollView}
                    contentContainerStyle={styles.sheetScrollContent}
                    showsVerticalScrollIndicator={false}
                  >
                    {selectedBooking && (
                      <View style={styles.sheetContent}>
                        {/* Title Section */}
                        <View style={styles.titleSection}>
                          <Text style={styles.sheetTitle}>{selectedBooking.jetSkiName}</Text>
                          <View style={styles.statusBadgeContainerSheet}>
                            <View style={[
                              styles.statusBadgeSheet,
                              selectedBooking?.status === 'in_progress' && styles.statusBadgeSheetInProgress,
                              selectedBooking?.status === 'completed' && styles.statusBadgeSheetCompleted
                            ]}>
                              <Text style={[
                                styles.statusTextSheet,
                                selectedBooking?.status === 'in_progress' && styles.statusTextSheetInProgress,
                                selectedBooking?.status === 'completed' && styles.statusTextSheetCompleted
                              ]}>
                                {selectedBooking?.status === 'in_progress' ? 'In Progress' : 
                                 selectedBooking?.status === 'completed' ? 'Completed' : 'Confirmed'}
                              </Text>
                            </View>
                            {selectedBooking?.listingTier && (
                              <View style={[
                                styles.tierBadge,
                                selectedBooking.listingTier === 'grande' && styles.tierBadgeGrande,
                                selectedBooking.listingTier === 'lux' && styles.tierBadgeLux,
                                selectedBooking.listingTier === 'standard' && styles.tierBadgeStandard,
                              ]}>
                                <Text style={styles.tierBadgeText}>
                                  {selectedBooking.listingTier === 'grande' ? 'Grande' : 
                                   selectedBooking.listingTier === 'lux' ? 'Lux' : 'Sta'}
                                </Text>
                              </View>
                            )}
                          </View>
                        </View>

                        {selectedBooking.status === 'in_progress' && (
                          selectedBooking.bookingStartedAt ? (
                            <>
                              <BookingLiveTimerCard booking={selectedBooking} />
                              {renterLiveActivitySupported ? (
                                <TouchableOpacity
                                  style={[
                                    styles.renterLockScreenButton,
                                    renterLiveActivityActive && styles.renterLockScreenButtonActive,
                                  ]}
                                  onPress={() => void handleToggleRenterLiveActivity()}
                                  activeOpacity={0.8}
                                >
                                  <Ionicons
                                    name={renterLiveActivityActive ? 'phone-portrait' : 'phone-portrait-outline'}
                                    size={s(20)}
                                    color={renterLiveActivityActive ? '#FFFFFF' : Theme.colors.neonBlue}
                                  />
                                  <Text
                                    style={[
                                      styles.renterLockScreenButtonText,
                                      renterLiveActivityActive && styles.renterLockScreenButtonTextActive,
                                    ]}
                                  >
                                    {renterLiveActivityActive ? 'Hide from Lock Screen' : 'Show on Lock Screen'}
                                  </Text>
                                </TouchableOpacity>
                              ) : null}
                            </>
                          ) : liveTimerHydrateGaveUp ? (
                            <View style={styles.liveTimerCard}>
                              <Ionicons name="time-outline" size={s(28)} color="rgba(255,255,255,0.5)" style={{ alignSelf: 'center' }} />
                              <Text style={[styles.liveTimerHint, { marginTop: s(12), textAlign: 'center' }]}>
                                Live timer could not load yet. Close this sheet and open the booking again, or ask your host to use the latest app and start the ride from Upcoming Rides so the start time syncs.
                              </Text>
                            </View>
                          ) : (
                            <View style={styles.liveTimerCard}>
                              <ActivityIndicator color="#00D4FF" />
                              <Text style={[styles.liveTimerHint, { marginTop: s(12), textAlign: 'center' }]}>
                                Syncing ride timer…
                              </Text>
                            </View>
                          )
                        )}

                        {/* Description */}
                        {selectedBooking?.listingDescription && (
                          <View style={styles.descriptionSection}>
                            <Text style={styles.descriptionText}>
                              {/* Use selectedBooking description directly - already loaded from batch fetch */}
                              {selectedBooking.listingDescription}
                            </Text>
                          </View>
                        )}

                        {/* Time & Date */}
                        <View style={styles.timeCard}>
                          <View style={styles.timeCardContent}>
                            <Ionicons name="time" size={s(20)} color={Theme.colors.neonBlue} />
                            <View style={styles.timeCardTextContainer}>
                              {selectedBooking.startTime && selectedBooking.endTime && (() => {
                                const start = new Date(selectedBooking.startTime);
                                const end = new Date(selectedBooking.endTime);
                                const durationMs = end.getTime() - start.getTime();
                                const durationHours = Math.round(durationMs / (1000 * 60 * 60) * 10) / 10;
                                const hours = Math.floor(durationHours);
                                const minutes = Math.round((durationHours - hours) * 60);
                                const durationText = hours > 0 
                                  ? `${hours} ${hours === 1 ? 'hour' : 'hours'}${minutes > 0 ? ` ${minutes} min` : ''}`
                                  : `${minutes} min`;
                                
                                return (
                                  <Text style={styles.timeDurationLabel}>{durationText}</Text>
                                );
                              })()}
                              <Text style={styles.timeCardValue}>{selectedBooking.timeSlot}</Text>
                            </View>
                          </View>
                        </View>

                        {/* WhatsApp Message Button */}
                        {selectedBooking.ownerPhoneNumber && (
                          <HapticTouchableOpacity 
                            style={styles.whatsappButtonContainer}
                            activeOpacity={0.85}
                            onPress={async () => {
                              if (!selectedBooking.ownerPhoneNumber) {
                                alert(
                                  'Phone Number Not Available',
                                  'The owner has not provided a phone number. Please contact support for assistance.',
                                  [{ text: 'OK' }]
                                );
                                return;
                              }

                              try {
                                const cleanPhone = selectedBooking.ownerPhoneNumber.replace(/\D/g, '');
                                const phoneWithCountryCode = cleanPhone.startsWith('1') && cleanPhone.length === 11
                                  ? cleanPhone
                                  : cleanPhone.length === 10
                                  ? `1${cleanPhone}` // Add US country code
                                  : cleanPhone;

                                const message = formatWhatsAppMessage(selectedBooking.ownerName || 'Owner', selectedBooking.startTime, selectedBooking.endTime, 'renter_to_owner');
                                openWhatsApp(phoneWithCountryCode, message);
                              } catch (error) {
                                console.error('[Bookings Bottom Sheet] Error opening WhatsApp:', error);
                                alert('Error', 'Failed to open WhatsApp. Please try again.');
                              }
                            }}
                          >
                            <View style={styles.whatsappButtonGlass}>
                              <Ionicons name="logo-whatsapp" size={s(18)} color="#FFFFFF" />
                              <View style={styles.whatsappButtonTextContainer}>
                                <Text style={styles.whatsappButtonSheetText}>WhatsApp Owner</Text>
                                <Text style={styles.whatsappButtonSheetSubtext}>{formatPhoneNumber(selectedBooking.ownerPhoneNumber)}</Text>
                              </View>
                            </View>
                          </HapticTouchableOpacity>
                        )}

                        {/* Pickup Location Box */}
                        {selectedBooking && (
                          <TouchableOpacity 
                            style={styles.pickupLocationCard}
                            onPress={async () => {
                              if (pickupLocation && selectedBooking) {
                                triggerLightPress();
                                
                                // Fetch pickup location name if available
                                let locationName = 'Pickup Location';
                                if (selectedBooking.ownerId) {
                                  try {
                                    const { data: pickupLocations } = await supabase
                                      .from('owner_pickup_locations')
                                      .select('name, lat, lng')
                                      .eq('owner_id', selectedBooking.ownerId)
                                      .eq('is_active', true);
                                    
                                    if (pickupLocations && pickupLocations.length > 0) {
                                      // Find matching location by coordinates (within tolerance)
                                      const matchingLocation = pickupLocations.find((loc) => {
                                        if (!loc.lat || !loc.lng) return false;
                                        const latDiff = Math.abs(Number(loc.lat) - pickupLocation.latitude);
                                        const lngDiff = Math.abs(Number(loc.lng) - pickupLocation.longitude);
                                        return latDiff < 0.0001 && lngDiff < 0.0001; // ~11 meters tolerance
                                      });
                                      
                                      if (matchingLocation && matchingLocation.name) {
                                        locationName = matchingLocation.name;
                                      }
                                    }
                                  } catch (error) {
                                    // Ignore errors, use default name
                                  }
                                }
                                
                                // Store booking info to reopen bottom sheet when returning
                                await AsyncStorage.setItem('should_reopen_booking_sheet', JSON.stringify({
                                  bookingId: selectedBooking.requestId,
                                  timestamp: Date.now(),
                                }));
                                
                                // Set flag to skip reload when returning from pickup location editor
                                await AsyncStorage.setItem('skip_bookings_reload', 'true');
                                
                                // Close bottom sheet before navigating
                                handleCloseBottomSheet();
                                
                                // Small delay to ensure bottom sheet closes before navigation
                                setTimeout(() => {
                                  router.push({
                                    pathname: '/owner-pickup-location-editor',
                                    params: {
                                      lat: pickupLocation.latitude.toString(),
                                      lng: pickupLocation.longitude.toString(),
                                      name: locationName,
                                      address: selectedBooking.address || '',
                                    },
                                  });
                                }, 300);
                              }
                            }}
                            activeOpacity={0.8}
                            disabled={!pickupLocation}
                          >
                            <View style={styles.infoRow}>
                              <Ionicons name="location-outline" size={s(20)} color="#00D4FF" />
                              <View style={styles.pickupInfoContent}>
                                <Text style={styles.pickupInfoLabel}>Pickup Location</Text>
                                {(() => {
                                  const addr = selectedBooking.address;
                                  const hasAddress = addr && 
                                    addr.trim().length > 0 && 
                                    addr !== 'Address TBD' &&
                                    addr.toLowerCase() !== 'address tbd';
                                  
                                  return hasAddress ? (
                                    <Text style={styles.pickupInfoValue} numberOfLines={2}>{addr.trim()}</Text>
                                  ) : (
                                    <Text style={styles.pickupInfoValue} numberOfLines={2}>Address will be provided</Text>
                                  );
                                })()}
                                {pickupLocation && (
                                  <DrivingTimeBox destination={{ lat: pickupLocation.latitude, lng: pickupLocation.longitude }} />
                                )}
                                {pickupLocation && (
                                  <View style={styles.mapButtonsContainer}>
                                    <HapticTouchableOpacity
                                      style={[styles.mapButton, styles.appleMapButton]}
                                      onPress={openAppleMaps}
                                      activeOpacity={0.85}
                                    >
                                      <View style={styles.mapButtonGlass}>
                                        <Ionicons name="map-outline" size={s(16)} color="#FFFFFF" />
                                        <Text style={styles.mapButtonText}>Apple</Text>
                                      </View>
                                    </HapticTouchableOpacity>
                                    <HapticTouchableOpacity
                                      style={[styles.mapButton, styles.googleMapButton]}
                                      onPress={openGoogleMaps}
                                      activeOpacity={0.85}
                                    >
                                      <View style={styles.mapButtonGlass}>
                                        <Ionicons name="map-outline" size={s(16)} color="#FFFFFF" />
                                        <Text style={styles.mapButtonText}>Google</Text>
                                      </View>
                                    </HapticTouchableOpacity>
                                  </View>
                                )}
                              </View>
                            </View>
                          </TouchableOpacity>
                        )}

                        {/* Special Notes */}
                        {selectedBooking.specialNotes && (
                          <View style={styles.notesSection}>
                            <Text style={styles.notesLabel}>Special Notes</Text>
                            <Text style={styles.notesText}>{selectedBooking.specialNotes}</Text>
                          </View>
                        )}
                      </View>
                    )}
                  </ScrollView>
                </View>
              </LinearGradient>
            </Animated.View>
          </View>
        </GestureDetector>
      </Modal>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
  tabShell: {
    flex: 1,
  },
  header: {
    paddingHorizontal: s(20),
    paddingTop: s(24),
    paddingBottom: s(16),
  },
  title: {
    fontSize: ms(36),
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.5,
    lineHeight: ms(36) * 1.1,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: s(20),
    paddingTop: s(24),
    paddingBottom: s(120),
  },
  skeletonContainer: {
    paddingTop: s(8),
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: s(80),
  },
  emptyText: {
    fontSize: ms(18),
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    textAlign: 'center',
    marginTop: s(24),
    lineHeight: ms(18) * 1.3,
  },
  emptySubtext: {
    fontSize: ms(14),
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    textAlign: 'center',
    opacity: 0.8,
    marginTop: s(8),
    lineHeight: ms(14) * 1.4,
  },
  bookingsContainer: {
    paddingHorizontal: 0,
    paddingTop: s(16),
    paddingBottom: s(24),
    width: '100%',
  },
  bookingCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: s(2),
    borderColor: 'rgba(0, 212, 255, 0.7)',
    padding: s(20),
    marginBottom: s(20),
    marginHorizontal: s(12),
    borderRadius: s(20),
    overflow: 'hidden',
    maxWidth: '100%',
    ...Theme.shadows.glass,
    shadowColor: '#00D4FF',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.45,
    shadowRadius: s(14),
    elevation: 5,
  },
  bookingHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: s(14),
    gap: s(10),
    width: '100%',
  },
  headerContent: {
    flex: 1,
    minWidth: 0,
    flexShrink: 1,
  },
  jetSkiName: {
    fontSize: ms(20),
    fontWeight: '800',
    color: '#FFFFFF',
    lineHeight: ms(20) * 1.3,
    marginBottom: s(4),
  },
  statusBadgeContainer: {
    alignItems: 'flex-end',
    gap: s(6),
  },
  tierBadge: {
    paddingHorizontal: s(6),
    paddingVertical: s(2),
    borderRadius: s(4),
    borderWidth: s(1),
    alignSelf: 'flex-end',
  },
  tierBadgeGrande: {
    backgroundColor: 'rgba(57, 255, 20, 0.3)',
    borderColor: '#39FF14',
  },
  tierBadgeLux: {
    backgroundColor: 'rgba(255, 215, 0, 0.28)',
    borderColor: '#FFD700',
  },
  tierBadgeStandard: {
    backgroundColor: 'rgba(0, 212, 255, 0.2)',
    borderColor: 'rgba(0, 212, 255, 0.6)',
  },
  tierBadgeText: {
    fontSize: ms(10),
    fontWeight: '700',
    color: '#FFFFFF',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  liveTimerCard: {
    marginTop: s(14),
    marginHorizontal: s(4),
    padding: s(16),
    borderRadius: s(14),
    borderWidth: s(1),
    borderColor: 'rgba(0, 212, 255, 0.45)',
    backgroundColor: 'rgba(0, 0, 0, 0.18)',
  },
  liveTimerHeadline: {
    fontSize: ms(12),
    fontWeight: '700',
    color: 'rgba(255, 255, 255, 0.75)',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: s(6),
  },
  liveTimerValueBox: {
    width: '100%',
    minHeight: s(58),
    justifyContent: 'center',
    alignItems: 'stretch',
    paddingVertical: s(2),
  },
  liveTimerOvertimePricing: {
    marginTop: s(8),
    paddingVertical: s(8),
    paddingHorizontal: s(10),
    borderRadius: s(8),
    borderWidth: 1,
    borderColor: 'rgba(255, 184, 77, 0.55)',
    backgroundColor: 'rgba(255, 149, 0, 0.14)',
    fontSize: ms(12),
    lineHeight: ms(17),
    fontWeight: '700',
    color: '#FFC870',
    textAlign: 'center',
  },
  liveTimerValue: {
    width: '100%',
    textAlign: 'center',
    fontSize: ms(54),
    fontWeight: '800',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'] as any,
    letterSpacing: ms(-1),
  },
  liveTimerValuePaused: {
    color: '#FFD700',
  },
  liveTimerValueOvertime: {
    color: '#FF6B6B',
  },
  liveTimerHint: {
    marginTop: s(10),
    fontSize: ms(12),
    color: 'rgba(255, 255, 255, 0.5)',
    fontWeight: '500',
    textAlign: 'center',
  },
  renterLockScreenButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: s(8),
    marginTop: s(12),
    paddingVertical: s(12),
    paddingHorizontal: s(16),
    borderRadius: s(12),
    borderWidth: s(2),
    borderColor: Theme.colors.neonBlue,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  renterLockScreenButtonActive: {
    backgroundColor: '#00B4DB',
    borderColor: Theme.colors.neonBlue,
  },
  renterLockScreenButtonText: {
    fontSize: ms(15),
    fontWeight: '700',
    color: Theme.colors.neonBlue,
  },
  renterLockScreenButtonTextActive: {
    color: '#FFFFFF',
  },
  ownerName: {
    fontSize: ms(14),
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    opacity: 0.8,
    lineHeight: ms(14) * 1.3,
  },
  statusBadge: {
    backgroundColor: 'rgba(0, 212, 255, 0.3)',
    borderWidth: s(2),
    borderColor: 'rgba(0, 212, 255, 0.8)',
    borderRadius: s(8),
    paddingVertical: s(6),
    paddingHorizontal: s(12),
    flexShrink: 0,
    alignSelf: 'flex-start',
    shadowColor: '#00D4FF',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.45,
    shadowRadius: s(6),
    elevation: 3,
  },
  statusText: {
    fontSize: ms(12),
    fontWeight: '800',
    color: '#FFFFFF',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    lineHeight: ms(12) * 1.2,
    textShadowColor: 'rgba(0, 212, 255, 0.6)',
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: s(3),
  },
  bookingCardInProgress: {
    borderColor: 'rgba(212, 160, 23, 0.7)',
    shadowColor: '#D4A017',
    shadowOpacity: 0.4,
  },
  bookingCardCompleted: {
    borderColor: 'rgba(255, 59, 48, 0.7)',
    shadowColor: '#FF3B30',
    shadowOpacity: 0.4,
  },
  statusBadgeInProgress: {
    backgroundColor: 'rgba(212, 160, 23, 0.25)',
    borderColor: 'rgba(212, 160, 23, 0.7)',
    shadowColor: '#D4A017',
  },
  statusTextInProgress: {
    color: '#FFFFFF',
    textShadowColor: 'rgba(212, 160, 23, 0.5)',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: s(3),
  },
  statusBadgeCompleted: {
    backgroundColor: 'rgba(255, 59, 48, 0.25)',
    borderColor: 'rgba(255, 59, 48, 0.7)',
    shadowColor: '#FF3B30',
  },
  statusTextCompleted: {
    color: '#FFFFFF',
    textShadowColor: 'rgba(255, 59, 48, 0.5)',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: s(3),
  },
  bookingDetails: {
    gap: s(8),
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: s(8),
    minWidth: 0,
  },
  iconGlowContainer: {
    shadowColor: '#00D4FF',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.8,
    shadowRadius: s(6),
    elevation: 3,
  },
  detailText: {
    fontSize: ms(14),
    fontWeight: '500',
    color: '#FFFFFF',
    lineHeight: ms(14) * 1.4,
    flex: 1,
    minWidth: 0,
    flexShrink: 1,
  },
  actionButtons: {
    flexDirection: 'row',
    gap: s(10),
    marginTop: s(14),
  },
  whatsappButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(37, 211, 102, 0.15)',
    borderWidth: s(1),
    borderColor: 'rgba(37, 211, 102, 0.3)',
    paddingVertical: s(12),
    paddingHorizontal: s(16),
    borderRadius: s(14),
    gap: s(6),
    minHeight: hit(44),
    minWidth: 0,
  },
  whatsappButtonText: {
    fontSize: ms(14),
    fontWeight: '600',
    color: '#25D366',
    lineHeight: ms(14) * 1.3,
    flexShrink: 1,
  },
  cancelButtonDisabled: {
    opacity: 0.5,
  },
  cancelButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 107, 107, 0.15)',
    borderWidth: s(1),
    borderColor: 'rgba(255, 107, 107, 0.3)',
    paddingVertical: s(12),
    paddingHorizontal: s(16),
    borderRadius: s(14),
    gap: s(6),
    minHeight: hit(44),
    minWidth: 0,
  },
  cancelButtonText: {
    fontSize: ms(14),
    fontWeight: '600',
    color: '#FF6B6B',
    lineHeight: ms(14) * 1.3,
    flexShrink: 1,
  },
  deleteButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 59, 48, 0.15)',
    borderWidth: s(1),
    borderColor: 'rgba(255, 59, 48, 0.3)',
    paddingVertical: s(12),
    paddingHorizontal: s(16),
    borderRadius: s(14),
    gap: s(8),
  },
  deleteButtonText: {
    fontSize: ms(14),
    fontWeight: '600',
    color: '#FF3B30',
    lineHeight: ms(14) * 1.3,
  },
  deleteButtonSpinnerWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: ms(14) * 1.3,
  },
  deleteButtonDisabled: {
    opacity: 0.5,
  },
  bottomSheetActionsContainer: {
    paddingHorizontal: s(20),
    paddingTop: s(20),
    paddingBottom: s(10),
  },
  separatorContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: s(32),
    gap: s(16),
  },
  separatorLine: {
    flex: 1,
    height: s(1),
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
  },
  separatorText: {
    fontSize: ms(14),
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    opacity: 0.7,
    textTransform: 'uppercase',
    letterSpacing: s(1),
  },
  modalContainer: {
    flex: 1,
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
    height: s(320),
    position: 'relative',
  },
  photoScroll: {
    width: '100%',
    height: '100%',
  },
  photoContainer: {
    width: SCREEN_WIDTH,
    height: s(320),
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
  sheetContentWrapper: {
    flex: 1,
    flexDirection: 'column',
  },
  sheetScrollView: {
    flex: 1,
  },
  sheetScrollContent: {
    paddingBottom: s(20),
  },
  sheetContent: {
    paddingHorizontal: s(32),
    paddingTop: s(24),
    gap: s(24),
  },
  titleSection: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: s(12),
  },
  sheetTitle: {
    fontSize: ms(32),
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    flex: 1,
    lineHeight: ms(32) * 1.2,
    minWidth: 0,
  },
  statusBadgeContainerSheet: {
    alignItems: 'flex-end',
    gap: s(6),
  },
  statusBadgeSheet: {
    paddingHorizontal: s(12),
    paddingVertical: s(6),
    borderRadius: s(8),
    borderWidth: s(2),
    borderColor: '#00B4DB',
    backgroundColor: 'rgba(0, 180, 219, 0.3)',
    shadowColor: '#00B4DB',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.4,
    shadowRadius: s(6),
    elevation: 3,
  },
  statusTextSheet: {
    fontSize: ms(12),
    fontWeight: '800',
    color: '#FFFFFF',
  },
  statusBadgeSheetInProgress: {
    backgroundColor: 'rgba(212, 160, 23, 0.25)',
    borderColor: 'rgba(212, 160, 23, 0.7)',
    shadowColor: '#D4A017',
  },
  statusTextSheetInProgress: {
    color: '#FFFFFF',
    textShadowColor: 'rgba(212, 160, 23, 0.5)',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: s(3),
  },
  statusBadgeSheetCompleted: {
    backgroundColor: 'rgba(255, 59, 48, 0.25)',
    borderColor: 'rgba(255, 59, 48, 0.7)',
    shadowColor: '#FF3B30',
  },
  statusTextSheetCompleted: {
    color: '#FFFFFF',
    textShadowColor: 'rgba(255, 59, 48, 0.5)',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: s(3),
  },
  ownerNameSheet: {
    fontSize: ms(16),
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    opacity: 0.8,
    lineHeight: ms(16) * 1.3,
  },
  descriptionSection: {
    paddingVertical: s(16),
    borderTopWidth: s(1),
    borderBottomWidth: s(1),
    borderColor: 'rgba(255, 255, 255, 0.15)',
  },
  descriptionText: {
    fontSize: ms(15),
    fontWeight: '400',
    color: '#FFFFFF',
    lineHeight: ms(15) * 1.5,
  },
  timeCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: s(1),
    borderColor: Theme.colors.glassBorder,
    borderRadius: s(20),
    padding: s(20),
    ...Theme.shadows.glass,
  },
  timeCardContent: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: s(12),
  },
  timeCardTextContainer: {
    flex: 1,
    gap: s(4),
  },
  timeDurationLabel: {
    fontSize: ms(12),
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    opacity: 0.8,
  },
  timeCardValue: {
    fontSize: ms(16),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    lineHeight: ms(16) * 1.3,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: s(12),
  },
  infoTextContainer: {
    flex: 1,
    gap: s(4),
  },
  infoLabel: {
    fontSize: ms(16),
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    lineHeight: ms(16) * 1.3,
  },
  infoSubtext: {
    fontSize: ms(13),
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    lineHeight: ms(13) * 1.3,
  },
  notesSection: {
    paddingVertical: s(16),
    borderTopWidth: s(1),
    borderBottomWidth: s(1),
    borderColor: 'rgba(255, 255, 255, 0.15)',
  },
  notesLabel: {
    fontSize: ms(14),
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    marginBottom: s(8),
    opacity: 0.9,
  },
  notesText: {
    fontSize: ms(15),
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    lineHeight: ms(15) * 1.5,
    opacity: 0.9,
  },
  mapButtonContainer: {
    paddingHorizontal: s(32),
    paddingTop: s(16),
    paddingBottom: s(20),
    borderTopWidth: s(1),
    borderTopColor: 'rgba(255, 255, 255, 0.15)',
    backgroundColor: 'transparent',
    flexShrink: 0,
  },
  mapButton: {
    flex: 1,
    borderRadius: s(16),
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: s(2),
    overflow: 'hidden',
    minHeight: s(44),
    ...Theme.shadows.glass,
  },
  mapButtonText: {
    fontSize: ms(14),
    fontWeight: '600',
    color: '#FFFFFF',
    letterSpacing: 0.2,
  },
  pickupLocationCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: s(1),
    borderColor: Theme.colors.glassBorder,
    borderRadius: s(20),
    padding: s(20),
    ...Theme.shadows.glass,
  },
  pickupInfoContent: {
    flex: 1,
    minWidth: 0,
  },
  pickupInfoLabel: {
    fontSize: ms(12),
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: s(6),
  },
  pickupInfoValue: {
    fontSize: ms(16),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    marginBottom: s(4),
    flexShrink: 1,
  },
  addressLoader: {
    marginVertical: s(8),
  },
  mapButtonsContainer: {
    flexDirection: 'row',
    gap: s(10),
    marginTop: s(12),
  },
  appleMapButton: {
    borderColor: Theme.colors.neonBlue,
    shadowColor: Theme.colors.neonBlue,
    shadowOpacity: 0.3,
  },
  googleMapButton: {
    borderColor: '#34C759',
    shadowColor: '#34C759',
    shadowOpacity: 0.3,
  },
  mapButtonGlass: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: s(6),
    paddingVertical: s(12),
    paddingHorizontal: s(16),
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
    minHeight: s(44),
  },
  whatsappButtonContainer: {
    borderRadius: s(16),
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: s(2),
    borderColor: '#25D366',
    overflow: 'hidden',
    minHeight: s(44),
    ...Theme.shadows.glass,
    shadowColor: '#25D366',
    shadowOpacity: 0.3,
  },
  whatsappButtonGlass: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(12),
    paddingVertical: s(12),
    paddingHorizontal: s(16),
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
    minHeight: s(44),
  },
  whatsappButtonTextContainer: {
    flex: 1,
    gap: s(4),
  },
  whatsappButtonSheetText: {
    fontSize: ms(16),
    fontWeight: '600',
    color: '#FFFFFF',
    lineHeight: ms(16) * 1.3,
  },
  whatsappButtonSheetSubtext: {
    fontSize: ms(13),
    fontWeight: '400',
    color: 'rgba(255, 255, 255, 0.8)',
    lineHeight: ms(13) * 1.3,
  },
});

