import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  withSpring,
  Easing,
  runOnJS,
  cancelAnimation,
} from 'react-native-reanimated';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  Modal,
  Platform,
  Dimensions,
  ActivityIndicator,
  Pressable,
  InteractionManager,
} from 'react-native';
import { TouchableOpacity } from 'react-native-gesture-handler';
import { alert, REFUND_SETTLEMENT_NOTE_FOR_PAYEE } from '../utils/alert';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useRouter, useFocusEffect } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Theme } from '../constants/Theme';
import {
  BOOKING_TIMER_DISPLAY_BIAS_MS,
  BOOKING_OVERTIME_FRACTION_PER_15_MIN,
  BOOKING_OVERTIME_FALLBACK_HOURLY_USD,
  getDevBookingTimerElapsedMult,
} from '../constants/bookingTimer';
import {
  bookingTimerShouldFireFiveMinuteWarning,
  bookingTimerShouldFireTwoMinuteWarning,
  computeBookingOvertimeChargeDollars,
  msToNextWholeSecond,
  resolveBookingDurationMs,
  splitBookingCountdownHms,
  splitBookingOvertimeHms,
} from '../utils/bookingTimerCore';
import { WaveAnimation } from '../components/WaveAnimation';
import { EmptyBookingsSkeleton } from '../components/SkeletonLoader';
import { getOwnerBookings, BookingRequest, cancelBookingRequest } from '../services/bookingService';
import { RentalRequest, RentalRequestStatus } from '../types/rentalRequest';
import { formatTimeRange, formatTime } from '../utils/dateTime';
import { supabase } from '../utils/supabase';
import { getUserStorageKey, sameSupabaseUserId } from '../utils/auth';
import { HapticTouchableOpacity } from '../components/HapticTouchableOpacity';
import { s, ms, hit } from '../utils/scale';
import * as ImagePicker from 'expo-image-picker';
import { TextInput } from 'react-native';
import { getUserProfile } from '../services/profileService';
import { getListingByIdPublic } from '../services/listingsService';
import { triggerLightPress } from '../utils/haptics';
import { DrivingTimeBox } from '../components/DrivingTimeBox';
import { uploadMultipleImagesToStorage } from '../utils/imageUpload';
import { formatPhoneNumber } from '../utils/validation';
import { getBookingRequest } from '../services/bookingService';
import { updateBookingState } from '../services/bookingService';
import { rentalRequestService } from '../services/rentalRequestService';
import { liveActivityService } from '../services/liveActivityService';
import * as Notifications from 'expo-notifications';
import { subscribeToBookingStatusChanges } from '../services/bookingStatusSyncService';
import { setCachedRide } from '../utils/rideDetailsCache';
import { invalidateAvailabilityAfterBookingChange } from '../utils/availabilityCacheInvalidation';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');

/** UI-only timer sheet preview: compresses displayed countdown/overtime vs wall clock (DB + billing stay real time). */
const BOOKING_TIMER_PREVIEW_SPEED_MULT = 13 as const;
type BookingTimerPreviewSpeed = 1 | typeof BOOKING_TIMER_PREVIEW_SPEED_MULT;

import { copyToClipboard } from '../utils/clipboard';
import { formatWhatsAppMessage } from '../utils/whatsapp';
import { openAppleMaps, openGoogleMaps, openWhatsApp } from '../utils/linkingUtils';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

type RideWithMetadata = RentalRequest & { 
  isSpecialPackage?: boolean; 
  isTimerInProgress?: boolean;
  /** Matches DB `booking_timer_duration_ms` when set (instant bookings). */
  timerDurationMs?: number | null;
  pickupLatitude?: number;
  pickupLongitude?: number;
  listingPhotos?: string[];
  listingDescription?: string;
  renterPhoneNumber?: string;
  listingTier?: string | null; // 'standard', 'lux', 'grande'
  payment_status?: string | null; // 'refunded' = refund button disabled
};

/** Avoid skeleton → list → list flash: instant-booking rows need batch listing names before first paint. */
function rideCardListingTitleLooksReady(r: RideWithMetadata): boolean {
  const m = (r.jetSkiModel || '').trim();
  if (m.length > 0 && m !== 'Jet Ski') return true;
  if (!r.listingId) return true;
  return false;
}

function ridesHaveListingTitlesReady(list: RideWithMetadata[]): boolean {
  return list.length > 0 && list.every(rideCardListingTitleLooksReady);
}

// Memoized ride card component for better performance
const RideCard = React.memo(({ 
  ride, 
  onViewCard, 
  onStartBooking, 
  onDelete
}: {
  ride: RideWithMetadata;
  onViewCard: (id: string) => void;
  onStartBooking: (id: string) => void;
  onDelete: (ride: RentalRequest) => void;
}) => {
  const status = useMemo(() => {
    if (ride.status === 'completed') {
      return { text: 'Completed', color: 'rgba(255, 255, 255, 0.5)' };
    }
    
    if (ride.status === 'in_progress') {
      return { text: 'In Progress', color: '#D4A017' };
    }
    
    // Always show "Upcoming" for all other statuses
    return { text: 'Upcoming', color: '#FFD700' };
  }, [ride.status]);

  const isSpecialPackage = ride.isSpecialPackage || false;
  const isTimerInProgress = ride.isTimerInProgress || ride.status === 'in_progress';

  const formattedDate = useMemo(() => {
    if (!ride.startTime) return 'Date TBD';
    const date = new Date(ride.startTime);
    if (isNaN(date.getTime())) {
      return 'Today';
    }
    return date.toLocaleDateString();
  }, [ride.startTime]);

  const timeRange = useMemo(() => formatTimeRange(ride.startTime, ride.endTime), [ride.startTime, ride.endTime]);

  return (
    <View
      style={[
        styles.rideCard,
        ride.status === 'in_progress' && styles.rideCardInProgress,
        ride.status === 'completed' && styles.rideCardCompleted
      ]}
    >
      <Pressable
        style={styles.rideCardPressable}
        onPress={() => onViewCard(ride.id)}
      >
        <View style={styles.rideHeader}>
        <View style={styles.headerContent}>
          <Text style={styles.jetSkiName} numberOfLines={1} ellipsizeMode="tail">
            {ride.jetSkiModel?.trim() ? ride.jetSkiModel : '\u2014'}
          </Text>
        </View>
        <View style={styles.statusBadgeContainer}>
          <View style={[
            styles.statusBadge,
            ride.status === 'in_progress' && styles.statusBadgeInProgress,
            ride.status === 'completed' && styles.statusBadgeCompleted
          ]}>
            <Text style={[
              styles.statusText,
              ride.status === 'in_progress' && styles.statusTextInProgress,
              ride.status === 'completed' && styles.statusTextCompleted
            ]}>
              {status.text}
            </Text>
          </View>
          {ride.listingTier && (
            <View style={[
              styles.tierBadge,
              ride.listingTier === 'grande' && styles.tierBadgeGrande,
              ride.listingTier === 'lux' && styles.tierBadgeLux,
              ride.listingTier === 'standard' && styles.tierBadgeStandard,
            ]}>
              <Text style={styles.tierBadgeText}>
                {ride.listingTier === 'grande' ? 'Grande' : 
                 ride.listingTier === 'lux' ? 'Lux' : 'Sta'}
              </Text>
            </View>
          )}
        </View>
      </View>

      <View style={styles.rideDetails}>
        <View style={styles.detailRow}>
          <View style={styles.iconGlowContainer}>
            <Ionicons name="time-outline" size={s(18)} color="#FFFFFF" />
          </View>
          <Text style={styles.detailText}>{timeRange}</Text>
        </View>
        
        <View style={styles.detailRow}>
          <View style={styles.iconGlowContainer}>
            <Ionicons name="person-outline" size={s(18)} color="#FFFFFF" />
          </View>
          <Text style={styles.detailText}>{ride.renterName || 'Guest'}</Text>
        </View>
        
        {ride.renterPhoneNumber && (
          <View style={styles.detailRow}>
            <View style={styles.iconGlowContainer}>
              <Ionicons name="call-outline" size={s(18)} color="#FFFFFF" />
            </View>
            <Text style={styles.detailText}>{formatPhoneNumber(ride.renterPhoneNumber)}</Text>
          </View>
        )}
        
        {ride.address && (
          <View style={styles.detailRow}>
            <View style={styles.iconGlowContainer}>
              <Ionicons name="location-outline" size={s(18)} color="#FFFFFF" />
            </View>
            <Text style={styles.detailText} numberOfLines={2}>{ride.address}</Text>
          </View>
        )}
        
        <View style={styles.detailRow}>
          <View style={styles.iconGlowContainer}>
            <Ionicons name="cash-outline" size={s(18)} color="#FFFFFF" />
          </View>
          <Text style={styles.detailText}>
            ${(ride.price || (ride.hours * 120)).toFixed(0)}
            {isSpecialPackage && (
              <Text style={styles.specialPackageLabel}> (Special Package)</Text>
            )}
          </Text>
        </View>
      </View>
      </Pressable>

      <View style={styles.actionButtons}>
        {ride.renterPhoneNumber ? (
          <HapticTouchableOpacity
            style={styles.whatsappButton}
            onPress={async () => {
              if (!ride.renterPhoneNumber) {
                alert(
                  'Phone Number Not Available',
                  'The renter has not provided a phone number.',
                  [{ text: 'OK' }]
                );
                return;
              }

              try {
                const cleanPhone = ride.renterPhoneNumber.replace(/\D/g, '');
                const phoneWithCountryCode = cleanPhone.startsWith('1') && cleanPhone.length === 11
                  ? cleanPhone
                  : cleanPhone.length === 10
                  ? `1${cleanPhone}` // Add US country code
                  : cleanPhone;

                const message = formatWhatsAppMessage(ride.renterName || 'Guest', ride.startTime || undefined, ride.endTime || undefined, 'owner_to_renter');
                openWhatsApp(phoneWithCountryCode, message);
              } catch (error) {
                console.error('[Owner Hub Upcoming Rides] Error processing WhatsApp:', error);
                alert('Error', 'Failed to open WhatsApp. Please try again.');
              }
            }}
            activeOpacity={0.8}
          >
            <Ionicons name="logo-whatsapp" size={s(18)} color="#25D366" />
            <Text style={styles.whatsappButtonText}>Message</Text>
          </HapticTouchableOpacity>
        ) : (
          <HapticTouchableOpacity
            style={styles.viewCardButton}
            onPress={() => onViewCard(ride.id)}
            activeOpacity={0.8}
          >
            <Ionicons name="eye-outline" size={s(18)} color="#00B4DB" />
            <Text style={styles.viewCardButtonText}>View Card</Text>
          </HapticTouchableOpacity>
        )}

        {!isTimerInProgress && ride.status !== 'completed' && (
          <HapticTouchableOpacity
            style={styles.startBookingButton}
            onPress={() => onStartBooking(ride.id)}
            activeOpacity={0.8}
          >
            <Ionicons name="play-outline" size={s(18)} color="#00D4FF" />
            <Text style={styles.startBookingButtonText}>Start Booking</Text>
          </HapticTouchableOpacity>
        )}
        {isTimerInProgress && (
          <HapticTouchableOpacity
            style={[styles.startBookingButton, styles.timerInProgressButton]}
            onPress={() => onStartBooking(ride.id)}
            activeOpacity={0.8}
          >
            <Ionicons name="time-outline" size={s(18)} color="#00D4FF" />
            <Text style={styles.startBookingButtonText}>See Timer</Text>
          </HapticTouchableOpacity>
        )}
        {ride.status === 'completed' && (
          <HapticTouchableOpacity
            style={styles.deleteButton}
            onPress={() => onDelete(ride)}
            activeOpacity={0.8}
          >
            <Ionicons name="trash-outline" size={s(18)} color="#FF6B6B" />
            <Text style={styles.deleteButtonText}>Delete</Text>
          </HapticTouchableOpacity>
        )}
      </View>
    </View>
  );
}, (prevProps, nextProps) => {
  // Custom comparison for better memoization
  return (
    prevProps.ride.id === nextProps.ride.id &&
    prevProps.ride.status === nextProps.ride.status &&
    prevProps.ride.isTimerInProgress === nextProps.ride.isTimerInProgress &&
    prevProps.ride.startTime === nextProps.ride.startTime &&
    prevProps.ride.endTime === nextProps.ride.endTime
  );
});

RideCard.displayName = 'RideCard';

export default function UpcomingRidesScreen() {
  const router = useRouter();
  const [rides, setRides] = useState<RideWithMetadata[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const loadingRef = useRef(false);
  const mountedRef = useRef(true);
  const freshDataLoadedRef = useRef(false); // Track if fresh data has been loaded
  const hasInitialLoadRef = useRef(false); // Track if initial load has happened
  const ridesRef = useRef<RideWithMetadata[]>([]); // Ref to access current rides without causing re-renders
  const insets = useSafeAreaInsets();
  
  // Bottom sheet state
  const [selectedRide, setSelectedRide] = useState<RideWithMetadata | null>(null);
  const [showBottomSheet, setShowBottomSheet] = useState(false);
  const [listingDetails, setListingDetails] = useState<any>(null);
  const [loadingListing, setLoadingListing] = useState(false);
  const [photoIndex, setPhotoIndex] = useState(0);
  const [pickupLocation, setPickupLocation] = useState<{ latitude: number; longitude: number } | null>(null);
  
  // Preloaded listing details cache for instant bottom sheet opening
  const [listingDetailsCache, setListingDetailsCache] = useState<Record<string, any>>({});
  
  // Ref for reopening bottom sheet after returning from map
  const handleOpenRideDetailsRef = useRef<((ride: RideWithMetadata) => void) | null>(null);
  
  // Booking timer bottom sheet state
  const [showTimerBottomSheet, setShowTimerBottomSheet] = useState(false);
  const showTimerBottomSheetRef = useRef(false);
  /** Matches renter `bookings` sheet: run open Reanimated timing once per open, not on every `selectedRide` refresh. */
  const sheetOpenAnimationCommittedRef = useRef(false);
  const [timerRide, setTimerRide] = useState<RideWithMetadata | null>(null);
  const [timeRemaining, setTimeRemaining] = useState<number>(0);
  const [overtimeSeconds, setOvertimeSeconds] = useState<number>(0);
  /** Latest wall overtime seconds (for capture; avoids stale React state at “End booking”). */
  const overtimeSecondsRef = useRef(0);
  const [overtimeCharges, setOvertimeCharges] = useState<number>(0);
  const [isOvertime, setIsOvertime] = useState(false);
  const [specialPrice, setSpecialPrice] = useState<number | null>(null);
  const [specialLabel, setSpecialLabel] = useState<string | null>(null);
  const [isLiveActivityActive, setIsLiveActivityActive] = useState<boolean>(false);
  const [isLiveActivitySupported, setIsLiveActivitySupported] = useState<boolean>(false);
  const [isTimerLoading, setIsTimerLoading] = useState(false);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [pausedAt, setPausedAt] = useState<number | null>(null);
  const [totalPausedTime, setTotalPausedTime] = useState<number>(0);
  
  // Report problem sheet state
  const [showReportProblemSheet, setShowReportProblemSheet] = useState(false);
  const [reportStep, setReportStep] = useState<'type' | 'details' | 'confirmation'>('type');
  const [reportIssueType, setReportIssueType] = useState<string | null>(null);
  const [reportProblemText, setReportProblemText] = useState('');
  const [reportProblemPhotos, setReportProblemPhotos] = useState<string[]>([]);
  
  // Pre-ride photo upload state
  const [showPreRidePhotoSheet, setShowPreRidePhotoSheet] = useState(false);
  const [preRidePhotos, setPreRidePhotos] = useState<string[]>([]);
  const [preRideBookingId, setPreRideBookingId] = useState<string | null>(null);
  const [isUploadingPreRidePhotos, setIsUploadingPreRidePhotos] = useState(false);
  
  // Ref to track if sheet is mounted to prevent state updates after unmount
  const preRideSheetMountedRef = useRef(false);
  const preRideCloseTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const isClosingPreRideSheetRef = useRef(false);
  
  // Bottom sheet animation (matching Quick Picks pattern)
  const PRE_RIDE_SHEET_HEIGHT = useMemo(() => SCREEN_HEIGHT * 0.85, []);
  const PRE_RIDE_ANIMATION_DURATION_OPEN = 450;
  const PRE_RIDE_ANIMATION_DURATION_CLOSE = 250;
  const PRE_RIDE_SWIPE_THRESHOLD = 100;
  const preRideTranslateY = useSharedValue(PRE_RIDE_SHEET_HEIGHT);
  const preRideOpacity = useSharedValue(0);
  const preRideScale = useSharedValue(0.95);
  const [reportProblemNotes, setReportProblemNotes] = useState('');
  const [isSubmittingReport, setIsSubmittingReport] = useState(false);
  const [reportBookingId, setReportBookingId] = useState<string | null>(null);
  const [reportBookingData, setReportBookingData] = useState<{ startTime?: string; endTime?: string; requestId?: string } | null>(null);
  const totalPausedTimeRef = useRef<number>(0); // Ref to access current paused time without causing re-renders
  /** Wall-clock ms when pause began; set synchronously so an in-flight tick cannot apply running math after Pause. */
  const timerPausedWallMsRef = useRef<number | null>(null);
  const expectedEndTimeRef = useRef<number | null>(null); // Store expected end time to prevent recalculation issues
  const timerIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const lastChargeIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const fiveMinNotificationSentRef = useRef<boolean>(false);
  const twoMinNotificationSentRef = useRef<boolean>(false);
  const timerEndNotificationSentRef = useRef<boolean>(false);
  /** Bumps when clearing/restarting so no stale setTimeout callback updates the UI. */
  const timerTickGenerationRef = useRef(0);
  /** UI-only preview: speeds up countdown/overtime display (DB + billing still real time). */
  const [timerPreviewSpeed, setTimerPreviewSpeed] = useState<BookingTimerPreviewSpeed>(1);
  const timerSheetCloseTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isClosingTimerSheetRef = useRef(false);
  const prevShowTimerBottomSheetRef = useRef(false);
  const hadTimerRideWhileSheetOpenRef = useRef(false);
  /** False while user is not on this screen — avoids heavy loadRides after blur. */
  const upcomingRidesFocusedRef = useRef(true);
  /** False when timer sheet must not drive intervals / async loads (blur, close, or end). */
  const timerUiSessionActiveRef = useRef(false);
  /** Coalesce realtime-driven reloads so multiple UPDATEs do not stack loadRides. */
  const ownerHubRidesReloadDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Realtime fired while this screen was blurred — run a fresh fetch on next focus. */
  const pendingOwnerRidesReloadRef = useRef(false);
  /** Cleared on blur so reopen-from-map never fires after leaving this screen. */
  const focusReopenRideTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearBookingTimerIntervals = useCallback(() => {
    timerTickGenerationRef.current += 1;
    if (timerIntervalRef.current) {
      clearTimeout(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (lastChargeIntervalRef.current) {
      clearInterval(lastChargeIntervalRef.current);
      lastChargeIntervalRef.current = null;
    }
  }, []);

  // Bottom sheet animation values (match app/(tabs)/bookings.tsx — smooth cubic open)
  const SHEET_HEIGHT = useMemo(() => SCREEN_HEIGHT * 0.85, []);
  const TIMER_SHEET_HEIGHT = useMemo(() => SCREEN_HEIGHT * 0.85, []);
  const SWIPE_THRESHOLD = 100;
  const ANIMATION_DURATION_OPEN = 450;
  const ANIMATION_DURATION_CLOSE = 250;
  const translateY = useSharedValue(SHEET_HEIGHT);
  const opacity = useSharedValue(0);
  const scale = useSharedValue(0.95);
  
  // Timer bottom sheet animation values
  const timerTranslateY = useSharedValue(TIMER_SHEET_HEIGHT);
  const timerOpacity = useSharedValue(0);
  const timerScale = useSharedValue(0.95);
  
  // Fade-in animation for content
  const contentOpacity = useSharedValue(0);
  
  useEffect(() => {
    // Fade in when rides load (either empty state or with rides)
    if (!isLoading) {
      contentOpacity.value = withTiming(1, {
        duration: 400,
        easing: Easing.out(Easing.ease),
      });
    } else {
      // Reset opacity when loading starts
      contentOpacity.value = 0;
    }
  }, [isLoading]);
  
  const contentAnimatedStyle = useAnimatedStyle(() => ({
    opacity: contentOpacity.value,
  }));

  useEffect(() => {
    mountedRef.current = true;
    void loadRides(true).finally(() => {
      hasInitialLoadRef.current = true;
    });
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      upcomingRidesFocusedRef.current = true;
      // Check if we should reopen the bottom sheet after returning from map
      // If we're returning from pickup location editor, don't reload the page
      const checkAndReopenSheet = async () => {
        let shouldSkipReload = false;
        let forceReloadFromFlag = false;
        try {
          const forceKey = await getUserStorageKey('force_refresh_owner_upcoming_rides');
          forceReloadFromFlag = (await AsyncStorage.getItem(forceKey)) === 'true';
          if (forceReloadFromFlag) {
            await AsyncStorage.removeItem(forceKey);
          }
        } catch {
          // ignore
        }
        const catchUpFromBlur = pendingOwnerRidesReloadRef.current || forceReloadFromFlag;
        if (pendingOwnerRidesReloadRef.current) {
          pendingOwnerRidesReloadRef.current = false;
        }

        try {
          const shouldReopen = await AsyncStorage.getItem('should_reopen_ride_sheet');
          if (shouldReopen) {
            const data = JSON.parse(shouldReopen);
            const timeDiff = Date.now() - data.timestamp;
            
            // Only reopen if it's been less than 5 minutes (to avoid stale data)
            if (timeDiff < 5 * 60 * 1000) {
              // Use ref to get current rides without causing re-renders
              const currentRides = ridesRef.current;
              const ride = currentRides.find(r => r.id === data.rideId);
              if (ride) {
                // Clear the flag immediately to prevent race conditions
                await AsyncStorage.removeItem('should_reopen_ride_sheet');
                
                // Skip reload since we're just reopening the sheet (returning from pickup location editor)
                shouldSkipReload = true;
                
                if (focusReopenRideTimeoutRef.current) {
                  clearTimeout(focusReopenRideTimeoutRef.current);
                  focusReopenRideTimeoutRef.current = null;
                }
                focusReopenRideTimeoutRef.current = setTimeout(() => {
                  focusReopenRideTimeoutRef.current = null;
                  if (!upcomingRidesFocusedRef.current || !handleOpenRideDetailsRef.current) return;
                  handleOpenRideDetailsRef.current(ride);
                }, 600);
              } else {
                // Ride not found, clear stale flag
                await AsyncStorage.removeItem('should_reopen_ride_sheet');
              }
            } else {
              // Clear stale flag
              await AsyncStorage.removeItem('should_reopen_ride_sheet');
            }
          }
        } catch (error) {
          // Ignore errors
        }
        
        // Only reload on subsequent focus events, not the initial mount
        // The initial mount is handled by useEffect above
        // Skip reload if we're reopening the sheet (returning from pickup location editor)
        // Skip reload if we're closing the pre-ride photo sheet
        if (
          (!shouldSkipReload || catchUpFromBlur) &&
          !loadingRef.current &&
          hasInitialLoadRef.current &&
          !isClosingPreRideSheetRef.current
        ) {
          // Quiet refresh: prefer cache + in-memory list so returning from Owner Hub (e.g. after timer)
          // does not flash the skeleton; network fetch still runs in the background.
          loadRides(true);
        }
      };
      
      checkAndReopenSheet();

      return () => {
        upcomingRidesFocusedRef.current = false;
        timerUiSessionActiveRef.current = false;
        if (focusReopenRideTimeoutRef.current) {
          clearTimeout(focusReopenRideTimeoutRef.current);
          focusReopenRideTimeoutRef.current = null;
        }
        if (ownerHubRidesReloadDebounceRef.current) {
          clearTimeout(ownerHubRidesReloadDebounceRef.current);
          ownerHubRidesReloadDebounceRef.current = null;
        }
        // Leaving the screen (e.g. back to Owner Hub) while the timer modal is open:
        // stop 1s intervals immediately so we don't flood setState + loadRides and freeze the UI.
        clearBookingTimerIntervals();
        if (timerSheetCloseTimeoutRef.current) {
          clearTimeout(timerSheetCloseTimeoutRef.current);
          timerSheetCloseTimeoutRef.current = null;
        }
        isClosingTimerSheetRef.current = false;
        cancelAnimation(timerTranslateY);
        cancelAnimation(timerOpacity);
        cancelAnimation(timerScale);
        timerTranslateY.value = TIMER_SHEET_HEIGHT;
        timerOpacity.value = 0;
        timerScale.value = 0.95;
        setShowTimerBottomSheet(false);
        setTimerRide(null);
      };
    }, [clearBookingTimerIntervals])
  );

  // Convert BookingRequest to RentalRequest format - memoized
  const convertBookingRequestToRentalRequest = useCallback((br: BookingRequest): RideWithMetadata => {
    // Check if booking is in progress (booking_started_at exists and hasn't ended)
    // Also check AsyncStorage as fallback in case migration hasn't been run yet
    let isInProgress = false;
    
    // First check database field (preferred)
    if (br.booking_started_at) {
      if (br.end_time) {
        const endTime = new Date(br.end_time);
        const now = new Date();
        if (endTime > now) {
          isInProgress = true;
        }
      } else {
        // If no end_time, assume it's in progress if booking_started_at exists
        isInProgress = true;
      }
    }
    
    // Fallback: Also check AsyncStorage metadata (for backward compatibility)
    // This will be checked later when metadata is loaded, but we can't do async here
    // So we'll rely on the database field primarily
    
    // Map status from BookingRequest to RentalRequest format
    let status: RentalRequestStatus = 'renter_confirmed';
    if (isInProgress) {
      status = 'in_progress';
    } else if (br.status === 'COMPLETED') {
      // COMPLETED means booking is finished - mark as completed
      status = 'completed';
    } else if (br.status === 'CANCELLED') {
      // CANCELLED means booking was cancelled
      status = 'cancelled';
    } else if (br.status === 'REJECTED') {
      // REJECTED means booking was rejected
      status = 'cancelled';
    } else if (br.status === 'DOC_SIGNED') {
      status = 'details_sent';
    } else if (br.status === 'DETAILS_SENT') {
      status = 'details_sent';
    } else if (br.status === 'RENTER_ACCEPTED') {
      status = 'renter_confirmed';
    }
    
    // Calculate base price: always use price_per_hour * hours
    const basePrice = br.listing_price_per_hour 
      ? br.listing_price_per_hour * br.hours 
      : br.hours * 120;
    
    // Check if there's a special package price
    const totalPriceValue = br.total_price ? parseFloat(br.total_price.toString()) : null;
    const isSpecialPackage = totalPriceValue !== null && totalPriceValue > 0 && 
      (Math.abs(totalPriceValue - basePrice) > 0.01 || br.pricing_type === 'special');
    
    // Use special price if available and > 0, otherwise use base price
    const specialPriceValue = isSpecialPackage && totalPriceValue !== null && totalPriceValue > 0
      ? totalPriceValue
      : null;
    const price = specialPriceValue && specialPriceValue > 0
      ? specialPriceValue
      : basePrice;
    
    return {
      id: br.id,
      renterId: br.renter_id,
      renterName: br.renter_name || undefined,
      ownerId: br.claimed_by_owner_id || null,
      hours: br.hours,
      listingId: br.listing_id || null,
      jetSkiModel: br.listing_name || null,
      startTime: br.start_time || null,
      endTime: br.end_time || null,
      address: br.address || null,
      notes: br.special_notes || null,
      price,
      signedAgreementUrl: br.signed_document_url || null,
      status,
      createdAt: br.created_at,
      updatedAt: br.updated_at,
      isSpecialPackage,
      payment_status: (br as any).payment_status || null,
    };
  }, []);

  // Convert bookings table entry to RentalRequest format
  // Note: Listing and renter data will be fetched in batch later, so we skip individual queries here
  const convertBookingToRentalRequest = useCallback(async (b: any): Promise<RideWithMetadata> => {
    // Calculate hours from start/end time
    let hours = 1;
    if (b.start_time && b.end_time) {
      const start = new Date(b.start_time);
      const end = new Date(b.end_time);
      const diffMs = end.getTime() - start.getTime();
      hours = Math.max(1, Math.round(diffMs / (1000 * 60 * 60) * 10) / 10);
    }

    // Use default price - will be updated with actual listing price_per_hour in batch later
    const pricePerHour = 120;
    const price = hours * pricePerHour;

    // Read status directly from database (single source of truth)
    // Map database status to RentalRequestStatus
    let status: RentalRequestStatus = 'details_sent'; // Default for instant bookings
    if (b.status === 'cancelled') {
      status = 'cancelled';
    } else if (b.status === 'in_progress') {
      status = 'in_progress';
    } else if (b.status === 'completed') {
      status = 'completed';
    } else {
      // 'confirmed' or 'hold' -> 'details_sent' (confirmed booking)
      status = 'details_sent';
    }

    return {
      id: b.id,
      renterId: b.renter_id,
      renterName: undefined, // Will be populated in batch later
      renterPhoneNumber: undefined, // Will be populated in batch later
      ownerId: b.owner_id,
      hours,
      listingId: b.listing_id || null,
      jetSkiModel: null, // Will be populated in batch later
      startTime: b.start_time,
      endTime: b.end_time,
      address: b.pickup_address || null,
      notes: null,
      price: b.total_price != null ? parseFloat(b.total_price.toString()) : price,
      signedAgreementUrl: null,
      status,
      createdAt: b.created_at || new Date().toISOString(),
      updatedAt: b.updated_at || new Date().toISOString(),
      isSpecialPackage: false,
      payment_status: b.payment_status || null,
      timerDurationMs:
        b.booking_timer_duration_ms != null && Number(b.booking_timer_duration_ms) > 0
          ? Math.round(Number(b.booking_timer_duration_ms))
          : undefined,
    };
  }, []);

  // Batch load metadata for all rides at once
  const loadMetadataBatch = useCallback(async (rideIds: string[]): Promise<Record<string, boolean>> => {
    if (rideIds.length === 0) return {};
    
    try {
      // Get all metadata keys at once
      const metadataKeys = rideIds.map(id => `booking_metadata_${id}`);
      const metadataItems = await AsyncStorage.multiGet(metadataKeys);
      
      const metadataMap: Record<string, boolean> = {};
      metadataItems.forEach(([key, value]) => {
        if (value) {
          try {
            const metadata = JSON.parse(value);
            const rideId = key.replace('booking_metadata_', '');
            metadataMap[rideId] = !!metadata?.bookingStartedAt;
          } catch {
            // Ignore parse errors
          }
        }
      });
      
      return metadataMap;
    } catch (error) {
      if (__DEV__) {
        console.error('Error loading metadata batch:', error);
      }
      return {};
    }
  }, []);

  const loadRides = useCallback(async (showCachedFirst = true) => {
    // Prevent duplicate loads
    if (loadingRef.current) return;
    if (!upcomingRidesFocusedRef.current) return;
    loadingRef.current = true;
    // Don't reset freshDataLoadedRef here - only reset when we actually start loading fresh data

    try {
      // Session from memory is enough for listing owner rides (faster than getUser network round-trip).
      const { data: { session } } = await supabase.auth.getSession();
      const user = session?.user ?? null;
      if (!user || !mountedRef.current) {
        if (mountedRef.current) {
          setRides([]);
          ridesRef.current = [];
          setIsLoading(false);
        }
        return;
      }

      if (!upcomingRidesFocusedRef.current) {
        loadingRef.current = false;
        return;
      }

      // Show cached rides immediately (was gated incorrectly by hasInitialLoadRef racing with mount).
      let hydratedFromCache = false;
      if (showCachedFirst) {
        try {
          const cacheKey = await getUserStorageKey('cached_owner_rides', user.id);
          const cachedData = await AsyncStorage.getItem(cacheKey);
          if (cachedData) {
            const cached = JSON.parse(cachedData);
            const cachedRides = cached.allRides || [];
            if (cachedRides.length > 0 && mountedRef.current) {
              setRides(cachedRides);
              ridesRef.current = cachedRides;
              if (ridesHaveListingTitlesReady(cachedRides)) {
                setIsLoading(false);
              }
              hydratedFromCache = true;
            }
          }
        } catch (error) {
          if (__DEV__) {
            console.error('[Upcoming Rides] Error loading cache:', error);
          }
        }
      }

      // Screen stayed mounted under the stack (e.g. back from Owner Hub): keep list visible
      // while refetching instead of forcing the skeleton — only if titles are already resolved.
      if (
        !hydratedFromCache &&
        ridesRef.current.length > 0 &&
        ridesHaveListingTitlesReady(ridesRef.current) &&
        mountedRef.current
      ) {
        hydratedFromCache = true;
      }

      // Fresh fetch in background — avoid flashing the skeleton if we already painted cache.
      if (mountedRef.current && !hydratedFromCache) {
        setIsLoading(true);
      }

      // OPTIMIZATION: Fetch all data in parallel for maximum speed
      const [bookingRequests, deletedDummyKey, deletedCompletedKey, cancelledBookingsKey, instantBookingsResult] = await Promise.all([
        getOwnerBookings(user.id),
        getUserStorageKey('deleted_dummy_rides', user.id),
        getUserStorageKey('deleted_completed_bookings', user.id),
        getUserStorageKey('cancelled_bookings', user.id),
        // Fetch from bookings table in parallel (not sequential)
        // Include confirmed, in_progress, and completed bookings
        // OPTIMIZED: Use composite index (owner_id, status, start_time) for faster query
        supabase
          .from('bookings')
          .select('id, listing_id, owner_id, renter_id, start_time, end_time, status, pickup_address, pickup_latitude, pickup_longitude, created_at, updated_at, payment_status, total_price, booking_timer_duration_ms, booking_started_at, booking_timer_total_paused_ms, booking_timer_paused_at')
          .eq('owner_id', user.id)
          .in('status', ['confirmed', 'in_progress', 'completed']) // Include confirmed, in_progress, and completed
          .neq('status', 'cancelled') // EXPLICITLY exclude cancelled - double protection
          .order('start_time', { ascending: true })
          .limit(100) // Increased limit with optimized index
          .then(({ data, error }) => {
            if (error && __DEV__) {
              console.error('[Owner Hub Upcoming Rides] Error fetching from bookings table:', error);
            }
            return { data, error };
          }),
      ]);
      
      // Extract bookings data from result
      const { data: instantBookings, error: bookingsError } = instantBookingsResult;
      
      // AGGRESSIVE filtering: filter out ANY cancelled bookings that might have slipped through
      // This is a critical safety net
      const filteredInstantBookings = (instantBookings || []).filter(b => {
        const isCancelled = b.status === 'cancelled' || b.status === 'CANCELLED';
        if (isCancelled) {
          if (__DEV__) {
            console.error('[Load Rides] CRITICAL: Found cancelled booking in query results:', {
              id: b.id,
              status: b.status,
              owner_id: b.owner_id
            });
          }
          return false; // NEVER include cancelled bookings
        }
        return true;
      });
      
      if (__DEV__) {
        const cancelledCount = (instantBookings || []).filter(b => b.status === 'cancelled' || b.status === 'CANCELLED').length;
        if (cancelledCount > 0) {
          console.error('[Load Rides] ERROR: Query returned cancelled bookings despite filters:', cancelledCount);
        }
      }
      
      if (bookingsError && __DEV__) {
        console.error('[Owner Hub Upcoming Rides] Error fetching from bookings table:', bookingsError);
      }
      
      const [deletedDummyRides, deletedCompletedBookings, cancelledBookings] = await Promise.all([
        AsyncStorage.getItem(deletedDummyKey),
        AsyncStorage.getItem(deletedCompletedKey),
        AsyncStorage.getItem(cancelledBookingsKey),
      ]);
      
      const deletedDummyIds = deletedDummyRides ? new Set(JSON.parse(deletedDummyRides)) : new Set();
      const deletedCompletedIds = deletedCompletedBookings ? new Set(JSON.parse(deletedCompletedBookings)) : new Set();
      const cancelledIds = cancelledBookings ? new Set(JSON.parse(cancelledBookings)) : new Set();
      const allDeletedIds = new Set([...deletedDummyIds, ...deletedCompletedIds, ...cancelledIds]);
      
      // Convert BookingRequest to RentalRequest format
      // Filter out cancelled bookings before conversion (extra safety)
      const activeBookingRequests = bookingRequests.filter(br => br.status !== 'CANCELLED' && br.status !== 'REJECTED');
      const acceptedRides = activeBookingRequests.map(convertBookingRequestToRentalRequest);
      
      // Convert bookings table entries to RentalRequest format
      // Use the pre-filtered bookings (already excludes cancelled)
      const instantRides = await Promise.all(
        filteredInstantBookings.map(convertBookingToRentalRequest)
      );
      
      // Combine both sources
      let allRides = [...acceptedRides, ...instantRides];
      
      // Load AsyncStorage metadata as fallback and merge with rides
      // This ensures we show in_progress status even if migration hasn't been run
      const allRideIds = allRides.map(r => r.id);
      const bookingMetadataMap = await loadMetadataBatch(allRideIds);
      
      // Update rides with metadata (for backward compatibility)
      allRides = allRides.map(ride => {
        const hasBookingStarted = bookingMetadataMap[ride.id] || ride.status === 'in_progress';
        if (hasBookingStarted && ride.status !== 'in_progress') {
          // Override status if metadata indicates booking has started
          return { ...ride, status: 'in_progress' as RentalRequestStatus };
        }
        return ride;
      });
      
      // OPTIMIZATION: Fetch all dependent data in parallel (listings, renter profiles, metadata)
      // Use single pass to collect unique IDs for better performance
      const listingIdSet = new Set<string>();
      const renterIdSet = new Set<string>();
      const rideIds = new Array<string>(allRides.length);
      
      for (let i = 0; i < allRides.length; i++) {
        const ride = allRides[i];
        rideIds[i] = ride.id;
        if (ride.listingId) listingIdSet.add(ride.listingId);
        if (ride.renterId) renterIdSet.add(ride.renterId);
      }
      
      const uniqueListingIds = Array.from(listingIdSet);
      const uniqueRenterIds = Array.from(renterIdSet);
      
      // Fetch all data in parallel for maximum speed
      const [listingsResult, renterProfilesResult, metadataMap] = await Promise.all([
        // Batch fetch listing data INCLUDING photos and description for instant display
        uniqueListingIds.length > 0
          ? supabase
              .from('owner_listings')
              .select('id, name, tier, price_per_hour, photos, description')
              .in('id', uniqueListingIds)
              .then(({ data, error }) => {
                if (error && __DEV__) {
                  console.error('[Owner Hub Upcoming Rides] Error batch fetching listings:', error);
                }
                return data || [];
              })
              .catch(() => [])
          : Promise.resolve([]),
        
        // Batch fetch renter profiles
        uniqueRenterIds.length > 0
          ? supabase
              .from('user_profiles')
              .select('id, username, full_name, phone_number')
              .in('id', uniqueRenterIds)
              .then(({ data, error }) => {
                if (error && __DEV__) {
                  console.error('[Owner Hub Upcoming Rides] Error batch fetching renter profiles:', error);
                }
                return data || [];
              })
              .catch(() => [])
          : Promise.resolve([]),
        
        // Load metadata (AsyncStorage - already optimized with multiGet)
        loadMetadataBatch(rideIds),
      ]);
      
      // OPTIMIZATION: Build maps in parallel for better performance
      const [listingDataMap, renterDataMap] = await Promise.all([
        // Build listing map
        (() => {
          const map: Record<string, { name: string | null; tier: string | null; price_per_hour: number | null; photos: string[] | null; description: string | null }> = {};
          for (let i = 0; i < listingsResult.length; i++) {
            const listing = listingsResult[i];
            map[listing.id] = {
              name: listing.name || null,
              tier: listing.tier || null,
              price_per_hour: listing.price_per_hour || null,
              photos: listing.photos || null,
              description: listing.description || null,
            };
          }
          return map;
        })(),
        // Build renter map
        (() => {
          const map: Record<string, { name: string | undefined; phone: string | null }> = {};
          for (let i = 0; i < renterProfilesResult.length; i++) {
            const profile = renterProfilesResult[i];
            map[profile.id] = {
              name: profile.username || profile.full_name || undefined,
              phone: profile.phone_number || null,
            };
          }
          return map;
        })(),
      ]);
      
      // OPTIMIZATION: Update rides with all batch-fetched data in single pass
      // Pre-allocate array for better performance
      const updatedRides = new Array<RideWithMetadata>(allRides.length);
      for (let i = 0; i < allRides.length; i++) {
        const ride = allRides[i];
        const updates: any = {};
        
        // Update listing data INCLUDING photos and description for instant display
        if (ride.listingId && listingDataMap[ride.listingId]) {
          const listingData = listingDataMap[ride.listingId];
          if ((!ride.jetSkiModel || ride.jetSkiModel === 'Jet Ski') && listingData.name) {
            updates.jetSkiModel = listingData.name;
          }
          if (!ride.listingTier && listingData.tier) {
            updates.listingTier = listingData.tier;
          }
          // Set photos and description immediately from batch fetch
          if (listingData.photos && listingData.photos.length > 0) {
            updates.listingPhotos = listingData.photos;
          }
          if (listingData.description && listingData.description.trim().length > 0) {
            updates.listingDescription = listingData.description.trim();
          }
          // Recalculate price with actual price_per_hour if available
          if (listingData.price_per_hour && ride.hours) {
            updates.price = ride.hours * listingData.price_per_hour;
          }
        }
        
        // Update renter data
        if (ride.renterId && renterDataMap[ride.renterId]) {
          const renterData = renterDataMap[ride.renterId];
          if (!ride.renterName && renterData.name) {
            updates.renterName = renterData.name;
          }
          if (!ride.renterPhoneNumber && renterData.phone) {
            updates.renterPhoneNumber = renterData.phone || undefined;
          }
        }
        
        updatedRides[i] = Object.keys(updates).length > 0 ? { ...ride, ...updates } : ride;
      }
      allRides = updatedRides;
      
      // OPTIMIZATION: Apply metadata and filter deleted in single pass
      const now = new Date();
      const ridesWithTimerStatus: RideWithMetadata[] = [];
      // Pre-allocate with estimated capacity
      ridesWithTimerStatus.length = allRides.length;
      let insertIndex = 0;
      
      for (let i = 0; i < allRides.length; i++) {
        const ride = allRides[i];
        
        // Don't show if deleted
        if (allDeletedIds.has(ride.id)) continue;
        
        // Don't show cancelled bookings
        if (ride.status === 'cancelled') continue;
        
        // Add with timer status
        ridesWithTimerStatus[insertIndex++] = {
          ...ride,
          isTimerInProgress: metadataMap[ride.id] || ride.status === 'in_progress',
        };
      }
      
      // Trim to actual length
      ridesWithTimerStatus.length = insertIndex;
      
      // OPTIMIZATION: Preload pickup locations in parallel (both tables at once)
      const rideIdsForLocation = ridesWithTimerStatus.map(r => r.id).filter(Boolean);
      const locationMap: Record<string, { latitude: number; longitude: number }> = {};
      
      if (rideIdsForLocation.length > 0) {
        try {
          // Fetch from both tables in parallel
          const [bookingRequestsDataResult, bookingsDataResult] = await Promise.all([
            supabase
              .from('booking_requests')
              .select('id, pickup_latitude, pickup_longitude')
              .in('id', rideIdsForLocation)
              .then(({ data, error }) => {
                if (error && __DEV__) {
                  console.error('[Owner Hub] Error fetching booking_requests locations:', error);
                }
                return data || [];
              })
              .catch(() => []),
            supabase
              .from('bookings')
              .select('id, pickup_latitude, pickup_longitude')
              .in('id', rideIdsForLocation)
              .then(({ data, error }) => {
                if (error && __DEV__) {
                  console.error('[Owner Hub] Error fetching bookings locations:', error);
                }
                return data || [];
              })
              .catch(() => []),
          ]);
          
          // Merge results (bookings table takes precedence if both exist)
          [...bookingRequestsDataResult, ...bookingsDataResult].forEach(booking => {
            if (booking.pickup_latitude && booking.pickup_longitude && !locationMap[booking.id]) {
              locationMap[booking.id] = {
                latitude: Number(booking.pickup_latitude),
                longitude: Number(booking.pickup_longitude),
              };
            }
          });
        } catch (error) {
          if (__DEV__) {
            console.error('[Owner Hub Upcoming Rides] Error batch fetching pickup locations:', error);
          }
        }
      }
      
      // OPTIMIZATION: Update rides with location data in single pass
      for (let i = 0; i < ridesWithTimerStatus.length; i++) {
        const ride = ridesWithTimerStatus[i];
        if (ride.id && locationMap[ride.id]) {
          ridesWithTimerStatus[i] = {
            ...ride,
            pickupLatitude: locationMap[ride.id].latitude,
            pickupLongitude: locationMap[ride.id].longitude,
          };
        }
      }
      
      // OPTIMIZATION: Update rides with listing names from batch query (already fetched)
      // Single pass update for better performance
      for (let i = 0; i < ridesWithTimerStatus.length; i++) {
        const ride = ridesWithTimerStatus[i];
        if (ride.listingId && listingDataMap[ride.listingId]) {
          const listingData = listingDataMap[ride.listingId];
          if (listingData.name) {
            ridesWithTimerStatus[i] = {
              ...ride,
              jetSkiModel: listingData.name || ride.jetSkiModel || null,
            };
          }
        }
      }
      
      // Defer full listing details (photos, description) to load AFTER initial render
      // This prevents blocking the initial 7-second load
      const uniqueListingIdsForPreload = [...new Set(ridesWithTimerStatus.map(r => r.listingId).filter(Boolean))];
      const newCache: Record<string, any> = {};
      
      // Load full listing details in background (don't await - let it happen after render)
      if (uniqueListingIdsForPreload.length > 0) {
        // Batch fetch all listings at once instead of individual calls
        supabase
          .from('owner_listings')
          .select('id, name, description, photos, price_per_hour, tier, special_packages')
          .in('id', uniqueListingIdsForPreload)
          .eq('is_online', true)
          .then(({ data: fullListings, error: listingsError }) => {
            if (listingsError) {
              if (__DEV__) {
                console.error('[Owner Hub] Error batch fetching full listing details:', listingsError);
              }
              return;
            }
            
            if (fullListings && mountedRef.current) {
              // Build cache and update rides with photos/description
              fullListings.forEach((listing) => {
                newCache[listing.id] = {
                  id: listing.id,
                  name: listing.name,
                  description: listing.description || '',
                  photos: listing.photos || [],
                  pricePerHour: listing.price_per_hour,
                  tier: listing.tier || 'standard',
                  specialPackages: listing.special_packages || [],
                };
              });
              
              // Update listing details cache
              setListingDetailsCache((prev) => ({ ...prev, ...newCache }));
              
              // Update rides with photos/description (non-blocking update)
              setRides((prevRides) => {
                return prevRides.map((ride) => {
                  if (ride.listingId && newCache[ride.listingId]) {
                    const listing = newCache[ride.listingId];
                    return {
                      ...ride,
                      listingPhotos: listing.photos || [],
                      listingDescription: listing.description || undefined,
                    };
                  }
                  return ride;
                });
              });
            }
          })
          .catch((error) => {
            if (__DEV__) {
              console.error('[Owner Hub] Error in background listing fetch:', error);
            }
          });
      }
      
      if (!mountedRef.current) return;
      
      // Images will be cached automatically by expo-image when displayed
      // Photos will be loaded in background and updated via setRides above
      
      // Mark that fresh data has been loaded (prevents cached data from overwriting)
      freshDataLoadedRef.current = true;
      
      // OPTIMIZATION: Final filter in single pass - Remove ANY cancelled bookings before setting state
      // This is the last line of defense - filter out cancelled at multiple levels
      const activeRides: RideWithMetadata[] = [];
      activeRides.length = ridesWithTimerStatus.length;
      let activeIndex = 0;
      let cancelledCount = 0;
      
      for (let i = 0; i < ridesWithTimerStatus.length; i++) {
        const r = ridesWithTimerStatus[i];
        const isCancelled = r.status === 'cancelled' || r.status === 'CANCELLED';
        if (isCancelled) {
          cancelledCount++;
          if (__DEV__) {
            console.error('[Load Rides] CRITICAL: Cancelled booking made it to final filter:', {
              id: r.id,
              status: r.status,
              renterId: r.renterId
            });
          }
          continue; // NEVER include cancelled bookings
        }
        activeRides[activeIndex++] = r;
      }
      
      // Trim to actual length
      activeRides.length = activeIndex;
      
      if (__DEV__ && cancelledCount > 0) {
        console.error('[Load Rides] ERROR: Cancelled bookings in final filter:', cancelledCount);
      }
      
      // Now set rides with all preloaded data (photos, descriptions, locations)
      setRides(activeRides);
      ridesRef.current = activeRides; // Update ref

      // Populate in-memory ride details cache for instant display when navigating to ride-details
      for (let i = 0; i < activeRides.length; i++) {
        setCachedRide(activeRides[i].id, activeRides[i]);
      }
      
      // Save to cache for future instant loading (don't await to avoid blocking)
      // Only cache active rides (not cancelled) - final safety check before caching
      const cacheKey = getUserStorageKey('cached_owner_rides', user.id);
      cacheKey.then(key => {
        // Final safety check: ensure no cancelled bookings in cache
        const ridesToCache = activeRides.filter(r => {
          const isCancelled = r.status === 'cancelled' || r.status === 'CANCELLED';
          if (isCancelled && __DEV__) {
            console.error('[Cache] Attempted to cache cancelled booking:', r.id);
          }
          return !isCancelled;
        });
        AsyncStorage.setItem(key, JSON.stringify({
          allRides: ridesToCache, // Only cache non-cancelled rides
        })).catch(err => {
          if (__DEV__) {
            console.error('Error saving rides cache:', err);
          }
        });
      });
    } catch (error) {
      if (__DEV__) {
        console.error('Error loading rides:', error);
      }
      if (mountedRef.current) {
        // Only set empty array if we don't have any rides yet (first load)
        setRides(prevRides => {
          const newRides = prevRides.length === 0 ? [] : prevRides;
          ridesRef.current = newRides; // Update ref
          return newRides;
        });
      }
    } finally {
      if (mountedRef.current) {
        setIsLoading(false);
      }
      loadingRef.current = false;
    }
  }, [convertBookingRequestToRentalRequest, convertBookingToRentalRequest, loadMetadataBatch]);

  const loadRidesRef = useRef(loadRides);
  loadRidesRef.current = loadRides;

  /** Close sheet before confirm (caller) so WakeLink `alert` Modal never stacks on the sheet Modal. */
  const performOwnerCancelBooking = useCallback((rideId: string) => {
    void (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const user = session?.user ?? null;
        if (!user) {
          alert('Error', 'You must be logged in to cancel a booking');
          return;
        }

        const { data: bookingRow, error: bookingLookupErr } = await supabase
          .from('bookings')
          .select('id, owner_id')
          .eq('id', rideId)
          .maybeSingle();

        if (bookingLookupErr) {
          alert('Error', bookingLookupErr.message || 'Could not verify booking.');
          return;
        }

        const isInstantOwnerBooking =
          !!bookingRow &&
          sameSupabaseUserId(
            bookingRow.owner_id == null ? undefined : String(bookingRow.owner_id),
            user.id
          );

        const finalizeSuccess = async () => {
          setRides((prevRides) => {
            const filtered = prevRides.filter((r) => r.id !== rideId);
            ridesRef.current = filtered;
            return filtered;
          });
          try {
            const cacheKey = await getUserStorageKey('cached_owner_rides', user.id);
            await AsyncStorage.removeItem(cacheKey);
          } catch (e) {
            if (__DEV__) {
              console.error('[Cancel Booking] Error clearing cache:', e);
            }
          }
          try {
            const forceKey = await getUserStorageKey('force_refresh_owner_upcoming_rides', user.id);
            await AsyncStorage.setItem(forceKey, 'true');
          } catch {
            // non-blocking
          }
          setTimeout(() => {
            loadRides(false).catch(() => {});
          }, 400);
          await invalidateAvailabilityAfterBookingChange();
          alert(
            'Success',
            `Booking cancelled and any payment on file was returned to the renter's card.${REFUND_SETTLEMENT_NOTE_FOR_PAYEE}`
          );
        };

        if (isInstantOwnerBooking) {
          const { refundInstantBookingPayment } = await import('../services/paymentService');
          const refundResult = await refundInstantBookingPayment(rideId);
          if (!refundResult.success) {
            alert(
              'Refund failed',
              refundResult.error ||
                'The payment could not be returned. The booking was not cancelled. Please try again or contact support.'
            );
            return;
          }

          const { error: cancelErr } = await supabase
            .from('bookings')
            .update({
              status: 'cancelled',
              owner_payout_amount: 0,
              platform_fee_amount: 0,
              payment_transferred_at: null,
              updated_at: new Date().toISOString(),
            })
            .eq('id', rideId)
            .eq('owner_id', user.id);

          if (cancelErr) {
            alert(
              'Partial error',
              'The refund was processed, but we could not update the booking status. Please pull to refresh or contact support.'
            );
            return;
          }

          await finalizeSuccess();
        } else {
          const result = await cancelBookingRequest(rideId, 'owner', user.id);
          if (result.success) {
            await finalizeSuccess();
          } else {
            alert('Error', result.error || 'Failed to cancel booking');
          }
        }
      } catch (error: any) {
        if (__DEV__) {
          console.error('[Owner Hub Upcoming Rides] Error cancelling booking:', error);
        }
        alert('Error', error?.message || 'Failed to cancel booking');
      }
    })();
  }, [loadRides]);

  // Subscribe to real-time booking status changes
  useEffect(() => {
    let unsubscribe: (() => void) | null = null;

    const scheduleDebouncedOwnerHubReload = () => {
      if (!upcomingRidesFocusedRef.current) {
        pendingOwnerRidesReloadRef.current = true;
        return;
      }
      if (ownerHubRidesReloadDebounceRef.current) {
        clearTimeout(ownerHubRidesReloadDebounceRef.current);
      }
      ownerHubRidesReloadDebounceRef.current = setTimeout(() => {
        ownerHubRidesReloadDebounceRef.current = null;
        if (!upcomingRidesFocusedRef.current || loadingRef.current) return;
        loadRidesRef.current(false).catch((error) => {
          if (__DEV__) {
            console.error('[Owner Hub] Error in debounced rides reload:', error);
          }
        });
      }, 500);
    };

    const setupSubscription = async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) {
          return;
        }

        // Subscribe to booking status changes
        unsubscribe = subscribeToBookingStatusChanges(user.id, (bookingId, newStatus, table, bookingData) => {
          if (!mountedRef.current) {
            return;
          }
          // INSTANT UPDATE: Handle status changes directly from database (single source of truth)
          // For bookings table, read status directly from bookingData.status
          if (table === 'bookings' && bookingData) {
            const dbStatus = bookingData.status;
            
            // Map database status to RentalRequestStatus
            let displayStatus: RentalRequestStatus = 'details_sent';
            if (dbStatus === 'in_progress') {
              displayStatus = 'in_progress';
            } else if (dbStatus === 'completed') {
              displayStatus = 'completed';
            } else if (dbStatus === 'cancelled') {
              displayStatus = 'cancelled';
            } else {
              displayStatus = 'details_sent'; // 'confirmed' or 'hold'
            }
            
            // Update local state instantly
            setRides(prevRides => {
              return prevRides.map(ride => {
                if (ride.id === bookingId) {
                  const updatedRide = {
                    ...ride,
                    status: displayStatus,
                  };
                  
                  return updatedRide;
                }
                return ride;
              });
            });
            
            // Also update timerRide if it's the active booking
            setTimerRide(prevTimerRide => {
              if (prevTimerRide && prevTimerRide.id === bookingId) {
                return {
                  ...prevTimerRide,
                  status: displayStatus,
                };
              }
              return prevTimerRide;
            });
            
            if (!loadingRef.current) {
              scheduleDebouncedOwnerHubReload();
            }
            return; // Exit early, already handled
          }
          
          // LEGACY: Handle booking_started_at changes (for booking_requests table)
          if (bookingData && bookingData.booking_started_at) {
            const bookingStartedAt = bookingData.booking_started_at;
            
            // Update local state instantly
            setRides(prevRides => {
              return prevRides.map(ride => {
                if (ride.id === bookingId) {
                  // Check if booking is in progress
                  let isInProgress = false;
                  if (bookingData.end_time) {
                    const endTime = new Date(bookingData.end_time);
                    const now = new Date();
                    if (endTime > now) {
                      isInProgress = true;
                    }
                  } else {
                    isInProgress = true;
                  }
                  
                  // Update status and bookingStartedAt
                  const updatedRide = {
                    ...ride,
                    bookingStartedAt,
                    status: isInProgress ? 'in_progress' : ride.status,
                  };
                  
                  return updatedRide;
                }
                return ride;
              });
            });
            
            // Also update timerRide if it's the active booking
            setTimerRide(prevTimerRide => {
              if (prevTimerRide && prevTimerRide.id === bookingId) {
                return {
                  ...prevTimerRide,
                  bookingStartedAt,
                  status: 'in_progress' as RentalRequestStatus,
                };
              }
              return prevTimerRide;
            });
          }
          
          if (!loadingRef.current) {
            scheduleDebouncedOwnerHubReload();
          }
        });
      } catch (error) {
        if (__DEV__) {
          console.error('[Owner Hub] Error setting up status subscription:', error);
        }
      }
    };

    setupSubscription();

    return () => {
      if (ownerHubRidesReloadDebounceRef.current) {
        clearTimeout(ownerHubRidesReloadDebounceRef.current);
        ownerHubRidesReloadDebounceRef.current = null;
      }
      if (unsubscribe) {
        unsubscribe();
      }
    };
  }, []); // Only run once on mount

  // Memoized filtered lists for better performance
  const { inProgressRides, completedRides, upcomingRides } = useMemo(() => {
    // Filter out cancelled bookings
    const activeRides = rides.filter(r => r.status !== 'cancelled');
    const inProgress = activeRides.filter(r => r.status === 'in_progress');
    const completed = activeRides.filter(r => r.status === 'completed');
    const upcoming = activeRides.filter(r => 
      r.status === 'renter_confirmed' || r.status === 'details_sent'
    );
    
    // Sort each group by start_time (earliest first)
    const sortByStartTime = (a: typeof activeRides[0], b: typeof activeRides[0]) => {
      if (a.startTime && b.startTime) {
        return new Date(a.startTime).getTime() - new Date(b.startTime).getTime();
      }
      if (a.startTime) return -1;
      if (b.startTime) return 1;
      return 0;
    };
    
    return { 
      inProgressRides: inProgress.sort(sortByStartTime), 
      completedRides: completed.sort(sortByStartTime), 
      upcomingRides: upcoming.sort(sortByStartTime) 
    };
  }, [rides]);

  // Memoized handlers
  const handleViewCard = useCallback((id: string) => {
    const ride = rides.find(r => r.id === id);
    if (ride) {
      handleOpenRideDetails(ride);
    }
  }, [rides]);

  const handleOpenRideDetails = useCallback((ride: RideWithMetadata) => {
    triggerLightPress();

    cancelAnimation(translateY);
    cancelAnimation(opacity);
    cancelAnimation(scale);
    translateY.value = SHEET_HEIGHT;
    opacity.value = 0;
    scale.value = 0.95;
    sheetOpenAnimationCommittedRef.current = false;

    // Set pickup location instantly from preloaded ride data
    const pickupLocationToSet = ride.pickupLatitude && ride.pickupLongitude
      ? {
          latitude: ride.pickupLatitude,
          longitude: ride.pickupLongitude,
        }
      : null;
    
    // Set listing details from ride data immediately (already loaded)
    // Prioritize ride data (listingPhotos/listingDescription) which is already fetched
    const listingDetailsToSet = ride.listingPhotos && ride.listingPhotos.length > 0
      ? {
          id: ride.listingId || undefined,
          name: ride.jetSkiModel || 'Jet Ski',
          photos: ride.listingPhotos,
          description: ride.listingDescription || '',
          tier: ride.listingTier || null,
        }
      : (ride.listingId && listingDetailsCache[ride.listingId])
        ? listingDetailsCache[ride.listingId]
        : null;
    
    // Set all state synchronously in a single batch (React 18 auto-batches)
    setSelectedRide(ride);
    setListingDetails(listingDetailsToSet);
    setPickupLocation(pickupLocationToSet);
    setPhotoIndex(0);
    setLoadingListing(false);
    setShowBottomSheet(true);
    
    // Load full listing details in background if not already cached (non-blocking)
    if (ride.listingId && !listingDetailsCache[ride.listingId]) {
      getListingByIdPublic(ride.listingId)
        .then((listing) => {
          setListingDetails(listing);
          // Update cache for future use
          setListingDetailsCache((prev) => ({
            ...prev,
            [ride.listingId!]: listing,
          }));
        })
        .catch((error) => {
          console.error('[Owner Hub Upcoming Rides] Error loading listing details:', error);
        });
    }
    
    // Fetch location in background if not available in ride data (non-blocking)
    if (!ride.pickupLatitude || !ride.pickupLongitude) {
      (async () => {
        try {
          const { data: bookingData } = await supabase
            .from('booking_requests')
            .select('pickup_latitude, pickup_longitude')
            .eq('id', ride.id)
            .single();
          
          if (bookingData?.pickup_latitude && bookingData?.pickup_longitude) {
            setPickupLocation({
              latitude: Number(bookingData.pickup_latitude),
              longitude: Number(bookingData.pickup_longitude),
            });
          } else {
            const { data: instantBooking } = await supabase
              .from('bookings')
              .select('pickup_latitude, pickup_longitude')
              .eq('id', ride.id)
              .single();
            
            if (instantBooking?.pickup_latitude && instantBooking?.pickup_longitude) {
              setPickupLocation({
                latitude: Number(instantBooking.pickup_latitude),
                longitude: Number(instantBooking.pickup_longitude),
              });
            }
          }
        } catch {
          // Ignore errors
        }
      })();
    }
  }, [listingDetailsCache, SHEET_HEIGHT, translateY, opacity, scale]);
  
  // Assign ref for reopening bottom sheet after returning from map
  handleOpenRideDetailsRef.current = handleOpenRideDetails;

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
      setSelectedRide(null);
      setListingDetails(null);
      setPickupLocation(null);
    }, ANIMATION_DURATION_CLOSE);
  }, [translateY, opacity, scale, SHEET_HEIGHT, ANIMATION_DURATION_CLOSE]);

  const handleOpenAppleMaps = useCallback(() => {
    if (!pickupLocation) {
      alert('Location Not Available', 'The pickup location coordinates are not available.');
      return;
    }
    const { latitude: lat, longitude: lng } = pickupLocation;
    openAppleMaps(lat, lng);
    handleCloseBottomSheet();
  }, [pickupLocation, handleCloseBottomSheet]);

  const handleOpenGoogleMaps = useCallback(() => {
    if (!pickupLocation) {
      alert('Location Not Available', 'The pickup location coordinates are not available.');
      return;
    }
    const { latitude: lat, longitude: lng } = pickupLocation;
    openGoogleMaps(lat, lng);
    handleCloseBottomSheet();
  }, [pickupLocation, handleCloseBottomSheet]);

  // Check Live Activity support
  useEffect(() => {
    if (Platform.OS === 'ios') {
      liveActivityService.isSupported().then(supported => {
        setIsLiveActivitySupported(supported);
      });
    }
  }, []);

  // Load timer ride data
  const loadTimerRide = useCallback(async (rideId: string, skipLoadingState = false) => {
    if (!skipLoadingState) {
      setIsTimerLoading(true);
    }
    try {
      const metadataKey = `booking_metadata_${rideId}`;
      const pauseStateKey = `timer_pause_state_${rideId}`;
      const [bookingRequest, metadataData, liveActivityData, pauseStateData] = await Promise.all([
        getBookingRequest(rideId).catch(() => null),
        AsyncStorage.getItem(metadataKey).catch(() => null),
        AsyncStorage.getItem(`live_activity_active_${rideId}`).catch(() => null),
        AsyncStorage.getItem(pauseStateKey).catch(() => null),
      ]);

      if (!timerUiSessionActiveRef.current || !upcomingRidesFocusedRef.current || !mountedRef.current) {
        setIsTimerLoading(false);
        return;
      }

      if (bookingRequest) {
        let metadata: any = {};
        try {
          if (metadataData) {
            metadata = JSON.parse(metadataData);
          }
        } catch (metadataError) {
          // Ignore parse errors
        }

        // Calculate base price
        const basePrice = bookingRequest.listing_price_per_hour 
          ? bookingRequest.listing_price_per_hour * bookingRequest.hours 
          : bookingRequest.hours * 120;
        
        // Check for special package
        const totalPriceValue = bookingRequest.total_price ? parseFloat(bookingRequest.total_price.toString()) : null;
        const isSpecialPackage = totalPriceValue !== null && totalPriceValue > 0 && 
          (Math.abs(totalPriceValue - basePrice) > 0.01 || bookingRequest.pricing_type === 'special');
        
        const specialPriceValue = isSpecialPackage && totalPriceValue !== null && totalPriceValue > 0
          ? totalPriceValue
          : null;
        
        const finalSpecialPrice = specialPriceValue !== null && specialPriceValue > 0 ? specialPriceValue : null;
        const finalSpecialLabel = finalSpecialPrice ? (bookingRequest.special_label || `${bookingRequest.hours} hrs for $${finalSpecialPrice}`) : null;

        // Convert to RentalRequest format
        let status: RentalRequestStatus = 'renter_confirmed';
        if (bookingRequest.status === 'COMPLETED') {
          status = 'completed';
        } else if (bookingRequest.status === 'CANCELLED') {
          status = 'cancelled';
        } else if (bookingRequest.status === 'REJECTED') {
          status = 'cancelled';
        } else if (bookingRequest.status === 'DOC_SIGNED' || bookingRequest.status === 'DETAILS_SENT') {
          status = 'details_sent';
        } else if (bookingRequest.status === 'RENTER_ACCEPTED') {
          status = 'renter_confirmed';
        }
        
        if (metadata?.bookingStartedAt && status !== 'cancelled') {
          status = 'in_progress';
        }

        const price = specialPriceValue && specialPriceValue > 0 ? specialPriceValue : basePrice;

        const brAny = bookingRequest as any;
        const rentalRequest: RideWithMetadata = {
          id: bookingRequest.id,
          renterId: bookingRequest.renter_id,
          renterName: bookingRequest.renter_name || undefined,
          ownerId: bookingRequest.claimed_by_owner_id || null,
          hours: bookingRequest.hours,
          listingId: bookingRequest.listing_id || null,
          jetSkiModel: bookingRequest.listing_name || null,
          startTime: bookingRequest.start_time || null,
          endTime: bookingRequest.end_time || null,
          address: bookingRequest.address || null,
          notes: bookingRequest.special_notes || null,
          price,
          signedAgreementUrl: bookingRequest.signed_document_url || null,
          status,
          createdAt: bookingRequest.created_at,
          updatedAt: bookingRequest.updated_at,
          bookingStartedAt: metadata?.bookingStartedAt || null,
          overtimeCharges: metadata?.overtimeCharges || 0,
          timerDurationMs:
            brAny.booking_timer_duration_ms != null && Number(brAny.booking_timer_duration_ms) > 0
              ? Math.round(Number(brAny.booking_timer_duration_ms))
              : undefined,
        };

        const notificationFlagsKey = `booking_notification_flags_${rideId}`;
        const flagsData = await AsyncStorage.getItem(notificationFlagsKey);
        if (!timerUiSessionActiveRef.current || !upcomingRidesFocusedRef.current || !mountedRef.current) {
          setIsTimerLoading(false);
          return;
        }
        if (flagsData) {
          const flags = JSON.parse(flagsData);
          fiveMinNotificationSentRef.current = flags.fiveMinSent || false;
          twoMinNotificationSentRef.current = flags.twoMinSent || false;
          timerEndNotificationSentRef.current = flags.timerEndSent || false;
        }

        setTimerRide(rentalRequest);
        setSpecialPrice(finalSpecialPrice);
        setSpecialLabel(finalSpecialLabel);
        setOvertimeCharges(rentalRequest.overtimeCharges || 0);
        setIsLiveActivityActive(liveActivityData === 'true');
        
        // Load pause state
        if (pauseStateData) {
          try {
            const pauseState = JSON.parse(pauseStateData);
            const wall =
              typeof pauseState.pausedAt === 'number' && Number.isFinite(pauseState.pausedAt)
                ? pauseState.pausedAt
                : null;
            setIsPaused(pauseState.isPaused || false);
            setPausedAt(wall);
            timerPausedWallMsRef.current = pauseState.isPaused && wall != null ? wall : null;
            const pausedTime = pauseState.totalPausedTime || 0;
            setTotalPausedTime(pausedTime);
            totalPausedTimeRef.current = pausedTime;
            // Recalculate expected end time when loading pause state
            setTimeout(() => recalculateExpectedEndTime(), 0);
          } catch (error) {
            // Ignore parse errors
          }
        }
      } else {
        // Fallback: find ride from existing rides and merge with metadata
        const ride = rides.find(r => r.id === rideId);
        if (ride) {
          // Parse metadata if available
          let metadata: any = {};
          try {
            if (metadataData) {
              metadata = JSON.parse(metadataData);
            }
          } catch (error) {
            // Ignore parse errors
          }
          
          const rideWithMetadata: RideWithMetadata = {
            ...ride,
            bookingStartedAt: metadata?.bookingStartedAt || ride.bookingStartedAt || null,
            overtimeCharges: metadata?.overtimeCharges || ride.overtimeCharges || 0,
            status: metadata?.bookingStartedAt ? 'in_progress' : ride.status,
          };

          const notificationFlagsKeyBr = `booking_notification_flags_${rideId}`;
          const flagsDataBr = await AsyncStorage.getItem(notificationFlagsKeyBr);
          if (!timerUiSessionActiveRef.current || !upcomingRidesFocusedRef.current || !mountedRef.current) {
            setIsTimerLoading(false);
            return;
          }
          if (flagsDataBr) {
            const flags = JSON.parse(flagsDataBr);
            fiveMinNotificationSentRef.current = flags.fiveMinSent || false;
            twoMinNotificationSentRef.current = flags.twoMinSent || false;
            timerEndNotificationSentRef.current = flags.timerEndSent || false;
          }

          setTimerRide(rideWithMetadata);
          setOvertimeCharges(rideWithMetadata.overtimeCharges || 0);
          setIsLiveActivityActive(liveActivityData === 'true');

          if (pauseStateData) {
            try {
              const pauseState = JSON.parse(pauseStateData);
              const wall =
                typeof pauseState.pausedAt === 'number' && Number.isFinite(pauseState.pausedAt)
                  ? pauseState.pausedAt
                  : null;
              setIsPaused(pauseState.isPaused || false);
              setPausedAt(wall);
              timerPausedWallMsRef.current = pauseState.isPaused && wall != null ? wall : null;
              const pausedTime = pauseState.totalPausedTime || 0;
              setTotalPausedTime(pausedTime);
              totalPausedTimeRef.current = pausedTime;
              setTimeout(() => recalculateExpectedEndTime(), 0);
            } catch {
              // ignore
            }
          }

          setIsTimerLoading(false);
        } else {
          setIsTimerLoading(false);
        }
      }
    } catch (error) {
      console.error('Error loading timer ride:', error);
      setIsTimerLoading(false);
    }
  }, [rides]);

  // Recalculate expected end time (called when pause state changes)
  const recalculateExpectedEndTime = useCallback(() => {
    if (!timerRide || !timerRide.bookingStartedAt) return;
    const startedAt = new Date(timerRide.bookingStartedAt!).getTime();
    const currentPausedTime = totalPausedTimeRef.current;
    const D = resolveBookingDurationMs(timerRide.hours, timerRide.timerDurationMs);
    const adjustedStartTime = startedAt + currentPausedTime;
    expectedEndTimeRef.current = adjustedStartTime + D;
  }, [timerRide]);

  // Start timer
  const startTimer = useCallback(() => {
    if (!timerRide || !timerRide.bookingStartedAt) return;

    // Calculate expected end time once when timer starts
    recalculateExpectedEndTime();

    const updateTimer = () => {
      if (
        !timerUiSessionActiveRef.current ||
        !mountedRef.current ||
        !upcomingRidesFocusedRef.current
      ) {
        return;
      }
      if (!timerRide || expectedEndTimeRef.current === null) return;

      // Paused: freeze at E − pauseWall (same basis as running `E - now`). Prefer
      // `timerPausedWallMsRef` so a tick queued before React commits pause cannot step the UI.
      const E = expectedEndTimeRef.current;
      const pauseWall =
        timerPausedWallMsRef.current ??
        (isPaused && pausedAt != null ? pausedAt : null);
      if (pauseWall != null && timerRide.bookingStartedAt) {
        const frozenRemaining = Math.max(0, E - pauseWall);
        setTimeRemaining(Math.floor(frozenRemaining / 1000) * 1000);
        setIsOvertime(false);
        setOvertimeSeconds(0);
        overtimeSecondsRef.current = 0;
        return;
      }

      const startedAtMs = new Date(timerRide.bookingStartedAt!).getTime();
      const devElapsed = getDevBookingTimerElapsedMult();
      const mult = timerPreviewSpeed * devElapsed;
      const effectiveNow =
        mult === 1
          ? Date.now()
          : startedAtMs + (Date.now() - startedAtMs) * mult;

      const remaining = E - effectiveNow + BOOKING_TIMER_DISPLAY_BIAS_MS;

      if (remaining > 0) {
        setTimeRemaining(remaining);
        setIsOvertime(false);
        setOvertimeSeconds(0);
        overtimeSecondsRef.current = 0;
        
        if (bookingTimerShouldFireFiveMinuteWarning(remaining) && !fiveMinNotificationSentRef.current) {
          const renterName = timerRide.renterName || 'Guest';
          const jetSkiName = timerRide.jetSkiModel || 'jet ski';
          sendOwnerNotification(
            '5 Minutes Remaining',
            `Booking for ${renterName} on ${jetSkiName} will end in 5 minutes`,
            timerRide.id
          );
          saveNotificationFlag('fiveMinSent', timerRide.id);
        }
        
        if (bookingTimerShouldFireTwoMinuteWarning(remaining) && !twoMinNotificationSentRef.current) {
          const renterName = timerRide.renterName || 'Guest';
          const jetSkiName = timerRide.jetSkiModel || 'jet ski';
          sendOwnerNotification(
            '2 Minutes Remaining',
            `Booking for ${renterName} on ${jetSkiName} will end in 2 minutes`,
            timerRide.id
          );
          twoMinNotificationSentRef.current = true;
          saveNotificationFlag('twoMinSent', timerRide.id);
        }
      } else {
        // Overtime - counting up
        setIsOvertime(true);
        setTimeRemaining(0);
        // Calculate overtime in seconds (always positive since we're past end time)
        const overtimeMs = effectiveNow - E - BOOKING_TIMER_DISPLAY_BIAS_MS;
        const overtimeSeconds = Math.max(0, Math.floor(overtimeMs / 1000)); // Convert to seconds
        setOvertimeSeconds(overtimeSeconds);
        overtimeSecondsRef.current = overtimeSeconds;
        
        if (!timerEndNotificationSentRef.current && overtimeSeconds < 60) {
          const renterName = timerRide.renterName || 'Guest';
          const jetSkiName = timerRide.jetSkiModel || 'jet ski';
          sendOwnerNotification(
            'Booking Time Ended',
            `Booking time for ${renterName} on ${jetSkiName} has ended. Overtime charges now apply.`,
            timerRide.id
          );
          saveNotificationFlag('timerEndSent', timerRide.id);
        }
        
        const newCharges = computeBookingOvertimeChargeDollars({
          overtimeSeconds,
          bookingPrice: timerRide.price,
          bookingHours: timerRide.hours,
        });
        setOvertimeCharges(prevCharges => {
          if (newCharges !== prevCharges) {
            // Update charges asynchronously - don't block timer if it fails
            updateOvertimeCharges(newCharges, timerRide.id).catch(error => {
              // Silently handle errors - timer should continue even if storage fails
              if (__DEV__) {
                console.warn('[Timer] Failed to update overtime charges:', error);
              }
            });
            return newCharges;
          }
          return prevCharges;
        });
      }
    };

    timerTickGenerationRef.current += 1;
    const gen = timerTickGenerationRef.current;

    // Wall-aligned ~1 Hz: exact remaining = E − now each tick (never skip a wall second).
    updateTimer();
    const tickDelayMs = () => {
      const combined = timerPreviewSpeed * getDevBookingTimerElapsedMult();
      return combined > 1
        ? Math.max(50, Math.round(1000 / combined))
        : msToNextWholeSecond();
    };
    const loop = () => {
      if (gen !== timerTickGenerationRef.current) return;
      if (
        !timerUiSessionActiveRef.current ||
        !mountedRef.current ||
        !upcomingRidesFocusedRef.current
      ) {
        return;
      }
      updateTimer();
      if (gen !== timerTickGenerationRef.current) return;
      timerIntervalRef.current = setTimeout(loop, tickDelayMs());
    };
    if (timerIntervalRef.current) clearTimeout(timerIntervalRef.current);
    timerIntervalRef.current = setTimeout(loop, tickDelayMs());
  }, [timerRide, isPaused, pausedAt, recalculateExpectedEndTime, timerPreviewSpeed]);

  const toggleTimerPreviewSpeed = useCallback(() => {
    triggerLightPress();
    setTimerPreviewSpeed((s) => (s === 1 ? BOOKING_TIMER_PREVIEW_SPEED_MULT : 1));
  }, []);

  // Start timer when ride is loaded and has bookingStartedAt
  useEffect(() => {
    if (!timerUiSessionActiveRef.current) {
      clearBookingTimerIntervals();
      return;
    }
    if (timerRide && timerRide.bookingStartedAt) {
      startTimer();
    }
    return () => {
      clearBookingTimerIntervals();
    };
  }, [timerRide, startTimer, clearBookingTimerIntervals]);

  // Cleanup timer on unmount
  useEffect(() => {
    return () => {
      clearBookingTimerIntervals();
      if (timerSheetCloseTimeoutRef.current) {
        clearTimeout(timerSheetCloseTimeoutRef.current);
        timerSheetCloseTimeoutRef.current = null;
      }
      isClosingTimerSheetRef.current = false;
    };
  }, [clearBookingTimerIntervals]);

  const sendOwnerNotification = async (title: string, body: string, requestId: string) => {
    try {
      const { status } = await Notifications.getPermissionsAsync();
      if (status !== 'granted') {
        await Notifications.requestPermissionsAsync({
          ios: {
            allowAlert: true,
            allowBadge: true,
            allowSound: true,
          },
        });
      }

      await Notifications.scheduleNotificationAsync({
        content: {
          title,
          body,
          sound: true,
          priority: Notifications.AndroidNotificationPriority.HIGH,
          ...(Platform.OS === 'ios' && {
            interruptionLevel: 'timeSensitive' as const,
          }),
          data: {
            type: 'BOOKING_TIMER',
            requestId,
          },
        },
        trigger: null,
      });
    } catch (error) {
      console.error('Error sending notification:', error);
    }
  };

  const testAllNotifications = async () => {
    if (!timerRide) return;
    const renterName = timerRide.renterName || 'Guest';
    const jetSkiName = timerRide.jetSkiModel || 'jet ski';
    
    // Trigger all three notifications with a small delay between each
    await sendOwnerNotification(
      '5 Minutes Remaining',
      `Booking for ${renterName} on ${jetSkiName} will end in 5 minutes`,
      timerRide.id
    );
    
    setTimeout(async () => {
      await sendOwnerNotification(
        '2 Minutes Remaining',
        `Booking for ${renterName} on ${jetSkiName} will end in 2 minutes`,
        timerRide.id
      );
    }, 2000);
    
    setTimeout(async () => {
      await sendOwnerNotification(
        'Booking Time Ended',
        `Booking time for ${renterName} on ${jetSkiName} has ended. Overtime charges now apply.`,
        timerRide.id
      );
    }, 4000);
  };

  const saveNotificationFlag = async (flagName: 'fiveMinSent' | 'twoMinSent' | 'timerEndSent', requestId: string) => {
    try {
      const notificationFlagsKey = `booking_notification_flags_${requestId}`;
      const flagsData = await AsyncStorage.getItem(notificationFlagsKey);
      const flags = flagsData ? JSON.parse(flagsData) : {};
      flags[flagName] = true;
      await AsyncStorage.setItem(notificationFlagsKey, JSON.stringify(flags));
      
      if (flagName === 'fiveMinSent') {
        fiveMinNotificationSentRef.current = true;
      } else if (flagName === 'twoMinSent') {
        twoMinNotificationSentRef.current = true;
      } else if (flagName === 'timerEndSent') {
        timerEndNotificationSentRef.current = true;
      }
    } catch (error) {
      console.error('Error saving notification flag:', error);
    }
  };

  const updateOvertimeCharges = async (charges: number, requestId: string) => {
    try {
      const metadataKey = `booking_metadata_${requestId}`;
      let metadata: any = {};
      try {
        const metadataData = await AsyncStorage.getItem(metadataKey);
        if (metadataData) {
          metadata = JSON.parse(metadataData);
        }
      } catch (error) {
        // Ignore if no existing metadata
      }
      
      metadata.overtimeCharges = charges;
      await AsyncStorage.setItem(metadataKey, JSON.stringify(metadata));

      await supabase
        .from('bookings')
        .update({ overtime_charges: charges, updated_at: new Date().toISOString() })
        .eq('id', requestId);

      if (timerRide) {
        setTimerRide({ ...timerRide, overtimeCharges: charges });
      }
      setOvertimeCharges(charges);
    } catch (error) {
      console.error('Error updating overtime charges:', error);
    }
  };

  const handleStartBooking = useCallback(async (id: string, fromSheet = false) => {
    // If opening from sheet, add a small delay for smoother transition
    if (fromSheet) {
      await new Promise(resolve => setTimeout(resolve, 300));
    }
    if (!mountedRef.current || !upcomingRidesFocusedRef.current) {
      return;
    }

    // Check if booking is already in progress - if so, skip photo upload
    const existingRide = rides.find(r => r.id === id);
    if (existingRide?.status === 'in_progress') {
      // Already in progress, go straight to timer
      const metadataKey = `booking_metadata_${id}`;
      const pauseStateKey = `timer_pause_state_${id}`;
      let metadata: any = {};
      let pauseState: any = {};
      try {
        const [metadataData, pauseStateData] = await Promise.all([
          AsyncStorage.getItem(metadataKey),
          AsyncStorage.getItem(pauseStateKey),
        ]);
        if (metadataData) {
          metadata = JSON.parse(metadataData);
        }
        if (pauseStateData) {
          pauseState = JSON.parse(pauseStateData);
        }
      } catch (error) {
        // Ignore parse errors
      }
      
      const rideWithMetadata: RideWithMetadata = {
        ...existingRide,
        bookingStartedAt: metadata?.bookingStartedAt || existingRide.bookingStartedAt || null,
        overtimeCharges: metadata?.overtimeCharges || existingRide.overtimeCharges || 0,
        status: 'in_progress',
      };
      setTimerRide(rideWithMetadata);
      setOvertimeCharges(rideWithMetadata.overtimeCharges || 0);
      
      if (pauseState) {
        const wall =
          typeof pauseState.pausedAt === 'number' && Number.isFinite(pauseState.pausedAt)
            ? pauseState.pausedAt
            : null;
        setIsPaused(pauseState.isPaused || false);
        setPausedAt(wall);
        timerPausedWallMsRef.current = pauseState.isPaused && wall != null ? wall : null;
        const pausedTime = pauseState.totalPausedTime || 0;
        setTotalPausedTime(pausedTime);
        totalPausedTimeRef.current = pausedTime;
        setTimeout(() => recalculateExpectedEndTime(), 0);
      }
      
      setIsTimerLoading(false);
      isClosingTimerSheetRef.current = false;
      if (timerSheetCloseTimeoutRef.current) {
        clearTimeout(timerSheetCloseTimeoutRef.current);
        timerSheetCloseTimeoutRef.current = null;
      }
      timerUiSessionActiveRef.current = true;
      setShowTimerBottomSheet(true);
      loadTimerRide(id, true).catch(error => {
        console.error('Error loading timer ride:', error);
      });
      return;
    }
    
    // Check if pre-ride photos already exist first
    // If photos exist, go straight to timer
    // If not, show upload sheet
    try {
      // Check bookings table first (instant book)
      const { data: booking, error: bookingError } = await supabase
        .from('bookings')
        .select('pre_ride_photos')
        .eq('id', id)
        .single();
      
      let hasPreRidePhotos = false;
      
      if (!bookingError && booking) {
        hasPreRidePhotos = booking.pre_ride_photos && Array.isArray(booking.pre_ride_photos) && booking.pre_ride_photos.length > 0;
      } else {
        // Try booking_requests table (legacy)
        const { data: bookingRequest, error: brError } = await supabase
          .from('booking_requests')
          .select('pre_ride_photos')
          .eq('id', id)
          .single();
        
        if (!brError && bookingRequest) {
          hasPreRidePhotos = bookingRequest.pre_ride_photos && Array.isArray(bookingRequest.pre_ride_photos) && bookingRequest.pre_ride_photos.length > 0;
        }
      }
      
      if (hasPreRidePhotos) {
        // Photos exist - go straight to timer (skip upload sheet)
        // Set up ride data immediately for instant display
        if (existingRide) {
          const rideWithMetadata: RideWithMetadata = {
            ...existingRide,
            bookingStartedAt: existingRide.bookingStartedAt || null,
            overtimeCharges: existingRide.overtimeCharges || 0,
            status: existingRide.status,
          };
          setTimerRide(rideWithMetadata);
          setOvertimeCharges(rideWithMetadata.overtimeCharges || 0);
          setIsTimerLoading(false);
        } else {
          setIsTimerLoading(true);
        }
        
        // Open timer sheet immediately
        isClosingTimerSheetRef.current = false;
        if (timerSheetCloseTimeoutRef.current) {
          clearTimeout(timerSheetCloseTimeoutRef.current);
          timerSheetCloseTimeoutRef.current = null;
        }
        timerUiSessionActiveRef.current = true;
        setShowTimerBottomSheet(true);
        
        // Load metadata and full data in background (non-blocking)
        const metadataKey = `booking_metadata_${id}`;
        const pauseStateKey = `timer_pause_state_${id}`;
        
        Promise.all([
          AsyncStorage.getItem(metadataKey),
          AsyncStorage.getItem(pauseStateKey),
        ]).then(([metadataData, pauseStateData]) => {
          let metadata: any = {};
          let pauseState: any = {};
          try {
            if (metadataData) {
              metadata = JSON.parse(metadataData);
            }
            if (pauseStateData) {
              pauseState = JSON.parse(pauseStateData);
            }
          } catch (error) {
            // Ignore parse errors
          }
          
          if (existingRide) {
            const rideWithMetadata: RideWithMetadata = {
              ...existingRide,
              bookingStartedAt: metadata?.bookingStartedAt || existingRide.bookingStartedAt || null,
              overtimeCharges: metadata?.overtimeCharges || existingRide.overtimeCharges || 0,
              status: metadata?.bookingStartedAt ? 'in_progress' : existingRide.status,
            };
            setTimerRide(rideWithMetadata);
            setOvertimeCharges(rideWithMetadata.overtimeCharges || 0);
            
            if (pauseState) {
              const wall =
                typeof pauseState.pausedAt === 'number' && Number.isFinite(pauseState.pausedAt)
                  ? pauseState.pausedAt
                  : null;
              setIsPaused(pauseState.isPaused || false);
              setPausedAt(wall);
              timerPausedWallMsRef.current = pauseState.isPaused && wall != null ? wall : null;
              const pausedTime = pauseState.totalPausedTime || 0;
              setTotalPausedTime(pausedTime);
              totalPausedTimeRef.current = pausedTime;
              setTimeout(() => recalculateExpectedEndTime(), 0);
            }
          }
        }).catch(() => {
          // Ignore errors
        });
        
        // Load full data in background
        loadTimerRide(id, !!existingRide).catch(error => {
          console.error('Error loading timer ride:', error);
        });
        return;
      }
      
      // No photos exist - show upload sheet
      setPreRideBookingId(id);
      setPreRidePhotos([]);
      setShowPreRidePhotoSheet(true);
    } catch (error) {
      console.error('Error checking pre-ride photos:', error);
      // On error, show photo upload sheet to be safe
      setPreRideBookingId(id);
      setPreRidePhotos([]);
      setShowPreRidePhotoSheet(true);
    }
  }, [loadTimerRide, rides, recalculateExpectedEndTime, clearBookingTimerIntervals]);

  // Handler for uploading pre-ride photos
  const handleUploadPreRidePhotos = useCallback(async () => {
    // eslint-disable-next-line react-hooks/exhaustive-deps
    if (!preRideBookingId || preRidePhotos.length === 0) {
      alert('Photos Required', 'Please upload at least one photo of the jet ski before starting the booking.');
      return;
    }

    setIsUploadingPreRidePhotos(true);
    triggerLightPress();

    try {
      // Upload photos to Supabase Storage
      const uploadedPhotoUrls = await uploadMultipleImagesToStorage(
        preRidePhotos,
        'images',
        'pre-ride-photos'
      );

      // Update booking with pre-ride photos
      // Try bookings table first (instant book)
      const { data: booking, error: bookingError } = await supabase
        .from('bookings')
        .select('id')
        .eq('id', preRideBookingId)
        .single();

      if (!bookingError && booking) {
        // Update bookings table
        const { error: updateError } = await supabase
          .from('bookings')
          .update({
            pre_ride_photos: uploadedPhotoUrls,
            updated_at: new Date().toISOString(),
          })
          .eq('id', preRideBookingId);

        if (updateError) {
          throw new Error(`Failed to save photos: ${updateError.message}`);
        }
      } else {
        // Try booking_requests table (legacy)
        const { data: bookingRequest, error: brError } = await supabase
          .from('booking_requests')
          .select('id')
          .eq('id', preRideBookingId)
          .single();

        if (brError || !bookingRequest) {
          throw new Error('Booking not found');
        }

        // Update booking_requests table
        const { error: updateError } = await supabase
          .from('booking_requests')
          .update({
            pre_ride_photos: uploadedPhotoUrls,
            updated_at: new Date().toISOString(),
          })
          .eq('id', preRideBookingId);

        if (updateError) {
          throw new Error(`Failed to save photos: ${updateError.message}`);
        }
      }

      // Store booking ID for proceeding to timer
      const bookingIdToProceed = preRideBookingId;

      // Close photo upload sheet first
      setShowPreRidePhotoSheet(false);
      setPreRidePhotos([]);
      setPreRideBookingId(null);

      // Get existing ride data immediately (before any async operations)
      const existingRide = ridesRef.current.find(r => r.id === bookingIdToProceed) || rides.find(r => r.id === bookingIdToProceed);
      
      // Set up ride data immediately for instant display
      if (existingRide) {
        const rideWithMetadata: RideWithMetadata = {
          ...existingRide,
          bookingStartedAt: existingRide.bookingStartedAt || null,
          overtimeCharges: existingRide.overtimeCharges || 0,
          status: existingRide.status,
        };
        setTimerRide(rideWithMetadata);
        setOvertimeCharges(rideWithMetadata.overtimeCharges || 0);
        setIsTimerLoading(false);
      } else {
        setIsTimerLoading(true);
      }
      
      // Open timer sheet immediately (don't wait for anything)
      isClosingTimerSheetRef.current = false;
      if (timerSheetCloseTimeoutRef.current) {
        clearTimeout(timerSheetCloseTimeoutRef.current);
        timerSheetCloseTimeoutRef.current = null;
      }
      timerUiSessionActiveRef.current = true;
      setShowTimerBottomSheet(true);

      // Load metadata and full data in background (non-blocking)
      const metadataKey = `booking_metadata_${bookingIdToProceed}`;
      const pauseStateKey = `timer_pause_state_${bookingIdToProceed}`;
      
      Promise.all([
        AsyncStorage.getItem(metadataKey),
        AsyncStorage.getItem(pauseStateKey),
      ]).then(([metadataData, pauseStateData]) => {
        let metadata: any = {};
        let pauseState: any = {};
        try {
          if (metadataData) {
            metadata = JSON.parse(metadataData);
          }
          if (pauseStateData) {
            pauseState = JSON.parse(pauseStateData);
          }
        } catch (error) {
          // Ignore parse errors
        }
        
        if (existingRide) {
          const rideWithMetadata: RideWithMetadata = {
            ...existingRide,
            bookingStartedAt: metadata?.bookingStartedAt || existingRide.bookingStartedAt || null,
            overtimeCharges: metadata?.overtimeCharges || existingRide.overtimeCharges || 0,
            status: metadata?.bookingStartedAt ? 'in_progress' : existingRide.status,
          };
          setTimerRide(rideWithMetadata);
          setOvertimeCharges(rideWithMetadata.overtimeCharges || 0);
          
          if (pauseState) {
            const wall =
              typeof pauseState.pausedAt === 'number' && Number.isFinite(pauseState.pausedAt)
                ? pauseState.pausedAt
                : null;
            setIsPaused(pauseState.isPaused || false);
            setPausedAt(wall);
            timerPausedWallMsRef.current = pauseState.isPaused && wall != null ? wall : null;
            const pausedTime = pauseState.totalPausedTime || 0;
            setTotalPausedTime(pausedTime);
            totalPausedTimeRef.current = pausedTime;
            setTimeout(() => recalculateExpectedEndTime(), 0);
          }
        }
      }).catch(() => {
        // Ignore errors
      });
      
      // Load full data in background
      loadTimerRide(bookingIdToProceed, !!existingRide).catch(error => {
        console.error('Error loading timer ride:', error);
      });
      
      // Reload rides in background (non-blocking) to update pre-ride photos data
      // This ensures that when "Start Booking" is pressed again, it will detect photos exist
      loadRides(false).catch(error => {
        console.error('Error reloading rides:', error);
      });
    } catch (error: any) {
      console.error('Error uploading pre-ride photos:', error);
      alert('Error', error.message || 'Failed to upload photos. Please try again.');
    } finally {
      setIsUploadingPreRidePhotos(false);
    }
  }, [preRideBookingId, preRidePhotos, loadRides, rides, recalculateExpectedEndTime, loadTimerRide]);

  // Handle closing pre-ride photo sheet
  const handleClosePreRideSheet = useCallback(() => {
    if (isUploadingPreRidePhotos) return;
    
    // Mark that we're closing the sheet to prevent reload
    isClosingPreRideSheetRef.current = true;
    
    // Clear any existing timeout
    if (preRideCloseTimeoutRef.current) {
      clearTimeout(preRideCloseTimeoutRef.current);
      preRideCloseTimeoutRef.current = null;
    }
    
    triggerLightPress();
    preRideTranslateY.value = withTiming(PRE_RIDE_SHEET_HEIGHT, {
      duration: PRE_RIDE_ANIMATION_DURATION_CLOSE,
      easing: Easing.in(Easing.ease),
    });
    preRideOpacity.value = withTiming(0, { 
      duration: PRE_RIDE_ANIMATION_DURATION_CLOSE,
      easing: Easing.in(Easing.ease),
    });
    preRideScale.value = withTiming(0.95, { 
      duration: PRE_RIDE_ANIMATION_DURATION_CLOSE,
      easing: Easing.in(Easing.ease),
    });
    
    preRideCloseTimeoutRef.current = setTimeout(() => {
      setShowPreRidePhotoSheet(false);
      setPreRidePhotos([]);
      setPreRideBookingId(null);
      preRideCloseTimeoutRef.current = null;
      // Reset the flag after a short delay to allow focus effect to check it
      setTimeout(() => {
        isClosingPreRideSheetRef.current = false;
      }, 100);
    }, PRE_RIDE_ANIMATION_DURATION_CLOSE);
  }, [isUploadingPreRidePhotos, PRE_RIDE_SHEET_HEIGHT, PRE_RIDE_ANIMATION_DURATION_CLOSE]);

  // Animate pre-ride photo sheet when visibility changes
  useEffect(() => {
    if (showPreRidePhotoSheet) {
      preRideSheetMountedRef.current = true;
      // Open animation - smooth and clean (matching Quick Picks)
      preRideTranslateY.value = withTiming(0, {
        duration: PRE_RIDE_ANIMATION_DURATION_OPEN,
        easing: Easing.out(Easing.cubic),
      });
      preRideOpacity.value = withTiming(1, { 
        duration: PRE_RIDE_ANIMATION_DURATION_OPEN,
        easing: Easing.out(Easing.cubic),
      });
      preRideScale.value = withTiming(1, { 
        duration: PRE_RIDE_ANIMATION_DURATION_OPEN,
        easing: Easing.out(Easing.cubic),
      });
    } else {
      // Reset values when hidden
      preRideSheetMountedRef.current = false;
      preRideTranslateY.value = PRE_RIDE_SHEET_HEIGHT;
      preRideOpacity.value = 0;
      preRideScale.value = 0.95;
    }
    
    // Cleanup function
    return () => {
      if (preRideCloseTimeoutRef.current) {
        clearTimeout(preRideCloseTimeoutRef.current);
        preRideCloseTimeoutRef.current = null;
      }
      preRideSheetMountedRef.current = false;
    };
  }, [showPreRidePhotoSheet, PRE_RIDE_ANIMATION_DURATION_OPEN, PRE_RIDE_SHEET_HEIGHT]);

  // Safe function to close sheet from gesture
  const safeClosePreRideSheet = useCallback(() => {
    isClosingPreRideSheetRef.current = true;
    setShowPreRidePhotoSheet(false);
    setPreRidePhotos([]);
    setPreRideBookingId(null);
    // Reset the flag after a short delay to allow focus effect to check it
    setTimeout(() => {
      isClosingPreRideSheetRef.current = false;
    }, 100);
  }, []);

  // Pan gesture for swipe-down to close
  const preRidePanGesture = Gesture.Pan()
    .enabled(!isUploadingPreRidePhotos)
    .onUpdate((event) => {
      if (event.translationY > 0) {
        preRideTranslateY.value = event.translationY;
      }
    })
    .onEnd((event) => {
      if (event.translationY > PRE_RIDE_SWIPE_THRESHOLD || event.velocityY > 500) {
        // Trigger haptic feedback when closing
        runOnJS(triggerLightPress)();
        preRideTranslateY.value = withTiming(PRE_RIDE_SHEET_HEIGHT, {
          duration: PRE_RIDE_ANIMATION_DURATION_CLOSE,
          easing: Easing.in(Easing.ease),
        }, () => {
          runOnJS(safeClosePreRideSheet)();
        });
        preRideOpacity.value = withTiming(0, { 
          duration: PRE_RIDE_ANIMATION_DURATION_CLOSE,
          easing: Easing.in(Easing.ease),
        });
        preRideScale.value = withTiming(0.95, { 
          duration: PRE_RIDE_ANIMATION_DURATION_CLOSE,
          easing: Easing.in(Easing.ease),
        });
      } else {
        preRideTranslateY.value = withSpring(0, {
          damping: 25,
          stiffness: 200,
          mass: 1.2,
        });
      }
    });

  // Pre-ride sheet animated styles
  const preRideSheetAnimatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: preRideTranslateY.value },
      { scale: preRideScale.value },
    ],
  }));

  const preRideOverlayAnimatedStyle = useAnimatedStyle(() => ({
    opacity: preRideOpacity.value,
  }));

  const handleStartBookingTimer = async () => {
    if (!timerRide) return;

    triggerLightPress();

    try {
      const metadataKey = `booking_metadata_${timerRide.id}`;
      const bookingStartedAt = new Date().toISOString();
      const bookingTimerDurationMs = Math.round(Math.max(1, timerRide.hours || 1) * 60 * 60 * 1000);
      let metadata: any = {};
      try {
        const metadataData = await AsyncStorage.getItem(metadataKey);
        if (metadataData) {
          metadata = JSON.parse(metadataData);
        }
      } catch (error) {
        // Ignore if no existing metadata
      }
      
      metadata.bookingStartedAt = bookingStartedAt;
      metadata.overtimeCharges = metadata.overtimeCharges || 0;
      await AsyncStorage.setItem(metadataKey, JSON.stringify(metadata));
      
      // Update booking status to 'in_progress' in Supabase (single source of truth)
      // Check if it's in bookings table (instant book) or booking_requests (legacy)
      try {
        // First, try bookings table (instant book)
        const { data: instantBooking, error: bookingCheckError } = await supabase
          .from('bookings')
          .select('id, status')
          .eq('id', timerRide.id)
          .single();
        
        if (instantBooking && !bookingCheckError) {
          // Update bookings table - set status to 'in_progress'
          const { error: updateError } = await supabase
            .from('bookings')
            .update({ 
              status: 'in_progress',
              booking_started_at: bookingStartedAt,
              booking_timer_duration_ms: bookingTimerDurationMs,
              booking_timer_total_paused_ms: 0,
              booking_timer_paused_at: null,
              updated_at: new Date().toISOString(),
            })
            .eq('id', timerRide.id);
          
          if (updateError) {
            if (__DEV__) {
              console.error('[Owner Hub] Error updating bookings.status:', updateError);
            }
            throw updateError;
          }
        } else {
          // Not in bookings table - try booking_requests (legacy)
          const { data: bookingRequest, error: requestCheckError } = await supabase
            .from('booking_requests')
            .select('id, status')
            .eq('id', timerRide.id)
            .single();
          
          if (bookingRequest && !requestCheckError) {
            // Update booking_requests - set booking_started_at (status handled by updateBookingState if needed)
            const { error: updateError } = await supabase
              .from('booking_requests')
              .update({ 
                booking_started_at: bookingStartedAt,
                booking_timer_duration_ms: bookingTimerDurationMs,
                booking_timer_total_paused_ms: 0,
                booking_timer_paused_at: null,
              })
              .eq('id', timerRide.id);
            
            if (updateError && __DEV__) {
              console.error('[Owner Hub] Could not update booking_requests:', updateError);
            }
          } else {
            if (__DEV__) {
              console.warn('[Owner Hub] Booking not found in bookings or booking_requests:', {
                bookingId: timerRide.id,
                bookingCheckError,
                requestCheckError
              });
            }
          }
        }
      } catch (error) {
        if (__DEV__) {
          console.error('[Owner Hub] Error updating booking status:', error);
        }
        // Don't fail the entire operation if DB update fails - UI already updated
      }
      
      fiveMinNotificationSentRef.current = false;
      twoMinNotificationSentRef.current = false;
      timerEndNotificationSentRef.current = false;
      const notificationFlagsKey = `booking_notification_flags_${timerRide.id}`;
      await AsyncStorage.removeItem(notificationFlagsKey);
      
      // Reset pause state when starting new booking
      timerPausedWallMsRef.current = null;
      setIsPaused(false);
      setPausedAt(null);
      setTotalPausedTime(0);
      totalPausedTimeRef.current = 0;
      // Recalculate expected end time when resetting pause state
      recalculateExpectedEndTime();
      const pauseStateKey = `timer_pause_state_${timerRide.id}`;
      await AsyncStorage.removeItem(pauseStateKey);
      
      // Update timerRide state immediately (duration snapshot matches DB + renter timer)
      const updatedTimerRide: RideWithMetadata = {
        ...timerRide,
        bookingStartedAt,
        status: 'in_progress' as RentalRequestStatus,
        timerDurationMs: bookingTimerDurationMs,
      };
      setTimerRide(updatedTimerRide);
      
      // Also update the rides list immediately so UI shows "in_progress" instantly
      setRides(prevRides => {
        return prevRides.map(ride => {
          if (ride.id === timerRide.id) {
            return {
              ...ride,
              bookingStartedAt,
              status: 'in_progress' as RentalRequestStatus,
              timerDurationMs: bookingTimerDurationMs,
            };
          }
          return ride;
        });
      });
      
      const liveActivityKey = `live_activity_active_${timerRide.id}`;
      if (timerRide.startTime && timerRide.endTime) {
        const startTime = new Date(timerRide.startTime).getTime();
        const endTime = new Date(timerRide.endTime).getTime();
        await liveActivityService.startLiveActivity({
          bookingId: timerRide.id,
          startTime,
          endTime,
          jetSkiName: timerRide.jetSkiModel || undefined,
        });
        setIsLiveActivityActive(true);
        await AsyncStorage.setItem(liveActivityKey, 'true');
      } else {
        const startTimeMs = new Date(bookingStartedAt).getTime();
        const endTimeMs = startTimeMs + (timerRide.hours * 60 * 60 * 1000);
        await liveActivityService.startLiveActivity({
          bookingId: timerRide.id,
          startTime: startTimeMs,
          endTime: endTimeMs,
          jetSkiName: timerRide.jetSkiModel || undefined,
        });
        setIsLiveActivityActive(true);
        await AsyncStorage.setItem(liveActivityKey, 'true');
      }
      
      // Reload rides to sync with database (but UI already updated above)
      loadRides(false).catch((error) => {
        if (__DEV__) {
          console.error('[Owner Hub] Error reloading after starting booking:', error);
        }
      });

      // Close timer modal before success alert — stacked RN Modals + Reanimated here caused hangs.
      handleCloseTimerBottomSheet();
      InteractionManager.runAfterInteractions(() => {
        setTimeout(() => {
          alert('Booking Started', 'Timer has started. The renter will be charged for overtime.');
        }, ANIMATION_DURATION_CLOSE + 160);
      });
    } catch (error) {
      console.error('Error starting booking:', error);
      alert('Error', 'Failed to start booking.');
    }
  };

  const handleEndBooking = async () => {
    if (!timerRide) return;

    const rideToEnd = timerRide;
    const overtimeSecondsSnap = overtimeSecondsRef.current;
    const otFromRef = computeBookingOvertimeChargeDollars({
      overtimeSeconds: overtimeSecondsSnap,
      bookingPrice: rideToEnd.price,
      bookingHours: rideToEnd.hours || 1,
    });
    const otFromState = computeBookingOvertimeChargeDollars({
      overtimeSeconds,
      bookingPrice: rideToEnd.price,
      bookingHours: rideToEnd.hours || 1,
    });
    const otDollarsComputed = Math.max(
      otFromRef,
      otFromState,
      overtimeCharges,
      Number(rideToEnd.overtimeCharges) || 0
    );

    timerUiSessionActiveRef.current = false;
    clearBookingTimerIntervals();
    if (timerSheetCloseTimeoutRef.current) {
      clearTimeout(timerSheetCloseTimeoutRef.current);
      timerSheetCloseTimeoutRef.current = null;
    }
    isClosingTimerSheetRef.current = false;

    setShowTimerBottomSheet(false);
    setTimerRide(null);

    const reopenTimerSheet = () => {
      isClosingTimerSheetRef.current = false;
      timerUiSessionActiveRef.current = true;
      setTimerRide(rideToEnd);
      setShowTimerBottomSheet(true);
    };

    const runCompleteEndBooking = async (waiveOvertime: boolean) => {
      try {
        if (timerIntervalRef.current) {
          clearTimeout(timerIntervalRef.current);
          timerIntervalRef.current = null;
        }
        timerTickGenerationRef.current += 1;

        setTimeRemaining(0);
        setOvertimeSeconds(0);
        setIsOvertime(false);
        timerPausedWallMsRef.current = null;
        setIsPaused(false);
        setPausedAt(null);
        setTotalPausedTime(0);
        totalPausedTimeRef.current = 0;
        expectedEndTimeRef.current = null;
        overtimeSecondsRef.current = 0;

        const baseDollars = Number(rideToEnd.price) || (Number(rideToEnd.hours) || 0) * 120;
        const appliedOvertime = waiveOvertime ? 0 : otDollarsComputed;
        const finalPrice = baseDollars + appliedOvertime;

        const {
          clearBookingRequestTimerColumnsForEnd,
          classifyOwnerEndBookingLegacyFirst,
          runInstantBookingEndPayment,
        } = await import('../services/endBookingCore');

        await clearBookingRequestTimerColumnsForEnd(rideToEnd.id);

        let bookingRequestId: string | null = null;
        let isInstantBooking = false;

        const kind = await classifyOwnerEndBookingLegacyFirst(rideToEnd.id);
        if (kind === 'legacy') {
          bookingRequestId = rideToEnd.id;
        } else if (kind === 'instant') {
          isInstantBooking = true;
          const pay = await runInstantBookingEndPayment(
            rideToEnd.id,
            baseDollars,
            waiveOvertime ? 0 : otDollarsComputed,
            { clearBookingsTimerFields: true, waiveOvertime }
          );
          if (!pay.ok) {
            console.error('[End Booking] Payment capture failed:', pay.error);
            alert('Payment Failed', pay.error);
            return;
          }
          if (__DEV__) {
            console.log('[End Booking] Payment captured and booking completed successfully');
          }
        } else {
          alert('Error', 'Booking not found. It may have been deleted or the booking ID is invalid.');
          if (__DEV__) {
            console.error('[End Booking] Booking not found:', { timerRideId: rideToEnd.id });
          }
          return;
        }

        if (bookingRequestId) {
          const result = await updateBookingState(bookingRequestId, 'COMPLETED', {
            total_price: finalPrice,
          });

          if (!result.success) {
            if (isInstantBooking) {
              console.warn('[End Booking] Could not update booking_request, but instant booking updated:', result.error);
            } else {
              alert('Error', result.error || 'Failed to end booking.');
              return;
            }
          }
        } else if (!isInstantBooking) {
          alert('Error', 'Unable to determine booking type. Please try again.');
          return;
        }

        if (bookingRequestId && !isInstantBooking) {
          try {
            await rentalRequestService.updateStatus(bookingRequestId, 'completed', {
              price: finalPrice,
              overtimeCharges: appliedOvertime,
            });
          } catch (localError) {
            console.error('Error updating local storage:', localError);
          }
        }

        const metadataKey = `booking_metadata_${rideToEnd.id}`;
        await AsyncStorage.removeItem(metadataKey);
        const notificationFlagsKey = `booking_notification_flags_${rideToEnd.id}`;
        await AsyncStorage.removeItem(notificationFlagsKey);
        const pauseStateKey = `timer_pause_state_${rideToEnd.id}`;
        await AsyncStorage.removeItem(pauseStateKey);

        try {
          await liveActivityService.endLiveActivity(rideToEnd.id);
          setIsLiveActivityActive(false);
          const liveActivityKey = `live_activity_active_${rideToEnd.id}`;
          await AsyncStorage.removeItem(liveActivityKey);
        } catch (liveActivityError) {
          console.error('Error ending live activity:', liveActivityError);
        }

        setTimerRide(null);
        setShowTimerBottomSheet(false);

        setRides((prev) =>
          prev.map((r) =>
            r.id === rideToEnd.id ? { ...r, status: 'completed' as RentalRequestStatus } : r
          )
        );

        InteractionManager.runAfterInteractions(() => {
          loadRides(false).catch((e) => console.warn('[End Booking] loadRides error:', e));
        });

        const hadOvertimeOffer = otDollarsComputed >= 0.005;
        let successBody = 'The booking has been completed and payment has been transferred.';
        if (isInstantBooking && hadOvertimeOffer && waiveOvertime) {
          successBody =
            'The booking has been completed. Overtime was not charged to the renter (base fare only).';
        } else if (isInstantBooking && hadOvertimeOffer && !waiveOvertime) {
          successBody = `The booking has been completed. $${otDollarsComputed.toFixed(2)} overtime was included in the capture.`;
        }

        setTimeout(() => {
          alert('Booking Ended', successBody, [{ text: 'OK' }]);
        }, 150);
      } catch (error) {
        console.error('Error ending booking:', error);
        alert('Error', 'Failed to end booking. Please try again.');
      }
    };

    InteractionManager.runAfterInteractions(() => {
      setTimeout(() => {
        const hasOvertime = otDollarsComputed >= 0.005;
        if (hasOvertime) {
          alert(
            'Overtime charges',
            `Overtime charges are $${otDollarsComputed.toFixed(2)}. Do you want to charge the renter?`,
            [
              { text: 'Cancel', style: 'cancel', onPress: reopenTimerSheet },
              {
                text: 'No',
                onPress: () => runCompleteEndBooking(true),
              },
              {
                text: 'Charge',
                onPress: () => runCompleteEndBooking(false),
              },
            ]
          );
        } else {
          alert('End booking', 'There are no overtime charges. End this booking?', [
            { text: 'Cancel', style: 'cancel', onPress: reopenTimerSheet },
            {
              text: 'OK',
              onPress: () => runCompleteEndBooking(true),
            },
          ]);
        }
      }, 400);
    });
  };

  const handleTogglePause = async () => {
    if (!timerRide || !timerRide.bookingStartedAt) {
      return;
    }

    triggerLightPress();

    try {
      const pauseStateKey = `timer_pause_state_${timerRide.id}`;
      
      if (isPaused) {
        timerPausedWallMsRef.current = null;
        // Unpause: calculate total paused time
        if (pausedAt) {
          const now = Date.now();
          const additionalPausedTime = now - pausedAt;
          const newTotalPausedTime = totalPausedTimeRef.current + additionalPausedTime;
          setTotalPausedTime(newTotalPausedTime);
          totalPausedTimeRef.current = newTotalPausedTime;
          // Recalculate expected end time to account for pause
          recalculateExpectedEndTime();
          setPausedAt(null);
          setIsPaused(false);
          
          // Save pause state
          await AsyncStorage.setItem(pauseStateKey, JSON.stringify({
            isPaused: false,
            pausedAt: null,
            totalPausedTime: newTotalPausedTime,
          }));
          try {
            const { data: bi } = await supabase.from('bookings').select('id').eq('id', timerRide.id).maybeSingle();
            if (bi?.id) {
              await supabase
                .from('bookings')
                .update({
                  booking_timer_total_paused_ms: Math.round(newTotalPausedTime),
                  booking_timer_paused_at: null,
                  updated_at: new Date().toISOString(),
                })
                .eq('id', timerRide.id);
            } else {
              const { data: br } = await supabase.from('booking_requests').select('id').eq('id', timerRide.id).maybeSingle();
              if (br?.id) {
                await supabase
                  .from('booking_requests')
                  .update({
                    booking_timer_total_paused_ms: Math.round(newTotalPausedTime),
                    booking_timer_paused_at: null,
                  })
                  .eq('id', timerRide.id);
              }
            }
          } catch (syncErr) {
            if (__DEV__) {
              console.warn('[Timer] Failed to sync unpause to server:', syncErr);
            }
          }
        }
      } else {
        // Pause: wall time + ref first (sync) so no stray tick applies running math; snap display to E − pause.
        recalculateExpectedEndTime();
        const pauseMs = Date.now();
        timerPausedWallMsRef.current = pauseMs;
        setPausedAt(pauseMs);
        setIsPaused(true);
        const end = expectedEndTimeRef.current;
        if (end != null) {
          const fr = Math.max(0, end - pauseMs);
          setTimeRemaining(Math.floor(fr / 1000) * 1000);
        }

        // Save pause state
        await AsyncStorage.setItem(pauseStateKey, JSON.stringify({
          isPaused: true,
          pausedAt: pauseMs,
          totalPausedTime: totalPausedTimeRef.current,
        }));
        try {
          const pausedIso = new Date(pauseMs).toISOString();
          const { data: bi } = await supabase.from('bookings').select('id').eq('id', timerRide.id).maybeSingle();
          if (bi?.id) {
            await supabase
              .from('bookings')
              .update({
                booking_timer_total_paused_ms: Math.round(totalPausedTimeRef.current),
                booking_timer_paused_at: pausedIso,
                updated_at: new Date().toISOString(),
              })
              .eq('id', timerRide.id);
          } else {
            const { data: br } = await supabase.from('booking_requests').select('id').eq('id', timerRide.id).maybeSingle();
            if (br?.id) {
              await supabase
                .from('booking_requests')
                .update({
                  booking_timer_total_paused_ms: Math.round(totalPausedTimeRef.current),
                  booking_timer_paused_at: pausedIso,
                })
                .eq('id', timerRide.id);
            }
          }
        } catch (syncErr) {
          if (__DEV__) {
            console.warn('[Timer] Failed to sync pause to server:', syncErr);
          }
        }
      }
    } catch (error) {
      console.error('Error toggling pause:', error);
    }
  };

  const handleToggleLiveActivity = async () => {
    if (!timerRide || !timerRide.bookingStartedAt) {
      alert('Error', 'Please start the booking timer first.');
      return;
    }

    try {
      if (isLiveActivityActive) {
        await liveActivityService.endLiveActivity(timerRide.id);
        setIsLiveActivityActive(false);
        const liveActivityKey = `live_activity_active_${timerRide.id}`;
        await AsyncStorage.removeItem(liveActivityKey);
        alert('Success', 'Removed from Lock Screen');
      } else {
        let startTime: number;
        let endTime: number;

        if (timerRide.startTime && timerRide.endTime) {
          startTime = new Date(timerRide.startTime).getTime();
          endTime = new Date(timerRide.endTime).getTime();
        } else if (timerRide.bookingStartedAt) {
          startTime = new Date(timerRide.bookingStartedAt).getTime();
          endTime = startTime + (timerRide.hours * 60 * 60 * 1000);
        } else {
          alert('Error', 'Booking times are not available.');
          return;
        }

        await liveActivityService.startLiveActivity({
          bookingId: timerRide.id,
          startTime,
          endTime,
          jetSkiName: timerRide.jetSkiModel || undefined,
        });
        setIsLiveActivityActive(true);
        const liveActivityKey = `live_activity_active_${timerRide.id}`;
        await AsyncStorage.setItem(liveActivityKey, 'true');
        alert('Success', 'Now showing on Lock Screen!');
      }
    } catch (error) {
      console.error('Error toggling Live Activity:', error);
      alert('Error', 'Failed to update Lock Screen. Make sure you\'re on iOS 16.1 or later.');
    }
  };

  const handleCloseTimerBottomSheet = useCallback(() => {
    if (isClosingTimerSheetRef.current) return;
    isClosingTimerSheetRef.current = true;
    timerUiSessionActiveRef.current = false;

    clearBookingTimerIntervals();
    timerTickGenerationRef.current += 1;
    setTimerPreviewSpeed(1);
    if (timerSheetCloseTimeoutRef.current) {
      clearTimeout(timerSheetCloseTimeoutRef.current);
      timerSheetCloseTimeoutRef.current = null;
    }

    timerTranslateY.value = withTiming(TIMER_SHEET_HEIGHT, {
      duration: ANIMATION_DURATION_CLOSE,
      easing: Easing.in(Easing.ease),
    });
    timerOpacity.value = withTiming(0, { 
      duration: ANIMATION_DURATION_CLOSE,
      easing: Easing.in(Easing.ease),
    });
    timerScale.value = withTiming(0.95, { 
      duration: ANIMATION_DURATION_CLOSE,
      easing: Easing.in(Easing.ease),
    });
    timerSheetCloseTimeoutRef.current = setTimeout(() => {
      timerSheetCloseTimeoutRef.current = null;
      isClosingTimerSheetRef.current = false;
      if (mountedRef.current) {
        setShowTimerBottomSheet(false);
        setTimerRide(null);
      }
    }, ANIMATION_DURATION_CLOSE);
  }, [
    clearBookingTimerIntervals,
    timerTranslateY,
    timerOpacity,
    timerScale,
    TIMER_SHEET_HEIGHT,
    ANIMATION_DURATION_CLOSE,
  ]);

  const isTimerStarted = useMemo(() => timerRide?.status === 'in_progress' && timerRide?.bookingStartedAt, [timerRide]);

  useEffect(() => {
    if (showBottomSheet && selectedRide) {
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
  }, [showBottomSheet, selectedRide, translateY, opacity, scale, ANIMATION_DURATION_OPEN]);

  // Ref to track if haptic has been triggered for current sheet opening
  const timerSheetHapticTriggeredRef = useRef(false);

  useEffect(() => {
    showTimerBottomSheetRef.current = showTimerBottomSheet;
  }, [showTimerBottomSheet]);

  /**
   * Only run the "sheet open" animation when the timer modal becomes visible or when `timerRide`
   * first arrives while open — not on every `timerRide` identity change. Otherwise after
   * "Start Booking" (or swipe-to-dismiss) Reanimated fights itself and the UI can hang.
   */
  useEffect(() => {
    const wasVisible = prevShowTimerBottomSheetRef.current;
    const isVisible = showTimerBottomSheet;
    prevShowTimerBottomSheetRef.current = isVisible;

    if (isVisible && timerRide) {
      const firstPaintWhileOpen = !wasVisible || !hadTimerRideWhileSheetOpenRef.current;
      if (firstPaintWhileOpen) {
        hadTimerRideWhileSheetOpenRef.current = true;
        if (!timerSheetHapticTriggeredRef.current) {
          triggerLightPress();
          timerSheetHapticTriggeredRef.current = true;
        }
        cancelAnimation(timerTranslateY);
        cancelAnimation(timerOpacity);
        cancelAnimation(timerScale);
        timerTranslateY.value = TIMER_SHEET_HEIGHT;
        timerOpacity.value = 0;
        timerScale.value = 0.95;
        timerTranslateY.value = withTiming(0, {
          duration: ANIMATION_DURATION_OPEN,
          easing: Easing.out(Easing.cubic),
        });
        timerOpacity.value = withTiming(1, {
          duration: ANIMATION_DURATION_OPEN,
          easing: Easing.out(Easing.cubic),
        });
        timerScale.value = withTiming(1, {
          duration: ANIMATION_DURATION_OPEN,
          easing: Easing.out(Easing.cubic),
        });
      }
    } else {
      if (!isVisible) {
        hadTimerRideWhileSheetOpenRef.current = false;
        timerSheetHapticTriggeredRef.current = false;
      }
    }
  }, [showTimerBottomSheet, timerRide, timerTranslateY, timerOpacity, timerScale, ANIMATION_DURATION_OPEN]);

  const panGesture = Gesture.Pan()
    .onUpdate((event) => {
      if (event.translationY > 0) {
        translateY.value = event.translationY;
      }
    })
    .onEnd((event) => {
      if (event.translationY > SWIPE_THRESHOLD || event.velocityY > 500) {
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

  const timerPanGesture = Gesture.Pan()
    .activeOffsetY(15) // Require 15px vertical movement before pan activates - allows taps to pass through to buttons
    .onUpdate((event) => {
      if (event.translationY > 0) {
        timerTranslateY.value = event.translationY;
      }
    })
    .onEnd((event) => {
      if (event.translationY > SWIPE_THRESHOLD || event.velocityY > 500) {
        runOnJS(triggerLightPress)();
        timerTranslateY.value = withTiming(TIMER_SHEET_HEIGHT, {
          duration: ANIMATION_DURATION_CLOSE,
          easing: Easing.in(Easing.ease),
        }, () => {
          runOnJS(handleCloseTimerBottomSheet)();
        });
        timerOpacity.value = withTiming(0, { 
          duration: ANIMATION_DURATION_CLOSE,
          easing: Easing.in(Easing.ease),
        });
      } else {
        timerTranslateY.value = withSpring(0, {
          damping: 25,
          stiffness: 200,
          mass: 1.2,
        });
      }
    });

  const timerSheetAnimatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: timerTranslateY.value },
      { scale: timerScale.value },
    ],
  }));

  const timerOverlayAnimatedStyle = useAnimatedStyle(() => ({
    opacity: timerOpacity.value,
  }));

  const handleDeleteCompletedBooking = useCallback(async (ride: RentalRequest) => {
    alert(
      'Delete Completed Booking',
      `Are you sure you want to delete this completed booking for ${ride.jetSkiModel || 'jet ski'}? This action cannot be undone.`,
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
              // Track deleted booking ID so it never comes back (user-specific)
              const deletedBookingsKey = await getUserStorageKey('deleted_completed_bookings');
              const deletedBookings = await AsyncStorage.getItem(deletedBookingsKey);
              const deletedIds = deletedBookings ? JSON.parse(deletedBookings) : [];
              
              if (!deletedIds.includes(ride.id)) {
                deletedIds.push(ride.id);
                await AsyncStorage.setItem(deletedBookingsKey, JSON.stringify(deletedIds));
              }
              
              // No need to delete from Supabase - we just filter it from display
              // Reload rides to update the list
              await loadRides();
              alert('Success', 'Completed booking has been deleted.');
            } catch (error) {
              if (__DEV__) {
                console.error('Error deleting completed booking:', error);
              }
              alert('Error', 'Failed to delete completed booking.');
            }
          },
        },
      ]
    );
  }, [loadRides]);

  return (
    <LinearGradient
      colors={Theme.gradients.miamiOcean as [string, string, string]}
      style={styles.container}
    >
      <SafeAreaView style={styles.safeArea}>
        <WaveAnimation />

        <View style={styles.header}>
          <TouchableOpacity
            onPress={() => router.back()}
            style={styles.backButton}
            activeOpacity={0.7}
          >
            <Ionicons name="arrow-back" size={24} color="#FFFFFF" />
          </TouchableOpacity>
          <Text style={styles.title}>Upcoming Rides</Text>
          <View style={styles.placeholder} />
        </View>

        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {isLoading ? (
            <EmptyBookingsSkeleton />
          ) : rides.length === 0 ? (
            <Animated.View style={contentAnimatedStyle}>
              <View style={styles.emptyContainer}>
                <Ionicons name="calendar-outline" size={64} color="rgba(255, 255, 255, 0.5)" />
                <Text style={styles.emptyText}>No upcoming rides</Text>
                <Text style={styles.emptySubtext}>Accepted bookings will appear here</Text>
              </View>
            </Animated.View>
          ) : (
            <Animated.View style={[contentAnimatedStyle, styles.ridesContainer]}>
              {inProgressRides.length > 0 && (
                <View style={styles.sectionContainer}>
                  {inProgressRides.map((ride) => (
                    <RideCard
                      key={ride.id}
                      ride={ride}
                      onViewCard={handleViewCard}
                      onStartBooking={handleStartBooking}
                      onDelete={handleDeleteCompletedBooking}
                    />
                  ))}
                </View>
              )}
              
              {upcomingRides.length > 0 && (
                <View style={styles.sectionContainer}>
                  {upcomingRides.map((ride) => (
                    <RideCard
                      key={ride.id}
                      ride={ride}
                      onViewCard={handleViewCard}
                      onStartBooking={handleStartBooking}
                      onDelete={handleDeleteCompletedBooking}
                    />
                  ))}
                </View>
              )}
              
              {completedRides.length > 0 && (
                <View style={styles.sectionContainer}>
                  {completedRides.map((ride) => (
                    <RideCard
                      key={ride.id}
                      ride={ride}
                      onViewCard={handleViewCard}
                      onStartBooking={handleStartBooking}
                      onDelete={handleDeleteCompletedBooking}
                    />
                  ))}
                </View>
              )}
            </Animated.View>
          )}
        </ScrollView>

        {/* Ride Details Bottom Sheet */}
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
                  {/* Hero Image Carousel */}
                  <View style={styles.heroImageContainer}>
                    {selectedRide && (() => {
                      // Use selectedRide photos directly - they're already loaded and ready
                      // The ride object has photos from the batch fetch, so use them immediately
                      const photos = selectedRide.listingPhotos || [];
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
                                    cachePolicy="memory-disk"
                                    priority="high"
                                    transition={0}
                                  />
                                </View>
                              ))}
                            </ScrollView>
                            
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

                  {/* Handle Bar */}
                  <View style={styles.handleContainer}>
                    <View style={styles.handleBar} />
                  </View>

                  {/* Content Container */}
                  <View style={styles.sheetContentWrapper}>
                    <ScrollView
                      style={styles.sheetScrollView}
                      contentContainerStyle={styles.sheetScrollContent}
                      showsVerticalScrollIndicator={false}
                    >
                      {selectedRide && (
                        <View style={styles.sheetContent}>
                          {/* Title Section */}
                          <View style={styles.titleSection}>
                            <Text style={styles.sheetTitle}>{selectedRide.jetSkiModel || 'Jet Ski'}</Text>
                            <View style={styles.statusBadgeContainerSheet}>
                            <View style={[
                              styles.statusBadgeSheet,
                              selectedRide.status === 'in_progress' && styles.statusBadgeSheetInProgress,
                              selectedRide.status === 'completed' && styles.statusBadgeSheetCompleted
                            ]}>
                              <Text style={[
                                styles.statusTextSheet,
                                selectedRide.status === 'in_progress' && styles.statusTextSheetInProgress,
                                selectedRide.status === 'completed' && styles.statusTextSheetCompleted
                              ]}>
                                  {selectedRide.status === 'in_progress' ? 'In Progress' : 
                                   selectedRide.status === 'completed' ? 'Completed' : 'Confirmed'}
                                </Text>
                              </View>
                              {selectedRide.listingTier && (
                                <View style={[
                                  styles.tierBadge,
                                  selectedRide.listingTier === 'grande' && styles.tierBadgeGrande,
                                  selectedRide.listingTier === 'lux' && styles.tierBadgeLux,
                                  selectedRide.listingTier === 'standard' && styles.tierBadgeStandard,
                                ]}>
                                  <Text style={styles.tierBadgeText}>
                                    {selectedRide.listingTier === 'grande' ? 'Grande' : 
                                     selectedRide.listingTier === 'lux' ? 'Lux' : 'Sta'}
                                  </Text>
                                </View>
                              )}
                            </View>
                          </View>

                          {/* Description */}
                          {selectedRide.listingDescription && (
                            <View style={styles.descriptionSection}>
                              <Text style={styles.descriptionText}>
                                {/* Use selectedRide description directly - already loaded from batch fetch */}
                                {selectedRide.listingDescription}
                              </Text>
                            </View>
                          )}

                          {/* Time & Date */}
                          <View style={styles.timeCard}>
                            <View style={styles.timeCardContent}>
                              <Ionicons name="time" size={s(20)} color={Theme.colors.neonBlue} />
                              <View style={styles.timeCardTextContainer}>
                                {selectedRide.startTime && selectedRide.endTime && (() => {
                                  const start = new Date(selectedRide.startTime);
                                  const end = new Date(selectedRide.endTime);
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
                                <Text style={styles.timeCardValue}>
                                  {formatTimeRange(selectedRide.startTime, selectedRide.endTime)}
                                </Text>
                              </View>
                            </View>
                          </View>

                          {/* WhatsApp Message Button */}
                          {selectedRide.renterPhoneNumber && (
                            <HapticTouchableOpacity 
                              style={styles.whatsappButtonContainer}
                              activeOpacity={0.85}
                              onPress={async () => {
                                if (!selectedRide.renterPhoneNumber) {
                                  alert(
                                    'Phone Number Not Available',
                                    'The renter has not provided a phone number.',
                                    [{ text: 'OK' }]
                                  );
                                  return;
                                }

                                try {
                                  // Format phone number: remove all non-digit characters
                                  const cleanPhone = selectedRide.renterPhoneNumber.replace(/\D/g, '');
                                  
                                  // If phone doesn't start with country code, assume US (+1)
                                  const phoneWithCountryCode = cleanPhone.startsWith('1') && cleanPhone.length === 11
                                    ? cleanPhone
                                    : cleanPhone.length === 10
                                    ? `1${cleanPhone}` // Add US country code
                                    : cleanPhone;

                                  const message = formatWhatsAppMessage(selectedRide.renterName || 'Guest', selectedRide.startTime || undefined, selectedRide.endTime || undefined, 'owner_to_renter');
                                  openWhatsApp(phoneWithCountryCode, message);
                                } catch (error) {
                                  console.error('[Owner Hub Upcoming Rides] Error processing WhatsApp:', error);
                                  alert('Error', 'Failed to open WhatsApp. Please try again.');
                                }
                              }}
                            >
                              <View style={styles.whatsappButtonGlass}>
                                <Ionicons name="logo-whatsapp" size={s(18)} color="#FFFFFF" />
                                <View style={styles.whatsappButtonTextContainer}>
                                  <Text style={styles.whatsappButtonSheetText}>WhatsApp Renter</Text>
                                  <Text style={styles.whatsappButtonSheetSubtext}>{formatPhoneNumber(selectedRide.renterPhoneNumber)}</Text>
                                </View>
                              </View>
                            </HapticTouchableOpacity>
                          )}

                          {/* Pickup Location Box */}
                          {selectedRide.address && (
                            <TouchableOpacity 
                              style={styles.pickupLocationCard}
                              onPress={async () => {
                                if (pickupLocation && selectedRide) {
                                  triggerLightPress();
                                  
                                  // Fetch pickup location name if available
                                  let locationName = 'Pickup Location';
                                  try {
                                    const { data: { user } } = await supabase.auth.getUser();
                                    if (user) {
                                      const { data: pickupLocations } = await supabase
                                        .from('owner_pickup_locations')
                                        .select('name, lat, lng')
                                        .eq('owner_id', user.id)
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
                                    }
                                  } catch (error) {
                                    // Ignore errors, use default name
                                  }
                                  
                                  // Store ride info to reopen bottom sheet when returning
                                  await AsyncStorage.setItem('should_reopen_ride_sheet', JSON.stringify({
                                    rideId: selectedRide.id,
                                    timestamp: Date.now(),
                                  }));
                                  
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
                                        address: selectedRide.address || '',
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
                                  <Text style={styles.pickupInfoValue} numberOfLines={2}>
                                    {selectedRide.address}
                                  </Text>
                                  {pickupLocation && (
                                    <DrivingTimeBox destination={{ lat: pickupLocation.latitude, lng: pickupLocation.longitude }} />
                                  )}
                                  {pickupLocation && (
                                    <View style={styles.mapButtonsContainer}>
                                      <HapticTouchableOpacity
                                        style={[styles.mapButton, styles.appleMapButton]}
                                        onPress={handleOpenAppleMaps}
                                        activeOpacity={0.85}
                                      >
                                        <View style={styles.mapButtonGlass}>
                                          <Ionicons name="map-outline" size={s(16)} color="#FFFFFF" />
                                          <Text style={styles.mapButtonText}>Apple</Text>
                                        </View>
                                      </HapticTouchableOpacity>
                                      <HapticTouchableOpacity
                                        style={[styles.mapButton, styles.googleMapButton]}
                                        onPress={handleOpenGoogleMaps}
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
                          {selectedRide.notes && (
                            <View style={styles.notesSection}>
                              <Text style={styles.notesLabel}>Special Notes</Text>
                              <Text style={styles.notesText}>{selectedRide.notes}</Text>
                            </View>
                          )}

                          {/* Earnings */}
                          <View style={styles.timeCard}>
                            <View style={styles.timeCardContent}>
                              <Ionicons name="cash-outline" size={s(20)} color={Theme.colors.neonBlue} />
                              <View style={styles.timeCardTextContainer}>
                                <Text style={styles.timeDurationLabel}>Earnings</Text>
                                <Text style={styles.timeCardValue}>
                                  ${(selectedRide.price || (selectedRide.hours * 120)).toFixed(0)}
                                  {selectedRide.isSpecialPackage && (
                                    <Text style={styles.specialPackageLabel}> (Special Package)</Text>
                                  )}
                                </Text>
                              </View>
                            </View>
                          </View>
                        </View>
                      )}
                    </ScrollView>
                  </View>

                  {/* Action Buttons at Bottom */}
                  {selectedRide && selectedRide.status === 'completed' && (
                    <View style={styles.bottomSheetActions}>
                      <HapticTouchableOpacity
                        style={[
                          styles.refundButtonSheet,
                          selectedRide.payment_status === 'refunded' && styles.refundButtonSheetDisabled,
                        ]}
                        onPress={selectedRide.payment_status === 'refunded' ? undefined : async () => {
                          if (!selectedRide) return;
                          
                          alert(
                            'Refund Payment',
                            'Are you sure you want to refund this payment to the renter?',
                            [
                              { text: 'Cancel', style: 'cancel' },
                              {
                                text: 'Refund',
                                style: 'destructive',
                                onPress: async () => {
                                  try {
                                    triggerLightPress();
                                    
                                    // Check both tables - ride id could be from bookings or booking_requests
                                    const [instantRes, legacyRes] = await Promise.all([
                                      supabase.from('bookings').select('id').eq('id', selectedRide.id).maybeSingle(),
                                      supabase.from('booking_requests').select('id').eq('id', selectedRide.id).maybeSingle(),
                                    ]);
                                    const instantBooking = instantRes.data;
                                    const legacyBooking = legacyRes.data;
                                    
                                    if (instantBooking) {
                                      // Refund instant booking - full amount (100% incl platform 25%) back to renter's card
                                      const { refundInstantBookingPayment } = await import('../services/paymentService');
                                      const result = await refundInstantBookingPayment(selectedRide.id);
                                      
                                      if (result.success) {
                                        setSelectedRide(prev => prev ? { ...prev, payment_status: 'refunded' } : null);
                                        alert(
                                          'Success',
                                          `Full payment has been refunded to the renter's card.${REFUND_SETTLEMENT_NOTE_FOR_PAYEE}`
                                        );
                                        handleCloseBottomSheet();
                                        await loadRides();
                                      } else {
                                        alert('Error', result.error || 'Failed to refund payment');
                                      }
                                    } else if (legacyBooking) {
                                      // Legacy booking_requests
                                      const { refundPaymentToRenter } = await import('../services/paymentService');
                                      const result = await refundPaymentToRenter(selectedRide.id);
                                      
                                      if (result.success) {
                                        setSelectedRide(prev => prev ? { ...prev, payment_status: 'refunded' } : null);
                                        alert(
                                          'Success',
                                          `Full payment has been refunded to the renter's card.${REFUND_SETTLEMENT_NOTE_FOR_PAYEE}`
                                        );
                                        handleCloseBottomSheet();
                                        await loadRides();
                                      } else {
                                        alert('Error', result.error || 'Failed to refund payment');
                                      }
                                    } else {
                                      alert('Error', 'Booking not found. It may have been deleted.');
                                    }
                                  } catch (error: any) {
                                    console.error('Error processing refund:', error);
                                    alert('Error', error.message || 'Failed to process refund');
                                  }
                                },
                              },
                            ]
                          );
                        }}
                        activeOpacity={0.8}
                        disabled={selectedRide.payment_status === 'refunded'}
                      >
                        <Ionicons
                          name="arrow-back-circle-outline"
                          size={s(18)}
                          color={selectedRide.payment_status === 'refunded' ? 'rgba(57,255,20,0.4)' : '#39FF14'}
                        />
                        <Text
                          style={[
                            styles.refundButtonTextSheet,
                            selectedRide.payment_status === 'refunded' && styles.refundButtonTextSheetDisabled,
                          ]}
                        >
                          {selectedRide.payment_status === 'refunded' ? 'Refunded' : 'Refund'}
                        </Text>
                      </HapticTouchableOpacity>
                      <HapticTouchableOpacity
                        style={styles.reportIssueButtonSheet}
                        onPress={() => {
                          if (!selectedRide) return;
                          triggerLightPress();
                          // Store booking data before closing sheet
                          setReportBookingId(selectedRide.id);
                          setReportBookingData({
                            startTime: selectedRide.startTime,
                            endTime: selectedRide.endTime,
                            requestId: selectedRide.requestId,
                          });
                          setReportStep('type');
                          setReportIssueType(null);
                          setReportProblemText('');
                          setReportProblemPhotos([]);
                          setReportProblemNotes('');
                          handleCloseBottomSheet();
                          setTimeout(() => {
                            setShowReportProblemSheet(true);
                          }, 300);
                        }}
                        activeOpacity={0.8}
                      >
                        <Ionicons name="warning-outline" size={s(18)} color="#FF6B6B" />
                        <Text style={styles.reportIssueButtonTextSheet}>Report Issue</Text>
                      </HapticTouchableOpacity>
                    </View>
                  )}
                  {selectedRide && selectedRide.status !== 'completed' && (() => {
                    const isTimerInProgress = selectedRide.isTimerInProgress || selectedRide.status === 'in_progress';
                    return (
                      <View
                        style={
                          isTimerInProgress
                            ? styles.bottomSheetActionsSeeTimer
                            : styles.bottomSheetActions
                        }
                      >
                        {!isTimerInProgress && (
                        <TouchableOpacity
                          style={styles.cancelButtonSheet}
                          onPress={() => {
                            if (!selectedRide) return;
                            triggerLightPress();
                            const rideId = selectedRide.id;
                            handleCloseBottomSheet();
                            setTimeout(() => {
                              InteractionManager.runAfterInteractions(() => {
                                alert(
                                  'Cancel Booking',
                                  'Are you sure you want to cancel this booking? This will cancel it on both the owner and renter sides.',
                                  [
                                    { text: 'No', style: 'cancel' },
                                    {
                                      text: 'Yes, Cancel',
                                      style: 'destructive',
                                      onPress: () => performOwnerCancelBooking(rideId),
                                    },
                                  ]
                                );
                              });
                            }, ANIMATION_DURATION_CLOSE + 200);
                          }}
                          activeOpacity={0.8}
                        >
                          <Ionicons name="close-circle-outline" size={s(18)} color="#FF6B6B" />
                          <Text style={styles.cancelButtonText}>Cancel</Text>
                        </TouchableOpacity>
                        )}

                        {!isTimerInProgress && (
                          <TouchableOpacity
                            style={styles.startBookingButtonSheet}
                            onPress={() => {
                              triggerLightPress();
                              handleCloseBottomSheet();
                              setTimeout(() => {
                                handleStartBooking(selectedRide.id, true);
                              }, 400);
                            }}
                            activeOpacity={0.8}
                          >
                            <Ionicons name="play-outline" size={s(18)} color="#00D4FF" />
                            <Text style={styles.startBookingButtonTextSheet}>Start Booking</Text>
                          </TouchableOpacity>
                        )}
                        {isTimerInProgress && (
                          <TouchableOpacity
                            style={[
                              styles.startBookingButtonSheet,
                              styles.timerInProgressButtonSheet,
                              styles.seeTimerButtonSheetWide,
                            ]}
                            onPress={() => {
                              triggerLightPress();
                              handleCloseBottomSheet();
                              setTimeout(() => {
                                handleStartBooking(selectedRide.id, true);
                              }, 400);
                            }}
                            activeOpacity={0.8}
                          >
                            <Ionicons name="time-outline" size={s(16)} color="#00D4FF" />
                            <Text style={styles.seeTimerButtonTextSheet}>See Timer</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    );
                  })()}
                </LinearGradient>
              </Animated.View>
            </View>
          </GestureDetector>
        </Modal>

        {/* Report Problem Sheet */}
        <Modal
          visible={showReportProblemSheet}
          transparent={true}
          animationType="slide"
          onRequestClose={() => setShowReportProblemSheet(false)}
          statusBarTranslucent={true}
        >
          <View style={styles.reportProblemModalContainer}>
            <LinearGradient
              colors={Theme.gradients.miamiOcean as [string, string, string]}
              style={styles.reportProblemSheet}
            >
              <SafeAreaView style={styles.reportProblemSafeArea}>
                <View style={styles.reportProblemHeader}>
                  {reportStep === 'confirmation' ? (
                    <View style={styles.reportProblemCloseButton} />
                  ) : (
                    <TouchableOpacity
                      onPress={() => {
                        if (reportStep === 'type') {
                          setShowReportProblemSheet(false);
                          setReportStep('type');
                          setReportIssueType(null);
                          setReportProblemText('');
                          setReportProblemPhotos([]);
                          setReportProblemNotes('');
                          setReportBookingId(null);
                          setReportBookingData(null);
                        } else {
                          setReportStep('type');
                        }
                      }}
                      style={styles.reportProblemCloseButton}
                      activeOpacity={0.7}
                    >
                      <Ionicons name={reportStep === 'details' ? 'arrow-back' : 'close'} size={24} color="#FFFFFF" />
                    </TouchableOpacity>
                  )}
                  <Text style={styles.reportProblemTitle}>
                    {reportStep === 'type' ? 'Report an Issue' : 
                     reportStep === 'details' ? 'Describe the Issue' : 
                     'Report Submitted'}
                  </Text>
                  <View style={styles.placeholder} />
                </View>

                {reportStep === 'type' && (
                  <>
                    <ScrollView
                      style={styles.reportProblemScrollView}
                      contentContainerStyle={styles.reportProblemScrollContent}
                      showsVerticalScrollIndicator={false}
                    >
                      <Text style={styles.reportProblemSubtitle}>Select the type of issue</Text>
                      
                      {['Damage to jet ski', 'Equipment issue', 'Rider / owner problem', 'Other'].map((type) => (
                        <HapticTouchableOpacity
                          key={type}
                          style={[
                            styles.issueTypeOption,
                            reportIssueType === type && styles.issueTypeOptionSelected
                          ]}
                          onPress={() => {
                            triggerLightPress();
                            setReportIssueType(type);
                          }}
                          activeOpacity={0.8}
                        >
                          <View style={styles.issueTypeCheckbox}>
                            {reportIssueType === type && (
                              <Ionicons name="checkmark" size={20} color="#00D4FF" />
                            )}
                          </View>
                          <Text style={[
                            styles.issueTypeText,
                            reportIssueType === type && styles.issueTypeTextSelected
                          ]}>
                            {type}
                          </Text>
                        </HapticTouchableOpacity>
                      ))}
                    </ScrollView>

                    <View style={styles.reportProblemActions}>
                      <HapticTouchableOpacity
                        style={[
                          styles.nextButton,
                          !reportIssueType && styles.nextButtonDisabled
                        ]}
                        onPress={() => {
                          if (!reportIssueType) return;
                          triggerLightPress();
                          setReportStep('details');
                        }}
                        activeOpacity={0.8}
                        disabled={!reportIssueType}
                      >
                        <Text style={styles.nextButtonText}>Next</Text>
                        <Ionicons name="arrow-forward" size={s(18)} color="#FFFFFF" />
                      </HapticTouchableOpacity>
                    </View>
                  </>
                )}

                {reportStep === 'details' && (
                  <>
                    <ScrollView
                      style={styles.reportProblemScrollView}
                      contentContainerStyle={styles.reportProblemScrollContent}
                      showsVerticalScrollIndicator={false}
                    >
                      {reportIssueType === 'Damage to jet ski' && (
                        <View style={styles.damageReportNotice}>
                          <Ionicons name="warning" size={s(24)} color="#FFD700" />
                          <Text style={styles.damageReportNoticeTitle}>Damage report</Text>
                          <Text style={styles.damageReportNoticeText}>
                            Include clear photos and a short description. Our team will review your report and follow up if needed.
                          </Text>
                        </View>
                      )}

                      <Text style={styles.reportProblemLabel}>Briefly describe what happened</Text>
                      <TextInput
                        style={styles.reportProblemTextInput}
                        placeholder="Briefly describe what happened..."
                        placeholderTextColor="rgba(255, 255, 255, 0.5)"
                        multiline
                        numberOfLines={4}
                        value={reportProblemText}
                        onChangeText={setReportProblemText}
                        textAlignVertical="top"
                      />

                      <Text style={styles.reportProblemLabel}>
                        Upload photos {reportIssueType === 'Damage to jet ski' ? '(required)' : '(optional)'} 
                        {reportProblemPhotos.length > 0 && ` (${reportProblemPhotos.length}/5)`}
                      </Text>
                      {reportProblemPhotos.length < 5 && (
                        <HapticTouchableOpacity
                          style={styles.photoUploadButton}
                          onPress={async () => {
                            try {
                              triggerLightPress();
                              const remainingSlots = 5 - reportProblemPhotos.length;
                              if (remainingSlots <= 0) {
                                alert('Limit Reached', 'You can upload up to 5 photos.');
                                return;
                              }

                              const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
                              if (status !== 'granted') {
                                alert('Permission needed', 'Please grant camera roll permissions to upload photos.');
                                return;
                              }

                              const result = await ImagePicker.launchImageLibraryAsync({
                                mediaTypes: ImagePicker.MediaTypeOptions.Images,
                                allowsEditing: false,
                                allowsMultipleSelection: true,
                                quality: 0.8,
                                selectionLimit: remainingSlots, // Allow selecting up to remaining slots
                              });

                              if (!result.canceled && result.assets && result.assets.length > 0) {
                                const newPhotoUris = result.assets.map(asset => asset.uri);
                                const totalPhotos = reportProblemPhotos.length + newPhotoUris.length;
                                const photosToAdd = totalPhotos > 5 
                                  ? newPhotoUris.slice(0, remainingSlots) 
                                  : newPhotoUris;
                                
                                if (photosToAdd.length === 0) {
                                  if (newPhotoUris.length > remainingSlots) {
                                    alert(
                                      'Limit reached',
                                      `Only ${remainingSlots} photo(s) were added. You can add up to 5 photos total.`
                                    );
                                  }
                                  return;
                                }

                                // Add photos to state
                                setReportProblemPhotos([...reportProblemPhotos, ...photosToAdd]);
                                
                                if (newPhotoUris.length > photosToAdd.length) {
                                  alert(
                                    'Limit reached',
                                    `Only ${photosToAdd.length} photo(s) were added. You can add up to 5 photos total.`
                                  );
                                }
                              }
                            } catch (error: any) {
                              console.error('Error picking image:', error);
                              alert('Error', 'Failed to pick image. Please try again.');
                            }
                          }}
                          activeOpacity={0.8}
                        >
                          <Ionicons name="camera-outline" size={s(24)} color="#00D4FF" />
                          <Text style={styles.photoUploadButtonText}>
                            {reportProblemPhotos.length === 0 
                              ? 'Select Photos (up to 5)' 
                              : `Add More Photos (${reportProblemPhotos.length}/5)`}
                          </Text>
                        </HapticTouchableOpacity>
                      )}
                      {reportProblemPhotos.length >= 5 && (
                        <View style={styles.photoLimitReached}>
                          <Ionicons name="checkmark-circle" size={s(20)} color="#39FF14" />
                          <Text style={styles.photoLimitReachedText}>Maximum of 5 photos reached</Text>
                        </View>
                      )}

                      {reportProblemPhotos.length > 0 && (
                        <View style={styles.photosGrid}>
                          {reportProblemPhotos.map((photo, index) => (
                            <View key={index} style={styles.photoPreviewContainerGrid}>
                              <Image source={{ uri: photo }} style={styles.photoPreviewGrid} />
                              <TouchableOpacity
                                style={styles.removePhotoButtonGrid}
                                onPress={() => {
                                  setReportProblemPhotos(reportProblemPhotos.filter((_, i) => i !== index));
                                }}
                              >
                                <Ionicons name="close" size={16} color="#FF6B6B" />
                              </TouchableOpacity>
                            </View>
                          ))}
                        </View>
                      )}

                      <Text style={styles.reportProblemLabel}>Optional notes</Text>
                      <TextInput
                        style={styles.reportProblemTextInput}
                        placeholder="Any additional information..."
                        placeholderTextColor="rgba(255, 255, 255, 0.5)"
                        multiline
                        numberOfLines={3}
                        value={reportProblemNotes}
                        onChangeText={setReportProblemNotes}
                        textAlignVertical="top"
                      />
                    </ScrollView>

                    <View style={styles.reportProblemActions}>
                      <HapticTouchableOpacity
                        style={[
                          styles.submitReportButton,
                          (!reportProblemText.trim() || 
                           (reportIssueType === 'Damage to jet ski' && reportProblemPhotos.length === 0) ||
                           isSubmittingReport) && styles.submitReportButtonDisabled
                        ]}
                        onPress={async () => {
                          if (!reportProblemText.trim() || isSubmittingReport) return;
                          if (reportIssueType === 'Damage to jet ski' && reportProblemPhotos.length === 0) {
                            alert('Photo Required', 'Please upload at least one photo for damage claims.');
                            return;
                          }
                          
                          try {
                            triggerLightPress();
                            setIsSubmittingReport(true);
                            
                            if (!reportBookingId) {
                              alert('Error', 'No booking selected.');
                              setIsSubmittingReport(false);
                              return;
                            }

                            // Get current user ID
                            const { data: { user } } = await supabase.auth.getUser();
                            if (!user) {
                              alert('Error', 'Please log in to submit a report.');
                              setIsSubmittingReport(false);
                              return;
                            }

                            // Upload photos to storage first
                            let uploadedPhotoUrls: string[] = [];
                            if (reportProblemPhotos.length > 0) {
                              try {
                                uploadedPhotoUrls = await uploadMultipleImagesToStorage(
                                  reportProblemPhotos,
                                  'images',
                                  'issues'
                                );
                              } catch (photoError: any) {
                                console.error('Error uploading photos:', photoError);
                                alert('Error', 'Failed to upload photos. Please try again.');
                                setIsSubmittingReport(false);
                                return;
                              }
                            }

                            let preRidePhotoUrls: string[] = [];
                            const { data: bookingPreRow, error: bookingPreErr } = await supabase
                              .from('bookings')
                              .select('pre_ride_photos')
                              .eq('id', reportBookingId)
                              .maybeSingle();
                            if (!bookingPreErr && bookingPreRow?.pre_ride_photos && Array.isArray(bookingPreRow.pre_ride_photos)) {
                              preRidePhotoUrls = bookingPreRow.pre_ride_photos.filter(
                                (u: unknown): u is string => typeof u === 'string' && u.length > 0
                              );
                            } else {
                              const { data: brPreRow, error: brPreErr } = await supabase
                                .from('booking_requests')
                                .select('pre_ride_photos')
                                .eq('id', reportBookingId)
                                .maybeSingle();
                              if (!brPreErr && brPreRow?.pre_ride_photos && Array.isArray(brPreRow.pre_ride_photos)) {
                                preRidePhotoUrls = brPreRow.pre_ride_photos.filter(
                                  (u: unknown): u is string => typeof u === 'string' && u.length > 0
                                );
                              }
                            }

                            // Insert issue directly into Supabase
                            const { data: issue, error: insertError } = await supabase
                              .from('issues')
                              .insert({
                                booking_id: reportBookingId,
                                reporter_user_id: user.id,
                                reporter_role: 'owner', // This is the owner's side
                                issue_type: reportIssueType,
                                description: reportProblemText.trim(),
                                notes: reportProblemNotes.trim() || null,
                                photo_urls: uploadedPhotoUrls,
                                pre_ride_photo_urls: preRidePhotoUrls,
                                status: 'submitted',
                              })
                              .select()
                              .single();

                            if (insertError) {
                              console.error('Error inserting issue:', insertError);
                              throw new Error(insertError.message || 'Failed to submit issue');
                            }

                            // Move to confirmation screen
                            setReportStep('confirmation');
                          } catch (error: any) {
                            console.error('Error submitting report:', error);
                            alert('Error', error.message || 'Failed to submit report. Please try again.');
                          } finally {
                            setIsSubmittingReport(false);
                          }
                        }}
                        activeOpacity={0.8}
                        disabled={!reportProblemText.trim() || 
                                 (reportIssueType === 'Damage to jet ski' && reportProblemPhotos.length === 0) ||
                                 isSubmittingReport}
                      >
                        {isSubmittingReport ? (
                          <Text style={styles.submitReportButtonText}>Submitting...</Text>
                        ) : (
                          <>
                            <Ionicons name="send-outline" size={s(18)} color="#FFFFFF" />
                            <Text style={styles.submitReportButtonText}>Report Issue</Text>
                          </>
                        )}
                      </HapticTouchableOpacity>
                    </View>
                  </>
                )}

                {reportStep === 'confirmation' && (
                  <View style={styles.confirmationContainer}>
                    <View style={styles.confirmationContent}>
                      <Ionicons name="checkmark-circle" size={s(80)} color="#39FF14" />
                      <Text style={styles.confirmationTitle}>Issue Submitted</Text>
                      <Text style={styles.confirmationText}>
                        Thanks for letting us know.{'\n'}
                        We'll review the report and update you shortly.
                      </Text>
                      <HapticTouchableOpacity
                        style={styles.confirmationButton}
                        onPress={() => {
                          triggerLightPress();
                          handleCloseBottomSheet();
                          setShowReportProblemSheet(false);
                          setReportStep('type');
                          setReportIssueType(null);
                          setReportProblemText('');
                          setReportProblemPhotos([]);
                          setReportProblemNotes('');
                          setReportBookingId(null);
                          setReportBookingData(null);
                        }}
                        activeOpacity={0.8}
                      >
                        <Text style={styles.confirmationButtonText}>Done</Text>
                      </HapticTouchableOpacity>
                    </View>
                  </View>
                )}
              </SafeAreaView>
            </LinearGradient>
          </View>
        </Modal>

        {/* Booking Timer Bottom Sheet */}
        <Modal
          visible={showTimerBottomSheet}
          transparent={true}
          animationType="none"
          onRequestClose={handleCloseTimerBottomSheet}
          statusBarTranslucent={true}
        >
          <GestureDetector gesture={timerPanGesture}>
            <View style={styles.modalContainer}>
              <Animated.View style={[styles.overlay, timerOverlayAnimatedStyle]}>
                <TouchableOpacity
                  style={StyleSheet.absoluteFill}
                  activeOpacity={1}
                  onPress={handleCloseTimerBottomSheet}
                />
              </Animated.View>
              <Animated.View
                style={[
                  styles.timerSheetContainer,
                  { height: TIMER_SHEET_HEIGHT + insets.bottom },
                  timerSheetAnimatedStyle,
                ]}
              >
                <LinearGradient
                  colors={Theme.gradients.miamiOcean as [string, string, string]}
                  style={[styles.timerSheet, { paddingBottom: insets.bottom }]}
                >
                  {/* Handle Bar */}
                  <View style={styles.handleContainer}>
                    <View style={styles.handleBar} />
                  </View>

                  {/* Title */}
                  <View style={styles.timerTitleContainer}>
                    <Text style={styles.timerTitle}>Booking Timer</Text>
                  </View>

                  {isTimerLoading ? (
                    <View style={styles.timerLoadingContainer}>
                      <Text style={styles.timerLoadingText}>Loading...</Text>
                    </View>
                  ) : timerRide ? (
                    <ScrollView
                      style={styles.timerScrollView}
                      contentContainerStyle={styles.timerScrollContent}
                      showsVerticalScrollIndicator={false}
                    >
                      <View style={styles.timerContent}>
                        <View style={styles.timerRideInfoCard}>
                          <Text style={styles.timerRenterName}>{timerRide.renterName || 'Guest'}</Text>
                          <Text style={styles.timerRideDetails}>
                            {timerRide.jetSkiModel || 'Jet Ski'} • {timerRide.hours} {timerRide.hours === 1 ? 'hour' : 'hours'}
                          </Text>
                        </View>

                        {!isTimerStarted ? (
                          <View style={styles.timerContainer}>
                            <Text style={styles.timerLabel}>Ready to Start</Text>
                            <Text style={styles.timerValue}>--:--:--</Text>
                            <TouchableOpacity
                              style={styles.timerStartButton}
                              onPress={handleStartBookingTimer}
                              activeOpacity={0.8}
                            >
                              <Ionicons name="play-outline" size={s(18)} color="#00D4FF" />
                              <Text style={styles.timerStartButtonText}>Start Booking</Text>
                            </TouchableOpacity>
                          </View>
                        ) : (
                          <View style={styles.timerContainer}>
                            {!isOvertime ? (
                              <>
                                <Text style={styles.timerLabel}>Time Remaining</Text>
                                <View style={styles.timerDisplayRow}>
                                  <View
                                    style={[styles.timerDisplayContainer, styles.timerDisplayContainerFlex]}
                                  >
                                    <Text style={[styles.timerValue, styles.countdownTimer]}>
                                      {splitBookingCountdownHms(timeRemaining).hoursMinutes}
                                    </Text>
                                    <Text style={[styles.timerSeconds, styles.countdownTimer]}>
                                      {splitBookingCountdownHms(timeRemaining).seconds}
                                    </Text>
                                  </View>
                                  <TouchableOpacity
                                    style={[
                                      styles.timerSpeedButton,
                                      timerPreviewSpeed === BOOKING_TIMER_PREVIEW_SPEED_MULT &&
                                        styles.timerSpeedButtonActive,
                                    ]}
                                    onPress={toggleTimerPreviewSpeed}
                                    activeOpacity={0.85}
                                    accessibilityLabel={
                                      timerPreviewSpeed === BOOKING_TIMER_PREVIEW_SPEED_MULT
                                        ? `Turn off ${BOOKING_TIMER_PREVIEW_SPEED_MULT}x timer preview`
                                        : `Speed up timer preview ${BOOKING_TIMER_PREVIEW_SPEED_MULT}x`
                                    }
                                  >
                                    <Ionicons
                                      name="flash-outline"
                                      size={s(22)}
                                      color={
                                        timerPreviewSpeed === BOOKING_TIMER_PREVIEW_SPEED_MULT
                                          ? '#0B0F14'
                                          : '#00D4FF'
                                      }
                                    />
                                    <Text
                                      style={[
                                        styles.timerSpeedButtonText,
                                        timerPreviewSpeed === BOOKING_TIMER_PREVIEW_SPEED_MULT &&
                                          styles.timerSpeedButtonTextActive,
                                      ]}
                                    >
                                      {timerPreviewSpeed === BOOKING_TIMER_PREVIEW_SPEED_MULT
                                        ? '1×'
                                        : `${BOOKING_TIMER_PREVIEW_SPEED_MULT}×`}
                                    </Text>
                                  </TouchableOpacity>
                                </View>
                              </>
                            ) : (
                              <>
                                <Text style={styles.timerLabel}>Overtime</Text>
                                <View style={styles.timerDisplayRow}>
                                  <View
                                    style={[styles.timerDisplayContainer, styles.timerDisplayContainerFlex]}
                                  >
                                    <Text style={[styles.timerValue, styles.overtimeTimer]}>
                                      {splitBookingOvertimeHms(overtimeSeconds).hoursMinutes}
                                    </Text>
                                    <Text style={[styles.timerSeconds, styles.overtimeTimer]}>
                                      {splitBookingOvertimeHms(overtimeSeconds).seconds}
                                    </Text>
                                  </View>
                                  <TouchableOpacity
                                    style={[
                                      styles.timerSpeedButton,
                                      timerPreviewSpeed === BOOKING_TIMER_PREVIEW_SPEED_MULT &&
                                        styles.timerSpeedButtonActive,
                                    ]}
                                    onPress={toggleTimerPreviewSpeed}
                                    activeOpacity={0.85}
                                    accessibilityLabel={
                                      timerPreviewSpeed === BOOKING_TIMER_PREVIEW_SPEED_MULT
                                        ? `Turn off ${BOOKING_TIMER_PREVIEW_SPEED_MULT}x timer preview`
                                        : `Speed up timer preview ${BOOKING_TIMER_PREVIEW_SPEED_MULT}x`
                                    }
                                  >
                                    <Ionicons
                                      name="flash-outline"
                                      size={s(22)}
                                      color={
                                        timerPreviewSpeed === BOOKING_TIMER_PREVIEW_SPEED_MULT
                                          ? '#0B0F14'
                                          : '#00D4FF'
                                      }
                                    />
                                    <Text
                                      style={[
                                        styles.timerSpeedButtonText,
                                        timerPreviewSpeed === BOOKING_TIMER_PREVIEW_SPEED_MULT &&
                                          styles.timerSpeedButtonTextActive,
                                      ]}
                                    >
                                      {timerPreviewSpeed === BOOKING_TIMER_PREVIEW_SPEED_MULT
                                        ? '1×'
                                        : `${BOOKING_TIMER_PREVIEW_SPEED_MULT}×`}
                                    </Text>
                                  </TouchableOpacity>
                                </View>
                                <View style={styles.chargesContainer}>
                                  <Text style={styles.chargesLabel}>Overtime Charges</Text>
                                  <Text style={styles.chargesAmount}>${overtimeCharges.toFixed(2)}</Text>
                                  <Text style={styles.chargesNote}>
                                    {timerRide.price && timerRide.hours > 0
                                      ? `$${(timerRide.price / timerRide.hours * BOOKING_OVERTIME_FRACTION_PER_15_MIN).toFixed(2)} charged every 15 minutes`
                                      : `$${(BOOKING_OVERTIME_FALLBACK_HOURLY_USD * BOOKING_OVERTIME_FRACTION_PER_15_MIN).toFixed(2)} charged every 15 minutes`}
                                  </Text>
                                </View>
                              </>
                            )}
                            <TouchableOpacity
                              style={[styles.timerStartButton, styles.pauseButton]}
                              onPress={handleTogglePause}
                              activeOpacity={0.8}
                            >
                              <Ionicons 
                                name={isPaused ? "play-outline" : "pause-outline"} 
                                size={s(18)} 
                                color="#00D4FF" 
                              />
                              <Text style={styles.timerStartButtonText}>
                                {isPaused ? 'Resume' : 'Pause'}
                              </Text>
                            </TouchableOpacity>
                            {isLiveActivitySupported && (
                              <TouchableOpacity
                                style={[styles.lockScreenButton, isLiveActivityActive && styles.lockScreenButtonActive]}
                                onPress={handleToggleLiveActivity}
                                activeOpacity={0.8}
                              >
                                <Ionicons 
                                  name={isLiveActivityActive ? "phone-portrait" : "phone-portrait-outline"} 
                                  size={20} 
                                  color={isLiveActivityActive ? "#FFFFFF" : "#00B4DB"} 
                                />
                                <Text style={[styles.lockScreenButtonText, isLiveActivityActive && styles.lockScreenButtonTextActive]}>
                                  {isLiveActivityActive ? 'Hide from Lock Screen' : 'Show on Lock Screen'}
                                </Text>
                              </TouchableOpacity>
                            )}
                            <TouchableOpacity
                              style={[styles.timerStartButton, styles.timerEndButton]}
                              onPress={handleEndBooking}
                              activeOpacity={0.8}
                            >
                              <Ionicons name="checkmark-circle-outline" size={s(18)} color="#00D4FF" />
                              <Text style={styles.timerStartButtonText}>End Booking</Text>
                            </TouchableOpacity>
                          </View>
                        )}

                        <View style={styles.timerInfoCard}>
                          <View style={styles.timerInfoRow}>
                            <Ionicons name="time-outline" size={20} color="rgba(255, 255, 255, 0.8)" />
                            <Text style={styles.timerInfoText}>
                              Booking Duration: {timerRide.hours} {timerRide.hours === 1 ? 'hour' : 'hours'}
                            </Text>
                          </View>
                          {specialPrice !== null && (
                            <View style={styles.timerInfoRow}>
                              <Ionicons name="star-outline" size={20} color="#FFD700" />
                              <Text style={styles.timerInfoText}>
                                <Text style={styles.specialPackageText}>Special Price: ${specialPrice.toFixed(2)}</Text>
                                {specialLabel && (
                                  <Text style={styles.specialPackageLabel}> ({specialLabel})</Text>
                                )}
                              </Text>
                            </View>
                          )}
                          {overtimeCharges > 0 && (
                            <View style={styles.timerInfoRow}>
                              <Ionicons name="alert-circle-outline" size={20} color="#FFD700" />
                              <Text style={[styles.timerInfoText, styles.overtimeText]}>
                                Overtime: ${overtimeCharges.toFixed(2)}
                              </Text>
                            </View>
                          )}
                        </View>
                      </View>
                    </ScrollView>
                  ) : (
                    <View style={styles.timerLoadingContainer}>
                      <Text style={styles.timerLoadingText}>Booking not found</Text>
                    </View>
                  )}
                </LinearGradient>
              </Animated.View>
            </View>
          </GestureDetector>
        </Modal>

        {/* Pre-Ride Photo Upload Bottom Sheet */}
        {showPreRidePhotoSheet && (
          <Modal
            visible={showPreRidePhotoSheet}
            transparent={true}
            animationType="none"
            onRequestClose={handleClosePreRideSheet}
            statusBarTranslucent={true}
          >
            <View style={styles.modalContainer}>
              <Animated.View style={[styles.overlay, preRideOverlayAnimatedStyle]}>
                <TouchableOpacity
                  style={StyleSheet.absoluteFill}
                  activeOpacity={1}
                  onPress={handleClosePreRideSheet}
                  disabled={isUploadingPreRidePhotos}
                />
              </Animated.View>
              <GestureDetector gesture={preRidePanGesture}>
                <Animated.View
                  style={[
                    styles.sheetContainer,
                    { height: PRE_RIDE_SHEET_HEIGHT + insets.bottom },
                    preRideSheetAnimatedStyle,
                  ]}
                >
                <LinearGradient
                  colors={Theme.gradients.miamiOcean as [string, string, string]}
                  style={[styles.sheet, { paddingBottom: insets.bottom }]}
                >
                  {/* Handle bar */}
                  <View style={styles.handleContainer}>
                    <View style={styles.handleBar} />
                  </View>

                  {/* Header */}
                  <View style={styles.preRideHeader}>
                    <Text style={styles.preRideTitle}>Pre-Ride Photos</Text>
                  </View>

                  <ScrollView
                    style={styles.reportProblemScrollView}
                    contentContainerStyle={styles.reportProblemScrollContent}
                    showsVerticalScrollIndicator={false}
                  >
                <Text style={styles.preRideDescription}>
                  Take photos of the jet ski before starting the booking
                </Text>

                {preRidePhotos.length < 6 && (
                  <View style={styles.preRideUploadContainer}>
                    <HapticTouchableOpacity
                      style={[
                        styles.preRideUploadButton,
                        preRidePhotos.length > 0 && styles.preRideUploadButtonWithPhotos
                      ]}
                      onPress={async () => {
                        try {
                          triggerLightPress();
                          const remainingSlots = 6 - preRidePhotos.length;
                          if (remainingSlots <= 0) {
                            alert('Limit Reached', 'You can upload up to 6 photos.');
                            return;
                          }

                          const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
                          if (status !== 'granted') {
                            alert('Permission needed', 'Please grant camera roll permissions to upload photos.');
                            return;
                          }

                          const result = await ImagePicker.launchImageLibraryAsync({
                            mediaTypes: ImagePicker.MediaTypeOptions.Images,
                            allowsEditing: false,
                            allowsMultipleSelection: true,
                            quality: 0.8,
                            selectionLimit: remainingSlots,
                          });

                          if (!result.canceled && result.assets && result.assets.length > 0) {
                            const newPhotoUris = result.assets.map(asset => asset.uri);
                            const totalPhotos = preRidePhotos.length + newPhotoUris.length;
                            const photosToAdd = totalPhotos > 6 
                              ? newPhotoUris.slice(0, remainingSlots) 
                              : newPhotoUris;
                            
                            if (photosToAdd.length === 0) {
                              if (newPhotoUris.length > remainingSlots) {
                                alert(
                                  'Limit reached',
                                  `Only ${remainingSlots} photo(s) were added. You can add up to 6 photos total.`
                                );
                              }
                              return;
                            }

                            setPreRidePhotos([...preRidePhotos, ...photosToAdd]);
                            
                            if (newPhotoUris.length > photosToAdd.length) {
                              alert(
                                'Limit reached',
                                `Only ${photosToAdd.length} photo(s) were added. You can add up to 6 photos total.`
                              );
                            }
                          }
                        } catch (error: any) {
                          console.error('Error picking image:', error);
                          alert('Error', 'Failed to pick image. Please try again.');
                        }
                      }}
                      activeOpacity={0.8}
                      disabled={isUploadingPreRidePhotos}
                    >
                      {preRidePhotos.length === 0 ? (
                        <Ionicons name="camera" size={s(32)} color="#00D4FF" />
                      ) : (
                        <View style={styles.addMoreContainer}>
                          <Ionicons name="add" size={s(24)} color="#00D4FF" />
                          <Text style={styles.addMoreText}>{preRidePhotos.length}/6</Text>
                        </View>
                      )}
                    </HapticTouchableOpacity>
                    {preRidePhotos.length === 0 && (
                      <Text style={styles.preRideTapHint}>Tap to add photos</Text>
                    )}
                  </View>
                )}
                {preRidePhotos.length >= 6 && (
                  <View style={styles.photoLimitReachedCircle}>
                    <Ionicons name="checkmark" size={s(36)} color="#39FF14" />
                  </View>
                )}

                {preRidePhotos.length > 0 && (
                  <View style={styles.photosGrid}>
                    {preRidePhotos.map((photo, index) => (
                      <View key={index} style={styles.photoItem}>
                        <Image
                          source={{ uri: photo }}
                          style={styles.photoPreview}
                          contentFit="cover"
                        />
                        <TouchableOpacity
                          style={styles.removePhotoButton}
                          onPress={() => {
                            if (!isUploadingPreRidePhotos) {
                              setPreRidePhotos(preRidePhotos.filter((_, i) => i !== index));
                            }
                          }}
                          disabled={isUploadingPreRidePhotos}
                        >
                          <View style={styles.removePhotoButtonBackground}>
                            <Ionicons name="close" size={s(16)} color="#FF3B30" />
                          </View>
                        </TouchableOpacity>
                      </View>
                    ))}
                  </View>
                )}

                <HapticTouchableOpacity
                  style={[
                    styles.preRideContinueButton,
                    (preRidePhotos.length === 0 || isUploadingPreRidePhotos) && styles.preRideContinueButtonDisabled,
                  ]}
                  onPress={handleUploadPreRidePhotos}
                  activeOpacity={0.8}
                  disabled={preRidePhotos.length === 0 || isUploadingPreRidePhotos}
                >
                  {isUploadingPreRidePhotos ? (
                    <>
                      <ActivityIndicator size="small" color="#FFFFFF" style={{ marginRight: s(10) }} />
                      <Text style={styles.preRideContinueButtonText}>Uploading...</Text>
                    </>
                  ) : (
                    <>
                      <Text style={styles.preRideContinueButtonText}>Continue to Timer</Text>
                      <Ionicons name="arrow-forward" size={s(20)} color="#FFFFFF" style={{ marginLeft: s(8) }} />
                    </>
                  )}
                </HapticTouchableOpacity>
                  </ScrollView>
                </LinearGradient>
                </Animated.View>
              </GestureDetector>
            </View>
          </Modal>
        )}
      </SafeAreaView>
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
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
    paddingBottom: Theme.spacing.sm,
  },
  backButton: {
    padding: Theme.spacing.xs,
    backgroundColor: 'transparent',
    borderWidth: 0,
  },
  title: {
    fontSize: 28,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.5,
  },
  placeholder: {
    width: 40,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: s(20),
    paddingTop: s(24),
    paddingBottom: s(120),
  },
  ridesContainer: {
    paddingHorizontal: 0,
    paddingTop: s(16),
    paddingBottom: s(24),
    width: '100%',
  },
  loadingContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: Theme.spacing.xl * 2,
  },
  loadingText: {
    fontSize: 16,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    marginTop: Theme.spacing.md,
    textAlign: 'center',
    opacity: 0.9,
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: Theme.spacing.xl * 2,
  },
  emptyText: {
    fontSize: 18,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    marginTop: Theme.spacing.md,
    textAlign: 'center',
  },
  emptySubtext: {
    fontSize: 14,
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    marginTop: Theme.spacing.xs,
    textAlign: 'center',
    opacity: 0.8,
  },
  sectionContainer: {
    marginBottom: 0,
    width: '100%',
  },
  sectionTitle: {
    fontSize: ms(20),
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    marginBottom: s(16),
    paddingHorizontal: s(12),
    marginTop: s(8),
  },
  rideCardPressable: {
    width: '100%',
  },
  rideCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: s(2),
    borderColor: 'rgba(0, 212, 255, 0.7)',
    padding: s(20),
    marginBottom: s(20),
    marginHorizontal: s(12),
    borderRadius: s(20),
    overflow: 'hidden',
    maxWidth: '100%',
    alignSelf: 'stretch',
    ...Theme.shadows.glass,
    shadowColor: '#00D4FF',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.45,
    shadowRadius: s(14),
    elevation: 5,
  },
  rideHeader: {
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
  statusBadgeContainer: {
    alignItems: 'flex-end',
    gap: s(6),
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
    shadowOpacity: 0.4,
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
  rideCardInProgress: {
    borderColor: 'rgba(212, 160, 23, 0.7)',
    shadowColor: '#D4A017',
    shadowOpacity: 0.4,
  },
  rideCardCompleted: {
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
  },
  statusBadgeCompleted: {
    backgroundColor: 'rgba(255, 59, 48, 0.25)',
    borderColor: 'rgba(255, 59, 48, 0.7)',
    shadowColor: '#FF3B30',
  },
  statusTextCompleted: {
    color: '#FFFFFF',
    textShadowColor: 'rgba(255, 59, 48, 0.5)',
  },
  rideDetails: {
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
    width: '100%',
    alignSelf: 'stretch',
  },
  viewCardButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 180, 219, 0.15)',
    borderWidth: s(1),
    borderColor: 'rgba(0, 180, 219, 0.3)',
    paddingVertical: s(12),
    paddingHorizontal: s(16),
    borderRadius: s(14),
    gap: s(6),
    minHeight: hit(44),
    minWidth: 0,
  },
  viewCardButtonText: {
    fontSize: ms(14),
    fontWeight: '600',
    color: '#00B4DB',
    lineHeight: ms(14) * 1.3,
    flexShrink: 1,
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
  startBookingButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 212, 255, 0.15)',
    borderWidth: s(1),
    borderColor: 'rgba(0, 212, 255, 0.3)',
    paddingVertical: s(12),
    paddingHorizontal: s(16),
    borderRadius: s(14),
    gap: s(6),
    minHeight: hit(44),
    minWidth: 0,
  },
  timerInProgressButton: {
    backgroundColor: 'rgba(0, 212, 255, 0.15)',
    borderColor: 'rgba(0, 212, 255, 0.3)',
  },
  startBookingButtonText: {
    fontSize: ms(14),
    fontWeight: '600',
    color: '#00D4FF',
    lineHeight: ms(14) * 1.3,
    flexShrink: 1,
  },
  deleteButton: {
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
  deleteButtonText: {
    fontSize: ms(14),
    fontWeight: '600',
    color: '#FF6B6B',
    lineHeight: ms(14) * 1.3,
    flexShrink: 1,
  },
  specialPackageLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#FFD700',
    fontStyle: 'italic',
    marginLeft: 4,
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
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: s(12),
  },
  sheetTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(10),
    flex: 1,
    minWidth: 0,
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
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    textShadowColor: 'rgba(0, 180, 219, 0.6)',
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: s(3),
  },
  statusBadgeSheetInProgress: {
    backgroundColor: 'rgba(212, 160, 23, 0.25)',
    borderColor: 'rgba(212, 160, 23, 0.7)',
    shadowColor: '#D4A017',
  },
  statusTextSheetInProgress: {
    color: '#FFFFFF',
    textShadowColor: 'rgba(212, 160, 23, 0.5)',
  },
  statusBadgeSheetCompleted: {
    backgroundColor: 'rgba(255, 59, 48, 0.25)',
    borderColor: 'rgba(255, 59, 48, 0.7)',
    shadowColor: '#FF3B30',
  },
  statusTextSheetCompleted: {
    color: '#FFFFFF',
    textShadowColor: 'rgba(255, 59, 48, 0.5)',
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
  pickupLocationCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: s(1),
    borderColor: Theme.colors.glassBorder,
    borderRadius: s(20),
    padding: s(20),
    ...Theme.shadows.glass,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: s(12),
  },
  pickupInfoContent: {
    flex: 1,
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
  },
  mapButtonsContainer: {
    flexDirection: 'row',
    gap: s(10),
    marginTop: s(12),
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
  mapButtonText: {
    fontSize: ms(14),
    fontWeight: '600',
    color: '#FFFFFF',
    letterSpacing: 0.2,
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
  bottomSheetActions: {
    flexDirection: 'row',
    gap: s(16),
    paddingHorizontal: s(20),
    paddingTop: s(20),
    paddingBottom: s(24),
    borderTopWidth: s(1),
    borderTopColor: 'rgba(255, 255, 255, 0.15)',
    width: '100%',
    alignSelf: 'stretch',
    alignItems: 'stretch',
    justifyContent: 'center',
  },
  /** Full-width footer row for in-progress "See Timer" only (sheet), not Start Booking / card. */
  bottomSheetActionsSeeTimer: {
    flexDirection: 'column',
    gap: 0,
    paddingHorizontal: s(24),
    paddingTop: s(14),
    paddingBottom: s(18),
    borderTopWidth: s(1),
    borderTopColor: 'rgba(255, 255, 255, 0.15)',
    width: '100%',
    alignSelf: 'stretch',
    alignItems: 'stretch',
  },
  cancelButtonSheet: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 107, 107, 0.15)',
    borderWidth: s(1),
    borderColor: 'rgba(255, 107, 107, 0.3)',
    borderRadius: s(14),
    paddingVertical: s(16),
    paddingHorizontal: s(20),
    gap: s(8),
    minHeight: hit(52),
    minWidth: 0,
  },
  cancelButtonText: {
    fontSize: ms(16),
    fontWeight: '600',
    color: '#FF6B6B',
    lineHeight: ms(14) * 1.3,
    flexShrink: 1,
  },
  startBookingButtonSheet: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 212, 255, 0.15)',
    borderWidth: s(1),
    borderColor: 'rgba(0, 212, 255, 0.3)',
    borderRadius: s(14),
    paddingVertical: s(16),
    paddingHorizontal: s(20),
    gap: s(8),
    minHeight: hit(52),
    minWidth: 0,
  },
  timerInProgressButtonSheet: {
    backgroundColor: 'rgba(0, 212, 255, 0.15)',
    borderColor: 'rgba(0, 212, 255, 0.3)',
  },
  seeTimerButtonSheetWide: {
    flex: 0,
    alignSelf: 'center',
    width: '86%',
    maxWidth: '100%',
    paddingVertical: s(15),
    paddingHorizontal: s(14),
    minHeight: hit(52),
    borderRadius: s(12),
    gap: s(6),
  },
  seeTimerButtonTextSheet: {
    fontSize: ms(15),
    fontWeight: '600',
    color: '#00D4FF',
    lineHeight: ms(14) * 1.25,
    flexShrink: 1,
  },
  startBookingButtonTextSheet: {
    fontSize: ms(16),
    fontWeight: '600',
    color: '#00D4FF',
    lineHeight: ms(14) * 1.3,
    flexShrink: 1,
  },
  refundButtonSheet: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(57, 255, 20, 0.15)',
    borderWidth: s(1),
    borderColor: 'rgba(57, 255, 20, 0.3)',
    borderRadius: s(14),
    paddingVertical: s(16),
    paddingHorizontal: s(20),
    gap: s(8),
    minHeight: hit(52),
    minWidth: 0,
  },
  refundButtonSheetDisabled: {
    opacity: 0.6,
  },
  refundButtonTextSheet: {
    fontSize: ms(16),
    fontWeight: '600',
    color: '#39FF14',
    lineHeight: ms(14) * 1.3,
    flexShrink: 1,
  },
  refundButtonTextSheetDisabled: {
    color: 'rgba(57,255,20,0.5)',
  },
  reportIssueButtonSheet: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 107, 107, 0.15)',
    borderWidth: s(1),
    borderColor: 'rgba(255, 107, 107, 0.3)',
    borderRadius: s(14),
    paddingVertical: s(16),
    paddingHorizontal: s(20),
    gap: s(8),
    minHeight: hit(52),
    minWidth: 0,
  },
  reportIssueButtonTextSheet: {
    fontSize: ms(16),
    fontWeight: '600',
    color: '#FF6B6B',
    lineHeight: ms(14) * 1.3,
    flexShrink: 1,
  },
  timerSheetContainer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    borderTopLeftRadius: s(32),
    borderTopRightRadius: s(32),
    overflow: 'hidden',
    ...Theme.shadows.glass,
  },
  timerSheet: {
    flex: 1,
    borderTopLeftRadius: s(32),
    borderTopRightRadius: s(32),
  },
  timerTitleContainer: {
    paddingHorizontal: s(32),
    paddingTop: s(24),
    paddingBottom: s(16),
    alignItems: 'center',
  },
  timerTitle: {
    fontSize: ms(24),
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.5,
  },
  timerLoadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: Theme.spacing.xl * 2,
  },
  timerLoadingText: {
    fontSize: 16,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    textAlign: 'center',
    opacity: 0.9,
  },
  timerScrollView: {
    flex: 1,
  },
  timerScrollContent: {
    paddingBottom: s(24),
  },
  timerContent: {
    paddingHorizontal: s(24),
    paddingTop: s(8),
    gap: s(20),
  },
  timerRideInfoCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.lg,
    alignItems: 'center',
    ...Theme.shadows.glass,
  },
  timerRenterName: {
    fontSize: ms(20),
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    marginBottom: s(4),
  },
  timerRideDetails: {
    fontSize: ms(14),
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    opacity: 0.9,
  },
  timerContainer: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.xl,
    alignItems: 'center',
    ...Theme.shadows.glass,
  },
  timerLabel: {
    fontSize: ms(13),
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    marginBottom: s(16),
    opacity: 0.8,
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  timerDisplayContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: s(24),
  },
  timerDisplayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    marginBottom: s(24),
    gap: s(12),
  },
  timerDisplayContainerFlex: {
    marginBottom: 0,
    flexShrink: 1,
  },
  timerSpeedButton: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: s(10),
    paddingHorizontal: s(12),
    borderRadius: s(14),
    borderWidth: 1,
    borderColor: 'rgba(0, 212, 255, 0.45)',
    backgroundColor: 'rgba(0, 212, 255, 0.12)',
    minWidth: s(56),
  },
  timerSpeedButtonActive: {
    backgroundColor: '#00D4FF',
    borderColor: '#00D4FF',
  },
  timerSpeedButtonText: {
    marginTop: s(4),
    fontSize: ms(12),
    fontWeight: '800',
    color: '#00D4FF',
  },
  timerSpeedButtonTextActive: {
    color: '#0B0F14',
  },
  timerValue: {
    fontSize: ms(56),
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    fontFamily: 'System',
    letterSpacing: 1.5,
    lineHeight: ms(56) * 1.1,
    includeFontPadding: false,
    textAlign: 'center',
  },
  timerSeconds: {
    fontSize: ms(40),
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    fontFamily: 'System',
    letterSpacing: 1,
    lineHeight: ms(40) * 1.1,
    includeFontPadding: false,
    textAlign: 'center',
    marginTop: s(4),
  },
  countdownTimer: {
    color: '#00FF88',
  },
  overtimeTimer: {
    color: '#FFD700',
  },
  chargesContainer: {
    alignItems: 'center',
    marginTop: s(20),
    paddingTop: s(20),
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.15)',
    width: '100%',
  },
  chargesLabel: {
    fontSize: ms(12),
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    marginBottom: s(8),
    opacity: 0.8,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  chargesAmount: {
    fontSize: ms(28),
    fontWeight: '800',
    color: '#FFD700',
    marginBottom: s(6),
  },
  chargesNote: {
    fontSize: ms(11),
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    opacity: 0.7,
  },
  timerStartButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: s(6),
    backgroundColor: 'rgba(0, 212, 255, 0.15)',
    borderWidth: s(1),
    borderColor: 'rgba(0, 212, 255, 0.3)',
    borderRadius: s(14),
    paddingVertical: s(12),
    paddingHorizontal: s(16),
    marginTop: s(20),
    minHeight: hit(44),
  },
  timerStartButtonText: {
    fontSize: ms(14),
    fontWeight: '600',
    color: '#00D4FF',
    lineHeight: ms(14) * 1.3,
  },
  timerEndButton: {
    backgroundColor: 'rgba(0, 212, 255, 0.15)',
    borderColor: 'rgba(0, 212, 255, 0.3)',
  },
  pauseButton: {
    backgroundColor: 'rgba(0, 212, 255, 0.15)',
    borderColor: 'rgba(0, 212, 255, 0.3)',
    marginTop: s(12),
  },
  pausedIndicator: {
    backgroundColor: 'rgba(255, 215, 0, 0.2)',
    borderWidth: 1,
    borderColor: 'rgba(255, 215, 0, 0.4)',
    borderRadius: s(12),
    paddingVertical: s(8),
    paddingHorizontal: s(16),
    marginTop: s(12),
    alignItems: 'center',
  },
  pausedText: {
    fontSize: ms(13),
    fontWeight: '600',
    color: '#FFD700',
    letterSpacing: 0.5,
  },
  lockScreenButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: s(8),
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.md,
    borderWidth: 1.5,
    borderColor: Theme.colors.neonBlue,
    paddingVertical: s(12),
    paddingHorizontal: s(20),
    marginBottom: s(16),
  },
  lockScreenButtonActive: {
    backgroundColor: '#00B4DB',
    borderColor: Theme.colors.neonBlue,
  },
  lockScreenButtonText: {
    fontSize: ms(14),
    fontWeight: '600',
    color: '#00B4DB',
  },
  lockScreenButtonTextActive: {
    color: '#FFFFFF',
  },
  timerInfoCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.lg,
    gap: s(12),
    ...Theme.shadows.glass,
  },
  timerInfoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(10),
    paddingVertical: s(4),
  },
  timerInfoText: {
    fontSize: ms(14),
    fontWeight: '500',
    color: Theme.colors.textPrimary,
    flex: 1,
  },
  overtimeText: {
    color: '#FFD700',
    fontWeight: '700',
  },
  specialPackageText: {
    color: '#FFD700',
    fontWeight: '600',
  },
  reportProblemModalContainer: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
  },
  reportProblemSheet: {
    flex: 1,
  },
  reportProblemSafeArea: {
    flex: 1,
  },
  reportProblemHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: s(20),
    paddingTop: s(16),
    paddingBottom: s(12),
  },
  reportProblemCloseButton: {
    width: s(40),
    height: s(40),
    alignItems: 'center',
    justifyContent: 'center',
  },
  reportProblemTitle: {
    fontSize: ms(20),
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: -0.5,
  },
  reportProblemScrollView: {
    flex: 1,
  },
  reportProblemScrollContent: {
    paddingHorizontal: s(20),
    paddingBottom: s(20),
  },
  reportProblemLabel: {
    fontSize: ms(16),
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: s(12),
    marginTop: s(20),
  },
  reportProblemTextInput: {
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: s(2),
    borderColor: 'rgba(255, 255, 255, 0.2)',
    borderRadius: s(16),
    padding: s(16),
    color: '#FFFFFF',
    fontSize: ms(15),
    minHeight: s(120),
    ...Theme.shadows.glass,
  },
  photoUploadButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 212, 255, 0.15)',
    borderWidth: s(2),
    borderColor: 'rgba(0, 212, 255, 0.3)',
    borderRadius: s(16),
    paddingVertical: s(20),
    paddingHorizontal: s(20),
    gap: s(10),
    minHeight: hit(60),
    ...Theme.shadows.glass,
  },
  photoUploadButtonText: {
    fontSize: ms(16),
    fontWeight: '600',
    color: '#00D4FF',
  },
  preRideUploadContainer: {
    alignItems: 'center',
    marginBottom: s(24),
  },
  preRideUploadButton: {
    width: s(90),
    height: s(90),
    borderRadius: s(45),
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 212, 255, 0.2)',
    borderWidth: s(3),
    borderColor: 'rgba(0, 212, 255, 0.6)',
    ...Theme.shadows.glass,
    shadowColor: '#00D4FF',
    shadowOpacity: 0.3,
    shadowRadius: s(10),
  },
  preRideUploadButtonWithPhotos: {
    backgroundColor: 'rgba(0, 212, 255, 0.15)',
    borderColor: 'rgba(0, 212, 255, 0.5)',
  },
  addMoreContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: s(2),
  },
  addMoreText: {
    fontSize: ms(11),
    fontWeight: '700',
    color: '#00D4FF',
    marginTop: s(-2),
  },
  preRideUploadButtonText: {
    fontSize: ms(17),
    fontWeight: '600',
    color: '#00D4FF',
    letterSpacing: 0.2,
  },
  preRideTapHint: {
    fontSize: ms(14),
    fontWeight: '400',
    color: 'rgba(255, 255, 255, 0.5)',
    textAlign: 'center',
    marginTop: s(8),
    letterSpacing: 0.2,
  },
  preRideContinueButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 212, 255, 0.3)',
    borderWidth: s(2),
    borderColor: 'rgba(0, 212, 255, 0.8)',
    borderRadius: s(16),
    paddingVertical: s(18),
    paddingHorizontal: s(28),
    marginTop: s(12),
    ...Theme.shadows.glass,
    shadowColor: '#00D4FF',
    shadowOpacity: 0.3,
    shadowRadius: s(10),
  },
  preRideContinueButtonDisabled: {
    opacity: 0.5,
    shadowOpacity: 0.1,
  },
  preRideContinueButtonText: {
    fontSize: ms(18),
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: 0.4,
  },
  photoPreviewContainer: {
    position: 'relative',
    width: '100%',
    height: s(200),
    borderRadius: s(16),
    overflow: 'hidden',
  },
  photoPreview: {
    width: '100%',
    height: '100%',
  },
  removePhotoButton: {
    position: 'absolute',
    top: s(4),
    right: s(4),
    zIndex: 10,
  },
  reportProblemActions: {
    paddingHorizontal: s(20),
    paddingTop: s(16),
    paddingBottom: s(20),
    borderTopWidth: s(1),
    borderTopColor: 'rgba(255, 255, 255, 0.15)',
  },
  submitReportButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 107, 107, 0.25)',
    borderWidth: s(2),
    borderColor: 'rgba(255, 107, 107, 0.7)',
    borderRadius: s(16),
    paddingVertical: s(16),
    paddingHorizontal: s(24),
    gap: s(8),
    minHeight: hit(50),
    ...Theme.shadows.glass,
  },
  submitReportButtonDisabled: {
    opacity: 0.5,
  },
  submitReportButtonText: {
    fontSize: ms(16),
    fontWeight: '700',
    color: '#FFFFFF',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  reportProblemSubtitle: {
    fontSize: ms(18),
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: s(20),
    textAlign: 'center',
  },
  preRideHeader: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: s(24),
    paddingTop: s(24),
    paddingBottom: s(20),
  },
  preRideTitle: {
    fontSize: ms(28),
    fontWeight: '800',
    color: '#FFFFFF',
    textAlign: 'center',
    letterSpacing: -0.5,
  },
  preRideCloseButton: {
    width: s(40),
    height: s(40),
    alignItems: 'center',
    justifyContent: 'center',
  },
  preRideDescription: {
    fontSize: ms(17),
    fontWeight: '500',
    color: 'rgba(255, 255, 255, 0.9)',
    textAlign: 'center',
    marginBottom: s(28),
    lineHeight: ms(17) * 1.6,
    paddingHorizontal: s(16),
  },
  issueTypeOption: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: s(2),
    borderColor: 'rgba(255, 255, 255, 0.2)',
    borderRadius: s(16),
    padding: s(16),
    marginBottom: s(12),
    gap: s(12),
    ...Theme.shadows.glass,
  },
  issueTypeOptionSelected: {
    borderColor: 'rgba(0, 212, 255, 0.7)',
    backgroundColor: 'rgba(0, 212, 255, 0.15)',
  },
  issueTypeCheckbox: {
    width: s(24),
    height: s(24),
    borderRadius: s(6),
    borderWidth: s(2),
    borderColor: 'rgba(255, 255, 255, 0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
  },
  issueTypeText: {
    fontSize: ms(16),
    fontWeight: '600',
    color: '#FFFFFF',
    flex: 1,
  },
  issueTypeTextSelected: {
    color: '#00D4FF',
  },
  nextButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 212, 255, 0.25)',
    borderWidth: s(2),
    borderColor: 'rgba(0, 212, 255, 0.7)',
    borderRadius: s(16),
    paddingVertical: s(16),
    paddingHorizontal: s(24),
    gap: s(8),
    minHeight: hit(50),
    ...Theme.shadows.glass,
  },
  nextButtonDisabled: {
    opacity: 0.5,
  },
  nextButtonText: {
    fontSize: ms(16),
    fontWeight: '700',
    color: '#FFFFFF',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  damageReportNotice: {
    backgroundColor: 'rgba(255, 215, 0, 0.15)',
    borderWidth: s(2),
    borderColor: 'rgba(255, 215, 0, 0.5)',
    borderRadius: s(16),
    padding: s(20),
    marginBottom: s(24),
    alignItems: 'center',
    gap: s(12),
    ...Theme.shadows.glass,
  },
  damageReportNoticeTitle: {
    fontSize: ms(18),
    fontWeight: '800',
    color: '#FFD700',
    textAlign: 'center',
  },
  damageReportNoticeText: {
    fontSize: ms(14),
    fontWeight: '500',
    color: '#FFFFFF',
    textAlign: 'center',
    lineHeight: ms(14) * 1.5,
  },
  photosGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: s(12),
    marginTop: s(12),
    marginBottom: s(20),
  },
  photoItem: {
    position: 'relative',
    width: s(100),
    height: s(100),
    borderRadius: s(14),
    overflow: 'hidden',
    borderWidth: s(2),
    borderColor: 'rgba(0, 212, 255, 0.4)',
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    ...Theme.shadows.glass,
  },
  removePhotoButtonBackground: {
    width: s(24),
    height: s(24),
    borderRadius: s(12),
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    alignItems: 'center',
    justifyContent: 'center',
    ...Theme.shadows.glass,
  },
  photoPreviewContainerGrid: {
    position: 'relative',
    width: s(100),
    height: s(100),
    borderRadius: s(12),
    overflow: 'hidden',
    borderWidth: s(2),
    borderColor: 'rgba(255, 255, 255, 0.3)',
  },
  photoPreviewGrid: {
    width: '100%',
    height: '100%',
  },
  removePhotoButtonGrid: {
    position: 'absolute',
    top: s(4),
    right: s(4),
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    borderRadius: s(12),
    width: s(24),
    height: s(24),
    alignItems: 'center',
    justifyContent: 'center',
    ...Theme.shadows.glass,
  },
  reportBackButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: s(2),
    borderColor: 'rgba(255, 255, 255, 0.2)',
    borderRadius: s(16),
    paddingVertical: s(16),
    paddingHorizontal: s(20),
    gap: s(8),
    minHeight: hit(50),
    flex: 1,
    ...Theme.shadows.glass,
  },
  backButtonText: {
    fontSize: ms(16),
    fontWeight: '600',
    color: '#FFFFFF',
  },
  confirmationContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: s(32),
  },
  confirmationContent: {
    alignItems: 'center',
    gap: s(24),
  },
  confirmationTitle: {
    fontSize: ms(24),
    fontWeight: '800',
    color: '#FFFFFF',
    textAlign: 'center',
  },
  confirmationText: {
    fontSize: ms(16),
    fontWeight: '500',
    color: 'rgba(255, 255, 255, 0.8)',
    textAlign: 'center',
    lineHeight: ms(16) * 1.5,
  },
  confirmationButton: {
    backgroundColor: 'rgba(0, 212, 255, 0.25)',
    borderWidth: s(2),
    borderColor: 'rgba(0, 212, 255, 0.7)',
    borderRadius: s(16),
    paddingVertical: s(16),
    paddingHorizontal: s(32),
    minWidth: s(120),
    alignItems: 'center',
    ...Theme.shadows.glass,
  },
  confirmationButtonText: {
    fontSize: ms(16),
    fontWeight: '700',
    color: '#FFFFFF',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  photoLimitReached: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(57, 255, 20, 0.2)',
    borderWidth: s(2),
    borderColor: 'rgba(57, 255, 20, 0.5)',
    borderRadius: s(16),
    padding: s(18),
    gap: s(10),
    marginTop: s(16),
    marginBottom: s(8),
    ...Theme.shadows.glass,
  },
  photoLimitReachedText: {
    fontSize: ms(15),
    fontWeight: '600',
    color: '#39FF14',
    letterSpacing: 0.2,
  },
  photoLimitReachedCircle: {
    width: s(90),
    height: s(90),
    borderRadius: s(45),
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(57, 255, 20, 0.25)',
    borderWidth: s(3),
    borderColor: 'rgba(57, 255, 20, 0.7)',
    marginTop: s(16),
    marginBottom: s(8),
    alignSelf: 'center',
    ...Theme.shadows.glass,
    shadowColor: '#39FF14',
    shadowOpacity: 0.4,
    shadowRadius: s(12),
  },
  confirmationButtons: {
    flexDirection: 'row',
    gap: s(12),
    marginTop: s(8),
    width: '100%',
  },
  confirmationButtonSecondary: {
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: s(2),
    borderColor: 'rgba(255, 255, 255, 0.2)',
    borderRadius: s(16),
    paddingVertical: s(16),
    paddingHorizontal: s(24),
    flex: 1,
    alignItems: 'center',
    ...Theme.shadows.glass,
  },
  confirmationButtonSecondaryText: {
    fontSize: ms(16),
    fontWeight: '600',
    color: '#FFFFFF',
  },
});

