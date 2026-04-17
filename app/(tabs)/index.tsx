import React, { useState, useCallback, useRef, useEffect, type ComponentType } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  AppState,
  AppStateStatus,
  InteractionManager,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  Easing,
} from 'react-native-reanimated';
import { Theme } from '../../constants/Theme';
import { alert } from '../../utils/alert';
import { AdventureButton } from '../../components/AdventureButton';
import { OwnerCard } from '../../components/OwnerCard';
import { StreamsPromoCard } from '../../components/StreamsPromoCard';
import { WaveAnimation } from '../../components/WaveAnimation';
import { SimpleIcon } from '../../components/SimpleIcon';
import { DiscoverySection } from '../../components/DiscoverySection';
import { SkiCardData } from '../../components/SkiCard';
import { getUserStorageKey, sameSupabaseUserId } from '../../utils/auth';
import { supabase } from '../../utils/supabase';
import { useHapticPress } from '../../hooks/useHapticPress';
import { triggerLightPress } from '../../utils/haptics';
import { useScrollToTop } from '../../contexts/ScrollToTopContext';
import { preloadLicenses, getCachedBoatingLicense, getCachedIdDocument, isLicensesCacheInitialized } from '../../utils/licensesCache';
import { preloadPaymentMethods, getCachedPaymentMethodsCount, isPaymentMethodsCacheInitialized } from '../../utils/paymentMethodCache';
import { s, ms, hit } from '../../utils/scale';
import { getCachedProfile } from '../../utils/profileCache';
import { checkRequirementsFromStorage } from '../../utils/requirementChecker';
import { createLogger } from '../../utils/logger';
import { getAvailableOwnersForMap, AvailableListing } from '../../services/mapAvailabilityService';
import { fetchRenterListingIdsBlockedForWindow } from '../../services/listingTimeConflicts';
import { getCachedLocation, getCurrentLocation, isLocationFresh } from '../../utils/locationCache';
import { calculateDistance } from '../../utils/location';
import {
  getCachedQuickPicksAsync,
  preloadQuickPicks,
  filterQuickPicksByTimeWindow,
} from '../../utils/quickPicksCache';
import { reverseGeocode } from '../../utils/geocoding';
import { getUserProfile } from '../../services/profileService';
import { LiveWeather } from '../../components/LiveWeather';

const logger = createLogger('Home');

type SkiDetailSheetComponent = ComponentType<{
  visible: boolean;
  ski: SkiCardData | null;
  onClose: () => void;
  onBookNow?: (ski: SkiCardData) => void;
}>;

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

const NOTIFICATIONS_KEY = 'notifications';
const DISMISSED_NOTIFICATIONS_KEY = 'dismissed_notifications';
const READ_NOTIFICATIONS_KEY = 'read_notifications';
const QUICK_PICKS_SESSION_KEY = 'quick_picks_session_id';

export default function HomeScreen() {
  const [unreadCount, setUnreadCount] = useState(0);
  // Initialize with cached profile check for instant display
  const [isLoggedIn, setIsLoggedIn] = useState(() => {
    // Check cache immediately - if profile exists, user is logged in
    const cachedProfile = getCachedProfile();
    return !!cachedProfile;
  });
  const [selectedSki, setSelectedSki] = useState<SkiCardData | null>(null);
  const [detailSheetVisible, setDetailSheetVisible] = useState(false);
  const [SkiDetailSheetComp, setSkiDetailSheetComp] = useState<SkiDetailSheetComponent | null>(null);
  const [quickPicks, setQuickPicks] = useState<SkiCardData[]>([]);
  const [upcomingBooking, setUpcomingBooking] = useState<any>(null);
  const [showUpcomingCard, setShowUpcomingCard] = useState(false);
  const checkingRef = useRef(false);
  const scrollViewRef = useRef<ScrollView>(null);
  const quickPicksLoadedRef = useRef(false);
  const upcomingCardTimerRef = useRef<NodeJS.Timeout | null>(null);
  const shownBookingIdRef = useRef<string | null>(null); // Track which booking we've already shown
  const isFetchingBookingRef = useRef(false); // Prevent concurrent fetches
  const { registerScrollRef, registerScrollPosition } = useScrollToTop();
  const insets = useSafeAreaInsets();
  
  // Animation values for smooth transition
  const scale = useSharedValue(1);
  const opacity = useSharedValue(0); // Start at 0 to fade in from splash
  const blackOverlayOpacity = useSharedValue(0); // Set to 1 in-branch when coming from onboarding
  const upcomingCardOpacity = useSharedValue(0); // Start at 0 for fade-in animation
  
  // Animated style for smooth fade in transition
  const animatedStyle = useAnimatedStyle(() => {
    return {
      transform: [{ scale: scale.value }],
      opacity: opacity.value,
    };
  });
  
  // Black overlay style for split-second black screen effect
  const blackOverlayStyle = useAnimatedStyle(() => {
    return {
      opacity: blackOverlayOpacity.value,
    };
  });
  
  // Animated style for upcoming card fade-in
  const upcomingCardAnimatedStyle = useAnimatedStyle(() => {
    return {
      opacity: upcomingCardOpacity.value,
    };
  });

  // Heavy sheet: load after first interactions so initial tab JS stays lean.
  useEffect(() => {
    const handle = InteractionManager.runAfterInteractions(() => {
      import('../../components/SkiDetailSheet')
        .then((m) => setSkiDetailSheetComp(() => m.SkiDetailSheet))
        .catch(() => {});
    }) as { cancel?: () => void };
    return () => handle?.cancel?.();
  }, []);
  
  // Check if coming from splash, onboarding, or sign out and animate in
  useEffect(() => {
    const checkAndAnimate = async () => {
      const fromSplash = await AsyncStorage.getItem('fromSplash');
      const fromOnboarding = await AsyncStorage.getItem('fromOnboarding');
      const fromSignOut = await AsyncStorage.getItem('fromSignOut');
      
      if (fromSplash === 'true') {
        AsyncStorage.removeItem('fromSplash');
        scale.value = 1;
        opacity.value = 0;
        blackOverlayOpacity.value = 0;
        requestAnimationFrame(() => {
          // Slightly shorter than before so it feels connected to splash fade (~500ms).
          opacity.value = withTiming(1, {
            duration: 580,
            easing: Easing.bezier(0.25, 0.1, 0.25, 1),
          });
        });
      } else if (fromOnboarding === 'true') {
        // Clear the flag
        AsyncStorage.removeItem('fromOnboarding');
        
        // Set initial values for smooth fade in
        scale.value = 0.96;
        opacity.value = 0;
        blackOverlayOpacity.value = 1; // Start with black overlay visible
        
        // Small delay to ensure initial values are set, then animate
        requestAnimationFrame(() => {
          // Smooth fade in with subtle scale - Airbnb-like
          const config = {
            duration: 400,
            easing: Easing.bezier(0.25, 0.1, 0.25, 1), // Smooth ease-in-out curve
          };
          
          scale.value = withTiming(1, config);
          opacity.value = withTiming(1, config);
          
          // Fade out black overlay quickly (split-second effect)
          blackOverlayOpacity.value = withTiming(0, {
            duration: 250,
            easing: Easing.out(Easing.ease),
          });
        });
      } else if (fromSignOut === 'true') {
        // Clear the flag
        AsyncStorage.removeItem('fromSignOut');
        
        // Set initial values for smooth fade in
        scale.value = 0.96;
        opacity.value = 0;
        blackOverlayOpacity.value = 0; // No black overlay for sign out
        
        // Small delay to ensure initial values are set, then animate
        requestAnimationFrame(() => {
          // Smooth fade in with subtle scale
          const config = {
            duration: 400,
            easing: Easing.bezier(0.25, 0.1, 0.25, 1), // Smooth ease-in-out curve
          };
          
          scale.value = withTiming(1, config);
          opacity.value = withTiming(1, config);
        });
      } else {
        // Tab remounts / normal entry: show immediately (avoid blank flash when switching tabs).
        scale.value = 1;
        opacity.value = 1;
        blackOverlayOpacity.value = 0;
      }
    };
    
    checkAndAnimate();
  }, []);

  useEffect(() => {
    registerScrollRef('index', scrollViewRef);
    // Preload everything in background so cache is ready when user taps button
    Promise.all([
      preloadLicenses().catch(() => {}),
      preloadPaymentMethods().catch(() => {}),
    ]);

    // Check initial session state immediately
    supabase.auth.getSession().then(({ data: { session } }) => {
      setIsLoggedIn(!!session);
    });

    // Listen to auth state changes for instant updates after login/logout
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setIsLoggedIn(!!session);
    });

    // Load Quick Picks - only refresh on fresh app start (first mount)
    // Check if we have a session marker - if not, this is a fresh app start
    const loadQuickPicks = async () => {
      const lastSessionId = await AsyncStorage.getItem(QUICK_PICKS_SESSION_KEY);
      const currentSessionId = Date.now().toString();
      
      // Always try to load from cache first for instant display
      const cached = await getCachedQuickPicksAsync();
      if (cached && cached.length > 0) {
        setQuickPicks(cached);
      }
      
      // If no session ID exists, this is a fresh app start - fetch new Quick Picks
      if (!lastSessionId) {
        // Fresh app start - fetch new Quick Picks and mark session
        await AsyncStorage.setItem(QUICK_PICKS_SESSION_KEY, currentSessionId);
        quickPicksLoadedRef.current = true;
        fetchQuickPicks(false, true);
      } else {
        // Same session - cache already loaded above, but try to refresh in background
        quickPicksLoadedRef.current = true;
        // Refresh in background without blocking
        fetchQuickPicks(true, false).catch((error) => {
          logger.warn('Background Quick Picks refresh failed:', error);
        });
      }
    };
    
    // Only load on first mount (fresh app start)
    if (!quickPicksLoadedRef.current) {
      loadQuickPicks();
    }

    return () => {
      subscription.unsubscribe();
    };
  }, [registerScrollRef]);

  // Clear Quick Picks session when app goes to background (app closed)
  useEffect(() => {
    const handleAppStateChange = (nextAppState: AppStateStatus) => {
      if (nextAppState === 'background' || nextAppState === 'inactive') {
        // App going to background - clear session marker so Quick Picks refresh on next open
        AsyncStorage.removeItem(QUICK_PICKS_SESSION_KEY).catch(() => {});
      }
    };

    const subscription = AppState.addEventListener('change', handleAppStateChange);
    return () => {
      subscription.remove();
    };
  }, []);

  const checkUnreadNotifications = useCallback(async () => {
    if (checkingRef.current) return;
    checkingRef.current = true;

    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        setUnreadCount(0);
        return;
      }

      // Load read notification IDs
      const readKey = await getUserStorageKey(READ_NOTIFICATIONS_KEY);
      const readData = await AsyncStorage.getItem(readKey);
      const readIds = readData ? new Set(JSON.parse(readData)) : new Set();

      // Load dismissed notification IDs
      const dismissedKey = await getUserStorageKey(DISMISSED_NOTIFICATIONS_KEY);
      const dismissedData = await AsyncStorage.getItem(dismissedKey);
      const dismissedIds = dismissedData ? new Set(JSON.parse(dismissedData)) : new Set();

      // Load stored notifications
      const notificationsKey = await getUserStorageKey(NOTIFICATIONS_KEY);
      const notifications = await AsyncStorage.getItem(notificationsKey);
      
      if (!notifications) {
        setUnreadCount(0);
        return;
      }
      
      const notificationList = JSON.parse(notifications);
      
      // Filter out dismissed and read notifications
      const unreadNotifications = notificationList.filter((n: any) => 
        !dismissedIds.has(n.id) && !readIds.has(n.id)
      );
      
      // Count unread notifications
      const count = unreadNotifications.length;
      setUnreadCount(count);
    } catch (error) {
      logger.error('Error checking unread notifications:', error);
      setUnreadCount(0);
    } finally {
      checkingRef.current = false;
    }
  }, []);

  // Fetch Quick Picks - 3 random available listings
  const fetchQuickPicks = useCallback(async (useCache = true, forceRefresh = false) => {
    try {
      // Try to load from cache first for instant display (unless forcing refresh)
      if (useCache && !forceRefresh) {
        const cached = await getCachedQuickPicksAsync();
        if (cached && cached.length > 0) {
          setQuickPicks(cached);
          // Don't refresh immediately - cache is valid
          return;
        }
      }

      const { data: { user } } = await supabase.auth.getUser();
      const currentUserId = user?.id;

      const qpNow = new Date();
      const qpOneHourLater = new Date(qpNow.getTime() + 60 * 60 * 1000);
      const startAtISO = qpNow.toISOString();
      const endAtISO = qpOneHourLater.toISOString();

      let bookedListingIds = new Set<string>();
      if (currentUserId) {
        try {
          bookedListingIds = await fetchRenterListingIdsBlockedForWindow(
            currentUserId,
            startAtISO,
            endAtISO
          );
        } catch (error) {
          logger.warn('Error fetching renter blocks for Quick Picks window:', error);
        }
      }

      // Get current user location (fresh if available, otherwise cached)
      // Use fresh location if cache is older than 30 seconds for accurate distance
      let userLocation;
      if (isLocationFresh()) {
        userLocation = getCachedLocation();
      } else {
        // Get fresh location for accurate distance calculation
        try {
          userLocation = await getCurrentLocation();
        } catch (locationError) {
          logger.warn('Error getting current location, using cached:', locationError);
          userLocation = getCachedLocation();
        }
      }
      
      // If still no location, try to use default location as fallback
      if (!userLocation || !userLocation.latitude || !userLocation.longitude) {
        logger.warn('No user location available for Quick Picks - checking if we can proceed without location');
        // Try to fetch without location (distance will be 0, but listings can still show)
        userLocation = { latitude: 0, longitude: 0 };
        logger.warn('Proceeding with default location (0,0) - distance calculations will be inaccurate');
      }

      // Fetch all available listings (any tier)
      const owners = await getAvailableOwnersForMap(
        startAtISO,
        endAtISO,
        null // Any tier
      );

      // Flatten all listings with owner location info, excluding user's own listings
      const allListings: Array<{
        listing: AvailableListing;
        ownerLat: number;
        ownerLng: number;
        ownerId: string;
      }> = [];

      owners.forEach((owner) => {
        if (sameSupabaseUserId(owner.owner_id, currentUserId)) {
          return;
        }
        
        owner.available_listings.forEach((listing) => {
          // Skip if user already has a booking for this jet ski
          if (bookedListingIds.has(listing.listing_id)) {
            return;
          }
          
          allListings.push({
            listing,
            ownerLat: owner.pickup_lat,
            ownerLng: owner.pickup_lng,
            ownerId: owner.owner_id,
          });
        });
      });

      if (allListings.length === 0) {
        setQuickPicks([]);
        return;
      }

      // Deduplicate by listing_id (keep first occurrence of each unique listing)
      const seenListingIds = new Set<string>();
      const uniqueListings = allListings.filter(({ listing }) => {
        if (seenListingIds.has(listing.listing_id)) {
          return false;
        }
        seenListingIds.add(listing.listing_id);
        return true;
      });

      const sortedByDistance = [...uniqueListings].sort((a, b) => {
        const da = calculateDistance(
          userLocation.latitude,
          userLocation.longitude,
          a.ownerLat,
          a.ownerLng
        );
        const db = calculateDistance(
          userLocation.latitude,
          userLocation.longitude,
          b.ownerLat,
          b.ownerLng
        );
        return da - db;
      });
      const selected = sortedByDistance.slice(0, Math.min(3, sortedByDistance.length));

      // Transform to SkiCardData format (with addresses)
      const quickPicksData = await Promise.all(
        selected.map(async ({ listing, ownerLat, ownerLng, ownerId }) => {
          const distance = calculateDistance(
            userLocation.latitude,
            userLocation.longitude,
            ownerLat,
            ownerLng
          );
          
          const uniqueId = `${listing.listing_id}_${ownerId}_${ownerLat.toFixed(4)}_${ownerLng.toFixed(4)}`;
          
          // Try to get address from owner_pickup_locations table first
          let address: string | undefined;
          try {
            const { data: pickupLocations } = await supabase
              .from('owner_pickup_locations')
              .select('address, name, lat, lng')
              .eq('owner_id', ownerId)
              .eq('is_active', true);
            
            // Find the pickup location that matches these coordinates (within small tolerance)
            const pickupLocation = pickupLocations?.find((loc) => {
              const latDiff = Math.abs(loc.lat - ownerLat);
              const lngDiff = Math.abs(loc.lng - ownerLng);
              // Allow 0.0001 degree tolerance (approximately 11 meters)
              return latDiff < 0.0001 && lngDiff < 0.0001;
            });
            
            if (pickupLocation?.address) {
              address = pickupLocation.address;
            } else if (pickupLocation?.name) {
              address = pickupLocation.name;
            } else {
              // Fallback to reverse geocoding
              try {
                address = await reverseGeocode(ownerLat, ownerLng);
              } catch (error) {
                // If reverse geocoding fails, leave address undefined
                logger.warn('Failed to get address for', ownerLat, ownerLng);
              }
            }
          } catch (error) {
            // If database query fails, try reverse geocoding
            try {
              address = await reverseGeocode(ownerLat, ownerLng);
            } catch (geocodeError) {
              logger.warn('Failed to get address:', geocodeError);
            }
          }
          
          // Fetch owner's name, photo, and total bookings
          let ownerName: string | undefined;
          let ownerPhotoUrl: string | undefined;
          let ownerTotalBookings: number | undefined;
          try {
            const ownerProfile = await getUserProfile(ownerId);
            if (ownerProfile?.full_name) {
              ownerName = ownerProfile.full_name;
            }
            if (ownerProfile?.photo_url) {
              ownerPhotoUrl = ownerProfile.photo_url;
            }
            if (ownerProfile?.total_bookings !== undefined) {
              ownerTotalBookings = ownerProfile.total_bookings;
            }
          } catch (error) {
            logger.warn('Failed to get owner profile:', error);
          }
          
          return {
            id: uniqueId,
            listingId: listing.listing_id,
            name: listing.name || 'Jet Ski',
            pricePerHour: parseFloat(listing.price_per_hour) || 0,
            distance: Math.round(distance * 10) / 10,
            address: address,
            pickupLat: ownerLat,
            pickupLng: ownerLng,
            rating: 4.9,
            tier: (listing.tier?.toLowerCase() as 'standard' | 'lux' | 'grande') || 'standard',
            photos: listing.photos && listing.photos.length > 0 ? listing.photos : undefined,
            ownerId: ownerId,
            ownerName: ownerName,
            ownerPhotoUrl: ownerPhotoUrl,
            ownerTotalBookings: ownerTotalBookings,
          };
        })
      );

      const quickPicksFiltered = await filterQuickPicksByTimeWindow(quickPicksData);
      setQuickPicks(quickPicksFiltered);

      // Update cache for next time
      await preloadQuickPicks();
      
      if (__DEV__) {
        console.log('[Quick Picks] Fetched successfully:', {
          count: quickPicksFiltered.length,
          hasLocation: !!(userLocation.latitude && userLocation.longitude),
        });
      }
    } catch (error) {
      logger.error('Error fetching Quick Picks:', error);
      console.error('[Quick Picks] Full error details:', error);
      // Don't set to empty array immediately - try to show cached data
      const cached = await getCachedQuickPicksAsync();
      if (cached && cached.length > 0) {
        if (__DEV__) {
          console.log('[Quick Picks] Using cached data due to error');
        }
        setQuickPicks(cached);
      } else {
        if (__DEV__) {
          console.log('[Quick Picks] No cached data available, setting empty');
        }
        setQuickPicks([]);
      }
    }
  }, []);

  // Check for force refresh flag when screen is focused (e.g., after booking)
  useFocusEffect(
    useCallback(() => {
      const checkAndRefreshQuickPicks = async () => {
        try {
          const shouldRefresh = await AsyncStorage.getItem('force_refresh_quick_picks');
          if (shouldRefresh === 'true') {
            // Clear the flag
            await AsyncStorage.removeItem('force_refresh_quick_picks');
            // Force refresh quick picks without using cache
            fetchQuickPicks(false, true);
          }
        } catch (error) {
          // Ignore errors
        }
      };
      
      checkAndRefreshQuickPicks();
    }, [fetchQuickPicks])
  );

  useFocusEffect(
    useCallback(() => {
      // Check if we should reopen the detail sheet after returning from map
      AsyncStorage.getItem('should_reopen_detail_sheet').then(async (data) => {
        const isReturningFromMap = !!data;
        
        // Only scroll to top if NOT returning from map
        if (!isReturningFromMap && scrollViewRef.current) {
          scrollViewRef.current.scrollTo({
            y: 0,
            animated: false,
          });
        }
        
        if (data) {
          try {
            const { skiId } = JSON.parse(data);
            // Find the ski in Quick Picks (check both state and cache)
            let skiToReopen = quickPicks.find(ski => ski.id === skiId);
            
            // If not found in state, check cache
            if (!skiToReopen) {
              const cached = await getCachedQuickPicksAsync();
              if (cached) {
                skiToReopen = cached.find(ski => ski.id === skiId);
              }
            }
            
            if (skiToReopen) {
              try {
                const m = await import('../../components/SkiDetailSheet');
                setSkiDetailSheetComp(() => m.SkiDetailSheet);
              } catch {
                AsyncStorage.removeItem('should_reopen_detail_sheet');
                return;
              }
              // Longer delay for smoother, less jarring reopening
              setTimeout(() => {
                setSelectedSki(skiToReopen!);
                setDetailSheetVisible(true);
              }, 800);
            }
            // Clear the flag
            AsyncStorage.removeItem('should_reopen_detail_sheet');
          } catch (error) {
            // Silent fail
            AsyncStorage.removeItem('should_reopen_detail_sheet');
          }
        }
      });

      // Don't refresh Quick Picks when returning to page - only on app restart
      // Just ensure we have data displayed
      getCachedQuickPicksAsync().then((cached) => {
        if (cached && cached.length > 0 && quickPicks.length === 0) {
          // Only set if we don't have data yet
          setQuickPicks(cached);
        }
      });

      // Check if user is logged in
      supabase.auth.getSession().then(({ data: { session } }) => {
        setIsLoggedIn(!!session);
      });

      checkUnreadNotifications();
      
      // Fetch upcoming booking
      const fetchUpcomingBooking = async () => {
        // Prevent concurrent fetches
        if (isFetchingBookingRef.current) {
          return;
        }
        
        isFetchingBookingRef.current = true;
        
        try {
          const { data: { user } } = await supabase.auth.getUser();
          if (!user) {
            setUpcomingBooking(null);
            shownBookingIdRef.current = null;
            setShowUpcomingCard(false);
            upcomingCardOpacity.value = 0;
            isFetchingBookingRef.current = false;
            return;
          }

          const now = new Date().toISOString();
          const { data, error } = await supabase
            .from('bookings')
            .select('id, start_time, end_time, listing_id, owner_id')
            .eq('renter_id', user.id)
            .eq('status', 'confirmed')
            .gte('start_time', now)
            .order('start_time', { ascending: true })
            .limit(1)
            .single();

          if (error && error.code !== 'PGRST116') {
            console.error('[Home] Error fetching upcoming booking:', error);
            setUpcomingBooking(null);
            isFetchingBookingRef.current = false;
            return;
          }

          if (data) {
            const { data: listing } = await supabase
              .from('owner_listings')
              .select('name')
              .eq('id', data.listing_id)
              .single();

            const bookingId = data.id;
            
            // Check if this is the same booking we've already shown
            const alreadyShown = shownBookingIdRef.current === bookingId;
            
            setUpcomingBooking({
              ...data,
              listingName: listing?.name || 'Jet Ski Rental',
            });
            
            // If same booking and already shown, keep it visible (don't reset)
            if (alreadyShown) {
              // Booking still exists and was already shown - keep it visible
              isFetchingBookingRef.current = false;
              return;
            }
            
            // New booking - show with animation
            // Clear any existing timer first
            if (upcomingCardTimerRef.current) {
              clearTimeout(upcomingCardTimerRef.current);
              upcomingCardTimerRef.current = null;
            }
            
            // Reset opacity and keep card hidden until ready to fade in
            upcomingCardOpacity.value = 0;
            setShowUpcomingCard(false);
            
            // Show card and fade in after 800ms (sooner for better UX)
            upcomingCardTimerRef.current = setTimeout(() => {
              // Double-check we still have the same booking (prevent race conditions)
              if (shownBookingIdRef.current === null || shownBookingIdRef.current !== bookingId) {
                setShowUpcomingCard(true);
                shownBookingIdRef.current = bookingId;
                // Small delay to ensure render, then animate
                requestAnimationFrame(() => {
                  upcomingCardOpacity.value = withTiming(1, {
                    duration: 600,
                    easing: Easing.bezier(0.25, 0.1, 0.25, 1),
                  });
                });
              }
              upcomingCardTimerRef.current = null;
            }, 800);
          } else {
            // No booking found - hide the card if it was visible
            setUpcomingBooking(null);
            shownBookingIdRef.current = null;
            
            // Clear any pending timer
            if (upcomingCardTimerRef.current) {
              clearTimeout(upcomingCardTimerRef.current);
              upcomingCardTimerRef.current = null;
            }
            
            if (showUpcomingCard) {
              // Fade out smoothly if it was visible
              upcomingCardOpacity.value = withTiming(0, {
                duration: 300,
                easing: Easing.ease,
              });
              // Hide after fade out completes
              setTimeout(() => {
                setShowUpcomingCard(false);
              }, 300);
            } else {
              setShowUpcomingCard(false);
              upcomingCardOpacity.value = 0;
            }
          }
        } catch (error) {
          console.error('[Home] Error fetching upcoming booking:', error);
          setUpcomingBooking(null);
        } finally {
          isFetchingBookingRef.current = false;
        }
      };
      
      // Clear any existing timer
      if (upcomingCardTimerRef.current) {
        clearTimeout(upcomingCardTimerRef.current);
        upcomingCardTimerRef.current = null;
      }
      
      // Always check for bookings when screen comes into focus
      // This ensures we detect if bookings were deleted/cancelled
      fetchUpcomingBooking();
      
      // Preload everything when screen comes into focus (so cache is ready)
      Promise.all([
        preloadLicenses().catch(() => {}),
        preloadPaymentMethods().catch(() => {}),
      ]);
      
      return () => {
        // Clean up timer on unmount or when screen loses focus
        if (upcomingCardTimerRef.current) {
          clearTimeout(upcomingCardTimerRef.current);
          upcomingCardTimerRef.current = null;
        }
      };
      
      // Poll every 5 seconds to update when notifications are read
      const interval = setInterval(() => {
        checkUnreadNotifications();
      }, 5000);
      
      return () => clearInterval(interval);
    }, [checkUnreadNotifications, fetchQuickPicks, quickPicks])
  );

  /** Returns true if requirements met, false if not (shows Setup Required alert). Used by Adventure + Quick Picks. */
  const ensureRequirementsMet = useCallback(async (): Promise<boolean> => {
    if (!isLoggedIn) {
      alert(
        'Not logged in',
        'You need to log in to continue.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Log in', onPress: () => router.push('/(tabs)/profile') },
        ]
      );
      return false;
    }
    let hasBoatingLicense = false;
    let hasIdDocument = false;
    let hasPaymentMethod = false;
    if (isLicensesCacheInitialized() && isPaymentMethodsCacheInitialized()) {
      hasBoatingLicense = getCachedBoatingLicense() !== null;
      hasIdDocument = getCachedIdDocument() !== null;
      hasPaymentMethod = getCachedPaymentMethodsCount() > 0;
    } else {
      try {
        const requirements = await checkRequirementsFromStorage();
        hasBoatingLicense = requirements.hasBoatingLicense;
        hasIdDocument = requirements.hasIdDocument;
        hasPaymentMethod = requirements.hasPaymentMethod;
      } catch (error) {
        logger.error('Error checking requirements:', error);
        return true; // fail gracefully
      }
    }
    if (!hasBoatingLicense || !hasIdDocument || !hasPaymentMethod) {
      const missingItems: string[] = [];
      if (!hasBoatingLicense) missingItems.push('Boating license');
      if (!hasIdDocument) missingItems.push('ID document');
      if (!hasPaymentMethod) missingItems.push('Payment method');
      const message = 'Please add the following before booking a ride:\n\n' + missingItems.map(i => `• ${i}`).join('\n');
      const buttons: any[] = [];
      if (!hasBoatingLicense || !hasIdDocument) {
        buttons.push({ text: 'Add Licenses', onPress: () => router.push('/licenses') });
      }
      if (!hasPaymentMethod) {
        buttons.push({ text: 'Add Payment', onPress: () => router.push('/payments') });
      }
      buttons.push({ text: 'Cancel', style: 'cancel' });
      alert('Setup Required', message, buttons);
      return false;
    }
    return true;
  }, [isLoggedIn]);

  const handleSearchPress = useCallback(async () => {
    if (!(await ensureRequirementsMet())) return;
    router.push('/plan-your-ride');
  }, [ensureRequirementsMet]);

  const handleOwnerPress = useCallback(() => {
    router.push('/become-owner-info');
  }, []);

  const handleStreamsPress = useCallback(() => {
    router.push('/streams');
  }, []);

  const handleSkiCardPress = useCallback(async (ski: SkiCardData) => {
    if (!(await ensureRequirementsMet())) return;
    setSelectedSki(ski);
    if (!SkiDetailSheetComp) {
      try {
        const m = await import('../../components/SkiDetailSheet');
        setSkiDetailSheetComp(() => m.SkiDetailSheet);
      } catch {
        return;
      }
    }
    setDetailSheetVisible(true);
  }, [ensureRequirementsMet, SkiDetailSheetComp]);

  const handleDetailSheetClose = useCallback(() => {
    setDetailSheetVisible(false);
    setTimeout(() => {
      setSelectedSki(null);
    }, 300);
  }, []);

  const handleBookNow = async (ski: SkiCardData) => {
    setDetailSheetVisible(false);
    
    // Prefer explicit listing id; else parse composite ID (listing_id_ownerId_lat_lng)
    let listingId: string;
    if (ski.listingId) {
      listingId = ski.listingId;
    } else if (ski.ownerId) {
      const ownerIdPattern = `_${ski.ownerId}_`;
      const ownerIdIndex = ski.id.indexOf(ownerIdPattern);
      if (ownerIdIndex > 0) {
        // Extract everything before the ownerId pattern
        listingId = ski.id.substring(0, ownerIdIndex);
      } else {
        // Fallback: split by underscore and take first part (works for UUIDs)
        listingId = ski.id.split('_')[0];
      }
    } else {
      // Fallback: split by underscore and take first part
      listingId = ski.id.split('_')[0];
    }
    
    if (__DEV__) {
      console.log('[Quick Picks Book Now]', {
        compositeId: ski.id,
        extractedListingId: listingId,
        ownerId: ski.ownerId,
        tier: ski.tier,
      });
    }
    
    // Map tier to selectedType (same format as action flow)
    const selectedType = ski.tier || 'standard';
    
    // Navigate to time and duration picker (only available times)
    router.push({
      pathname: '/quick-picks-booking',
      params: {
        listingId: listingId,
        ownerId: ski.ownerId || '',
        tier: selectedType,
        pickupLat: ski.pickupLat?.toString() || '',
        pickupLng: ski.pickupLng?.toString() || '',
      },
    });
  };

  const handleNotificationPress = useHapticPress(() => {
    // Check if user is logged in
    if (!isLoggedIn) {
      alert(
        'Not logged in',
        'Log in to view notifications.',
        [
          {
            text: 'Cancel',
            style: 'cancel',
          },
          {
            text: 'Log in',
            onPress: () => {
              router.push('/(tabs)/profile');
            },
          },
        ]
      );
      return;
    }

    // User is logged in - proceed to notifications
    router.push('/notifications');
  });

  return (
    <LinearGradient
      colors={Theme.gradients.miamiOcean as [string, string, string]}
      style={styles.container}
    >
      <SafeAreaView style={[styles.safeArea, { paddingTop: insets.top }]}>
        <Animated.View style={[{ flex: 1 }, animatedStyle]}>
          <WaveAnimation />
          
          <View style={styles.topBar}>
            <Text style={styles.brandText} numberOfLines={1} ellipsizeMode="tail">Wakelink</Text>
            <LiveWeather />
          </View>

        <ScrollView
          ref={scrollViewRef}
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          onScroll={(event) => {
            registerScrollPosition('index', event.nativeEvent.contentOffset.y);
          }}
          scrollEventThrottle={32}
          directionalLockEnabled
          nestedScrollEnabled
        >
          <View style={styles.searchSection}>
            <AdventureButton onPress={handleSearchPress} />
            <Text style={styles.buttonSubtext}>Tap to find your ride</Text>
            
            <View style={styles.flowContainer}>
              <SimpleIcon type="lightning" size={s(28)} pulse={true} />
              <Text style={styles.flowText}>Tap → Match → Ride</Text>
            </View>
            
            <Text style={styles.explanationText}>
              Tap to find owners near you. Match with available jet skis instantly. Ride in minutes.
            </Text>
          </View>

          {/* Upcoming Booking Card */}
          {isLoggedIn && upcomingBooking && showUpcomingCard && (
            <Animated.View style={upcomingCardAnimatedStyle}>
              <TouchableOpacity
                style={styles.upcomingCard}
                onPress={() => {
                  triggerLightPress();
                  router.push('/(tabs)/bookings');
                }}
                activeOpacity={0.8}
              >
                <View style={styles.upcomingCardContent}>
                  <Ionicons name="calendar" size={s(24)} color="#00D4FF" />
                  <View style={styles.upcomingCardText}>
                    <Text style={styles.upcomingCardTitle}>Upcoming Ride</Text>
                    <Text style={styles.upcomingCardSubtitle} numberOfLines={1}>
                      {upcomingBooking.listingName}
                    </Text>
                    <Text style={styles.upcomingCardTime}>
                      {new Date(upcomingBooking.start_time).toLocaleDateString('en-US', {
                        weekday: 'short',
                        month: 'short',
                        day: 'numeric',
                        hour: 'numeric',
                        minute: '2-digit',
                      })}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={s(20)} color="rgba(255, 255, 255, 0.5)" />
                </View>
              </TouchableOpacity>
            </Animated.View>
          )}

          {/* Discovery Layer - only when signed in and we have picks */}
          {isLoggedIn && quickPicks.length > 0 && (
            <DiscoverySection
              title="Quick Picks"
              icon="boat-outline"
              skis={quickPicks}
              onCardPress={handleSkiCardPress}
            />
          )}

          {isLoggedIn && (
            <View
              style={[
                styles.streamsPromoSection,
                quickPicks.length > 0
                  ? styles.streamsPromoAfterQuickPicks
                  : styles.streamsPromoStandalone,
              ]}
            >
              <StreamsPromoCard onPress={handleStreamsPress} />
            </View>
          )}

          {isLoggedIn && (
            <View style={styles.ownerCardSection}>
              <OwnerCard onPress={handleOwnerPress} />
            </View>
          )}
        </ScrollView>
        </Animated.View>
        {/* Black overlay for split-second black screen effect */}
        <Animated.View
          style={[
            {
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: '#000000',
            },
            blackOverlayStyle,
          ]}
          pointerEvents="none"
        />

        {/* Ski Detail Sheet (lazy — see SkiDetailSheetComp) */}
        {SkiDetailSheetComp ? (
          <SkiDetailSheetComp
            visible={detailSheetVisible}
            ski={selectedSki}
            onClose={handleDetailSheetClose}
            onBookNow={handleBookNow}
          />
        ) : null}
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
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: s(32),
    paddingTop: s(24),
    paddingBottom: s(16),
  },
  brandText: {
    fontSize: ms(36),
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.8,
    lineHeight: ms(36) * 1.1,
    flexShrink: 1,
    minWidth: 0,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: s(120),
  },
  searchSection: {
    paddingHorizontal: s(32),
    paddingTop: s(60),
  },
  buttonSubtext: {
    fontSize: ms(14),
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    textAlign: 'center',
    opacity: 0.8,
    marginTop: s(16),
    lineHeight: ms(14) * 1.4,
  },
  flowContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: s(44),
    gap: s(8),
  },
  flowText: {
    fontSize: ms(28),
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    textAlign: 'center',
    letterSpacing: 0.8,
    lineHeight: ms(28) * 1.2,
  },
  explanationText: {
    fontSize: ms(16),
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    textAlign: 'center',
    opacity: 0.85,
    maxWidth: '100%',
    flexWrap: 'wrap',
    marginTop: s(24),
    paddingHorizontal: s(16),
    lineHeight: ms(16) * 1.5,
  },
  streamsPromoSection: {
    width: '100%',
    marginBottom: s(4),
    paddingHorizontal: s(32),
  },
  streamsPromoAfterQuickPicks: {
    marginTop: s(12),
  },
  streamsPromoStandalone: {
    marginTop: s(40),
  },
  ownerCardSection: {
    width: '100%',
    marginTop: s(40),
    marginBottom: s(20),
    paddingHorizontal: s(32),
  },
  upcomingCard: {
    marginHorizontal: s(32),
    marginTop: s(24),
    marginBottom: s(16),
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(16),
    borderWidth: s(2),
    borderColor: '#00D4FF',
    ...Theme.shadows.glass,
  },
  upcomingCardContent: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: s(16),
    gap: s(12),
  },
  upcomingCardText: {
    flex: 1,
  },
  upcomingCardTitle: {
    fontSize: ms(14),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    marginBottom: s(4),
  },
  upcomingCardSubtitle: {
    fontSize: ms(13),
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    marginBottom: s(2),
  },
  upcomingCardTime: {
    fontSize: ms(12),
    fontWeight: '400',
    color: '#00D4FF',
  },
});
