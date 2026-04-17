import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
} from 'react-native';
import Animated, { useSharedValue, useAnimatedStyle, withTiming, Easing } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Theme } from '../constants/Theme';
import { alert, REFUND_SETTLEMENT_NOTE } from '../utils/alert';
import { WaveAnimation } from '../components/WaveAnimation';
import { AnimatedLoadingSpinner } from '../components/AnimatedLoadingSpinner';
import { PaymentsSkeleton } from '../components/SkeletonLoader';
import { useHapticPress } from '../hooks/useHapticPress';
import { triggerLightPress } from '../utils/haptics';
import {
  getPaymentMethods,
  removePaymentMethod,
  PaymentMethod,
} from '../services/paymentMethodService';
import { supabase } from '../utils/supabase';
import { s, ms, hit } from '../utils/scale';
import * as WebBrowser from 'expo-web-browser';
import { getUserProfile, updateUserProfile } from '../services/profileService';
import { updateCachedOwnerSubscriptionActive } from '../utils/profileCache';
import { getCachedPaymentMethods } from '../utils/paymentMethodCache';

// Complete auth session when app resumes
WebBrowser.maybeCompleteAuthSession();

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

const API_URL = process.env.EXPO_PUBLIC_API_URL || '';

export default function PaymentsScreen() {
  const router = useRouter();
  // Initialize from cache for instant display
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>(() => getCachedPaymentMethods());
  const [loading, setLoading] = useState(() => getCachedPaymentMethods().length === 0);
  const [heldAmount, setHeldAmount] = useState<number>(0);
  const [loadingHeldAmount, setLoadingHeldAmount] = useState(true);
  const [isRefunding, setIsRefunding] = useState(false);
  const [subscription, setSubscription] = useState<{
    active: boolean;
    subscriptionId: string | null;
    status: string | null;
    expiresAt: string | null;
  } | null>(null);
  const [loadingSubscription, setLoadingSubscription] = useState(() => {
    // Only show loading if we don't have cached payment methods (subscription loads with profile)
    return getCachedPaymentMethods().length === 0;
  });
  const [hasLoadedOnce, setHasLoadedOnce] = useState(() => getCachedPaymentMethods().length > 0);
  const insets = useSafeAreaInsets();

  // Fade-in animation for content
  const contentOpacity = useSharedValue(0);
  
  // Fade-in animation for escrow amount (starts at 0.4 to match loading grey, fades to 1.0)
  const escrowAmountOpacity = useSharedValue(0.4);
  
  // Initialize opacity based on whether we have data
  useEffect(() => {
    if (hasLoadedOnce) {
      contentOpacity.value = 1;
    }
  }, [hasLoadedOnce]);

  useEffect(() => {
    // Fade in when content loads (only on first load)
    if (hasLoadedOnce || (!loading && !loadingHeldAmount && !loadingSubscription)) {
      contentOpacity.value = withTiming(1, {
        duration: 400,
        easing: Easing.out(Easing.ease),
      });
    } else {
      // Reset opacity when loading starts
      contentOpacity.value = 0;
    }
  }, [hasLoadedOnce, loading, loadingHeldAmount, loadingSubscription]);

  // Fade in escrow amount when it loads (from grey 0.4 to full white 1.0)
  useEffect(() => {
    if (!loadingHeldAmount && heldAmount !== undefined) {
      escrowAmountOpacity.value = withTiming(1, {
        duration: 400,
        easing: Easing.out(Easing.ease),
      });
    } else {
      // Reset to grey loading state
      escrowAmountOpacity.value = 0.4;
    }
  }, [loadingHeldAmount, heldAmount]);

  const contentAnimatedStyle = useAnimatedStyle(() => ({
    opacity: contentOpacity.value,
  }));

  const escrowAmountAnimatedStyle = useAnimatedStyle(() => {
    // Interpolate from 0.4 (grey) to 1.0 (full white)
    // This creates a smooth fade from the loading grey state
    const opacity = escrowAmountOpacity.value;
    return {
      opacity: opacity,
    };
  });

  const loadPaymentMethods = useCallback(async () => {
    try {
      const methods = await getPaymentMethods();
      setPaymentMethods(methods);
      // Update cache
      const { setCachedPaymentMethods } = await import('../utils/paymentMethodCache');
      setCachedPaymentMethods(methods);
      return methods; // Return methods for retry logic
    } catch (error) {
      if (__DEV__) console.error('[Payments] Error loading payment methods:', error);
      // On error, keep cached methods if available
      const cached = getCachedPaymentMethods();
      if (cached.length > 0) {
        setPaymentMethods(cached);
      } else {
        setPaymentMethods([]);
      }
      return []; // Return empty array for retry logic
    } finally {
      setLoading(false);
    }
  }, []);

  const loadSubscription = useCallback(async (useCache = false) => {
    try {
      if (!useCache) {
        setLoadingSubscription(true);
      }
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        setSubscription(null);
        if (!useCache) {
          setLoadingSubscription(false);
        }
        return;
      }

      // Try to get from cache first if requested
      let profile;
      if (useCache) {
        const { getCachedProfileData } = await import('../services/cacheService');
        profile = getCachedProfileData();
      }
      
      // If no cached profile or not using cache, load from DB
      if (!profile) {
        profile = await getUserProfile(user.id);
      }

      if (profile && profile.owner_subscription_active && profile.owner_subscription_stripe_subscription_id) {
        // Extract subscription ID - handle case where it might be stored as JSON string
        let subscriptionId = profile.owner_subscription_stripe_subscription_id;
        
        // If it's a JSON string, parse it and extract the ID
        if (typeof subscriptionId === 'string' && subscriptionId.startsWith('{')) {
          try {
            const parsed = JSON.parse(subscriptionId);
            subscriptionId = parsed.id || parsed.subscription_id || subscriptionId;
          } catch {
            // If parsing fails, use as-is
          }
        }
        
        // Only show if it's a real Stripe subscription ID (sub_xxx), not a payment method (pm_xxx)
        if (typeof subscriptionId === 'string' && subscriptionId.startsWith('sub_')) {
          setSubscription({
          active: true,
          subscriptionId: subscriptionId,
          status: profile.owner_subscription_status || 'active',
          expiresAt: profile.owner_subscription_expires_at || null,
        });
        } else {
          setSubscription({ active: false, subscriptionId: null, status: null, expiresAt: null });
        }
      } else {
        setSubscription({
          active: false,
          subscriptionId: null,
          status: null,
          expiresAt: null,
        });
      }
    } catch (error) {
      console.error('Error loading subscription:', error);
      setSubscription(null);
    } finally {
      if (!useCache) {
        setLoadingSubscription(false);
      }
    }
  }, []);

  const loadHeldAmount = useCallback(async () => {
    try {
      setLoadingHeldAmount(true);
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        setHeldAmount(0);
        setLoadingHeldAmount(false);
        return;
      }

      // Try to use backend API to verify held amounts from Stripe (more accurate)
      // Falls back to database query if API is not available
      const API_URL = process.env.EXPO_PUBLIC_API_URL;
      if (API_URL && API_URL !== 'https://your-api.com') {
        try {
          const response = await fetch(`${API_URL}/api/payments/held-amount?userId=${user.id}`, {
            method: 'GET',
            headers: { 'Content-Type': 'application/json' },
          });

          if (response.ok) {
            const data = await response.json();
            if (__DEV__) console.log('[Escrow] Backend verified:', data.total_held, data.count);
            setHeldAmount(data.total_held || 0);
            setLoadingHeldAmount(false);
            return;
          } else if (__DEV__) {
            console.warn('[Escrow] Backend API not available, using DB fallback');
          }
        } catch (apiError) {
          if (__DEV__) console.warn('[Escrow] Backend API error:', apiError);
        }
      }

      // Fallback: Get all bookings with held or pending_payout payments for this renter
      // Check both booking_requests (legacy) and bookings (instant book) tables
      const [bookingRequestsResult, bookingsResult] = await Promise.all([
        supabase
          .from('booking_requests')
          .select('total_price, payment_status')
          .eq('renter_id', user.id)
          .in('payment_status', ['held', 'pending_payout']),
        supabase
          .from('bookings')
          .select('id, total_price, stripe_payment_intent_id, status')
          .eq('renter_id', user.id)
          .in('status', ['confirmed', 'in_progress']) // Include both confirmed and in_progress (funds still held)
          .not('stripe_payment_intent_id', 'is', null),
      ]);

      if (__DEV__ && (bookingRequestsResult.error || bookingsResult.error)) {
        if (bookingRequestsResult.error) console.error('[Escrow] booking_requests error:', bookingRequestsResult.error);
        if (bookingsResult.error) console.error('[Escrow] bookings error:', bookingsResult.error);
      }

      // Calculate total from booking_requests
      const bookingRequestsTotal = (bookingRequestsResult.data || []).reduce((sum, booking) => {
        const price = booking.total_price ? parseFloat(booking.total_price.toString()) : 0;
        return sum + price;
      }, 0);

      // Calculate total from bookings (instant book) — ride payment hold
      const bookingsTotal = (bookingsResult.data || []).reduce((sum, booking) => {
        let total = 0;
        
        if (booking.stripe_payment_intent_id && booking.total_price) {
          const rideAmount = parseFloat(booking.total_price.toString());
          total += rideAmount;
          console.log(`[Escrow] Booking ${booking.id}: Ride payment $${rideAmount.toFixed(2)} (PI: ${booking.stripe_payment_intent_id.substring(0, 20)}...)`);
        } else if (booking.total_price) {
          console.warn(`[Escrow] Booking ${booking.id}: Has total_price $${booking.total_price} but no stripe_payment_intent_id`);
        }
        
        return sum + total;
      }, 0);

      const total = bookingRequestsTotal + bookingsTotal;
      console.log(`[Escrow] Total held: $${total.toFixed(2)} (bookings: $${bookingsTotal.toFixed(2)}, requests: $${bookingRequestsTotal.toFixed(2)})`);
      console.log(`[Escrow] Bookings found: ${bookingsResult.data?.length || 0}, Requests found: ${bookingRequestsResult.data?.length || 0}`);
      
      if (bookingsResult.data && bookingsResult.data.length > 0) {
        console.log(`[Escrow] Booking details:`, bookingsResult.data.map(b => ({
          id: b.id,
          status: b.status,
          has_ride_pi: !!b.stripe_payment_intent_id,
          total_price: b.total_price,
        })));
      }
      
      setHeldAmount(total);
    } catch (error) {
      console.error('Error loading held amount:', error);
      setHeldAmount(0);
    } finally {
      setLoadingHeldAmount(false);
    }
  }, []);

  // Initialize from cache and load data on mount (only once)
  useEffect(() => {
    const initializeAndLoad = async () => {
      const cachedMethods = getCachedPaymentMethods();
      let subscriptionInitialized = false;
      
      // Initialize subscription from cached profile if available
      try {
        const { getCachedProfileData } = await import('../services/cacheService');
        const cachedProfile = getCachedProfileData();
        if (cachedProfile) {
          if (cachedProfile.owner_subscription_active && cachedProfile.owner_subscription_stripe_subscription_id) {
            let subscriptionId = cachedProfile.owner_subscription_stripe_subscription_id;
            if (typeof subscriptionId === 'string' && subscriptionId.startsWith('{')) {
              try {
                const parsed = JSON.parse(subscriptionId);
                subscriptionId = parsed.id || parsed.subscription_id || subscriptionId;
              } catch {
                // If parsing fails, use as-is
              }
            }
            // Only treat as active if it's a real Stripe subscription ID (sub_xxx)
            if (typeof subscriptionId === 'string' && subscriptionId.startsWith('sub_')) {
              setSubscription({
                active: true,
                subscriptionId: subscriptionId,
                status: cachedProfile.owner_subscription_status || 'active',
                expiresAt: cachedProfile.owner_subscription_expires_at || null,
              });
            } else {
              setSubscription({ active: false, subscriptionId: null, status: null, expiresAt: null });
            }
            subscriptionInitialized = true;
            setLoadingSubscription(false);
          } else {
            setSubscription({
              active: false,
              subscriptionId: null,
              status: null,
              expiresAt: null,
            });
            subscriptionInitialized = true;
            setLoadingSubscription(false);
          }
        }
      } catch (error) {
        // Ignore cache errors
      }
      
      // If we have cached data, load escrow and refresh subscription (subscription can change after signup)
      if (cachedMethods.length > 0 && subscriptionInitialized) {
        setPaymentMethods(cachedMethods);
        setLoading(false);
        await Promise.all([
          loadHeldAmount(),
          loadSubscription(false), // Refresh from DB so new subscription appears
        ]);
        setHasLoadedOnce(true);
      } else {
        // No cache or missing data, load everything
        await Promise.all([
          cachedMethods.length > 0 ? Promise.resolve() : loadPaymentMethods(),
          loadHeldAmount(),
          loadSubscription(false), // Always fetch from DB (cache can be stale after subscribing)
        ]);
        setHasLoadedOnce(true);
      }
    };
    
    initializeAndLoad();
  }, []); // Empty deps - only run once on mount

  // Track if this is the first focus (to prevent double-loading on mount)
  const isFirstFocus = useRef(true);
  
  // Reload escrow, payment methods, and subscription when screen comes into focus (e.g. returning from add-card or after subscribing)
  useFocusEffect(
    useCallback(() => {
      // Skip first focus (mount) - data already loaded in useEffect
      if (isFirstFocus.current) {
        isFirstFocus.current = false;
        return;
      }
      
      // Reload when returning (e.g. from add-card flow or after subscribing in Owner Hub)
      if (hasLoadedOnce) {
        loadHeldAmount();
        loadPaymentMethods();
        loadSubscription(false); // Always fetch fresh from DB so new subscription appears
      }
    }, [hasLoadedOnce, loadHeldAmount, loadPaymentMethods, loadSubscription])
  );

  const handleAddPaymentMethod = useHapticPress(async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        if (__DEV__) console.log('[Add Card] No session - user required');
        alert('Error', 'Please sign in to add a payment method');
        return;
      }
      if (__DEV__) console.log('[Add Card] userId:', user.id);

      // Get user profile to determine role
      const { data: profile } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', user.id)
        .single();

      const role = profile?.role || 'renter';

      if (!API_URL) {
        alert(
          'API URL Not Configured',
          'Please set EXPO_PUBLIC_API_URL in your .env file.\n\nFor local testing:\n- Use ngrok: ngrok http 3000\n- Or deploy to Vercel: vercel\n\nThen set EXPO_PUBLIC_API_URL in .env'
        );
        return;
      }

      // Create deep link URLs for redirects
      const successUrl = 'wakelink://payment-success?result=success';
      const cancelUrl = 'wakelink://payment-cancel?result=cancel';

      const endpoint = `${API_URL}/api/stripe/create-setup-session`;

      // Create setup session
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          userId: user.id,
          email: user.email,
          role: role,
          successUrl: successUrl,
          cancelUrl: cancelUrl,
        }),
      });

      // Get response text first (response body can only be read once)
      const text = await response.text();
      if (__DEV__) {
        console.log('[Add Payment Method] Response:', response.status, response.ok ? 'ok' : 'error');
      }

      // Try to parse response as JSON
      let data;
      try {
        data = JSON.parse(text);
      } catch (parseError) {
        console.error('❌ [Add Payment Method] Failed to parse response as JSON:', parseError);
        // 404 + HTML = backend not deployed or wrong URL
        if (response.status === 404 && (text.includes('NOT_FOUND') || text.includes('page could not be found'))) {
          throw new Error(
            'Backend not found (404). Deploy the backend: cd backend && vercel --prod\n\n' +
            `API URL: ${API_URL}\n` +
            'Ensure EXPO_PUBLIC_API_URL points to the project where you deployed the backend.'
          );
        }
        throw new Error(`Server returned invalid JSON. Status: ${response.status}. Response: ${text.substring(0, 100)}`);
      }

      if (!response.ok || (data.ok === false)) {
        // Handle new structured error format
        if (data.error && typeof data.error === 'object') {
          const errorMessage = data.error.message || 'Stripe setup session failed';
          console.error(`[Add Payment Method] Error (Request ID: ${data.requestId || 'unknown'}):`, {
            message: errorMessage,
            code: data.error.code,
            type: data.error.type,
            requestId: data.requestId,
          });
          throw new Error(`${errorMessage}${data.requestId ? ` (Request ID: ${data.requestId})` : ''}`);
        }
        // Fallback for old format
        const errorMessage = data.details 
          ? `${data.error || 'Stripe setup session failed'}: ${data.details}`
          : data.error || `Failed to create setup session: ${response.status}`;
        if (data.requestId) {
          console.error(`[Add Payment Method] Request ID: ${data.requestId}`);
        }
        throw new Error(errorMessage);
      }

      if (!data.url) {
        console.error('❌ [Add Payment Method] No URL in response:', data);
        alert('Error', 'No checkout URL received from server. Please try again.');
        return;
      }

      // Store session ID and customer ID for later retrieval
      const sessionId = data.session_id;
      const customerId = data.customer_id;

      // Open Stripe Checkout using openAuthSessionAsync for deep link handling
      const result = await WebBrowser.openAuthSessionAsync(data.url, 'wakelink://');

      // Handle result
      if (result.type === 'success') {
        // Payment method added successfully - verify and refetch
        if (__DEV__) console.log('[Add Payment Method] Success redirect');
        
        // Show success message
        alert('Success', 'Card connected');
        
        // Verify setup session and attach payment method if needed
        if (sessionId) {
          try {
            const { data: { user } } = await supabase.auth.getUser();
            const verifyResponse = await fetch(`${API_URL}/api/stripe/verify-setup-session`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                sessionId: sessionId,
                userId: user?.id,
              }),
            });
            
            if (verifyResponse.ok) {
              await verifyResponse.json();
            }
          } catch (verifyError) {
            console.error('⚠️ [Add Payment Method] Error verifying session (non-critical):', verifyError);
          }
        }
        
        // Simplified retry logic - use customer ID for faster lookup
        const retryFetch = async (attempt: number = 1) => {
          try {
            setLoading(true);
            
            // Use customer ID if available (much faster)
            const { data: { user } } = await supabase.auth.getUser();
            let methods = [];
            
            if (customerId) {
              // Use direct customer lookup (much faster)
              const queryParams = new URLSearchParams({
                userId: user?.id || '',
                email: user?.email || '',
                customerId: customerId,
              });
              
              const response = await fetch(`${API_URL}/api/stripe/payment-methods?${queryParams}`);
              if (response.ok) {
                const data = await response.json();
                methods = data.payment_methods || [];
              }
            }
            
            // If no methods found via customer ID, try regular lookup
            if (methods.length === 0) {
              methods = await getPaymentMethods();
            }
            
            // Update state directly
            setPaymentMethods(methods);
            
            // Update cache
            const { setCachedPaymentMethods } = await import('../utils/paymentMethodCache');
            setCachedPaymentMethods(methods);
            
            if (methods.length === 0 && attempt < 4) {
              const delay = 2000 + (attempt * 1000);
              setTimeout(() => {
                retryFetch(attempt + 1);
              }, delay);
            } else {
              setLoading(false);
            }
          } catch (error) {
            if (__DEV__) console.error('[Add Payment Method] Retry error:', error);
            if (attempt < 4) {
              const delay = 2000 + (attempt * 1000);
              setTimeout(() => {
                retryFetch(attempt + 1);
              }, delay);
            } else {
              setLoading(false);
            }
          }
        };
        
        // Start with a 2 second delay to let Stripe process
        setTimeout(() => {
          retryFetch();
        }, 2000);
      } else if (result.type === 'cancel') {
        // User cancelled - silent, no alert
      } else if (result.type === 'dismiss') {
        // Browser dismissed - might have completed, refetch to check
        setTimeout(async () => {
          setLoading(true);
          await loadPaymentMethods();
        }, 1500);
      } else {
        // Unknown result type - refetch to be safe
        setTimeout(async () => {
          setLoading(true);
          await loadPaymentMethods();
        }, 1000);
      }
    } catch (error: any) {
      console.error('❌ [Add Payment Method] Error creating setup session:', error);
      const errorMessage = error.message || 'Failed to start payment method setup. Please try again.';
      
      // Provide more helpful error messages
      if (error.message?.includes('Network request failed')) {
        alert(
          'Network Error',
          `Unable to connect to backend server.\n\nAPI URL: ${API_URL ? `${API_URL.substring(0, 30)}...` : 'NOT SET'}\n\nPlease check:\n1. Backend server is running\n2. EXPO_PUBLIC_API_URL is set correctly\n3. If using localhost, use ngrok or deploy to Vercel`
        );
      } else {
        alert('Error', errorMessage);
      }
    }
  });

  const handleRemovePaymentMethod = (method: PaymentMethod) => {
    triggerLightPress();
    alert(
      'Remove Payment Method',
      `Are you sure you want to remove ${method.card.brand.toUpperCase()} •••• ${method.card.last4}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            try {
              await removePaymentMethod(method.id);
              await loadPaymentMethods();
            } catch (error: any) {
              alert('Error', error.message || 'Failed to remove payment method');
            }
          },
        },
      ]
    );
  };

  const handleTransferBack = useHapticPress(async () => {
    if (heldAmount === 0 || isRefunding) return;

    triggerLightPress();
    
    alert(
      'Transfer All Funds Back',
      `Are you sure you want to refund all $${heldAmount.toFixed(2)} in escrow back to your card? This will cancel all active bookings and refund all held payments.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Transfer Back',
          style: 'destructive',
          onPress: async () => {
            setIsRefunding(true);
            try {
              const { data: { user } } = await supabase.auth.getUser();
              if (!user) {
                alert('Error', 'Please sign in to transfer funds');
                setIsRefunding(false);
                return;
              }

              // Get all bookings with held or pending_payout payments
              const { data: bookings, error: bookingsError } = await supabase
                .from('booking_requests')
                .select('id, payment_intent_id, payment_status, total_price')
                .eq('renter_id', user.id)
                .in('payment_status', ['held', 'pending_payout']);

              if (bookingsError) {
                throw new Error(bookingsError.message || 'Failed to load bookings');
              }

              if (!bookings || bookings.length === 0) {
                alert('No Funds', 'No escrow funds found to transfer');
                setIsRefunding(false);
                return;
              }

              // Refund all bookings
              const { refundPaymentToRenter } = await import('../services/paymentService');
              let successCount = 0;
              let failCount = 0;
              const failedBookings: Array<{ id: string; error: string }> = [];

              for (const booking of bookings) {
                try {
                  console.log(`[Transfer Back] Processing refund for booking ${booking.id}`);
                  const result = await refundPaymentToRenter(booking.id);
                  if (result.success) {
                    successCount++;
                    // Cancel the booking request as well
                    const { cancelBookingRequest } = await import('../services/bookingService');
                    await cancelBookingRequest(booking.id, 'renter', user.id);
                  } else {
                    failCount++;
                    failedBookings.push({ id: booking.id, error: result.error || 'Unknown error' });
                    console.error(`[Transfer Back] Failed to refund booking ${booking.id}:`, result.error);
                  }
                } catch (error: any) {
                  failCount++;
                  const errorMsg = error.message || 'Unknown error';
                  failedBookings.push({ id: booking.id, error: errorMsg });
                  console.error(`[Transfer Back] Error refunding booking ${booking.id}:`, error);
                }
              }

              // Reload held amount
              await loadHeldAmount();

              if (successCount > 0) {
                const message = failCount > 0
                  ? `Successfully refunded ${successCount} booking${successCount > 1 ? 's' : ''}.\n\n${failCount} refund${failCount > 1 ? 's' : ''} failed:\n${failedBookings.map(b => `• Booking ${b.id.substring(0, 8)}...: ${b.error}`).join('\n')}\n\nPlease contact support for failed refunds.${REFUND_SETTLEMENT_NOTE}`
                  : `Successfully refunded ${successCount} booking${successCount > 1 ? 's' : ''}. All funds have been returned to your card.${REFUND_SETTLEMENT_NOTE}`;
                
                alert('Transfer Complete', message, [{ text: 'OK' }]);
              } else {
                const errorDetails = failedBookings.map(b => `• Booking ${b.id.substring(0, 8)}...: ${b.error}`).join('\n');
                alert(
                  'Transfer Failed',
                  `Failed to refund ${failCount} booking${failCount > 1 ? 's' : ''}:\n\n${errorDetails}\n\nPlease try again or contact support.`,
                  [{ text: 'OK' }]
                );
              }
            } catch (error: any) {
              console.error('Error transferring funds back:', error);
              alert('Error', error.message || 'Failed to transfer funds back. Please try again.');
            } finally {
              setIsRefunding(false);
            }
          },
        },
      ]
    );
  });

  const handleCancelSubscription = useHapticPress(() => {
    triggerLightPress();
    if (!subscription?.subscriptionId) return;

    alert(
      'Cancel Subscription',
      'Your subscription will cancel at the end of your billing period. You will keep full access to Owner Hub until then.',
      [
        { text: 'Keep Subscription', style: 'cancel' },
        {
          text: 'Cancel Subscription',
          style: 'destructive',
          onPress: async () => {
            try {
              const { data: { user } } = await supabase.auth.getUser();
              if (!user || !subscription.subscriptionId) {
                alert('Error', 'Unable to cancel subscription');
                return;
              }

              if (!API_URL) {
                alert('Error', 'API URL not configured. Please check your environment variables.');
                return;
              }

              // Ensure subscriptionId is a string, not an object
              let subscriptionIdToCancel = subscription.subscriptionId;
              
              // If it's a string that looks like JSON, try to parse it
              if (typeof subscriptionIdToCancel === 'string' && subscriptionIdToCancel.startsWith('{')) {
                try {
                  const parsed = JSON.parse(subscriptionIdToCancel);
                  subscriptionIdToCancel = parsed.id || parsed.subscription_id || subscriptionIdToCancel;
                  console.log(`⚠️ [Cancel Subscription] Parsed subscription ID from JSON: ${subscriptionIdToCancel}`);
                } catch {
                  console.warn(`⚠️ [Cancel Subscription] Failed to parse subscription ID: ${subscriptionIdToCancel}`);
                }
              }
              
              console.log(`🔄 [Cancel Subscription] Canceling subscription ${subscriptionIdToCancel} for user ${user.id}`);
              console.log(`🔍 [Cancel Subscription] Subscription ID type: ${typeof subscriptionIdToCancel}`);
              console.log(`🔍 [Cancel Subscription] Subscription ID value: ${subscriptionIdToCancel}`);
              
              const requestBody = {
                userId: user.id,
                subscriptionId: subscriptionIdToCancel,
              };
              
              console.log(`📤 [Cancel Subscription] Request:`, JSON.stringify(requestBody, null, 2));
              console.log(`🌐 [Cancel Subscription] URL: ${API_URL}/api/subscriptions/cancel`);

              const response = await fetch(`${API_URL}/api/subscriptions/cancel`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify(requestBody),
              });

              console.log(`📡 [Cancel Subscription] Response status: ${response.status} ${response.statusText}`);

              if (!response.ok) {
                const responseText = await response.text();
                let errorData;
                try {
                  errorData = JSON.parse(responseText);
                } catch {
                  errorData = { error: responseText || 'Failed to cancel subscription' };
                }
                const errMsg = errorData.error || `Failed to cancel subscription: ${response.status}`;

                // Subscription may not exist in Stripe (deleted, test/live mismatch) – clear profile and treat as success
                if (errMsg.toLowerCase().includes('no such subscription') || errMsg.toLowerCase().includes('resource_missing')) {
                  updateCachedOwnerSubscriptionActive(false);
                  await updateUserProfile({
                    owner_subscription_active: false,
                    owner_subscription_stripe_subscription_id: null,
                    owner_subscription_status: 'canceled',
                    owner_subscription_expires_at: null,
                  });
                  await loadSubscription();
                  alert('Subscription Cleared', 'The subscription was no longer active in Stripe. It has been removed from your account.');
                  return;
                }

                throw new Error(errMsg);
              }

              const responseData = await response.json();
              console.log(`✅ [Cancel Subscription] Success:`, responseData);

              // Backend keeps access until period end - update profile with expires_at
              const expiresAt = responseData.expires_at || null;
              updateCachedOwnerSubscriptionActive(true); // Keep access until period end

              await updateUserProfile({
                owner_subscription_active: true, // Keep access until period end
                owner_subscription_status: 'canceled',
                owner_subscription_expires_at: expiresAt,
              });

              // Reload subscription data immediately
              await loadSubscription();

              const expiresMsg = expiresAt
                ? ` You have access until ${formatDate(expiresAt)}.`
                : ' You have access until the end of your billing period.';
              alert(
                'Subscription Canceled',
                `Your subscription will end at the end of your billing period.${expiresMsg}`,
                [
                  {
                    text: 'OK',
                    onPress: () => {
                      // Optionally navigate back or refresh
                    },
                  },
                ]
              );
            } catch (error: any) {
              console.error('Error canceling subscription:', error);
              alert('Error', error.message || 'Failed to cancel subscription. Please try again.');
            }
          },
        },
      ]
    );
  });

  const formatDate = (dateString: string | null) => {
    if (!dateString) return 'N/A';
    const date = new Date(dateString);
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  };


  const getCardIcon = (brand: string): 'card-outline' => {
    switch (brand.toLowerCase()) {
      case 'visa':
        return 'card-outline';
      case 'mastercard':
        return 'card-outline';
      case 'amex':
        return 'card-outline';
      default:
        return 'card-outline';
    }
  };

  const formatExpiry = (month: number, year: number) => {
    return `${String(month).padStart(2, '0')}/${String(year).slice(-2)}`;
  };

  return (
    <LinearGradient
      colors={Theme.gradients.miamiOcean as [string, string, string]}
      style={styles.container}
    >
      <SafeAreaView style={[styles.safeArea, { paddingTop: insets.top }]}>
        <WaveAnimation />
        
        {/* Header */}
        <View style={[styles.header, { paddingHorizontal: s(Theme.spacing.lg), paddingTop: s(Theme.spacing.md), paddingBottom: s(Theme.spacing.sm) }]}>
          <TouchableOpacity
            style={[styles.backButton, { width: s(36), height: s(36) }]}
            onPress={() => router.back()}
            activeOpacity={0.7}
          >
            <Ionicons name="arrow-back" size={s(24)} color={Theme.colors.textPrimary} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { fontSize: s(36) }]}>Payment Methods</Text>
          <View style={[styles.headerSpacer, { width: s(36) }]} />
        </View>
        
        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={[styles.scrollContent, { paddingTop: s(Theme.spacing.md), paddingBottom: s(120) }]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={loading}
              onRefresh={loadPaymentMethods}
              tintColor={Theme.colors.textPrimary}
            />
          }
        >
          {(!hasLoadedOnce && (loading || loadingHeldAmount || loadingSubscription)) ? (
            <PaymentsSkeleton />
          ) : (
            <Animated.View style={contentAnimatedStyle}>
              {/* CashApp-style Escrow Balance Card */}
              <View style={[styles.section, { paddingHorizontal: s(Theme.spacing.lg), marginBottom: s(Theme.spacing.lg) }]}>
                <LinearGradient
                  colors={['#00D632', '#00B328']} // CashApp green gradient
                  style={[styles.escrowCard, { borderRadius: s(24), padding: s(24), marginBottom: s(Theme.spacing.md) }]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                >
                  <View style={styles.escrowCardContent}>
                    <View style={[styles.escrowHeader, { marginBottom: s(16), gap: s(10) }]}>
                      <View style={[styles.escrowIconContainer, { width: s(32), height: s(32), borderRadius: s(16) }]}>
                        <Ionicons name="lock-closed" size={s(24)} color="#FFFFFF" />
                      </View>
                      <Text style={[styles.escrowLabel, { fontSize: s(14) }]}>Held in Escrow</Text>
                    </View>
                    <View style={[styles.escrowAmountContainer, { marginBottom: s(8) }]}>
                      {loadingHeldAmount ? (
                        <>
                          <Text style={[styles.escrowDollarSign, { fontSize: s(32), marginTop: s(4), marginRight: s(4), color: 'rgba(255, 255, 255, 0.4)' }]}>$</Text>
                          <Text style={[styles.escrowAmount, { fontSize: s(48), lineHeight: s(52), color: 'rgba(255, 255, 255, 0.4)' }]}>0.00</Text>
                        </>
                      ) : (
                        <Animated.View style={[{ flexDirection: 'row', alignItems: 'flex-start' }, escrowAmountAnimatedStyle]}>
                          <Text style={[styles.escrowDollarSign, { fontSize: s(32), marginTop: s(4), marginRight: s(4) }]}>$</Text>
                          <Text style={[styles.escrowAmount, { fontSize: s(48), lineHeight: s(52) }]}>
                            {heldAmount.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}
                          </Text>
                        </Animated.View>
                      )}
                    </View>
                    <Text style={[styles.escrowSubtext, { fontSize: s(13) }]}>
                      Ride payment held for active bookings
                    </Text>
                  </View>
                </LinearGradient>
              </View>

              {/* Card Connected State */}
              {paymentMethods.length > 0 && (
                <View style={[styles.section, { paddingHorizontal: s(Theme.spacing.lg), marginBottom: s(Theme.spacing.lg) }]}>
                  {paymentMethods.map((method) => (
                    <View key={method.id}>
                      {/* Card Connected Status */}
                      <View style={[styles.connectedCard, { padding: s(Theme.spacing.md), borderRadius: s(Theme.borderRadius.lg), marginBottom: s(Theme.spacing.md), flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: s(Theme.spacing.md) }]}>
                        <Ionicons name="card-outline" size={s(32)} color={Theme.colors.neonBlue} />
                        <View style={{ alignItems: 'center', gap: s(4) }}>
                          <Text style={[styles.connectedStatusText, { fontSize: s(18), textAlign: 'center' }]}>Card Connected</Text>
                          <Text style={[styles.cardDetailsText, { fontSize: s(14), textAlign: 'center' }]}>
                            {method.card.brand.toUpperCase()} •••• {method.card.last4}
                          </Text>
                        </View>
                      </View>

                      {/* Delete Button Only - User must delete card before adding a new one */}
                      <TouchableOpacity
                        style={[styles.deleteButton, { paddingVertical: s(Theme.spacing.md), paddingHorizontal: s(Theme.spacing.lg), borderRadius: s(Theme.borderRadius.lg), gap: s(Theme.spacing.xs) }]}
                        onPress={() => handleRemovePaymentMethod(method)}
                        activeOpacity={0.8}
                      >
                        <Ionicons name="trash-outline" size={s(20)} color="rgba(255, 100, 100, 0.9)" />
                        <Text style={[styles.deleteButtonText, { fontSize: s(16) }]}>Delete Card</Text>
                      </TouchableOpacity>
                    </View>
                  ))}
                </View>
              )}

              {/* Empty State or Add Button */}
              {paymentMethods.length === 0 && (
                <View style={[styles.section, { paddingHorizontal: s(Theme.spacing.lg), marginBottom: s(Theme.spacing.lg) }]}>
                  <View style={[styles.emptyState, { paddingVertical: s(Theme.spacing.xxl), marginBottom: s(Theme.spacing.lg) }]}>
                    <Ionicons
                      name="card-outline"
                      size={s(56)}
                      color={Theme.colors.textSecondary}
                      style={{ marginBottom: s(Theme.spacing.md), opacity: 0.5 }}
                    />
                    <Text style={[styles.emptyStateText, { fontSize: s(20), marginBottom: s(Theme.spacing.xs) }]}>No payment methods</Text>
                    <Text style={[styles.emptyStateSubtext, { fontSize: s(14) }]}>
                      Add a card to make payments faster
                    </Text>
                  </View>

                  <TouchableOpacity
                    style={[styles.addButton, { paddingVertical: s(Theme.spacing.md), paddingHorizontal: s(Theme.spacing.lg), borderRadius: s(Theme.borderRadius.lg), gap: s(Theme.spacing.md) }]}
                    onPress={handleAddPaymentMethod}
                    activeOpacity={0.8}
                  >
                    <Ionicons name="add-circle-outline" size={s(24)} color={Theme.colors.textPrimary} />
                    <Text style={[styles.addButtonText, { fontSize: s(16) }]}>Add Payment Method</Text>
                  </TouchableOpacity>
                </View>
              )}

              {/* Subscriptions Section */}
              <View style={[styles.section, { paddingHorizontal: s(Theme.spacing.lg), marginBottom: s(Theme.spacing.lg) }]}>
                <Text style={[styles.sectionTitle, { fontSize: s(20), marginBottom: s(Theme.spacing.md) }]}>Subscriptions</Text>
                
                {loadingSubscription ? (
                  <View style={[styles.subscriptionCard, { padding: s(Theme.spacing.md), borderRadius: s(Theme.borderRadius.lg) }]}>
                    <Text style={[styles.loadingText, { fontSize: s(14) }]}>Loading subscription...</Text>
                  </View>
                ) : subscription?.active && subscription.subscriptionId ? (
                  <View style={[styles.subscriptionCard, { padding: s(Theme.spacing.md), borderRadius: s(Theme.borderRadius.lg), marginBottom: s(Theme.spacing.md) }]}>
                    <View style={[styles.subscriptionHeader, { gap: s(Theme.spacing.xs), marginBottom: s(Theme.spacing.sm) }]}>
                      <Ionicons name="receipt-outline" size={s(24)} color={Theme.colors.textPrimary} />
                      <Text style={[styles.subscriptionTitle, { fontSize: s(16) }]}>Owner Subscription</Text>
                    </View>
                    <View style={[styles.subscriptionDetails, { gap: s(4), marginBottom: s(Theme.spacing.md) }]}>
                      <Text style={[styles.subscriptionDetailText, { fontSize: s(13) }]}>
                        Status: <Text style={styles.subscriptionStatus}>{subscription.status?.toUpperCase() || 'ACTIVE'}</Text>
                      </Text>
                      {subscription.expiresAt && (
                        <Text style={[styles.subscriptionDetailText, { fontSize: s(13) }]}>
                          {subscription.status === 'canceled' ? 'Access until' : 'Renews'}: {formatDate(subscription.expiresAt)}
                        </Text>
                      )}
                      <Text style={[styles.subscriptionDetailText, { fontSize: s(13) }]}>
                        $20/month
                      </Text>
                    </View>
                    {subscription.status !== 'canceled' && (
                      <TouchableOpacity
                        style={[styles.cancelSubscriptionButton, { paddingVertical: s(Theme.spacing.sm), paddingHorizontal: s(Theme.spacing.md), borderRadius: s(Theme.borderRadius.md) }]}
                        onPress={handleCancelSubscription}
                        activeOpacity={0.8}
                      >
                        <Ionicons name="close-circle-outline" size={s(18)} color="rgba(255, 100, 100, 0.9)" />
                        <Text style={[styles.cancelSubscriptionText, { fontSize: s(14), marginLeft: s(Theme.spacing.xs) }]}>Cancel Subscription</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                ) : (
                  <View style={[styles.subscriptionCard, { padding: s(Theme.spacing.md), borderRadius: s(Theme.borderRadius.lg) }]}>
                    <Text style={[styles.noSubscriptionText, { fontSize: s(14) }]}>No active subscriptions</Text>
                  </View>
                )}
              </View>

              {/* Info Section */}
              <View style={[styles.infoSection, { paddingHorizontal: s(Theme.spacing.lg), marginTop: s(Theme.spacing.sm) }]}>
                <View style={[styles.infoCard, { padding: s(Theme.spacing.md), borderRadius: s(Theme.borderRadius.md), gap: s(Theme.spacing.sm) }]}>
                  <Ionicons name="shield-checkmark-outline" size={s(22)} color={Theme.colors.textPrimary} />
                  <Text style={[styles.infoText, { fontSize: s(13), lineHeight: s(18), flex: 1 }]}>
                    Your payment information is encrypted and secure
                  </Text>
                </View>
              </View>
            </Animated.View>
          )}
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
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    // padding set inline with s()
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  backButton: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.5,
    textAlign: 'center',
    flex: 1,
  },
  headerSpacer: {
    // width set inline with s()
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  section: {
    width: '100%',
  },
  paymentMethodCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    ...Theme.shadows.glass,
  },
  paymentMethodContent: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  cardIconContainer: {
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardInfo: {
    flex: 1,
  },
  cardRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  cardBrand: {
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    letterSpacing: 0.5,
  },
  cardNumber: {
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    letterSpacing: 1,
  },
  cardExpiry: {
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    opacity: 0.8,
  },
  cardActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  actionButton: {
    // padding set inline with s()
  },
  connectedCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    ...Theme.shadows.glass,
  },
  connectedCardContent: {
    alignItems: 'flex-start',
  },
  connectedStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  connectedStatusText: {
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    letterSpacing: 0.3,
  },
  cardDetailsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  cardDetailsText: {
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    opacity: 0.8,
    letterSpacing: 0.5,
  },
  actionButtonsContainer: {
    width: '100%',
  },
  deleteButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: 1,
    borderColor: 'rgba(255, 100, 100, 0.3)',
    ...Theme.shadows.glass,
  },
  deleteButtonText: {
    fontWeight: '600',
    color: 'rgba(255, 100, 100, 0.9)',
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyStateText: {
    fontWeight: '700',
    color: Theme.colors.textPrimary,
  },
  emptyStateSubtext: {
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    opacity: 0.7,
    textAlign: 'center',
    maxWidth: '100%',
    flexWrap: 'wrap',
  },
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    ...Theme.shadows.glass,
  },
  addButtonText: {
    fontWeight: '600',
    color: Theme.colors.textPrimary,
  },
  infoSection: {
    width: '100%',
  },
  infoCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
  },
  infoText: {
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    maxWidth: '100%',
    flexWrap: 'wrap',
  },
  // CashApp-style Escrow Card
  escrowCard: {
    ...Theme.shadows.button,
    shadowColor: '#00D632',
    shadowOpacity: 0.3,
    elevation: 12,
  },
  escrowCardContent: {
    alignItems: 'flex-start',
  },
  escrowHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  escrowIconContainer: {
    backgroundColor: 'rgba(255, 255, 255, 0.25)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  escrowLabel: {
    fontWeight: '600',
    color: '#FFFFFF',
    letterSpacing: 0.5,
    opacity: 0.95,
  },
  escrowAmountContainer: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  escrowDollarSign: {
    fontWeight: '700',
    color: '#FFFFFF',
  },
  escrowAmount: {
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: -1,
  },
  escrowAmountLoading: {
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: -1,
    opacity: 0.7,
  },
  escrowSubtext: {
    fontWeight: '500',
    color: '#FFFFFF',
    opacity: 0.85,
    letterSpacing: 0.3,
  },
  transferBackButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.3)',
  },
  transferBackButtonText: {
    fontWeight: '600',
    color: '#FFFFFF',
    letterSpacing: 0.3,
  },
  // Subscriptions Section
  sectionTitle: {
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    letterSpacing: 0.3,
  },
  subscriptionCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    ...Theme.shadows.glass,
  },
  subscriptionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  subscriptionTitle: {
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    letterSpacing: 0.3,
  },
  subscriptionDetails: {
    // gap set inline with s()
  },
  subscriptionDetailText: {
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    opacity: 0.9,
  },
  subscriptionStatus: {
    fontWeight: '600',
    color: '#00D632',
  },
  cancelSubscriptionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 100, 100, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255, 100, 100, 0.3)',
  },
  cancelSubscriptionText: {
    fontWeight: '600',
    color: 'rgba(255, 100, 100, 0.9)',
  },
  noSubscriptionText: {
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    opacity: 0.7,
    textAlign: 'center',
  },
  loadingText: {
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    opacity: 0.7,
    textAlign: 'center',
  },
});

