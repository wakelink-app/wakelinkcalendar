import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Modal,
  TextInput,
  Keyboard,
  TouchableWithoutFeedback,
  InteractionManager,
} from 'react-native';
import { alert } from '../utils/alert';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useLocalSearchParams, useFocusEffect } from 'expo-router';
import { Theme } from '../constants/Theme';
import { WaveAnimation } from '../components/WaveAnimation';
import { AnimatedLoadingSpinner } from '../components/AnimatedLoadingSpinner';
import { getBookingRequest, BookingRequest } from '../services/bookingService';
import { getCachedRide, setCachedRide } from '../utils/rideDetailsCache';
import { RentalRequest, RentalRequestStatus } from '../types/rentalRequest';
import { rentalRequestService } from '../services/rentalRequestService';
import { updateBookingState } from '../services/bookingService';
import { getUserProfile } from '../services/profileService';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { formatTime, formatTimeRange } from '../utils/dateTime';
import { formatPhoneNumber } from '../utils/validation';
import { triggerAggressiveHaptic } from '../utils/haptics';
import { liveActivityService } from '../services/liveActivityService';
import { supabase } from '../utils/supabase';
import { invalidateAvailabilityAfterBookingChange } from '../utils/availabilityCacheInvalidation';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

export default function RideDetailsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const requestId = params.requestId as string;
  const [ride, setRide] = useState<RentalRequest | null>(null);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [isTimerInProgress, setIsTimerInProgress] = useState(false);
  const [renterPhoneNumber, setRenterPhoneNumber] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const loadingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    // Show in-memory cache instantly (from upcoming rides list)
    const cached = getCachedRide(requestId);
    if (cached) {
      setRide(cached);
      setIsLoading(false);
      // Defer fresh fetch until after first paint (instant display from cache)
      InteractionManager.runAfterInteractions(() => loadRideDetails());
    } else {
      loadRideDetails();
    }
    return () => {
      mountedRef.current = false;
    };
  }, [requestId]);

  useFocusEffect(
    useCallback(() => {
      if (!loadingRef.current && mountedRef.current) {
        loadRideDetails();
      }
    }, [loadRideDetails])
  );

  // Convert BookingRequest to RentalRequest format
  const convertBookingRequestToRentalRequest = (br: BookingRequest): RentalRequest => {
    // Map status from BookingRequest to RentalRequest format
    let status: RentalRequestStatus = 'renter_confirmed';
    if (br.status === 'COMPLETED') {
      // COMPLETED means renter confirmed pickup details - treat as upcoming/confirmed
      // Only mark as completed if the ride end time has passed
      if (br.end_time) {
        const endTime = new Date(br.end_time);
        const now = new Date();
        if (endTime < now) {
          status = 'completed';
        } else {
          status = 'details_sent'; // Still upcoming
        }
      } else {
        status = 'details_sent'; // No end time, treat as confirmed/upcoming
      }
    } else if (br.status === 'DOC_SIGNED') {
      status = 'details_sent'; // Show as upcoming since booking hasn't happened yet
    } else if (br.status === 'DETAILS_SENT') {
      status = 'details_sent';
    } else if (br.status === 'RENTER_ACCEPTED') {
      status = 'renter_confirmed';
    }
    
    // Calculate price: use total_price if available (special package), otherwise calculate from price_per_hour
    const price = br.total_price 
      ? br.total_price 
      : (br.listing_price_per_hour ? br.listing_price_per_hour * br.hours : br.hours * 120);
    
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
    };
  };

  const loadRideDetails = useCallback(async () => {
    if (loadingRef.current || !requestId || !mountedRef.current) return;
    loadingRef.current = true;

    try {
      // Try to load from cache first for instant display (only if cache is recent - within 30 seconds)
      const cacheKey = `ride_details_cache_${requestId}`;
      try {
        const cachedData = await AsyncStorage.getItem(cacheKey);
        if (cachedData && mountedRef.current) {
          const cached = JSON.parse(cachedData);
          // Only use cache if it's recent (within 30 seconds) to avoid stale data
          const cacheAge = cached.timestamp ? Date.now() - cached.timestamp : Infinity;
          if (cacheAge < 30000 && cached.ride && cached.ride.id === requestId) {
            setRide(cached.ride);
            setIsTimerInProgress(cached.isTimerInProgress || false);
            setRenterPhoneNumber(cached.renterPhoneNumber || null);
            setIsLoading(false);
          }
        }
      } catch (cacheError) {
        // Ignore cache errors, continue to fetch fresh data
      }

      // Fetch fresh data
      const bookingRequest = await getBookingRequest(requestId);
      if (!mountedRef.current) return;

      if (bookingRequest) {
        // Load booking metadata and renter profile in parallel
        const metadataKey = `booking_metadata_${requestId}`;
        const [metadataData, renterProfile] = await Promise.all([
          AsyncStorage.getItem(metadataKey).catch(() => null),
          bookingRequest.renter_id ? getUserProfile(bookingRequest.renter_id).catch(() => null) : Promise.resolve(null),
        ]);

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

        const rentalRequest = convertBookingRequestToRentalRequest(bookingRequest);
        const timerInProgress = !!metadata?.bookingStartedAt || rentalRequest.status === 'in_progress';

        if (mountedRef.current) {
          setIsTimerInProgress(timerInProgress);
          setRide(rentalRequest);
          setRenterPhoneNumber(renterProfile?.phone_number || null);
          setIsLoading(false);

          setCachedRide(requestId, rentalRequest);

          // Cache to AsyncStorage for future loads
          AsyncStorage.setItem(cacheKey, JSON.stringify({
            ride: rentalRequest,
            isTimerInProgress: timerInProgress,
            renterPhoneNumber: renterProfile?.phone_number || null,
            timestamp: Date.now(),
          })).catch(() => {
            // Ignore cache save errors
          });
        }
      } else {
        if (mountedRef.current) {
          setRide(null);
          setIsTimerInProgress(false);
          setIsLoading(false);
        }
      }
    } catch (error) {
      if (__DEV__) {
        console.error('Error loading ride details:', error);
      }
      if (mountedRef.current) {
        setRide(null);
        setIsTimerInProgress(false);
        setIsLoading(false);
      }
    } finally {
      loadingRef.current = false;
    }
  }, [requestId]);


  const getStatusPill = (request: RentalRequest) => {
    const now = new Date();
    const startTime = request.startTime ? new Date(request.startTime) : null;
    
    if (request.status === 'completed') {
      return { text: 'Completed', color: 'rgba(255, 255, 255, 0.5)' };
    }
    
    if (startTime) {
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const rideDate = new Date(startTime.getFullYear(), startTime.getMonth(), startTime.getDate());
      const diffDays = Math.floor((rideDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
      
      if (diffDays === 0) return { text: 'Today', color: '#00B4DB' };
      if (diffDays === 1) return { text: 'Tomorrow', color: '#00FF88' };
    }
    
    return { text: 'Upcoming', color: '#FFD700' };
  };


  const handleCancelBooking = () => {
    if (!ride) return;
    setCancelReason('');
    setShowCancelModal(true);
  };

  const handleConfirmCancel = async () => {
    if (!ride) return;
    
    if (!cancelReason.trim()) {
      alert('Reason Required', 'Please provide a reason for cancelling this booking.');
      return;
    }

    try {
      // Update Supabase status to 'cancelled' (single source of truth)
      // Check if it's in bookings table (instant book) or booking_requests (legacy)
      let isInstantBooking = false;
      
      // First, try bookings table (instant book)
      const { data: instantBooking, error: bookingCheckError } = await supabase
        .from('bookings')
        .select('id, status')
        .eq('id', ride.id)
        .single();
      
      if (instantBooking && !bookingCheckError) {
        isInstantBooking = true;
        // Update bookings table - set status to 'cancelled'
        const { error: updateError } = await supabase
          .from('bookings')
          .update({ 
            status: 'cancelled',
            owner_payout_amount: 0,
            platform_fee_amount: 0,
            payment_transferred_at: null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', ride.id);
        
        if (updateError) {
          if (__DEV__) {
            console.error('[Cancel Booking] Error updating bookings.status:', updateError);
          }
          throw updateError;
        }
        
        if (__DEV__) {
          console.log('[Cancel Booking] ✅ Updated bookings.status to cancelled:', {
            bookingId: ride.id,
            oldStatus: instantBooking.status,
            newStatus: 'cancelled'
          });
        }

        try {
          const { refundInstantBookingPayment } = await import('../services/paymentService');
          const refundResult = await refundInstantBookingPayment(ride.id);
          if (!refundResult.success && __DEV__) {
            console.warn('[Cancel Booking] Instant refund after owner cancel:', refundResult.error);
          }
        } catch (refundErr) {
          if (__DEV__) {
            console.error('[Cancel Booking] Instant refund error:', refundErr);
          }
        }
      } else {
        // Not in bookings table - try booking_requests (legacy)
        const { data: bookingRequest, error: requestCheckError } = await supabase
          .from('booking_requests')
          .select('id, status')
          .eq('id', ride.id)
          .single();
        
        if (bookingRequest && !requestCheckError) {
          // Update booking_requests via updateBookingState
          const result = await updateBookingState(ride.id, 'CANCELLED', {
            cancelled_by: 'owner',
            rejection_reason: cancelReason.trim(),
          });
          
          if (!result.success) {
            throw new Error(result.error || 'Failed to cancel booking');
          }
          
          if (__DEV__) {
            console.log('[Cancel Booking] ✅ Updated booking_requests.status to CANCELLED:', {
              bookingId: ride.id,
              oldStatus: bookingRequest.status,
              newStatus: 'CANCELLED'
            });
          }

          try {
            const { refundPaymentToRenter } = await import('../services/paymentService');
            refundPaymentToRenter(ride.id).catch((err) => {
              console.error('[Cancel Booking] Legacy refund after owner cancel:', err);
            });
          } catch (refundSetupErr) {
            if (__DEV__) {
              console.warn('[Cancel Booking] Legacy refund setup failed:', refundSetupErr);
            }
          }
        } else {
          if (__DEV__) {
            console.warn('[Cancel Booking] Booking not found in bookings or booking_requests:', {
              bookingId: ride.id,
              bookingCheckError,
              requestCheckError
            });
          }
        }
      }
      
      // Check if request exists in storage, if not (dummy data), save it first
      const existingRequest = await rentalRequestService.getRequest(ride.id);
      if (!existingRequest) {
        // Save dummy data to storage first - save directly to AsyncStorage since it's not a proper rental request
        const STORAGE_KEY = 'rental_requests';
        const existingData = await AsyncStorage.getItem(STORAGE_KEY);
        const requests: RentalRequest[] = existingData ? JSON.parse(existingData) : [];
        const existingIndex = requests.findIndex(r => r.id === ride.id);
        if (existingIndex === -1) {
          requests.push(ride);
          await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(requests));
        }
      }
      
      // Create notification for renter with reason (before deleting)
      await createRenterCancellationNotification(ride, cancelReason.trim());
      
      // Track deleted dummy rides so they don't get re-added
      if (ride.id.startsWith('dummy_')) {
        const deletedDummyRides = await AsyncStorage.getItem('deleted_dummy_rides');
        const deletedIds = deletedDummyRides ? new Set(JSON.parse(deletedDummyRides)) : new Set();
        deletedIds.add(ride.id);
        await AsyncStorage.setItem('deleted_dummy_rides', JSON.stringify(Array.from(deletedIds)));
      }
      
      // Delete the booking from storage (only for legacy bookings, not instant bookings)
      if (!isInstantBooking) {
        await rentalRequestService.deleteRequest(ride.id);
      }
      
      setShowCancelModal(false);
      setCancelReason('');
      await invalidateAvailabilityAfterBookingChange();
      // Ride cancelled! Trigger aggressive haptic
      triggerAggressiveHaptic();
      alert('Booking Cancelled', 'The booking has been cancelled and the renter has been notified.');
      router.back();
    } catch (error) {
      if (__DEV__) {
        console.error('Error cancelling booking:', error);
      }
      alert('Error', 'Failed to cancel booking.');
    }
  };

  const createRenterCancellationNotification = async (ride: RentalRequest, reason: string) => {
    try {
      const TEST_NOTIFICATIONS_KEY = 'test_notifications';
      
      // Load existing notifications
      const existingNotifications = await AsyncStorage.getItem(TEST_NOTIFICATIONS_KEY);
      const notifications = existingNotifications ? JSON.parse(existingNotifications) : [];
      
      // Create cancellation notification with reason
      const jetSkiName = ride.jetSkiModel || 'jet ski';
      const cancellationNotification = {
        id: `booking_cancelled_${ride.id}_${Date.now()}`,
        type: 'booking_cancelled',
        title: 'Booking Cancelled',
        message: `Booking for "${jetSkiName}" was cancelled by owner. |REASON|${reason}`,
        timestamp: new Date().toISOString(),
        read: false,
        actionUrl: '/(tabs)/bookings',
      };
      
      // Add to notifications array
      notifications.unshift(cancellationNotification);
      
      // Save back to storage
      await AsyncStorage.setItem(TEST_NOTIFICATIONS_KEY, JSON.stringify(notifications));
    } catch (error) {
      if (__DEV__) {
        console.error('Error creating renter cancellation notification:', error);
      }
    }
  };

  const handleStartBooking = () => {
    if (!ride) {
      alert('Error', 'Ride information is not available. Please try again.');
      return;
    }
    router.push({
      pathname: '/owner-hub-booking-timer',
      params: { requestId: ride.id },
    });
  };

  const handleEndBooking = async () => {
    if (!ride) return;

    try {
      const { data: instantBooking } = await supabase
        .from('bookings')
        .select('id, total_price, status, overtime_charges')
        .eq('id', ride.id)
        .single();

      if (instantBooking) {
        let overtimeFromMeta = 0;
        try {
          const raw = await AsyncStorage.getItem(`booking_metadata_${ride.id}`);
          if (raw) {
            const m = JSON.parse(raw);
            overtimeFromMeta = Math.max(0, Number(m.overtimeCharges) || 0);
          }
        } catch {
          /* ignore */
        }
        const overtimeDb = Math.max(0, Number(instantBooking.overtime_charges) || 0);
        const otDollarsComputed = Math.max(overtimeDb, overtimeFromMeta);
        const baseDollars =
          Number(ride.price) ||
          (Number(ride.hours) || 0) * 120 ||
          Number(instantBooking.total_price) ||
          0;

        const finishInstantEnd = async (waiveOvertime: boolean) => {
          try {
            const { runInstantBookingEndPayment } = await import('../services/endBookingCore');
            const pay = await runInstantBookingEndPayment(
              ride.id,
              baseDollars,
              waiveOvertime ? 0 : otDollarsComputed,
              { clearBookingsTimerFields: false, waiveOvertime }
            );
            if (!pay.ok) {
              console.error('[End Booking] Payment capture failed:', pay.error);
              alert('Payment Failed', pay.error || 'Could not charge the renter. Please try again.');
              return;
            }

            try {
              const liveActivityKey = `live_activity_active_${ride.id}`;
              const isActive = await AsyncStorage.getItem(liveActivityKey);
              if (isActive === 'true') {
                await liveActivityService.endLiveActivity(ride.id);
                await AsyncStorage.removeItem(liveActivityKey);
              }
            } catch (liveActivityError) {
              console.error('Error ending live activity:', liveActivityError);
            }

            try {
              await AsyncStorage.removeItem(`booking_metadata_${ride.id}`);
            } catch {
              /* ignore */
            }

            triggerAggressiveHaptic();
            const hadOvertime = otDollarsComputed >= 0.005;
            let successBody = 'The booking has been completed and payment has been transferred.';
            if (hadOvertime && waiveOvertime) {
              successBody =
                'The booking has been completed. Overtime was not charged to the renter (base fare only).';
            } else if (hadOvertime && !waiveOvertime) {
              successBody = `The booking has been completed. $${otDollarsComputed.toFixed(2)} overtime was included in the capture.`;
            }
            setTimeout(() => {
              alert('Booking Ended', successBody, [{ text: 'OK', onPress: () => router.back() }]);
            }, 100);
          } catch (error) {
            console.error('Error ending booking:', error);
            alert('Error', 'Failed to end booking. Please try again.');
          }
        };

        if (otDollarsComputed >= 0.005) {
          alert(
            'Overtime charges',
            `Overtime charges are $${otDollarsComputed.toFixed(2)}. Do you want to charge the renter?`,
            [
              { text: 'Cancel', style: 'cancel' },
              { text: 'No', onPress: () => finishInstantEnd(true) },
              { text: 'Charge', onPress: () => finishInstantEnd(false) },
            ]
          );
        } else {
          alert('End booking', 'There are no overtime charges. End this booking?', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'OK', onPress: () => finishInstantEnd(true) },
          ]);
        }
        return;
      }

      alert('End Booking', 'Are you sure you want to mark this booking as completed?', [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'End Booking',
          onPress: async () => {
            try {
              const result = await updateBookingState(ride.id, 'COMPLETED');

              if (!result.success) {
                alert('Error', result.error || 'Failed to end booking.');
                return;
              }

              try {
                const liveActivityKey = `live_activity_active_${ride.id}`;
                const isActive = await AsyncStorage.getItem(liveActivityKey);
                if (isActive === 'true') {
                  await liveActivityService.endLiveActivity(ride.id);
                  await AsyncStorage.removeItem(liveActivityKey);
                }
              } catch (liveActivityError) {
                console.error('Error ending live activity:', liveActivityError);
              }

              try {
                await AsyncStorage.removeItem(`booking_metadata_${ride.id}`);
              } catch {
                /* ignore */
              }

              triggerAggressiveHaptic();
              setTimeout(() => {
                alert('Booking Ended', 'The booking has been completed and payment has been transferred.', [
                  { text: 'OK', onPress: () => router.back() },
                ]);
              }, 100);
            } catch (error) {
              console.error('Error ending booking:', error);
              alert('Error', 'Failed to end booking. Please try again.');
            }
          },
        },
      ]);
    } catch (e) {
      console.error('[Ride details] handleEndBooking:', e);
      alert('Error', 'Could not load booking. Try again.');
    }
  };

  const status = useMemo(() => ride ? getStatusPill(ride) : null, [ride]);

  if (isLoading || !ride) {
    return (
      <LinearGradient
        colors={Theme.gradients.miamiOcean as [string, string, string]}
        style={styles.container}
      >
        <SafeAreaView style={styles.safeArea} edges={['top', 'bottom', 'left', 'right'] as const}>
          <WaveAnimation />
          <View style={styles.header}>
            <TouchableOpacity
              onPress={() => router.back()}
              style={styles.backButton}
              activeOpacity={0.7}
            >
              <Ionicons name="arrow-back" size={24} color="#FFFFFF" />
            </TouchableOpacity>
            <Text style={styles.title}>Ride Details</Text>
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

  return (
    <LinearGradient
      colors={Theme.gradients.miamiOcean as [string, string, string]}
      style={styles.container}
    >
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom', 'left', 'right'] as const}>
        <WaveAnimation />

        <View style={styles.header}>
          <TouchableOpacity
            onPress={() => router.back()}
            style={styles.backButton}
            activeOpacity={0.7}
          >
            <Ionicons name="arrow-back" size={24} color="#FFFFFF" />
          </TouchableOpacity>
          <Text style={styles.title}>Ride Details</Text>
          <View style={styles.placeholder} />
        </View>

        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.detailCard}>
            <View style={styles.statusHeader}>
              <View style={[styles.statusPill, { backgroundColor: status.color + '30' }]}>
                <Text style={[styles.statusText, { color: status.color }]}>{status.text}</Text>
              </View>
            </View>

            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Time & Date</Text>
              <View style={styles.infoRow}>
                <Ionicons name="time-outline" size={20} color="rgba(255, 255, 255, 0.8)" />
                <Text style={styles.infoText}>{formatTimeRange(ride.startTime, ride.endTime)}</Text>
              </View>
              <View style={styles.infoRow}>
                <Ionicons name="calendar-outline" size={20} color="rgba(255, 255, 255, 0.8)" />
                <Text style={styles.infoText}>
                  {(() => {
                    if (!ride.startTime) return 'Date TBD';
                    const date = new Date(ride.startTime);
                    if (isNaN(date.getTime())) {
                      return 'Today';
                    }
                    return date.toLocaleDateString('en-US', { 
                      weekday: 'long', 
                      year: 'numeric', 
                      month: 'long', 
                      day: 'numeric' 
                    });
                  })()}
                </Text>
              </View>
              <View style={styles.infoRow}>
                <Ionicons name="hourglass-outline" size={20} color="rgba(255, 255, 255, 0.8)" />
                <Text style={styles.infoText}>{ride.hours} {ride.hours === 1 ? 'hour' : 'hours'}</Text>
              </View>
            </View>

            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Renter Information</Text>
              <View style={styles.infoRow}>
                <Ionicons name="person-outline" size={20} color="rgba(255, 255, 255, 0.8)" />
                <Text style={styles.infoText}>{ride.renterName || 'Guest'}</Text>
              </View>
              {renterPhoneNumber && (
                <View style={styles.infoRow}>
                  <Ionicons name="call-outline" size={20} color="rgba(255, 255, 255, 0.8)" />
                  <Text style={styles.infoText}>{formatPhoneNumber(renterPhoneNumber)}</Text>
                </View>
              )}
            </View>

            {ride.address && (
              <View style={styles.section}>
                <Text style={styles.sectionTitle}>Location</Text>
                <View style={styles.infoRow}>
                  <Ionicons name="location-outline" size={20} color="rgba(255, 255, 255, 0.8)" />
                  <Text style={styles.infoText}>{ride.address}</Text>
                </View>
              </View>
            )}

            {ride.notes && (
              <View style={styles.section}>
                <Text style={styles.sectionTitle}>Special Notes</Text>
                <View style={styles.notesContainer}>
                  <Text style={styles.notesText}>{ride.notes}</Text>
                </View>
              </View>
            )}

            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Booking Details</Text>
              <View style={styles.infoRow}>
                <Ionicons name="water-outline" size={20} color="rgba(255, 255, 255, 0.8)" />
                <Text style={styles.infoText}>{ride.jetSkiModel || 'Jet Ski'}</Text>
              </View>
              <View style={styles.infoRow}>
                <Ionicons name="cash-outline" size={20} color="rgba(255, 255, 255, 0.8)" />
                <Text style={styles.infoText}>${(ride.price || (ride.hours * 120)).toFixed(0)}</Text>
              </View>
            </View>


            {/* Action Buttons */}
            {(ride.status !== 'completed') && (
              <View style={styles.section}>
                <View style={styles.actionButtonsSection}>
                  {!isTimerInProgress && (
                    <TouchableOpacity
                      style={styles.cancelButton}
                      onPress={handleCancelBooking}
                      activeOpacity={0.8}
                    >
                      <Ionicons name="close-outline" size={20} color="#FFFFFF" />
                      <Text style={styles.cancelButtonText}>Cancel</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={[
                      styles.startBookingButton,
                      isTimerInProgress && styles.seeTimerButton,
                      !isTimerInProgress && styles.flexButton,
                    ]}
                    onPress={isTimerInProgress ? handleStartBooking : handleStartBooking}
                    activeOpacity={0.8}
                  >
                    <Ionicons 
                      name={isTimerInProgress ? "time-outline" : "play-outline"} 
                      size={20} 
                      color="#FFFFFF" 
                    />
                    <Text style={styles.startBookingButtonText}>
                      {isTimerInProgress ? 'See Timer' : 'Start Booking'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </View>
        </ScrollView>
      </SafeAreaView>

      {/* Cancel Reason Modal */}
      <Modal
        visible={showCancelModal}
        transparent={true}
        animationType="fade"
        onRequestClose={() => {
          Keyboard.dismiss();
          setShowCancelModal(false);
          setCancelReason('');
        }}
      >
        <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
          <View style={styles.modalOverlay}>
            <TouchableWithoutFeedback onPress={() => {}}>
              <View style={styles.modalContent}>
                <Text style={styles.modalTitle}>Cancel Booking</Text>
                <Text style={styles.modalSubtitle}>Please provide a reason for cancelling this booking</Text>
                
                <TextInput
                  style={styles.reasonInput}
                  placeholder="Enter cancellation reason..."
                  placeholderTextColor="rgba(255, 255, 255, 0.5)"
                  value={cancelReason}
                  onChangeText={setCancelReason}
                  multiline
                  numberOfLines={4}
                  textAlignVertical="top"
                  returnKeyType="done"
                  blurOnSubmit={true}
                  onSubmitEditing={Keyboard.dismiss}
                />

                <View style={styles.modalButtons}>
                  <TouchableOpacity
                    style={[styles.modalButton, styles.cancelModalButton]}
                    onPress={() => {
                      Keyboard.dismiss();
                      setShowCancelModal(false);
                      setCancelReason('');
                    }}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.cancelModalButtonText}>Back</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.modalButton, styles.confirmCancelButton]}
                    onPress={() => {
                      Keyboard.dismiss();
                      handleConfirmCancel();
                    }}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.confirmCancelButtonText}>Confirm Cancel</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </TouchableWithoutFeedback>
          </View>
        </TouchableWithoutFeedback>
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
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
    paddingBottom: Theme.spacing.xl,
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
  detailCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.xl,
    ...Theme.shadows.glass,
  },
  statusHeader: {
    marginBottom: Theme.spacing.xl,
    alignItems: 'flex-start',
  },
  statusPill: {
    borderRadius: Theme.borderRadius.sm,
    paddingVertical: 6,
    paddingHorizontal: Theme.spacing.sm,
  },
  statusText: {
    fontSize: 12,
    fontWeight: '600',
  },
  section: {
    marginBottom: Theme.spacing.lg,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    marginBottom: Theme.spacing.sm,
    opacity: 0.9,
    letterSpacing: 0.3,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Theme.spacing.sm,
    marginBottom: Theme.spacing.xs,
    paddingVertical: Theme.spacing.xs,
  },
  infoText: {
    fontSize: 16,
    fontWeight: '500',
    color: Theme.colors.textPrimary,
    flex: 1,
    opacity: 0.9,
  },
  notesContainer: {
    backgroundColor: 'rgba(0, 0, 0, 0.2)',
    borderRadius: Theme.borderRadius.md,
    padding: Theme.spacing.md,
    marginTop: Theme.spacing.xs,
  },
  notesText: {
    fontSize: 16,
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    lineHeight: 24,
  },
  actionButtonsSection: {
    flexDirection: 'row',
    gap: Theme.spacing.sm,
    marginTop: Theme.spacing.sm,
  },
  cancelButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Theme.spacing.xs,
    backgroundColor: 'rgba(255, 59, 48, 0.3)',
    borderWidth: 1,
    borderColor: '#FF3B30',
    borderRadius: Theme.borderRadius.md,
    paddingVertical: Theme.spacing.sm,
    paddingHorizontal: Theme.spacing.xs,
    minHeight: 40,
  },
  cancelButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
    flexShrink: 1,
  },
  startBookingButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Theme.spacing.xs,
    backgroundColor: '#39FF14',
    borderRadius: Theme.borderRadius.md,
    paddingVertical: Theme.spacing.sm,
    paddingHorizontal: Theme.spacing.xs,
    minHeight: 40,
  },
  flexButton: {
    flex: 1,
  },
  seeTimerButton: {
    backgroundColor: '#00B4DB',
  },
  startBookingButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
    flexShrink: 1,
  },
  modalOverlay: {
    ...Theme.modalOverlay,
    padding: Theme.spacing.lg,
  },
  modalContent: {
    ...Theme.modalContent,
  },
  modalTitle: {
    ...Theme.modalTitle,
    fontSize: 24,
    marginBottom: Theme.spacing.sm,
  },
  modalSubtitle: {
    fontSize: 14,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    marginBottom: Theme.spacing.md,
    opacity: 0.9,
  },
  reasonInput: {
    backgroundColor: 'rgba(0, 0, 0, 0.2)',
    borderRadius: Theme.borderRadius.md,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.md,
    color: Theme.colors.textPrimary,
    fontSize: 16,
    minHeight: 100,
    marginBottom: Theme.spacing.md,
  },
  modalButtons: {
    flexDirection: 'row',
    gap: Theme.spacing.sm,
  },
  modalButton: {
    flex: 1,
    paddingVertical: Theme.spacing.sm,
    paddingHorizontal: Theme.spacing.md,
    borderRadius: Theme.borderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
  },
  cancelModalButton: {
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.3)',
  },
  cancelModalButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
  },
  confirmCancelButton: {
    backgroundColor: '#FF3B30',
  },
  confirmCancelButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#FFFFFF',
  },
});

