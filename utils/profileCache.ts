import { supabase } from './supabase';
import { getUserProfile, type UserProfile } from '../services/profileService';
import { rentalRequestService } from '../services/rentalRequestService';

interface CachedUserProfile {
  name: string;
  username: string | null;
  email: string;
  phoneNumber: string | null;
  photoUri: string | null;
}

// Cache profile data in memory for instant display
let cachedProfile: CachedUserProfile | null = null;
let cachedTotalBookings: number = 0;
let cachedOwnerSubscriptionActive: boolean = false;
let cachedHasUsedTrial: boolean = false;
let profileCacheInitialized = false;
let profileCacheUserId: string | null = null;

/**
 * Preload profile data from Supabase
 * Call this early in app initialization or when user logs in
 * @param prefetchedProfile When provided (including null), skips the main profile fetch and uses this row — avoids duplicate getUserProfile after bootstrap.
 */
export async function preloadProfile(prefetchedProfile?: UserProfile | null): Promise<void> {
  try {
    // Get session immediately - this is fast and synchronous-ish
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) {
      cachedProfile = null;
      cachedTotalBookings = 0;
      cachedOwnerSubscriptionActive = false;
      cachedHasUsedTrial = false;
      profileCacheInitialized = true;
      profileCacheUserId = null;
      return;
    }

    const userId = session.user.id;
    // Set user ID IMMEDIATELY in cache (before any async work) - instant access!
    profileCacheUserId = userId;
    profileCacheInitialized = true; // Mark as initialized so user ID is available instantly

    // Load profile and booking count in parallel
    // Use total_bookings from profile first (persistent), fallback to counting if not set
    const supabaseProfile =
      prefetchedProfile !== undefined
        ? prefetchedProfile
        : await getUserProfile(userId);
    
    if (supabaseProfile) {
      cachedProfile = {
        name: supabaseProfile.full_name || '',
        username: supabaseProfile.username || null,
        email: supabaseProfile.email || '',
        phoneNumber: supabaseProfile.phone_number || null,
        photoUri: supabaseProfile.photo_url || null,
      };
      
      // Use total_bookings from Supabase profile (persistent value)
      // If it's 0 or null, try to get count from completed bookings and update it
      if (supabaseProfile.total_bookings && supabaseProfile.total_bookings > 0) {
        cachedTotalBookings = supabaseProfile.total_bookings;
      } else {
        // Fallback: count completed bookings and update profile
        const bookingCount = await rentalRequestService.getCompletedBookingsCount(userId).catch(() => 0);
        cachedTotalBookings = bookingCount;
      }

      // Cache owner subscription status for instant navigation (20-day trial logic)
      const hasPaidSubscription = supabaseProfile.owner_subscription_active === true && supabaseProfile.owner_subscription_stripe_subscription_id != null;
      const expiresAt = supabaseProfile.owner_subscription_expires_at ? new Date(supabaseProfile.owner_subscription_expires_at) : null;
      const isExpired = expiresAt && expiresAt.getTime() < Date.now();
      if (hasPaidSubscription && !isExpired) {
        cachedOwnerSubscriptionActive = true;
        cachedHasUsedTrial = true; // Paid users have "used" trial in the sense
      } else if (hasPaidSubscription && isExpired) {
        cachedOwnerSubscriptionActive = false;
        cachedHasUsedTrial = true;
      } else {
        const trialStart = supabaseProfile.owner_trial_started_at;
        if (trialStart) {
          cachedHasUsedTrial = true;
          const now = new Date();
          const start = new Date(trialStart);
          const days = Math.floor((now.getTime() - start.getTime()) / (1000 * 60 * 60 * 24));
          cachedOwnerSubscriptionActive = days < 20;
        } else {
          cachedHasUsedTrial = false;
          cachedOwnerSubscriptionActive = false;
        }
      }
    } else {
      cachedProfile = null;
      cachedTotalBookings = 0;
      cachedOwnerSubscriptionActive = false;
      cachedHasUsedTrial = false;
    }

    profileCacheInitialized = true;
  } catch (error) {
    console.error('❌ [Profile Cache] Error preloading:', error);
    cachedProfile = null;
    cachedTotalBookings = 0;
    cachedOwnerSubscriptionActive = false;
    cachedHasUsedTrial = false;
    profileCacheInitialized = true;
  }
}

/**
 * Get cached profile (synchronous, instant)
 */
export function getCachedProfile(): CachedUserProfile | null {
  return profileCacheInitialized ? cachedProfile : null;
}

/**
 * Get cached total bookings (synchronous, instant)
 */
export function getCachedTotalBookings(): number {
  return profileCacheInitialized ? cachedTotalBookings : 0;
}

/**
 * Get cached owner subscription status (synchronous, instant)
 */
export function getCachedOwnerSubscriptionActive(): boolean {
  return profileCacheInitialized ? cachedOwnerSubscriptionActive : false;
}

/**
 * Update cached profile
 */
export function setCachedProfile(profile: CachedUserProfile | null): void {
  cachedProfile = profile;
  profileCacheInitialized = true;
}

/**
 * Update cached total bookings
 */
export function setCachedTotalBookings(count: number): void {
  cachedTotalBookings = count;
  profileCacheInitialized = true;
}

/**
 * Update cached profile photo
 */
export function updateCachedProfilePhoto(photoUri: string | null): void {
  if (cachedProfile) {
    cachedProfile = {
      ...cachedProfile,
      photoUri,
    };
  }
}

/**
 * Update cached profile name
 */
export function updateCachedProfileName(name: string): void {
  if (cachedProfile) {
    cachedProfile = {
      ...cachedProfile,
      name,
    };
  }
}

/**
 * Update cached owner subscription status
 */
export function updateCachedOwnerSubscriptionActive(active: boolean): void {
  cachedOwnerSubscriptionActive = active;
}

/**
 * Get cached has-used-trial status (for Owner Hub banner - hide trial button if true)
 */
export function getCachedHasUsedTrial(): boolean {
  return profileCacheInitialized ? cachedHasUsedTrial : false;
}

/**
 * Update cached has-used-trial status
 */
export function updateCachedHasUsedTrial(used: boolean): void {
  cachedHasUsedTrial = used;
}

/**
 * Check if cache is initialized
 */
export function isProfileCacheInitialized(): boolean {
  return profileCacheInitialized;
}

/**
 * Get the cached user ID
 */
export function getCachedUserId(): string | null {
  return profileCacheUserId;
}

/**
 * Clear the profile cache (e.g., on logout)
 */
export function clearProfileCache(): void {
  cachedProfile = null;
  cachedTotalBookings = 0;
  cachedOwnerSubscriptionActive = false;
  cachedHasUsedTrial = false;
  profileCacheInitialized = false;
  profileCacheUserId = null;
}

/**
 * Check if profile has all required fields filled
 * Required: name, username, phoneNumber, email
 * Optional: password (not checked)
 */
export function isProfileComplete(): { complete: boolean; missingFields: string[] } {
  const profile = getCachedProfile();
  
  if (!profile) {
    return { complete: false, missingFields: ['Name', 'Username', 'Phone Number', 'Email'] };
  }
  
  const missingFields: string[] = [];
  
  if (!profile.name || !profile.name.trim()) {
    missingFields.push('Name');
  }
  
  if (!profile.username || !profile.username.trim()) {
    missingFields.push('Username');
  }
  
  if (!profile.phoneNumber || !profile.phoneNumber.trim()) {
    missingFields.push('Phone Number');
  }
  
  if (!profile.email || !profile.email.trim()) {
    missingFields.push('Email');
  }
  
  return {
    complete: missingFields.length === 0,
    missingFields,
  };
}

