/**
 * Bootstrap Service
 * 
 * Fetches all user data in parallel after login/app resume/cold start
 * Ensures cross-device persistence - server is source of truth
 */

import { supabase } from '../utils/supabase';
import { getUserProfile, UserProfile } from './profileService';
import { getRenterBookings, getOwnerBookings } from './bookingService';
import { getNotificationsFromDB, Notification } from './notificationService';
import { getStripeConnectStatus } from './stripeStatusService';
import type { StripeConnectStatus } from './stripeStatusService';
import { getUserLicenses, UserLicenses } from './licenseService';
import { preloadProfile } from '../utils/profileCache';
import { preloadPaymentMethods } from '../utils/paymentMethodCache';
import { hydrateListingsFromDisk, preloadListings } from '../utils/listingsCache';
import { updateAllCaches, cacheBookingsToStorage, cacheOwnerBookingsToStorage } from './cacheService';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

/**
 * Splash / bootstrap awaits this so Bookings (already in main fetch), Upcoming rides cache,
 * and Earnings cache are ready before leaving the splash screen.
 * Streams shell stays non-blocking (root layout also starts it).
 */
async function awaitSplashDestinationWarmup(ownerBookings: any[]): Promise<void> {
  await Promise.allSettled([
    import('./earningsPrefetchService').then((m) => m.prefetchEarnings()),
    import('../utils/upcomingRidesCache').then((m) =>
      m.preloadUpcomingRidesFromBootstrap(ownerBookings),
    ),
  ]);
}

function scheduleStreamsSessionWarmup(): void {
  void import('../utils/streamsSessionStore')
    .then((m) => m.preloadStreamsSession())
    .catch(() => {});
}

export interface BootstrapData {
  profile: UserProfile | null;
  renterBookings: any[];
  ownerBookings: any[];
  notifications: Notification[];
  stripeStatus: StripeConnectStatus | null;
  licenses: UserLicenses;
}

/**
 * Bootstrap function - fetches all user data in parallel
 * Called after login, on app resume, and on cold start if session exists
 */
export async function bootstrapUserData(userId: string): Promise<BootstrapData> {
  if (__DEV__) {
    console.log('🔄 [Bootstrap] Starting bootstrap for user:', userId);
  }

  try {
    await hydrateListingsFromDisk(userId).catch(() => {});

    // Start owner listings fetch immediately (parallel with bootstrap) so My Listings opens on warm cache sooner.
    void preloadListings().catch(() => {});

    // Fetch all data in parallel for maximum speed
    const [profile, renterBookings, ownerBookings, notifications, stripeStatus, licenses] = await Promise.all([
      // Profile (including role and avatar URL)
      getUserProfile(userId).catch((error) => {
        if (__DEV__) console.error('[Bootstrap] Error fetching profile:', error);
        return null;
      }),

      // Renter bookings
      getRenterBookings(userId).catch((error) => {
        if (__DEV__) console.error('[Bootstrap] Error fetching renter bookings:', error);
        return [];
      }),

      // Owner bookings
      getOwnerBookings(userId).catch((error) => {
        if (__DEV__) console.error('[Bootstrap] Error fetching owner bookings:', error);
        return [];
      }),

      // Notifications (latest 100)
      getNotificationsFromDB(userId, 100).catch((error) => {
        if (__DEV__) console.error('[Bootstrap] Error fetching notifications:', error);
        return [];
      }),

      // Stripe Connect status
      getStripeConnectStatus(userId).catch((error) => {
        if (__DEV__) console.error('[Bootstrap] Error fetching Stripe status:', error);
        return null;
      }),

      // Licenses (boating license and ID document)
      getUserLicenses(userId).catch((error) => {
        if (__DEV__) console.error('[Bootstrap] Error fetching licenses:', error);
        return { boatingLicense: null, idDocument: null };
      }),
    ]);

    const result: BootstrapData = {
      profile,
      renterBookings,
      ownerBookings,
      notifications,
      stripeStatus,
      licenses,
    };

    // Update ALL caches instantly (synchronous - no await needed)
    updateAllCaches(result);

    // Also update profile cache for backward compatibility (reuse fetched row — no duplicate profile query)
    if (profile) {
      await preloadProfile(profile).catch(() => {
        // Ignore cache errors - not critical
      });
    }

    // Preload payment methods + owner listings on next macrotask so bootstrap can return and splash/index can finish first.
    setTimeout(() => {
      preloadPaymentMethods().catch(() => {
        // Ignore cache errors - not critical
      });
    }, 0);

    // Cache bookings to AsyncStorage for instant loading on next app start
    if (renterBookings.length > 0) {
      cacheBookingsToStorage(renterBookings).catch(() => {
        // Ignore cache errors
      });
    }

    // Cache owner bookings to AsyncStorage for instant loading on next app start
    if (ownerBookings.length > 0) {
      cacheOwnerBookingsToStorage(ownerBookings).catch(() => {
        // Ignore cache errors
      });
    }

    await awaitSplashDestinationWarmup(ownerBookings);
    scheduleStreamsSessionWarmup();

    if (__DEV__) {
      console.log('✅ [Bootstrap] Completed:', {
        hasProfile: !!profile,
        renterBookings: renterBookings.length,
        ownerBookings: ownerBookings.length,
        notifications: notifications.length,
        hasStripeStatus: !!stripeStatus,
        hasBoatingLicense: !!licenses.boatingLicense,
        hasIdDocument: !!licenses.idDocument,
      });
    }

    return result;
  } catch (error) {
    if (__DEV__) {
      console.error('❌ [Bootstrap] Error during bootstrap:', error);
    }
    
    // Return partial data if some fetches failed
    return {
      profile: null,
      renterBookings: [],
      ownerBookings: [],
      notifications: [],
      stripeStatus: null,
      licenses: { boatingLicense: null, idDocument: null },
    };
  }
}

/**
 * Clear all local state on logout
 * Removes cached data, tokens, and role-based caches
 */
export async function clearLocalState(): Promise<void> {
  if (__DEV__) {
    console.log('🧹 [Bootstrap] Clearing local state on logout');
  }

  try {
    const AsyncStorage = await import('@react-native-async-storage/async-storage');
    const { clearProfileCache } = await import('../utils/profileCache');
    const { clearLicensesCache } = await import('../utils/licensesCache');
    const { getUserStorageKey } = await import('../utils/auth');

    // Clear profile cache
    clearProfileCache();

    // Clear licenses cache
    clearLicensesCache();

    // Clear all user-specific AsyncStorage keys
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      const userId = user.id;
      
      // Clear booking caches
      const bookingCacheKey = await getUserStorageKey('cached_renter_bookings');
      await AsyncStorage.default.removeItem(bookingCacheKey).catch(() => {});

      // Clear notification caches (DB is source of truth, but clear local state)
      const notificationsKey = await getUserStorageKey('notifications');
      await AsyncStorage.default.removeItem(notificationsKey).catch(() => {});
      
      const readNotificationsKey = await getUserStorageKey('read_notifications');
      await AsyncStorage.default.removeItem(readNotificationsKey).catch(() => {});
      
      const dismissedNotificationsKey = await getUserStorageKey('dismissed_notifications');
      await AsyncStorage.default.removeItem(dismissedNotificationsKey).catch(() => {});

      // Clear owner notifications
      const ownerNotificationsKey = await getUserStorageKey('owner_notifications_storage');
      await AsyncStorage.default.removeItem(ownerNotificationsKey).catch(() => {});
      
      const dismissedOwnerNotificationsKey = await getUserStorageKey('dismissed_owner_notifications');
      await AsyncStorage.default.removeItem(dismissedOwnerNotificationsKey).catch(() => {});

      // Clear Stripe cache (DB is source of truth)
      const stripeAccountKey = await getUserStorageKey('stripe_connected_account_id');
      await AsyncStorage.default.removeItem(stripeAccountKey).catch(() => {});
      
      const stripeOnboardingKey = await getUserStorageKey('stripe_onboarding_complete');
      await AsyncStorage.default.removeItem(stripeOnboardingKey).catch(() => {});

      // Clear owner status cache
      const ownerStatusKey = await getUserStorageKey('owner_online_status');
      await AsyncStorage.default.removeItem(ownerStatusKey).catch(() => {});

      // Clear licenses cache (DB is source of truth)
      const boatingLicenseKey = await getUserStorageKey('user_boating_license');
      await AsyncStorage.default.removeItem(boatingLicenseKey).catch(() => {});
      
      const idDocumentsKey = await getUserStorageKey('user_id_documents');
      await AsyncStorage.default.removeItem(idDocumentsKey).catch(() => {});
      
      const idNameKey = await getUserStorageKey('user_id_extracted_name');
      await AsyncStorage.default.removeItem(idNameKey).catch(() => {});

      await AsyncStorage.default
        .removeItem(`owner_listings_ui_snapshot_${userId}`)
        .catch(() => {});
    }
  } catch (error) {
    if (__DEV__) {
      console.error('[Bootstrap] Error clearing local state:', error);
    }
  }
}

