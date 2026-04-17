/**
 * Cache Service
 * 
 * Provides instant access to all user data via in-memory caches
 * All caches are updated by bootstrap service after DB fetch
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { getUserStorageKey } from '../utils/auth';
import { UserProfile } from './profileService';
import type { StripeConnectStatus } from './stripeStatusService';
import { UserLicenses } from './licenseService';
import { Notification } from './notificationService';
import type { BookingRequest } from './bookingService';
import { RentalRequest, RentalRequestStatus } from '../types/rentalRequest';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

// In-memory caches for instant access
let cachedProfile: UserProfile | null = null;
let cachedRenterBookings: any[] = [];
let cachedOwnerBookings: any[] = [];
let cachedNotifications: Notification[] = [];
let cachedStripeStatus: StripeConnectStatus | null = null;
let cachedLicenses: UserLicenses = { boatingLicense: null, idDocument: null };
let cachesInitialized = false;

/**
 * Update all caches instantly (called by bootstrap after DB fetch)
 */
export function updateAllCaches(data: {
  profile: UserProfile | null;
  renterBookings: any[];
  ownerBookings: any[];
  notifications: Notification[];
  stripeStatus: StripeConnectStatus | null;
  licenses: UserLicenses;
}): void {
  cachedProfile = data.profile;
  cachedRenterBookings = data.renterBookings;
  cachedOwnerBookings = data.ownerBookings;
  cachedNotifications = data.notifications;
  cachedStripeStatus = data.stripeStatus;
  cachedLicenses = data.licenses;
  cachesInitialized = true;

  if (__DEV__) {
    console.log('⚡ [Cache] All caches updated instantly');
  }
}

/**
 * Get cached profile (instant)
 */
export function getCachedProfileData(): UserProfile | null {
  return cachesInitialized ? cachedProfile : null;
}

/**
 * Get cached renter bookings (instant)
 */
export function getCachedRenterBookings(): any[] {
  return cachesInitialized ? cachedRenterBookings : [];
}

/**
 * Get cached owner bookings (instant)
 */
export function getCachedOwnerBookings(): any[] {
  return cachesInitialized ? cachedOwnerBookings : [];
}

/**
 * Get cached notifications (instant)
 */
export function getCachedNotifications(): Notification[] {
  return cachesInitialized ? cachedNotifications : [];
}

/**
 * Get cached Stripe status (instant)
 */
export function getCachedStripeStatus(): StripeConnectStatus | null {
  return cachesInitialized ? cachedStripeStatus : null;
}

/**
 * Get cached licenses (instant)
 */
export function getCachedLicenses(): UserLicenses {
  return cachesInitialized ? cachedLicenses : { boatingLicense: null, idDocument: null };
}

/**
 * Check if caches are initialized
 */
export function areCachesInitialized(): boolean {
  return cachesInitialized;
}

/**
 * Clear all caches (on logout)
 */
export function clearAllCaches(): void {
  cachedProfile = null;
  cachedRenterBookings = [];
  cachedOwnerBookings = [];
  cachedNotifications = [];
  cachedStripeStatus = null;
  cachedLicenses = { boatingLicense: null, idDocument: null };
  cachesInitialized = false;

  if (__DEV__) {
    console.log('🧹 [Cache] All caches cleared');
  }
}

/**
 * Save bookings to AsyncStorage cache for instant loading on next app start
 */
export async function cacheBookingsToStorage(bookings: any[]): Promise<void> {
  try {
    const { data: { user } } = await (await import('../utils/supabase')).supabase.auth.getUser();
    if (user) {
      const cacheKey = await getUserStorageKey('cached_renter_bookings');
      await AsyncStorage.setItem(cacheKey, JSON.stringify(bookings));
    }
  } catch (error) {
    // Ignore cache errors
  }
}

/**
 * Convert BookingRequest to RentalRequest format (matches owner-hub-upcoming-rides conversion)
 */
function convertBookingRequestToRentalRequest(br: BookingRequest): RentalRequest & { isSpecialPackage?: boolean } {
  // Map status from BookingRequest to RentalRequest format
  let status: RentalRequestStatus = 'renter_confirmed';
  if (br.status === 'COMPLETED') {
    status = 'details_sent';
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
  };
}

/**
 * Save owner bookings to AsyncStorage cache for instant loading on next app start
 * Converts BookingRequest[] to RentalRequest[] format expected by owner-hub-upcoming-rides
 */
export async function cacheOwnerBookingsToStorage(bookings: BookingRequest[]): Promise<void> {
  try {
    const { data: { user } } = await (await import('../utils/supabase')).supabase.auth.getUser();
    if (user) {
      // Convert BookingRequest to RentalRequest format
      const convertedRides = bookings.map(convertBookingRequestToRentalRequest);
      
      const cacheKey = await getUserStorageKey('cached_owner_rides');
      // Format to match what owner-hub-upcoming-rides expects
      await AsyncStorage.setItem(cacheKey, JSON.stringify({
        allRides: convertedRides,
      }));
    }
  } catch (error) {
    // Ignore cache errors
  }
}

