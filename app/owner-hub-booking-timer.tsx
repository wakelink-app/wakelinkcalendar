import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Platform,
  Modal,
} from 'react-native';
import { alert } from '../utils/alert';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useLocalSearchParams } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { Theme } from '../constants/Theme';
import {
  BOOKING_OVERTIME_FRACTION_PER_15_MIN,
  BOOKING_OVERTIME_FALLBACK_HOURLY_USD,
  getDevBookingTimerElapsedMult,
} from '../constants/bookingTimer';
import {
  bookingTimerShouldFireFiveMinuteWarning,
  bookingTimerShouldFireTwoMinuteWarning,
  computeBookingOvertimeChargeDollars,
  computeLegacyOwnerCountdownTick,
  msToNextWholeSecond,
  splitBookingCountdownHms,
  splitBookingOvertimeHms,
} from '../utils/bookingTimerCore';
import { WaveAnimation } from '../components/WaveAnimation';
import { AnimatedLoadingSpinner } from '../components/AnimatedLoadingSpinner';
import { rentalRequestService } from '../services/rentalRequestService';
import { getBookingRequest, BookingRequest } from '../services/bookingService';
import { RentalRequest, RentalRequestStatus } from '../types/rentalRequest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { liveActivityService } from '../services/liveActivityService';
import { supabase } from '../utils/supabase';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

export default function BookingTimerScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const requestId = params.requestId as string;
  const [ride, setRide] = useState<RentalRequest | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [timeRemaining, setTimeRemaining] = useState<number>(0);
  const [overtimeSeconds, setOvertimeSeconds] = useState<number>(0);
  const overtimeSecondsRef = useRef(0);
  const [overtimeCharges, setOvertimeCharges] = useState<number>(0);
  const [isOvertime, setIsOvertime] = useState(false);
  const [specialPrice, setSpecialPrice] = useState<number | null>(null);
  const [specialLabel, setSpecialLabel] = useState<string | null>(null);
  const [isLiveActivityActive, setIsLiveActivityActive] = useState<boolean>(false);
  const [isLiveActivitySupported, setIsLiveActivitySupported] = useState<boolean>(false);
  const intervalRef = useRef<NodeJS.Timeout | null>(null);
  const lastChargeIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const fiveMinNotificationSentRef = useRef<boolean>(false);
  const twoMinNotificationSentRef = useRef<boolean>(false);
  const timerEndNotificationSentRef = useRef<boolean>(false);
  const loadingRef = useRef(false);
  const mountedRef = useRef(true);
  const isEndingBookingRef = useRef(false);
  const [isEndingBooking, setIsEndingBooking] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    checkLiveActivitySupport();
    loadRide();
    return () => {
      mountedRef.current = false;
      if (intervalRef.current) clearTimeout(intervalRef.current);
      if (lastChargeIntervalRef.current) clearInterval(lastChargeIntervalRef.current);
    };
  }, [requestId]);

  const checkLiveActivitySupport = async () => {
    if (Platform.OS === 'ios') {
      const supported = await liveActivityService.isSupported();
      setIsLiveActivitySupported(supported);
    }
  };

  useEffect(() => {
    if (ride && ride.bookingStartedAt) {
      loadNotificationFlags();
      startTimer();
    }
    return () => {
      if (intervalRef.current) clearTimeout(intervalRef.current);
      if (lastChargeIntervalRef.current) clearInterval(lastChargeIntervalRef.current);
    };
  }, [ride]);

  // Convert BookingRequest to RentalRequest format
  const convertBookingRequestToRentalRequest = (br: BookingRequest, metadata?: any, specialPriceValue?: number | null): RentalRequest => {
    // Map status from BookingRequest to RentalRequest format
    let status: RentalRequestStatus = 'renter_confirmed';
    if (br.status === 'COMPLETED') {
      status = 'completed';
    } else if (br.status === 'DOC_SIGNED') {
      status = 'details_sent';
    } else if (br.status === 'DETAILS_SENT') {
      status = 'details_sent';
    } else if (br.status === 'RENTER_ACCEPTED') {
      status = 'renter_confirmed';
    }
    
    // Check metadata for in_progress status
    if (metadata?.bookingStartedAt) {
      status = 'in_progress';
    }
    
    // Calculate base price: always use price_per_hour * hours
    const basePrice = br.listing_price_per_hour 
      ? br.listing_price_per_hour * br.hours 
      : br.hours * 120;
    
    // Use special price if available and > 0, otherwise use base price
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
      price, // Use special price if available, otherwise base price
      signedAgreementUrl: br.signed_document_url || null,
      status,
      createdAt: br.created_at,
      updatedAt: br.updated_at,
      bookingStartedAt: metadata?.bookingStartedAt || null,
      overtimeCharges: metadata?.overtimeCharges || 0,
    };
  };

  const loadNotificationFlags = async () => {
    try {
      const notificationFlagsKey = `booking_notification_flags_${requestId}`;
      const flagsData = await AsyncStorage.getItem(notificationFlagsKey);
      if (flagsData) {
        const flags = JSON.parse(flagsData);
        fiveMinNotificationSentRef.current = flags.fiveMinSent || false;
        twoMinNotificationSentRef.current = flags.twoMinSent || false;
        timerEndNotificationSentRef.current = flags.timerEndSent || false;
      }
    } catch (error) {
      console.error('Error loading notification flags:', error);
    }
  };

  const saveNotificationFlag = async (flagName: 'fiveMinSent' | 'twoMinSent' | 'timerEndSent') => {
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

  const testAllNotifications = async () => {
    if (!ride) return;
    const renterName = ride.renterName || 'Guest';
    const jetSkiName = ride.jetSkiModel || 'jet ski';
    
    // Trigger all three notifications with a small delay between each
    await sendOwnerNotification(
      '5 Minutes Remaining',
      `Booking for ${renterName} on ${jetSkiName} will end in 5 minutes`
    );
    
    setTimeout(async () => {
      await sendOwnerNotification(
        '2 Minutes Remaining',
        `Booking for ${renterName} on ${jetSkiName} will end in 2 minutes`
      );
    }, 2000);
    
    setTimeout(async () => {
      await sendOwnerNotification(
        'Booking Time Ended',
        `Booking time for ${renterName} on ${jetSkiName} has ended. Overtime charges now apply.`
      );
    }, 4000);
  };

  const sendOwnerNotification = async (title: string, body: string) => {
    try {
      // Request permissions if needed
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
        trigger: null, // Show immediately
      });
    } catch (error) {
      console.error('Error sending notification:', error);
    }
  };

  const loadRide = useCallback(async () => {
    if (loadingRef.current || !requestId || !mountedRef.current) return;
    loadingRef.current = true;

    try {
      if (!mountedRef.current) return;

      // Try to load from cache first for instant display
      const cacheKey = `booking_timer_cache_${requestId}`;
      try {
        const cachedData = await AsyncStorage.getItem(cacheKey);
        if (cachedData && mountedRef.current) {
          const cached = JSON.parse(cachedData);
          setRide(cached.ride);
          setSpecialPrice(cached.specialPrice);
          setSpecialLabel(cached.specialLabel);
          setOvertimeCharges(cached.overtimeCharges || 0);
          setIsLiveActivityActive(cached.isLiveActivityActive || false);
          setIsLoading(false);
        }
      } catch (cacheError) {
        // Ignore cache errors, continue to fetch fresh data
      }

      if (!mountedRef.current) return;

      // Load from Supabase and metadata in parallel
      const metadataKey = `booking_metadata_${requestId}`;
      const [bookingRequest, metadataData, liveActivityData] = await Promise.all([
        getBookingRequest(requestId),
        AsyncStorage.getItem(metadataKey).catch(() => null),
        AsyncStorage.getItem(`live_activity_active_${requestId}`).catch(() => null),
      ]);

      if (!mountedRef.current) return;

      if (bookingRequest) {
        let metadata: any = {};
        try {
          if (metadataData) {
            metadata = JSON.parse(metadataData);
          }
        } catch (metadataError) {
          if (__DEV__) {
            console.error('Error parsing booking metadata:', metadataError);
          }
        }
        
        // Calculate base price first
        const basePrice = bookingRequest.listing_price_per_hour 
          ? bookingRequest.listing_price_per_hour * bookingRequest.hours 
          : bookingRequest.hours * 120;
        
        // Check if there's a special package price
        const totalPriceValue = bookingRequest.total_price ? parseFloat(bookingRequest.total_price.toString()) : null;
        const isSpecialPackage = totalPriceValue !== null && totalPriceValue > 0 && 
          (Math.abs(totalPriceValue - basePrice) > 0.01 || bookingRequest.pricing_type === 'special');
        
        // Determine special price value
        const specialPriceValue = isSpecialPackage && totalPriceValue !== null && totalPriceValue > 0
          ? totalPriceValue
          : null;
        
        // Set special price state for UI display
        const finalSpecialPrice = specialPriceValue !== null && specialPriceValue > 0 ? specialPriceValue : null;
        const finalSpecialLabel = finalSpecialPrice ? (bookingRequest.special_label || `${bookingRequest.hours} hrs for $${finalSpecialPrice}`) : null;
        
        // Convert with special price (will use special price if available, otherwise base price)
        const rentalRequest = convertBookingRequestToRentalRequest(bookingRequest, metadata, specialPriceValue);
        
        if (mountedRef.current) {
          setRide(rentalRequest);
          setSpecialPrice(finalSpecialPrice);
          setSpecialLabel(finalSpecialLabel);
          if (rentalRequest.overtimeCharges) {
            setOvertimeCharges(rentalRequest.overtimeCharges);
          }
          setIsLiveActivityActive(liveActivityData === 'true');
          setIsLoading(false);

          // Cache the data for future loads
          AsyncStorage.setItem(cacheKey, JSON.stringify({
            ride: rentalRequest,
            specialPrice: finalSpecialPrice,
            specialLabel: finalSpecialLabel,
            overtimeCharges: rentalRequest.overtimeCharges || 0,
            isLiveActivityActive: liveActivityData === 'true',
            timestamp: Date.now(),
          })).catch(() => {
            // Ignore cache save errors
          });
        }
      } else {
        // Not in booking_requests - try bookings table (instant book)
        const { data: instantBooking, error: instantError } = await supabase
          .from('bookings')
          .select('id, listing_id, owner_id, renter_id, start_time, end_time, status, total_price, renter_name, pickup_address, created_at, updated_at')
          .eq('id', requestId)
          .single();

        if (instantBooking && !instantError) {
          // Convert instant booking to RentalRequest format
          let hours = 1;
          if (instantBooking.start_time && instantBooking.end_time) {
            const start = new Date(instantBooking.start_time);
            const end = new Date(instantBooking.end_time);
            hours = Math.max(1, Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60) * 10) / 10);
          }
          const price = instantBooking.total_price != null ? parseFloat(instantBooking.total_price.toString()) : hours * 120;
          let status: RentalRequestStatus = 'details_sent';
          if (instantBooking.status === 'in_progress') status = 'in_progress';
          else if (instantBooking.status === 'completed') status = 'completed';
          else if (instantBooking.status === 'cancelled') status = 'cancelled';

          let bookingStartedAt: string | null = null;
          try {
            const meta = metadataData ? JSON.parse(metadataData) : {};
            bookingStartedAt = meta.bookingStartedAt || null;
          } catch { /* ignore */ }

          const rentalRequest: RentalRequest = {
            id: instantBooking.id,
            renterId: instantBooking.renter_id,
            renterName: instantBooking.renter_name || undefined,
            ownerId: instantBooking.owner_id || null,
            hours,
            listingId: instantBooking.listing_id || null,
            jetSkiModel: null,
            startTime: instantBooking.start_time,
            endTime: instantBooking.end_time,
            address: instantBooking.pickup_address || null,
            notes: null,
            price,
            status: bookingStartedAt ? 'in_progress' : status,
            bookingStartedAt,
            createdAt: instantBooking.created_at || new Date().toISOString(),
            updatedAt: instantBooking.updated_at || new Date().toISOString(),
          };

          if (mountedRef.current) {
            setRide(rentalRequest);
            setSpecialPrice(null);
            setSpecialLabel(null);
            setIsLiveActivityActive(liveActivityData === 'true');
            setIsLoading(false);
            AsyncStorage.setItem(cacheKey, JSON.stringify({
              ride: rentalRequest,
              specialPrice: null,
              specialLabel: null,
              overtimeCharges: 0,
              isLiveActivityActive: liveActivityData === 'true',
              timestamp: Date.now(),
            })).catch(() => {});
          }
        } else {
          if (__DEV__) {
            console.warn('Booking not found in booking_requests or bookings, trying fallback...');
          }
          let request = await rentalRequestService.getRequest(requestId);
          if (!request && requestId.startsWith('dummy_')) {
            const allRequests = await rentalRequestService.getOwnerRequests('owner_1');
            request = allRequests.find(r => r.id === requestId) || null;
          }
          if (mountedRef.current) {
            setRide(request);
            if (request?.overtimeCharges) {
              setOvertimeCharges(request.overtimeCharges);
            }
            setIsLoading(false);
          }
        }
      }
    } catch (error) {
      if (__DEV__) {
        console.error('Error loading ride:', error);
      }
      if (mountedRef.current) {
        setRide(null);
        setIsLoading(false);
      }
    } finally {
      loadingRef.current = false;
    }
  }, [requestId]);

  const startTimer = () => {
    if (!ride || !ride.bookingStartedAt) return;

    const updateTimer = () => {
      const startedAt = new Date(ride.bookingStartedAt!).getTime();
      const m = getDevBookingTimerElapsedMult();
      const now =
        m > 1 ? startedAt + (Date.now() - startedAt) * m : Date.now();
      const bookingDurationMs = ride.hours * 60 * 60 * 1000;
      const tick = computeLegacyOwnerCountdownTick(startedAt, bookingDurationMs, now);

      if (tick.phase === 'countdown') {
        const { remainingMs: remaining } = tick;
        setTimeRemaining(remaining);
        setIsOvertime(false);
        setOvertimeSeconds(0);
        overtimeSecondsRef.current = 0;

        if (bookingTimerShouldFireFiveMinuteWarning(remaining) && !fiveMinNotificationSentRef.current) {
          const renterName = ride.renterName || 'Guest';
          const jetSkiName = ride.jetSkiModel || 'jet ski';
          sendOwnerNotification(
            '5 Minutes Remaining',
            `Booking for ${renterName} on ${jetSkiName} will end in 5 minutes`
          );
          saveNotificationFlag('fiveMinSent');
        }

        if (bookingTimerShouldFireTwoMinuteWarning(remaining) && !twoMinNotificationSentRef.current) {
          const renterName = ride.renterName || 'Guest';
          const jetSkiName = ride.jetSkiModel || 'jet ski';
          sendOwnerNotification(
            '2 Minutes Remaining',
            `Booking for ${renterName} on ${jetSkiName} will end in 2 minutes`
          );
          twoMinNotificationSentRef.current = true;
          saveNotificationFlag('twoMinSent');
        }
      } else {
        const { overtimeSeconds } = tick;
        setIsOvertime(true);
        setTimeRemaining(0);
        setOvertimeSeconds(overtimeSeconds);
        overtimeSecondsRef.current = overtimeSeconds;

        if (!timerEndNotificationSentRef.current && overtimeSeconds < 60) {
          const renterName = ride.renterName || 'Guest';
          const jetSkiName = ride.jetSkiModel || 'jet ski';
          sendOwnerNotification(
            'Booking Time Ended',
            `Booking time for ${renterName} on ${jetSkiName} has ended. Overtime charges now apply.`
          );
          saveNotificationFlag('timerEndSent');
        }

        const newCharges = computeBookingOvertimeChargeDollars({
          overtimeSeconds,
          bookingPrice: ride.price,
          bookingHours: ride.hours,
        });

        setOvertimeCharges(prevCharges => {
          if (newCharges !== prevCharges) {
            updateOvertimeCharges(newCharges);
            return newCharges;
          }
          return prevCharges;
        });
      }
    };

    updateTimer();
    if (intervalRef.current) clearTimeout(intervalRef.current);
    const tickMs = () => {
      const m = getDevBookingTimerElapsedMult();
      return m > 1 ? Math.max(50, Math.round(1000 / m)) : msToNextWholeSecond();
    };
    const loop = () => {
      if (!mountedRef.current) return;
      updateTimer();
      intervalRef.current = setTimeout(loop, tickMs());
    };
    intervalRef.current = setTimeout(loop, tickMs());
  };

  const updateOvertimeCharges = async (charges: number) => {
    try {
      // Store overtime charges in AsyncStorage as metadata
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

      // Update local state
      if (ride) {
        setRide({ ...ride, overtimeCharges: charges });
      }
      setOvertimeCharges(charges);
    } catch (error) {
      console.error('Error updating overtime charges:', error);
    }
  };

  const handleStartBooking = async () => {
    if (!ride) return;

    try {
      // Store bookingStartedAt in AsyncStorage as metadata
      const metadataKey = `booking_metadata_${requestId}`;
      const bookingStartedAt = new Date().toISOString();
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
          .eq('id', requestId)
          .single();
        
        if (instantBooking && !bookingCheckError) {
          // Update bookings table - set status to 'in_progress'
          const { error: updateError } = await supabase
            .from('bookings')
            .update({ 
              status: 'in_progress',
              updated_at: new Date().toISOString(),
            })
            .eq('id', requestId);
          
          if (updateError) {
            if (__DEV__) {
              console.error('[Booking Timer] Error updating bookings.status:', updateError);
            }
            throw updateError;
          }
          
          if (__DEV__) {
            console.log('[Booking Timer] ✅ Updated bookings.status to in_progress:', {
              bookingId: requestId,
              oldStatus: instantBooking.status,
              newStatus: 'in_progress'
            });
          }
        } else {
          // Not in bookings table - try booking_requests (legacy)
          const { data: bookingRequest, error: requestCheckError } = await supabase
            .from('booking_requests')
            .select('id, status')
            .eq('id', requestId)
            .single();
          
          if (bookingRequest && !requestCheckError) {
            // Update booking_requests - set booking_started_at (status handled by updateBookingState if needed)
            const { error: updateError } = await supabase
              .from('booking_requests')
              .update({ 
                booking_started_at: bookingStartedAt,
              })
              .eq('id', requestId);
            
            if (updateError && __DEV__) {
              console.log('[Booking Timer] Could not update booking_requests:', updateError);
            } else if (__DEV__) {
              console.log('[Booking Timer] ✅ Updated booking_requests.booking_started_at:', {
                bookingId: requestId,
                bookingStartedAt
              });
            }
          } else {
            if (__DEV__) {
              console.warn('[Booking Timer] Booking not found in bookings or booking_requests:', {
                bookingId: requestId,
                bookingCheckError,
                requestCheckError
              });
            }
          }
        }
      } catch (error) {
        if (__DEV__) {
          console.error('[Booking Timer] Error updating booking status:', error);
        }
        // Don't fail the entire operation if DB update fails - UI already updated
      }
      
      // Reset notification flags when starting a new booking
      fiveMinNotificationSentRef.current = false;
      twoMinNotificationSentRef.current = false;
      timerEndNotificationSentRef.current = false;
      const notificationFlagsKey = `booking_notification_flags_${requestId}`;
      await AsyncStorage.removeItem(notificationFlagsKey);
      
      // Update local state to trigger timer
      setRide({ ...ride, bookingStartedAt, status: 'in_progress' });
      
      // Start Live Activity for this booking
      const liveActivityKey = `live_activity_active_${requestId}`;
      if (ride.startTime && ride.endTime) {
        const startTime = new Date(ride.startTime).getTime();
        const endTime = new Date(ride.endTime).getTime();
        await liveActivityService.startLiveActivity({
          bookingId: requestId,
          startTime,
          endTime,
          jetSkiName: ride.jetSkiModel || undefined,
        });
        setIsLiveActivityActive(true);
        // Store flag in AsyncStorage
        await AsyncStorage.setItem(liveActivityKey, 'true');
      } else {
        // Calculate times from bookingStartedAt and hours
        const startTimeMs = new Date(bookingStartedAt).getTime();
        const endTimeMs = startTimeMs + (ride.hours * 60 * 60 * 1000);
        await liveActivityService.startLiveActivity({
          bookingId: requestId,
          startTime: startTimeMs,
          endTime: endTimeMs,
          jetSkiName: ride.jetSkiModel || undefined,
        });
        setIsLiveActivityActive(true);
        // Store flag in AsyncStorage
        const liveActivityKey = `live_activity_active_${requestId}`;
        await AsyncStorage.setItem(liveActivityKey, 'true');
      }
      
      alert('Booking Started', 'Timer has started. The renter will be charged for overtime.');
    } catch (error) {
      console.error('Error starting booking:', error);
      alert('Error', 'Failed to start booking.');
    }
  };

  const handleEndBooking = async () => {
    if (!ride) return;
    if (isEndingBookingRef.current) return;

    const overtimeSecondsSnap = overtimeSecondsRef.current;
    const otFromRef = computeBookingOvertimeChargeDollars({
      overtimeSeconds: overtimeSecondsSnap,
      bookingPrice: ride.price,
      bookingHours: ride.hours || 1,
    });
    const otFromState = computeBookingOvertimeChargeDollars({
      overtimeSeconds,
      bookingPrice: ride.price,
      bookingHours: ride.hours || 1,
    });
    const otDollarsComputed = Math.max(
      otFromRef,
      otFromState,
      overtimeCharges,
      Number(ride.overtimeCharges) || 0
    );

    const runCompleteEndBooking = async (waiveOvertime: boolean) => {
      if (isEndingBookingRef.current) return;
      isEndingBookingRef.current = true;
      setIsEndingBooking(true);

      if (intervalRef.current) {
        clearTimeout(intervalRef.current);
        intervalRef.current = null;
      }
      if (lastChargeIntervalRef.current) {
        clearInterval(lastChargeIntervalRef.current);
        lastChargeIntervalRef.current = null;
      }

      try {
        const {
          classifyOwnerEndBookingInstantFirst,
          ownerEndBookingFinalPriceDollars,
          runInstantBookingEndPayment,
          runLegacyBookingEndCompletion,
        } = await import('../services/endBookingCore');

        const appliedOvertime = waiveOvertime ? 0 : otDollarsComputed;
        const finalPrice = ownerEndBookingFinalPriceDollars({
          price: ride.price,
          hours: ride.hours,
          overtimeDollars: appliedOvertime,
        });

        let completedKind: 'instant' | 'legacy' | 'none' = 'none';
        const kind = await classifyOwnerEndBookingInstantFirst(requestId);
        if (kind === 'instant') {
          completedKind = 'instant';
          const pay = await runInstantBookingEndPayment(
            requestId,
            Number(ride.price) || (Number(ride.hours) || 0) * 120,
            waiveOvertime ? 0 : otDollarsComputed,
            { clearBookingsTimerFields: false, waiveOvertime }
          );
          if (!pay.ok) {
            console.error('[Booking Timer] Payment capture failed:', pay.error);
            alert('Payment Failed', pay.error || 'Could not charge the renter. Please try again.');
            return;
          }
          if (__DEV__) {
            console.log('[Booking Timer] ✅ Payment captured and booking completed successfully');
          }
        } else if (kind === 'legacy') {
          completedKind = 'legacy';
          const legacy = await runLegacyBookingEndCompletion(requestId, finalPrice);
          if (!legacy.ok) {
            alert('Error', legacy.error || 'Failed to end booking.');
            return;
          }
          if (__DEV__) {
            console.log('[Booking Timer] ✅ Updated booking_requests.status to COMPLETED:', {
              bookingId: requestId,
              finalPrice,
              newStatus: 'COMPLETED',
            });
          }
        } else {
          alert('Error', 'Booking not found. It may have been deleted.');
          if (__DEV__) {
            console.error('[Booking Timer] Booking not found:', { requestId });
          }
          return;
        }

        try {
          await rentalRequestService.updateStatus(requestId, 'completed', {
            price: finalPrice,
            overtimeCharges: appliedOvertime,
          });
        } catch (localError) {
          console.error('Error updating local storage:', localError);
        }

        const metadataKey = `booking_metadata_${requestId}`;
        await AsyncStorage.removeItem(metadataKey);
        const notificationFlagsKey = `booking_notification_flags_${requestId}`;
        await AsyncStorage.removeItem(notificationFlagsKey);

        try {
          await liveActivityService.endLiveActivity(requestId);
          setIsLiveActivityActive(false);
          const liveActivityKey = `live_activity_active_${requestId}`;
          await AsyncStorage.removeItem(liveActivityKey);
        } catch (liveActivityError) {
          console.error('Error ending live activity:', liveActivityError);
        }

        await createRenterBookingEndedNotification(ride, finalPrice, appliedOvertime);

        const hadOvertimeOffer = otDollarsComputed >= 0.005;
        let successBody = 'The booking has been completed and payment has been transferred.';
        if (completedKind === 'instant' && hadOvertimeOffer && waiveOvertime) {
          successBody =
            'The booking has been completed. Overtime was not charged to the renter (base fare only).';
        } else if (completedKind === 'instant' && hadOvertimeOffer && !waiveOvertime) {
          successBody = `The booking has been completed. $${otDollarsComputed.toFixed(2)} overtime was included in the capture.`;
        }

        setTimeout(() => {
          alert('Booking Ended', successBody, [{ text: 'OK', onPress: () => router.back() }]);
        }, 100);
      } catch (error) {
        console.error('[End Booking] ERROR in catch:', error);
        alert('Error', 'Failed to end booking. Please try again.');
      } finally {
        isEndingBookingRef.current = false;
        setIsEndingBooking(false);
      }
    };

    if (otDollarsComputed >= 0.005) {
      alert(
        'Overtime charges',
        `Overtime charges are $${otDollarsComputed.toFixed(2)}. Do you want to charge the renter?`,
        [
          { text: 'Cancel', style: 'cancel' },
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
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'OK',
          onPress: () => runCompleteEndBooking(true),
        },
      ]);
    }
  };

  const createRenterBookingEndedNotification = async (ride: RentalRequest, finalPrice: number, overtimeCharges: number) => {
    try {
      const TEST_NOTIFICATIONS_KEY = 'test_notifications';
      
      // Load existing notifications
      const existingNotifications = await AsyncStorage.getItem(TEST_NOTIFICATIONS_KEY);
      const notifications = existingNotifications ? JSON.parse(existingNotifications) : [];
      
      // Create booking ended notification
      const jetSkiName = ride.jetSkiModel || 'jet ski';
      let message = `Your booking for "${jetSkiName}" has been completed. Final price: $${finalPrice.toFixed(2)}`;
      if (overtimeCharges > 0) {
        message += ` (includes $${overtimeCharges.toFixed(2)} in overtime charges)`;
      }
      
      const bookingEndedNotification = {
        id: `booking_finished_${ride.id}_${Date.now()}`,
        type: 'booking_finished',
        title: 'Ride Completed',
        message: message,
        timestamp: new Date().toISOString(),
        read: false,
        actionUrl: '/(tabs)/bookings',
      };
      
      // Add to notifications array
      notifications.unshift(bookingEndedNotification);
      
      // Save back to storage
      await AsyncStorage.setItem(TEST_NOTIFICATIONS_KEY, JSON.stringify(notifications));
    } catch (error) {
      console.error('Error creating renter booking ended notification:', error);
    }
  };

  const handleToggleLiveActivity = async () => {
    if (!ride || !isStarted) {
      alert('Error', 'Please start the booking timer first.');
      return;
    }

    try {
      if (isLiveActivityActive) {
        // End Live Activity
        await liveActivityService.endLiveActivity(requestId);
        setIsLiveActivityActive(false);
        // Remove flag from AsyncStorage
        const liveActivityKey = `live_activity_active_${requestId}`;
        await AsyncStorage.removeItem(liveActivityKey);
        alert('Success', 'Removed from Lock Screen');
      } else {
        // Start Live Activity
        let startTime: number;
        let endTime: number;

        if (ride.startTime && ride.endTime) {
          startTime = new Date(ride.startTime).getTime();
          endTime = new Date(ride.endTime).getTime();
        } else if (ride.bookingStartedAt) {
          // Calculate from booking start time
          startTime = new Date(ride.bookingStartedAt).getTime();
          endTime = startTime + (ride.hours * 60 * 60 * 1000);
        } else {
          alert('Error', 'Booking times are not available.');
          return;
        }

        await liveActivityService.startLiveActivity({
          bookingId: requestId,
          startTime,
          endTime,
          jetSkiName: ride.jetSkiModel || undefined,
        });
        setIsLiveActivityActive(true);
        // Store flag in AsyncStorage
        const liveActivityKey = `live_activity_active_${requestId}`;
        await AsyncStorage.setItem(liveActivityKey, 'true');
        alert('Success', 'Now showing on Lock Screen!');
      }
    } catch (error) {
      console.error('Error toggling Live Activity:', error);
      alert('Error', 'Failed to update Lock Screen. Make sure you\'re on iOS 16.1 or later.');
    }
  };

  // Calculate isStarted before any conditional returns (Rules of Hooks)
  const isStarted = useMemo(() => ride?.status === 'in_progress' && ride?.bookingStartedAt, [ride]);

  if (isLoading) {
    return (
      <LinearGradient
        colors={Theme.gradients.miamiOcean as [string, string, string]}
        style={styles.container}
      >
        <SafeAreaView style={styles.safeArea} edges={['top', 'bottom', 'left', 'right']}>
          <WaveAnimation />
          <View style={styles.header}>
            <TouchableOpacity
              onPress={() => router.back()}
              style={styles.backButton}
              activeOpacity={0.7}
            >
              <Ionicons name="arrow-back" size={24} color="#FFFFFF" />
            </TouchableOpacity>
            <Text style={styles.title}>Booking Timer</Text>
            <View style={styles.placeholder} />
          </View>
          <View style={styles.loadingContainer}>
            <AnimatedLoadingSpinner size={80} color="#00B4DB" />
            <Text style={styles.loadingText}>Loading...</Text>
          </View>
        </SafeAreaView>
      </LinearGradient>
    );
  }
  
  if (!ride) {
    return (
      <LinearGradient
        colors={Theme.gradients.miamiOcean as [string, string, string]}
        style={styles.container}
      >
        <SafeAreaView style={styles.safeArea} edges={['top', 'bottom', 'left', 'right']}>
          <WaveAnimation />
          <View style={styles.header}>
            <TouchableOpacity
              onPress={() => router.back()}
              style={styles.backButton}
              activeOpacity={0.7}
            >
              <Ionicons name="arrow-back" size={24} color="#FFFFFF" />
            </TouchableOpacity>
            <Text style={styles.title}>Booking Timer</Text>
            <View style={styles.placeholder} />
          </View>
          <View style={styles.loadingContainer}>
            <Text style={styles.loadingText}>Booking not found</Text>
          </View>
        </SafeAreaView>
      </LinearGradient>
    );
  }

  return (
    <LinearGradient
      colors={Theme.gradients.miamiOcean as [string, string, string]}
      style={styles.container}
    >
      {isEndingBooking && (
        <Modal visible transparent animationType="fade">
          <View style={styles.endingOverlay}>
            <AnimatedLoadingSpinner size={64} color="#00D4FF" />
            <Text style={styles.endingOverlayText}>Ending booking...</Text>
          </View>
        </Modal>
      )}
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom', 'left', 'right']}>
        <WaveAnimation />

        <View style={styles.header}>
          <TouchableOpacity
            onPress={() => router.back()}
            style={styles.backButton}
            activeOpacity={0.7}
          >
            <Ionicons name="arrow-back" size={24} color="#FFFFFF" />
          </TouchableOpacity>
          <Text style={styles.title}>Booking Timer</Text>
          <View style={styles.placeholder} />
        </View>

        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.rideInfoCard}>
            <Text style={styles.renterName}>{ride.renterName || 'Guest'}</Text>
            <Text style={styles.rideDetails}>
              {ride.jetSkiModel} • {ride.hours} {ride.hours === 1 ? 'hour' : 'hours'}
            </Text>
          </View>

          {!isStarted ? (
            <View style={styles.timerContainer}>
              <Text style={styles.timerLabel}>Ready to Start</Text>
              <Text style={styles.timerValue}>--:--:--</Text>
              <TouchableOpacity
                style={styles.startButton}
                onPress={handleStartBooking}
                activeOpacity={0.8}
              >
                <Ionicons name="play" size={24} color="#FFFFFF" />
                <Text style={styles.startButtonText}>Start Booking</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.timerContainer}>
              {!isOvertime ? (
                <>
                  <Text style={styles.timerLabel}>Time Remaining</Text>
                  <View style={styles.timerDisplayContainer}>
                    <Text style={[styles.timerValue, styles.countdownTimer]}>
                      {splitBookingCountdownHms(timeRemaining).hoursMinutes}
                    </Text>
                    <Text style={[styles.timerSeconds, styles.countdownTimer]}>
                      {splitBookingCountdownHms(timeRemaining).seconds}
                    </Text>
                  </View>
                </>
              ) : (
                <>
                  <Text style={styles.timerLabel}>Overtime</Text>
                  <View style={styles.timerDisplayContainer}>
                    <Text style={[styles.timerValue, styles.overtimeTimer]}>
                      {splitBookingOvertimeHms(overtimeSeconds).hoursMinutes}
                    </Text>
                    <Text style={[styles.timerSeconds, styles.overtimeTimer]}>
                      {splitBookingOvertimeHms(overtimeSeconds).seconds}
                    </Text>
                  </View>
                  <View style={styles.chargesContainer}>
                    <Text style={styles.chargesLabel}>Overtime Charges</Text>
                    <Text style={styles.chargesAmount}>${overtimeCharges.toFixed(2)}</Text>
                    <Text style={styles.chargesNote}>
                      {ride.price && ride.hours > 0 
                        ? `$${((ride.price / ride.hours) * BOOKING_OVERTIME_FRACTION_PER_15_MIN).toFixed(2)} charged every 15 minutes`
                        : `$${(BOOKING_OVERTIME_FALLBACK_HOURLY_USD * BOOKING_OVERTIME_FRACTION_PER_15_MIN).toFixed(2)} charged every 15 minutes`}
                    </Text>
                  </View>
                </>
              )}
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
                style={[styles.startButton, styles.endButton]}
                onPress={handleEndBooking}
                activeOpacity={0.8}
                disabled={isEndingBooking}
              >
                <Ionicons name="checkmark-circle" size={24} color="#FFFFFF" />
                <Text style={styles.startButtonText}>End Booking</Text>
              </TouchableOpacity>
            </View>
          )}

          <View style={styles.infoCard}>
            <View style={styles.infoRow}>
              <Ionicons name="time-outline" size={20} color="rgba(255, 255, 255, 0.8)" />
              <Text style={styles.infoText}>
                Booking Duration: {ride.hours} {ride.hours === 1 ? 'hour' : 'hours'}
              </Text>
            </View>
            {specialPrice !== null && (
              <View style={styles.infoRow}>
                <Ionicons name="star-outline" size={20} color="#FFD700" />
                <Text style={styles.infoText}>
                  <Text style={styles.specialPackageText}>Special Price: ${specialPrice.toFixed(2)}</Text>
                  {specialLabel && (
                    <Text style={styles.specialPackageLabel}> ({specialLabel})</Text>
                  )}
                </Text>
              </View>
            )}
            {overtimeCharges > 0 && (
              <View style={styles.infoRow}>
                <Ionicons name="alert-circle-outline" size={20} color="#FFD700" />
                <Text style={[styles.infoText, styles.overtimeText]}>
                  Overtime: ${overtimeCharges.toFixed(2)}
                </Text>
              </View>
            )}
          </View>
        </ScrollView>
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
  },
  title: {
    fontSize: 28,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: -0.5,
    textShadowColor: 'rgba(0, 0, 0, 0.3)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 4,
  },
  placeholder: {
    width: 40,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: Theme.spacing.md,
  },
  loadingText: {
    fontSize: 16,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    marginTop: Theme.spacing.md,
    textAlign: 'center',
    opacity: 0.9,
  },
  endingOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    justifyContent: 'center',
    alignItems: 'center',
    gap: Theme.spacing.md,
  },
  endingOverlayText: {
    fontSize: 18,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
    paddingBottom: Theme.spacing.xl,
  },
  rideInfoCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.xl,
    marginBottom: Theme.spacing.md,
    alignItems: 'center',
    ...Theme.shadows.glass,
  },
  renterName: {
    fontSize: 24,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    marginBottom: Theme.spacing.xs,
  },
  rideDetails: {
    fontSize: 16,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    opacity: 0.9,
  },
  timerContainer: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.xl * 1.5,
    marginBottom: Theme.spacing.md,
    alignItems: 'center',
    ...Theme.shadows.glass,
  },
  timerLabel: {
    fontSize: 16,
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    marginBottom: Theme.spacing.md,
    opacity: 0.9,
    letterSpacing: 0.5,
  },
  timerDisplayContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Theme.spacing.xl,
  },
  timerValue: {
    fontSize: 64,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    fontFamily: 'System',
    letterSpacing: 2,
    lineHeight: 76,
    includeFontPadding: false,
    textAlign: 'center',
  },
  timerSeconds: {
    fontSize: 48,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    fontFamily: 'System',
    letterSpacing: 1,
    lineHeight: 56,
    includeFontPadding: false,
    textAlign: 'center',
    marginTop: Theme.spacing.xs,
  },
  countdownTimer: {
    color: '#00FF88',
  },
  overtimeTimer: {
    color: '#FFD700',
  },
  chargesContainer: {
    alignItems: 'center',
    marginTop: Theme.spacing.md,
    paddingTop: Theme.spacing.md,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.2)',
    width: '100%',
  },
  chargesLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    marginBottom: Theme.spacing.xs,
  },
  chargesAmount: {
    fontSize: 32,
    fontWeight: '800',
    color: '#FFD700',
    marginBottom: Theme.spacing.xs,
  },
  chargesNote: {
    fontSize: 12,
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    opacity: 0.7,
  },
  startButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Theme.spacing.sm,
    backgroundColor: '#39FF14',
    borderRadius: Theme.borderRadius.md,
    paddingVertical: Theme.spacing.md,
    paddingHorizontal: Theme.spacing.xl,
    marginTop: Theme.spacing.lg,
  },
  startButtonText: {
    fontSize: 18,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  endButton: {
    backgroundColor: '#FF6B6B',
  },
  lockScreenButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Theme.spacing.sm,
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.md,
    borderWidth: 2,
    borderColor: Theme.colors.neonBlue,
    paddingVertical: Theme.spacing.md,
    paddingHorizontal: Theme.spacing.lg,
    marginBottom: Theme.spacing.md,
  },
  lockScreenButtonActive: {
    backgroundColor: '#00B4DB',
    borderColor: Theme.colors.neonBlue,
  },
  lockScreenButtonText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#00B4DB',
  },
  lockScreenButtonTextActive: {
    color: '#FFFFFF',
  },
  infoCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.xl,
    gap: Theme.spacing.sm,
    ...Theme.shadows.glass,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Theme.spacing.sm,
    paddingVertical: Theme.spacing.xs,
  },
  infoText: {
    fontSize: 16,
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
  specialPackageLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFD700',
    fontStyle: 'italic',
    marginLeft: 4,
  },
});

