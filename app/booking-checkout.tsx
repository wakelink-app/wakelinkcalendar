import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Modal,
  Dimensions,
  Animated,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { Theme } from '../constants/Theme';
import { alert } from '../utils/alert';
import { s, ms, hit } from '../utils/scale';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '../utils/supabase';
import { getUserProfile, type UserProfile } from '../services/profileService';
import { getCachedLocation } from '../utils/locationCache';
import { reverseGeocode as reverseGeocodeUtil } from '../utils/geocoding';
import { formatTimeToString } from '../utils/dateTime';
import { CheckoutSkeleton } from '../components/SkeletonLoader';
import { OrbitingRing } from '../components/OrbitingRing';
import type { CheckoutOwnerPreview } from '../utils/checkoutCache';
import { DrivingTimeBox } from '../components/DrivingTimeBox';
import { getPaymentMethods, PaymentMethod } from '../services/paymentMethodService';
import { openAppleMaps, openGoogleMaps } from '../utils/linkingUtils';
import { HapticTouchableOpacity } from '../components/HapticTouchableOpacity';
import { MeetHostSheet } from '../components/MeetHostSheet';
import { triggerLightPress } from '../utils/haptics';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');

interface OwnerCheckoutDetail {
  full_name: string;
  photo_url: string | null;
  total_bookings: number;
  username: string | null;
  vibe_emoji: string | null;
  about_you: string | null;
  created_at: string | null;
  role: string | null;
  online_status?: boolean;
  schedule_enabled?: boolean;
  schedule_on_time: string | null;
  schedule_off_time: string | null;
  schedule_timezone: string | null;
  owner_subscription_active: boolean;
}

function baseOwnerDetail(overrides: Partial<OwnerCheckoutDetail> = {}): OwnerCheckoutDetail {
  return {
    full_name: 'Host',
    photo_url: null,
    total_bookings: 0,
    username: null,
    vibe_emoji: null,
    about_you: null,
    created_at: null,
    role: null,
    online_status: undefined,
    schedule_enabled: undefined,
    schedule_on_time: null,
    schedule_off_time: null,
    schedule_timezone: null,
    owner_subscription_active: false,
    ...overrides,
  };
}

function userProfileToOwnerDetail(p: UserProfile): OwnerCheckoutDetail {
  return baseOwnerDetail({
    full_name: p.full_name || 'Host',
    photo_url: p.photo_url,
    total_bookings: typeof p.total_bookings === 'number' ? p.total_bookings : 0,
    username: p.username,
    vibe_emoji: p.vibe_emoji ?? null,
    about_you: p.about_you ?? null,
    created_at: p.created_at ?? null,
    role: p.role ?? null,
    online_status: p.online_status,
    schedule_enabled: p.schedule_enabled,
    schedule_on_time: p.schedule_on_time ?? null,
    schedule_off_time: p.schedule_off_time ?? null,
    schedule_timezone: p.schedule_timezone ?? null,
    owner_subscription_active: !!p.owner_subscription_active,
  });
}

function previewToOwnerDetail(preview: CheckoutOwnerPreview): OwnerCheckoutDetail {
  return baseOwnerDetail({
    full_name: preview.full_name || 'Host',
    photo_url: preview.photo_url,
    total_bookings: preview.total_bookings,
    username: preview.username ?? null,
    vibe_emoji: preview.vibe_emoji ?? null,
    about_you: preview.about_you ?? null,
    created_at: preview.created_at ?? null,
    role: preview.role ?? null,
    online_status: preview.online_status,
    schedule_enabled: preview.schedule_enabled,
    schedule_on_time: preview.schedule_on_time ?? null,
    schedule_off_time: preview.schedule_off_time ?? null,
    schedule_timezone: preview.schedule_timezone ?? null,
    owner_subscription_active: !!preview.owner_subscription_active,
  });
}

export default function BookingCheckoutScreen() {
  const params = useLocalSearchParams();
  const listingId = params.listingId as string;
  const ownerId = params.ownerId as string;
  const startTime = params.startTime as string;
  const durationMinutes = parseInt(params.durationMinutes as string, 10) || 60;
  const selectedType = params.selectedType as string;
  const pickupLatParam = params.pickupLat as string;
  const pickupLngParam = params.pickupLng as string;
  
  const insets = useSafeAreaInsets();
  const [listing, setListing] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isProcessing, setIsProcessing] = useState(false);
  const [userName, setUserName] = useState<string>('');
  const [userId, setUserId] = useState<string>('');
  const [showPhotoViewer, setShowPhotoViewer] = useState(false);
  const [currentPhotoIndex, setCurrentPhotoIndex] = useState(0);
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const [address, setAddress] = useState<string>('Loading address...');
  const [isLoadingAddress, setIsLoadingAddress] = useState(true);
  const [selectedPickupLocation, setSelectedPickupLocation] = useState<{ latitude: number; longitude: number } | null>(null);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>([]);
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<PaymentMethod | null>(null);
  const [holdId, setHoldId] = useState<string | null>(null);
  const isSubmittingRef = useRef(false);
  const [ownerDetail, setOwnerDetail] = useState<OwnerCheckoutDetail | null>(null);
  const [showOwnerInfoSheet, setShowOwnerInfoSheet] = useState(false);
  /** Full-screen photo from checkout row only (separate Modal). */
  const [showOwnerPhotoViewer, setShowOwnerPhotoViewer] = useState(false);
  const ownerName = ownerDetail?.full_name ?? 'Host';
  const ownerPhotoUrl = ownerDetail?.photo_url ?? null;
  const ownerTotalBookings = ownerDetail?.total_bookings ?? 0;

  const hydrateOwnerFromListing = useCallback(
    async (listingRow: any, preview?: CheckoutOwnerPreview) => {
      if (preview) {
        setOwnerDetail(previewToOwnerDetail(preview));
        return;
      }
      const oid = (ownerId as string | undefined) || listingRow?.owner_id;
      if (!oid) {
        setOwnerDetail(baseOwnerDetail());
        return;
      }
      try {
        const p = await getUserProfile(oid);
        if (p) {
          setOwnerDetail(userProfileToOwnerDetail(p));
        } else {
          setOwnerDetail(baseOwnerDetail());
        }
      } catch {
        setOwnerDetail(baseOwnerDetail());
      }
    },
    [ownerId]
  );

  const meetHostProfileForSheet = useMemo(() => {
    const d = ownerDetail ?? baseOwnerDetail();
    return {
      full_name: d.full_name,
      photo_url: d.photo_url,
      total_bookings: d.total_bookings,
      username: d.username,
      vibe_emoji: d.vibe_emoji,
      created_at: d.created_at,
    };
  }, [ownerDetail]);

  const hours = Math.ceil(durationMinutes / 60);

  /** Map Stripe decline_code to simple user-friendly reason */
  const getDeclineReason = (declineCode?: string, errMsg?: string): string => {
    const code = (declineCode || errMsg || '').toLowerCase();
    if (code.includes('insufficient') || code.includes('balance_insufficient')) return 'Not enough funds.';
    if (code.includes('expired_card')) return 'Card has expired.';
    if (code.includes('incorrect_cvc') || code.includes('invalid_cvc')) return 'Incorrect security code.';
    if (code.includes('lost_card') || code.includes('stolen_card')) return 'Card reported lost or stolen.';
    if (code.includes('do_not_honor')) return 'Card was declined by your bank.';
    if (code.includes('generic') || code.includes('card_declined')) return 'Card was declined.';
    return 'Please try another card.';
  };

  /** Map backend/technical errors to user-facing messages. Card declined uses title "Card declined" and simple reason. */
  const showUserError = (key: 'sign_in' | 'unavailable' | 'add_card' | 'card_declined' | 'generic', debugDetail?: string, declineReason?: string) => {
    if (key === 'card_declined') {
      const msg = declineReason || getDeclineReason(undefined, debugDetail);
      alert('Card declined', msg);
      return;
    }
    const messages: Record<string, string> = {
      sign_in: 'Please sign in to continue.',
      unavailable: 'This booking is unavailable right now.',
      add_card: 'Please add a card to continue.',
      generic: 'Something went wrong. Please try again.',
    };
    let msg = messages[key];
    if (key === 'generic' && __DEV__ && debugDetail) {
      msg += `\n\n[Dev] ${debugDetail}`;
    }
    alert('Error', msg);
  };
  const price = listing ? (listing.price_per_hour * hours) : 0;

  useEffect(() => {
    fadeAnim.setValue(0);
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once on mount; params identify checkout session
  }, []);

  const loadData = async () => {
    try {
      setIsLoading(true);

      // Check for cached data first (preloaded from view-listing page)
      const { getCachedCheckoutData } = await import('../utils/checkoutCache');
      const cachedData = getCachedCheckoutData(listingId, pickupLatParam, pickupLngParam);
      
      if (cachedData) {
        console.log('[Booking Checkout] Using cached data');
        setListing(cachedData.listing);
        setUserId(cachedData.userId);
        setUserName(cachedData.userName);
        setAddress(cachedData.address);
        setIsLoadingAddress(false);
        setSelectedPickupLocation(cachedData.pickupLocation);
        setPaymentMethods(cachedData.paymentMethods);
        if (cachedData.paymentMethods.length > 0) {
          const defaultMethod = cachedData.paymentMethods.find(m => m.isDefault) || cachedData.paymentMethods[0];
          setSelectedPaymentMethod(defaultMethod);
        }
        await hydrateOwnerFromListing(cachedData.listing, cachedData.ownerPreview);
        setIsLoading(false);
        // Fade in animation when content is loaded
        Animated.timing(fadeAnim, {
          toValue: 1,
          duration: 400,
          useNativeDriver: true,
        }).start();
        // Do NOT reserve time slot yet; only reserve on Confirm & Pay
        return;
      }

      // No cache available, load data normally
      console.log('[Booking Checkout] Loading data (no cache)');

      // Load user profile
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        setUserId(user.id);
        const profile = await getUserProfile(user.id);
        if (profile?.full_name) {
          setUserName(profile.full_name);
        }
      }

      // Load listing details
      const { data, error } = await supabase
        .from('owner_listings')
        .select('*')
        .eq('id', listingId)
        .single();

      if (error) {
        console.error('[Booking Checkout] Error loading listing:', error);
        alert('Error', 'Failed to load listing details');
        router.back();
        return;
      }

      setListing(data);
      await hydrateOwnerFromListing(data);

      // Set pickup location from params
      if (pickupLatParam && pickupLngParam) {
        const pinLat = parseFloat(pickupLatParam);
        const pinLng = parseFloat(pickupLngParam);
        
        if (!isNaN(pinLat) && !isNaN(pinLng)) {
          const location = { latitude: pinLat, longitude: pinLng };
          setSelectedPickupLocation(location);
          await reverseGeocode(pinLat, pinLng);
        }
      }

      // Load payment methods
      const methods = await getPaymentMethods();
      setPaymentMethods(methods);
      if (methods.length > 0) {
        const defaultMethod = methods.find(m => m.isDefault) || methods[0];
        setSelectedPaymentMethod(defaultMethod);
      } else {
        // No payment methods - show helpful message
        console.warn('[Booking Checkout] No payment methods found');
      }
    } catch (error) {
      console.error('[Booking Checkout] Error loading data:', error);
      alert('Error', 'Failed to load booking details');
      router.back();
    } finally {
      setIsLoading(false);
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 400,
        useNativeDriver: true,
      }).start();
    }
  };

  const createHold = async (): Promise<string | null> => {
    if (!listingId || !startTime) return null;

    try {
      const startDate = new Date(startTime);
      const endDate = new Date(startDate.getTime() + durationMinutes * 60000);

      const { data, error } = await supabase.rpc('reserve_slot', {
        p_listing_id: listingId,
        p_start_time: startDate.toISOString(),
        p_end_time: endDate.toISOString(),
      });

      if (error || !data?.success) {
        if (__DEV__) console.log('[Checkout] reserve_slot failed:', error?.message || data?.error);
        alert('Error', 'This booking is unavailable right now.', [
          { text: 'OK', onPress: () => router.back() },
        ]);
        return null;
      }

      setHoldId(data.hold_id);
      return data.hold_id as string;
    } catch (err: any) {
      if (__DEV__) console.log('[Checkout] reserve_slot error:', err?.message);
      alert('Error', 'This booking is unavailable right now.', [
        { text: 'OK', onPress: () => router.back() },
      ]);
      return null;
    }
  };

  const reverseGeocode = async (lat: number, lng: number) => {
    try {
      setIsLoadingAddress(true);
      const fullAddress = await reverseGeocodeUtil(lat, lng);
      setAddress(fullAddress);
    } catch (error) {
      console.error('[Booking Checkout] Error reverse geocoding:', error);
      setAddress('Address not available');
    } finally {
      setIsLoadingAddress(false);
    }
  };

  const handleOpenAppleMaps = () => {
    if (!selectedPickupLocation) return;
    openAppleMaps(selectedPickupLocation.latitude, selectedPickupLocation.longitude);
  };

  const handleOpenGoogleMaps = () => {
    if (!selectedPickupLocation) return;
    openGoogleMaps(selectedPickupLocation.latitude, selectedPickupLocation.longitude);
  };

  const handleConfirmAndPay = async () => {
    // 1. Validate payment method
    if (!selectedPaymentMethod) {
      showUserError('add_card');
      return;
    }

    // 2. Prevent duplicate submission
    if (isSubmittingRef.current || isProcessing) return;
    isSubmittingRef.current = true;
    setIsProcessing(true);

    const API_URL = process.env.EXPO_PUBLIC_API_URL;
    const cancelPaymentIntent = async (paymentIntentId: string | null) => {
      if (!paymentIntentId || !API_URL) return;
      try {
        await fetch(`${API_URL}/api/payments/cancel-payment-intent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ payment_intent_id: paymentIntentId }),
        }).catch(() => {});
      } catch (_) {}
    };

    const cancelRideHold = async (rideId: string | null) => {
      await cancelPaymentIntent(rideId);
    };

    try {
      // 3. Get authenticated renter
      const { data: authData } = await supabase.auth.getUser();
      const authUser = authData?.user;
      const renterId = authUser?.id;
      if (!renterId) {
        showUserError('sign_in');
        return;
      }

      // 4. Validate listing exists
      if (!listing || !listingId) {
        showUserError('unavailable');
        return;
      }

      // 5. Ensure renter profile exists in user_profiles (backend requires this for payment)
      // Upsert from auth - RLS allows users to insert/update their own row
      const { error: upsertErr } = await supabase.from('user_profiles').upsert(
        {
          id: renterId,
          email: authUser?.email || '',
          full_name: authUser?.user_metadata?.full_name || authUser?.user_metadata?.name || (authUser?.email?.split('@')[0] ?? ''),
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      );
      if (upsertErr && __DEV__) {
        console.warn('[Checkout] Profile upsert (non-fatal):', upsertErr.message);
      }

      if (!API_URL || !API_URL.startsWith('http')) {
        showUserError('generic', 'API_URL not configured');
        return;
      }

      const tempBookingId = `temp_${renterId}_${Date.now()}`;
      const rideAmountCents = Math.round(price * 100);
      let ridePaymentIntentId: string | null = null;

      if (rideAmountCents <= 0) {
        showUserError('generic', 'Invalid checkout amount');
        return;
      }

      const rideRes = await fetch(`${API_URL}/api/payments/create-payment-intent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          request_id: tempBookingId,
          amount: rideAmountCents,
          renter_id: renterId,
          owner_id: ownerId || listing?.owner_id,
          payment_method_id: selectedPaymentMethod.id,
          currency: 'usd',
          idempotency_key: `ride_${tempBookingId}_${Date.now()}`,
          metadata: { booking_id: tempBookingId, renter_id: renterId, type: 'ride_payment' },
        }),
      });
      const rideData = await rideRes.json().catch(() => ({}));
      if (!rideRes.ok) {
        const errMsg = String(rideData.error || rideData.message || '').toLowerCase();
        if (errMsg.includes('insufficient') || errMsg.includes('card_declined') || errMsg.includes('declined')) {
          const reason = getDeclineReason(rideData.decline_code, rideData.error);
          showUserError('card_declined', undefined, reason);
        } else {
          showUserError('generic', `Ride payment: ${rideRes.status} - ${JSON.stringify(rideData).slice(0, 100)}`);
        }
        return;
      }
      const ridePi = rideData.paymentIntentId || rideData.payment_intent_id;
      if (!ridePi) {
        showUserError('generic', 'Ride payment: no payment intent ID returned');
        return;
      }
      ridePaymentIntentId = ridePi;

      // 8. Reserve time slot (createHold shows its own alert if slot unavailable)
      const finalHoldId = await createHold();
      if (!finalHoldId) {
        await cancelRideHold(ridePaymentIntentId);
        return;
      }
      setHoldId(finalHoldId);

      // 9. Confirm booking from hold
      const { data: confirmResult, error: confirmError } = await supabase.rpc('confirm_booking', {
        p_hold_id: finalHoldId,
        p_payment_intent_id: ridePaymentIntentId,
        p_deposit_payment_intent_id: null,
        p_pickup_address: address && address !== 'Address not available' ? address : null,
        p_pickup_latitude: selectedPickupLocation?.latitude || null,
        p_pickup_longitude: selectedPickupLocation?.longitude || null,
      });

      if (confirmError || !confirmResult?.success) {
        await cancelRideHold(ridePaymentIntentId);
        showUserError('generic', `Confirm booking: ${confirmError?.message || confirmResult?.error || 'unknown'}`);
        return;
      }

      // 10. Success - navigate to booking confirmed
      const endDate = new Date(new Date(startTime).getTime() + durationMinutes * 60000);
      router.replace({
        pathname: '/booking-confirmed',
        params: {
          bookingId: confirmResult.booking_id || holdId,
          listingId: listingId,
          listingName: listing.name,
          startTime: startTime,
          endTime: endDate.toISOString(),
          address: address,
          pickupLat: selectedPickupLocation?.latitude?.toString(),
          pickupLng: selectedPickupLocation?.longitude?.toString(),
          ownerId: ownerId,
          ownerName: ownerName,
        },
      });
    } catch (err: any) {
      showUserError('generic', err?.message || String(err));
    } finally {
      isSubmittingRef.current = false;
      setIsProcessing(false);
    }
  };

  const checkoutTimeRangeLabel = useMemo(() => {
    if (!startTime) return '';
    try {
      const start = new Date(startTime);
      if (Number.isNaN(start.getTime())) return '';
      const end = new Date(start.getTime() + durationMinutes * 60000);
      const opts: Intl.DateTimeFormatOptions = {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      };
      const a = start.toLocaleString('en-US', opts);
      const b = end.toLocaleString('en-US', opts);
      return `${a} – ${b}`;
    } catch {
      return '';
    }
  }, [startTime, durationMinutes]);

  if (isLoading) {
    return (
      <LinearGradient
        colors={Theme.gradients.miamiOcean as [string, string, string]}
        style={styles.container}
      >
        <CheckoutSkeleton />
      </LinearGradient>
    );
  }

  if (!listing) {
    return null;
  }

  return (
    <LinearGradient
      colors={Theme.gradients.miamiOcean as [string, string, string]}
      style={styles.container}
    >
      <Animated.View style={[styles.contentWrapper, { opacity: fadeAnim }]}>
        <View style={[styles.header, { paddingTop: insets.top + s(16) }]}>
          <TouchableOpacity
            onPress={() => router.back()}
            style={styles.backButton}
            activeOpacity={0.7}
          >
            <Ionicons name="arrow-back" size={s(24)} color="#FFFFFF" />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Checkout</Text>
          <View style={styles.backButton} />
        </View>

        <ScrollView style={styles.contentContainer} showsVerticalScrollIndicator={false}>
          {/* Jet Ski Card */}
          <View style={styles.card}>
            <View style={styles.jetSkiContent}>
              <TouchableOpacity
                style={styles.jetSkiImageContainer}
                onPress={() => {
                  if (listing.photos && listing.photos.length > 0) {
                    setCurrentPhotoIndex(0);
                    setShowPhotoViewer(true);
                  }
                }}
                activeOpacity={0.8}
              >
                {listing.photos && listing.photos.length > 0 ? (
                  <>
                    <Image
                      source={{ uri: listing.photos[0] }}
                      style={styles.jetSkiImage}
                      contentFit="cover"
                    />
                    <View style={styles.photoTapLabel}>
                      <Text style={styles.photoTapLabelText}>Tap to view</Text>
                    </View>
                  </>
                ) : (
                  <View style={styles.jetSkiImagePlaceholder}>
                    <Ionicons name="image-outline" size={s(32)} color="rgba(255, 255, 255, 0.5)" />
                  </View>
                )}
              </TouchableOpacity>
              <View style={styles.jetSkiInfo}>
                <Text style={styles.jetSkiName}>{listing.name || 'Jet Ski Rental'}</Text>
                {listing.tier && (
                  <View style={[
                    styles.tierBadge,
                    listing.tier === 'grande' && styles.tierBadgeGrande,
                    listing.tier === 'lux' && styles.tierBadgeLux,
                    listing.tier === 'standard' && styles.tierBadgeStandard,
                  ]}>
                    <Text style={styles.tierBadgeText}>
                      {listing.tier === 'grande' ? 'Grande' : 
                       listing.tier === 'lux' ? 'Lux' : 'Standard'}
                    </Text>
                  </View>
                )}
              </View>
            </View>
          </View>

          {/* Time & Duration Card */}
          <View style={styles.card}>
            <View style={styles.infoRow}>
              <Ionicons name="time-outline" size={s(20)} color="#00D4FF" />
              <View style={styles.infoContent}>
                <Text style={styles.infoLabel}>Time & Duration</Text>
                <Text style={styles.infoValue} numberOfLines={2}>
                  {checkoutTimeRangeLabel || '—'}
                </Text>
                <Text style={styles.infoSubtext}>
                  {hours} {hours === 1 ? 'hour' : 'hours'}
                </Text>
              </View>
            </View>
          </View>

          {/* Pickup Location Card */}
          <View style={styles.card}>
            <View style={styles.infoRow}>
              <Ionicons name="location-outline" size={s(20)} color="#00D4FF" />
              <View style={styles.infoContent}>
                <Text style={styles.infoLabel}>Pickup Location</Text>
                {isLoadingAddress ? (
                  <ActivityIndicator size="small" color="#00D4FF" style={styles.addressLoader} />
                ) : (
                  <Text style={styles.infoValue} numberOfLines={2}>{address}</Text>
                )}
                {selectedPickupLocation && (
                  <DrivingTimeBox destination={{ lat: selectedPickupLocation.latitude, lng: selectedPickupLocation.longitude }} />
                )}
                <View style={styles.mapButtonsContainer}>
                  <HapticTouchableOpacity
                    style={[styles.mapButton, styles.appleMapButton]}
                    onPress={handleOpenAppleMaps}
                    activeOpacity={0.85}
                  >
                    <View style={styles.mapButtonGlass}>
                      <Ionicons name="map-outline" size={s(16)} color="#FFFFFF" />
                      <Text style={styles.mapButtonText}>Apple Maps</Text>
                    </View>
                  </HapticTouchableOpacity>
                  <HapticTouchableOpacity
                    style={[styles.mapButton, styles.googleMapButton]}
                    onPress={handleOpenGoogleMaps}
                    activeOpacity={0.85}
                  >
                    <View style={styles.mapButtonGlass}>
                      <Ionicons name="map-outline" size={s(16)} color="#FFFFFF" />
                      <Text style={styles.mapButtonText}>Google Maps</Text>
                    </View>
                  </HapticTouchableOpacity>
                </View>
              </View>
            </View>
          </View>

          {/* Payment Method Card */}
          <View style={styles.card}>
            <View style={styles.infoRow}>
              <Ionicons name="card-outline" size={s(20)} color="#00D4FF" />
              <View style={styles.infoContent}>
                <Text style={styles.infoLabel}>Payment Method</Text>
                {selectedPaymentMethod ? (
                  <View style={styles.paymentMethodRow}>
                    <Ionicons name="card" size={s(20)} color="#FFFFFF" />
                    <Text style={styles.paymentMethodText}>
                      •••• {selectedPaymentMethod.card.last4} {selectedPaymentMethod.card.brand}
                    </Text>
                  </View>
                ) : (
                  <Text style={styles.infoValue}>No payment method</Text>
                )}
              </View>
            </View>
          </View>

          {/* Host: tap card for host snapshot sheet */}
          <TouchableOpacity
            style={[styles.card, styles.hostCardCompact]}
            onPress={() => {
              triggerLightPress();
              setShowOwnerInfoSheet(true);
              if (listing) {
                void hydrateOwnerFromListing(listing);
              }
            }}
            activeOpacity={0.92}
          >
            <View style={styles.infoRow}>
              <Ionicons name="person-circle-outline" size={s(18)} color="#00D4FF" />
              <View style={styles.infoContent}>
                <Text style={[styles.infoLabel, styles.hostInfoLabel]}>Your host</Text>
                <View style={styles.ownerCheckoutRow}>
                  <View style={styles.ownerCheckoutRingWrap}>
                    <TouchableOpacity
                      style={styles.ownerCheckoutAvatarOuter}
                      activeOpacity={ownerPhotoUrl ? 0.88 : 1}
                      disabled={!ownerPhotoUrl}
                      onPress={() => {
                        if (ownerPhotoUrl) setShowOwnerPhotoViewer(true);
                      }}
                    >
                      <View style={styles.ownerCheckoutAvatarContainer} pointerEvents="box-none">
                        <OrbitingRing passThroughTouches bookingCount={ownerTotalBookings} size={s(40)} />
                        <View style={styles.ownerCheckoutAvatar}>
                          {ownerPhotoUrl ? (
                            <Image
                              source={{ uri: ownerPhotoUrl }}
                              style={styles.ownerCheckoutAvatarImage}
                              contentFit="cover"
                            />
                          ) : (
                            <Ionicons name="person" size={s(18)} color={Theme.colors.textPrimary} />
                          )}
                        </View>
                      </View>
                    </TouchableOpacity>
                  </View>
                  <View style={styles.ownerCheckoutTextCol}>
                    <Text style={styles.ownerCheckoutName} numberOfLines={2}>
                      {ownerName}
                    </Text>
                    <Text style={styles.ownerCheckoutBookings}>
                      {ownerTotalBookings === 1 ? '1 total booking' : `${ownerTotalBookings} total bookings`}
                    </Text>
                    <Text style={styles.ownerCheckoutTapHint}>Tap for host card</Text>
                  </View>
                </View>
              </View>
            </View>
          </TouchableOpacity>

          {/* Price Breakdown Card */}
          <View style={[styles.card, styles.priceCard]}>
            <View style={styles.infoRow}>
              <Ionicons name="cash-outline" size={s(20)} color="#00FF88" />
              <View style={styles.infoContent}>
                <Text style={styles.infoLabel}>Price Breakdown</Text>
                <View style={styles.priceRow}>
                  <Text style={styles.priceLabel}>Rental</Text>
                  <Text style={styles.priceAmount}>${price.toFixed(2)}</Text>
                </View>
                <View style={styles.totalRow}>
                  <Text style={styles.totalLabel}>Total charged now</Text>
                  <Text style={styles.priceValue}>${price.toFixed(2)}</Text>
                </View>
              </View>
            </View>
          </View>
        </ScrollView>

        {/* Confirm & Pay Button */}
        <View style={[styles.footer, { paddingBottom: insets.bottom + s(16) }]}>
          {!selectedPaymentMethod && (
            <Text style={styles.statusMessage}>
              Please add a payment method to continue
            </Text>
          )}
          <TouchableOpacity
            style={[styles.confirmButton, (isProcessing || !selectedPaymentMethod) && styles.confirmButtonDisabled]}
            onPress={handleConfirmAndPay}
            disabled={isProcessing || !selectedPaymentMethod}
            activeOpacity={0.8}
          >
            {isProcessing ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={styles.confirmButtonText}>Confirm & Pay</Text>
            )}
          </TouchableOpacity>
        </View>
      </Animated.View>

      {/* Full Screen Photo Viewer Modal */}
      <Modal
        visible={showPhotoViewer}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setShowPhotoViewer(false)}
        statusBarTranslucent={true}
        presentationStyle="overFullScreen"
      >
        <View style={styles.photoViewerOverlay}>
          <TouchableOpacity
            style={[styles.photoViewerCloseButton, { top: insets.top + s(16) }]}
            onPress={() => setShowPhotoViewer(false)}
            activeOpacity={0.7}
          >
            <Ionicons name="close" size={s(24)} color="#FFFFFF" />
          </TouchableOpacity>
          {listing.photos && listing.photos.length > 0 && (
            <>
              <ScrollView
                horizontal
                pagingEnabled
                showsHorizontalScrollIndicator={false}
                onMomentumScrollEnd={(e) => {
                  const index = Math.round(e.nativeEvent.contentOffset.x / SCREEN_WIDTH);
                  setCurrentPhotoIndex(index);
                }}
                style={styles.photoViewerScroll}
              >
                {listing.photos.map((photo: string, index: number) => (
                  <Image
                    key={index}
                    source={{ uri: photo }}
                    style={styles.fullScreenPhoto}
                    contentFit="contain"
                  />
                ))}
              </ScrollView>
              {listing.photos.length > 1 && (
                <View style={styles.photoViewerIndicator}>
                  {listing.photos.map((_: string, index: number) => (
                    <View
                      key={index}
                      style={[
                        styles.photoViewerDot,
                        index === currentPhotoIndex && styles.photoViewerDotActive,
                      ]}
                    />
                  ))}
                </View>
              )}
            </>
          )}
        </View>
      </Modal>

      <MeetHostSheet
        visible={showOwnerInfoSheet}
        onClose={() => setShowOwnerInfoSheet(false)}
        profile={meetHostProfileForSheet}
      />

      {/* Full-screen host photo from checkout row (host sheet uses in-modal overlay instead). */}
      <Modal
        visible={showOwnerPhotoViewer}
        transparent
        animationType="fade"
        onRequestClose={() => setShowOwnerPhotoViewer(false)}
        statusBarTranslucent
        presentationStyle="overFullScreen"
      >
        <View style={styles.photoViewerOverlay}>
          <TouchableOpacity
            style={[styles.photoViewerCloseButton, { top: insets.top + s(16) }]}
            onPress={() => setShowOwnerPhotoViewer(false)}
            activeOpacity={0.7}
          >
            <Ionicons name="close" size={s(24)} color="#FFFFFF" />
          </TouchableOpacity>
          {ownerPhotoUrl ? (
            <View style={styles.ownerFullScreenPhotoWrap}>
              <Image
                source={{ uri: ownerPhotoUrl }}
                style={styles.ownerFullScreenPhoto}
                contentFit="contain"
                transition={0}
              />
            </View>
          ) : null}
        </View>
      </Modal>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  contentWrapper: {
    flex: 1,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: s(24),
    paddingBottom: s(16),
  },
  backButton: {
    width: s(40),
    height: s(40),
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: ms(20),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    letterSpacing: 0.3,
  },
  contentContainer: {
    flex: 1,
    paddingHorizontal: s(24),
    paddingTop: s(16),
  },
  card: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(20),
    borderWidth: s(2),
    borderColor: '#00D4FF',
    padding: s(14),
    marginBottom: s(12),
    minHeight: s(55),
    ...Theme.shadows.glass,
  },
  priceCard: {
    borderColor: '#00FF88',
  },
  infoRow: {
    flexDirection: 'row',
    gap: s(12),
    alignItems: 'flex-start',
  },
  infoContent: {
    flex: 1,
    minWidth: 0,
  },
  infoLabel: {
    fontSize: ms(12),
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: s(6),
  },
  infoValue: {
    fontSize: ms(16),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    marginBottom: s(4),
  },
  infoSubtext: {
    fontSize: ms(13),
    fontWeight: '400',
    color: Theme.colors.textTertiary,
    marginTop: s(2),
  },
  addressLoader: {
    marginVertical: s(8),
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
  priceValue: {
    fontSize: ms(32),
    fontWeight: '800',
    color: '#00FF88',
    marginBottom: s(4),
  },
  priceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: s(8),
  },
  priceLabel: {
    fontSize: ms(14),
    color: Theme.colors.textSecondary,
  },
  priceAmount: {
    fontSize: ms(16),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: s(8),
    paddingTop: s(8),
    borderTopWidth: s(1),
    borderTopColor: 'rgba(255, 255, 255, 0.1)',
  },
  totalLabel: {
    fontSize: ms(16),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
  },
  footer: {
    paddingHorizontal: s(24),
    paddingTop: s(16),
    borderTopWidth: s(1),
    borderTopColor: 'rgba(255, 255, 255, 0.1)',
  },
  confirmButton: {
    backgroundColor: '#00D4FF',
    borderRadius: s(16),
    paddingVertical: s(18),
    paddingHorizontal: s(32),
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: hit(56),
    ...Theme.shadows.button,
  },
  confirmButtonDisabled: {
    opacity: 0.6,
  },
  confirmButtonText: {
    fontSize: ms(18),
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 0.5,
  },
  jetSkiContent: {
    flexDirection: 'row',
    gap: s(16),
    alignItems: 'center',
  },
  jetSkiImageContainer: {
    width: s(120),
    height: s(120),
    borderRadius: s(16),
    overflow: 'hidden',
    backgroundColor: 'rgba(0, 0, 0, 0.3)',
    borderWidth: s(1),
    borderColor: 'rgba(255, 255, 255, 0.15)',
    position: 'relative',
  },
  jetSkiImage: {
    width: '100%',
    height: '100%',
  },
  photoTapLabel: {
    position: 'absolute',
    top: s(8),
    left: s(8),
    right: s(8),
    alignItems: 'center',
  },
  photoTapLabelText: {
    fontSize: ms(11),
    fontWeight: '500',
    color: 'rgba(255, 255, 255, 0.6)',
    textShadowColor: 'rgba(0, 0, 0, 0.5)',
    textShadowOffset: { width: 0, height: s(1) },
    textShadowRadius: s(2),
    letterSpacing: 0.3,
  },
  jetSkiImagePlaceholder: {
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.2)',
  },
  jetSkiInfo: {
    flex: 1,
    gap: s(10),
  },
  jetSkiName: {
    fontSize: ms(20),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
  },
  tierBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: s(12),
    paddingVertical: s(6),
    borderRadius: s(8),
    borderWidth: s(1),
  },
  tierBadgeStandard: {
    backgroundColor: 'rgba(0, 180, 219, 0.2)',
    borderColor: '#00B4DB',
  },
  tierBadgeLux: {
    backgroundColor: 'rgba(255, 215, 0, 0.2)',
    borderColor: '#FFD700',
  },
  tierBadgeGrande: {
    backgroundColor: 'rgba(0, 255, 127, 0.2)',
    borderColor: '#00FF7F',
  },
  tierBadgeText: {
    fontSize: ms(12),
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: 0.3,
  },
  paymentMethodRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(8),
    marginBottom: s(8),
  },
  paymentMethodText: {
    fontSize: ms(16),
    fontWeight: '600',
    color: Theme.colors.textPrimary,
  },
  hostCardCompact: {
    paddingVertical: s(10),
    paddingHorizontal: s(12),
    marginBottom: s(10),
    minHeight: 0,
  },
  hostInfoLabel: {
    fontSize: ms(11),
    marginBottom: s(3),
  },
  ownerCheckoutRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(10),
    marginTop: s(2),
  },
  ownerCheckoutRingWrap: {
    width: s(72),
    height: s(72),
    alignItems: 'center',
    justifyContent: 'center',
  },
  ownerCheckoutAvatarOuter: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  ownerCheckoutAvatarContainer: {
    width: s(40),
    height: s(40),
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ownerCheckoutAvatar: {
    width: s(40),
    height: s(40),
    borderRadius: s(20),
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: s(1),
    borderColor: 'rgba(255, 255, 255, 0.2)',
    overflow: 'hidden',
    zIndex: 1,
  },
  ownerCheckoutAvatarImage: {
    width: '100%',
    height: '100%',
  },
  ownerCheckoutTextCol: {
    flex: 1,
    minWidth: 0,
    gap: s(2),
  },
  ownerCheckoutName: {
    fontSize: ms(15),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
  },
  ownerCheckoutBookings: {
    fontSize: ms(12),
    fontWeight: '500',
    color: Theme.colors.textSecondary,
  },
  ownerCheckoutTapHint: {
    fontSize: ms(10),
    fontWeight: '600',
    color: Theme.colors.textTertiary,
    marginTop: s(4),
    letterSpacing: 0.2,
  },
  ownerFullScreenPhotoWrap: {
    flex: 1,
    width: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: s(16),
    paddingTop: s(56),
    paddingBottom: s(24),
  },
  ownerFullScreenPhoto: {
    width: SCREEN_WIDTH - s(32),
    maxWidth: '100%',
    height: SCREEN_HEIGHT * 0.72,
    maxHeight: '100%',
  },
  photoViewerOverlay: {
    flex: 1,
    width: '100%',
    height: '100%',
    backgroundColor: '#000000',
    justifyContent: 'center',
    alignItems: 'center',
  },
  photoViewerCloseButton: {
    position: 'absolute',
    left: s(32),
    width: s(44),
    height: s(44),
    borderRadius: s(22),
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 100,
    borderWidth: s(1),
    borderColor: 'rgba(255, 255, 255, 0.3)',
  },
  photoViewerScroll: {
    width: '100%',
    height: '100%',
  },
  fullScreenPhoto: {
    width: SCREEN_WIDTH,
    height: '100%',
    paddingHorizontal: s(24),
    paddingVertical: s(40),
  },
  photoViewerIndicator: {
    position: 'absolute',
    bottom: s(40),
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: s(8),
  },
  photoViewerDot: {
    width: s(8),
    height: s(8),
    borderRadius: s(4),
    backgroundColor: 'rgba(255, 255, 255, 0.4)',
  },
  photoViewerDotActive: {
    backgroundColor: '#FFFFFF',
    width: s(24),
  },
  statusMessage: {
    fontSize: ms(14),
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    textAlign: 'center',
    marginBottom: s(8),
    paddingHorizontal: s(16),
  },
});

