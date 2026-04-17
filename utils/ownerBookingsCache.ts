/**
 * Owner Bookings Cache
 * 
 * Preloads owner bookings and caches them to AsyncStorage
 * for instant loading on the upcoming rides page
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { getUserStorageKey } from './auth';
import { supabase } from './supabase';
import { getOwnerBookings, BookingRequest } from '../services/bookingService';
import { RentalRequest, RentalRequestStatus } from '../types/rentalRequest';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

type RideWithMetadata = RentalRequest & { isSpecialPackage?: boolean; isTimerInProgress?: boolean };

/**
 * Convert BookingRequest to RentalRequest format (matches owner-hub-upcoming-rides conversion)
 */
function convertBookingRequestToRentalRequest(br: BookingRequest): RideWithMetadata {
  // Map status from BookingRequest to RentalRequest format
  let status: RentalRequestStatus = 'renter_confirmed';
  if (br.status === 'COMPLETED') {
    // COMPLETED means renter confirmed pickup details - treat as upcoming/confirmed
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
 * Preload owner bookings from Supabase and cache to AsyncStorage
 * Call this early in app initialization or when user navigates to profile
 */
export async function preloadOwnerBookings(): Promise<void> {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return;
    }

    // Fetch owner bookings from Supabase
    const ownerBookings = await getOwnerBookings(user.id);
    
    if (ownerBookings.length > 0) {
      // Convert BookingRequest to RentalRequest format
      const convertedRides = ownerBookings.map(convertBookingRequestToRentalRequest);
      
      // Cache to AsyncStorage in the format expected by owner-hub-upcoming-rides
      const cacheKey = await getUserStorageKey('cached_owner_rides');
      await AsyncStorage.setItem(cacheKey, JSON.stringify({
        allRides: convertedRides,
      }));
      
      if (__DEV__) {
        console.log('📦 [Owner Bookings Cache] Preloaded and cached', convertedRides.length, 'rides');
      }
    }
  } catch (error) {
    if (__DEV__) {
      console.error('❌ [Owner Bookings Cache] Error preloading:', error);
    }
    // Ignore errors - not critical
  }
}

