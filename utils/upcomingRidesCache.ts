/**
 * Upcoming Rides Cache
 * 
 * Preloads upcoming rides data in background for instant display
 */

import { supabase } from './supabase';
import { getOwnerBookings } from '../services/bookingService';
import { getUserStorageKey } from './auth';
import AsyncStorage from '@react-native-async-storage/async-storage';

declare const __DEV__: boolean;

/**
 * Fast preload using bootstrap data (no network calls)
 * Builds cache instantly from already-fetched bootstrap data
 */
export async function preloadUpcomingRidesFromBootstrap(ownerBookings: any[]): Promise<void> {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return;
    }

    const cacheKey = await getUserStorageKey('cached_owner_rides');
    const [deletedDummyKey, deletedCompletedKey] = await Promise.all([
      getUserStorageKey('deleted_dummy_rides'),
      getUserStorageKey('deleted_completed_bookings'),
    ]);

    const [deletedDummyRides, deletedCompletedBookings] = await Promise.all([
      AsyncStorage.getItem(deletedDummyKey),
      AsyncStorage.getItem(deletedCompletedKey),
    ]);

    const deletedDummyIds = deletedDummyRides ? new Set(JSON.parse(deletedDummyRides)) : new Set();
    const deletedCompletedIds = deletedCompletedBookings ? new Set(JSON.parse(deletedCompletedBookings)) : new Set();
    const allDeletedIds = new Set([...deletedDummyIds, ...deletedCompletedIds]);

    // Convert booking requests to rides format (fast - no network calls)
    const acceptedRides = ownerBookings
      .filter(r => !allDeletedIds.has(r.id))
      .map(r => ({
        id: r.id,
        renterId: r.renter_id,
        renterName: r.renter_name || 'Guest',
        renterPhoneNumber: undefined as string | undefined,
        ownerId: r.claimed_by_owner_id || null,
        hours: r.hours || 1,
        listingId: r.listing_id || null,
        jetSkiModel: r.listing_name || 'Jet Ski',
        startTime: r.start_time,
        endTime: r.end_time,
        address: (r.address && r.address.trim().length > 0 && r.address !== 'Address TBD')
          ? r.address.trim()
          : 'Address TBD',
        notes: null,
        price: r.total_price || (r.hours || 1) * 120,
        signedAgreementUrl: null,
        status: 'renter_confirmed' as const,
        createdAt: r.created_at || new Date().toISOString(),
        updatedAt: r.updated_at || new Date().toISOString(),
        isSpecialPackage: false,
        listingPhotos: undefined as string[] | undefined,
        pickupLatitude: undefined as number | undefined,
        pickupLongitude: undefined as number | undefined,
      }));

    // Also fetch instant bookings in parallel (lightweight query)
    const now = new Date().toISOString();
    const instantBookingsPromise = supabase
      .from('bookings')
      .select('id, listing_id, owner_id, renter_id, start_time, end_time, status, pickup_address, pickup_latitude, pickup_longitude, renter_name, total_price')
      .eq('owner_id', user.id)
      .eq('status', 'confirmed')
      .gte('end_time', now)
      .order('start_time', { ascending: true })
      .limit(50); // Limit to speed up query

    const { data: instantBookings } = await instantBookingsPromise;

    const instantBookingsAsRides = (instantBookings || [])
      .filter(b => !allDeletedIds.has(b.id))
      .map(b => {
        const hours = b.start_time && b.end_time
          ? Math.round((new Date(b.end_time).getTime() - new Date(b.start_time).getTime()) / (1000 * 60 * 60) * 10) / 10
          : 1;
        
        return {
          id: b.id,
          renterId: b.renter_id,
          renterName: b.renter_name || 'Guest',
          renterPhoneNumber: undefined as string | undefined,
          ownerId: b.owner_id || null,
          hours,
          listingId: b.listing_id || null,
          jetSkiModel: 'Jet Ski',
          startTime: b.start_time,
          endTime: b.end_time,
          address: (b.pickup_address && b.pickup_address.trim().length > 0 && b.pickup_address !== 'Address TBD')
            ? b.pickup_address.trim()
            : 'Address TBD',
          notes: null,
          price: b.total_price ? parseFloat(b.total_price.toString()) : (hours * 120),
          signedAgreementUrl: null,
          status: 'renter_confirmed' as const,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          isSpecialPackage: false,
          listingPhotos: undefined as string[] | undefined,
          pickupLatitude: b.pickup_latitude ? Number(b.pickup_latitude) : undefined,
          pickupLongitude: b.pickup_longitude ? Number(b.pickup_longitude) : undefined,
        };
      });

    const allRides = [...acceptedRides, ...instantBookingsAsRides];

    // Cache immediately (no listing preloading - that's expensive)
    await AsyncStorage.setItem(cacheKey, JSON.stringify({
      allRides,
      timestamp: Date.now(),
    }));

    if (__DEV__) {
      console.log('[Upcoming Rides Cache] Fast preload from bootstrap:', allRides.length, 'rides');
    }
  } catch (error) {
    if (__DEV__) {
      console.error('[Upcoming Rides Cache] Error fast preloading:', error);
    }
  }
}

/**
 * Preload upcoming rides data in background
 * Call this from profile page to speed up navigation to owner hub
 */
export async function preloadUpcomingRides(): Promise<void> {
  try {
    // Get current user
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return;
    }

    // Check if we already have fresh cache (less than 30 seconds old)
    const cacheKey = await getUserStorageKey('cached_owner_rides');
    const cachedData = await AsyncStorage.getItem(cacheKey);
    if (cachedData) {
      try {
        const cached = JSON.parse(cachedData);
        const cacheTimestamp = cached.timestamp || 0;
        const age = Date.now() - cacheTimestamp;
        // If cache is less than 30 seconds old, skip reload
        if (age < 30000) {
          if (__DEV__) {
            console.log('[Upcoming Rides Cache] Using fresh cache, skipping reload');
          }
          return;
        }
      } catch {
        // Continue to reload if cache parse fails
      }
    }

    if (__DEV__) {
      console.log('[Upcoming Rides Cache] Preloading upcoming rides...');
    }

    // Fetch data in parallel
    const [bookingRequests, deletedDummyKey, deletedCompletedKey] = await Promise.all([
      getOwnerBookings(user.id),
      getUserStorageKey('deleted_dummy_rides'),
      getUserStorageKey('deleted_completed_bookings'),
    ]);

    // Also fetch from bookings table (instant book confirmed and in_progress bookings)
    // Limit query to speed up - only fetch upcoming/active rides
    const now = new Date().toISOString();
    const { data: instantBookings } = await supabase
      .from('bookings')
      .select('id, listing_id, owner_id, renter_id, start_time, end_time, status, pickup_address, pickup_latitude, pickup_longitude, renter_name, total_price')
      .eq('owner_id', user.id)
      .in('status', ['confirmed', 'in_progress']) // Include both confirmed and in_progress
      .gte('end_time', now) // Only upcoming/active (not past)
      .order('start_time', { ascending: true })
      .limit(50); // Limit to speed up query

    const [deletedDummyRides, deletedCompletedBookings] = await Promise.all([
      AsyncStorage.getItem(deletedDummyKey),
      AsyncStorage.getItem(deletedCompletedKey),
    ]);

    const deletedDummyIds = deletedDummyRides ? new Set(JSON.parse(deletedDummyRides)) : new Set();
    const deletedCompletedIds = deletedCompletedBookings ? new Set(JSON.parse(deletedCompletedBookings)) : new Set();
    const allDeletedIds = new Set([...deletedDummyIds, ...deletedCompletedIds]);

    // Convert booking requests to rides format
    const acceptedRides = bookingRequests
      .filter(r => !allDeletedIds.has(r.id))
      .map(r => ({
        id: r.id,
        renterId: r.renter_id,
        renterName: r.renter_name || 'Guest',
        renterPhoneNumber: undefined as string | undefined,
        ownerId: r.claimed_by_owner_id || null,
        hours: r.hours || 1,
        listingId: r.listing_id || null,
        jetSkiModel: r.listing_name || 'Jet Ski',
        startTime: r.start_time,
        endTime: r.end_time,
        address: (r.address && r.address.trim().length > 0 && r.address !== 'Address TBD')
          ? r.address.trim()
          : 'Address TBD',
        notes: null,
        price: r.total_price || (r.hours || 1) * 120,
        signedAgreementUrl: null,
        status: 'renter_confirmed' as const,
        createdAt: r.created_at || new Date().toISOString(),
        updatedAt: r.updated_at || new Date().toISOString(),
        isSpecialPackage: false,
        listingPhotos: undefined as string[] | undefined,
        pickupLatitude: undefined as number | undefined,
        pickupLongitude: undefined as number | undefined,
      }));

    // Convert instant bookings to rides format (simplified - don't fetch all details in background)
    const instantBookingsAsRides = (instantBookings || [])
      .filter(b => !allDeletedIds.has(b.id))
      .map(b => {
        const hours = b.start_time && b.end_time
          ? Math.round((new Date(b.end_time).getTime() - new Date(b.start_time).getTime()) / (1000 * 60 * 60) * 10) / 10
          : 1;
        
        return {
          id: b.id,
          renterId: b.renter_id,
          renterName: b.renter_name || 'Guest',
          renterPhoneNumber: undefined as string | undefined,
          ownerId: b.owner_id || null,
          hours,
          listingId: b.listing_id || null,
          jetSkiModel: 'Jet Ski', // Will be loaded when needed
          startTime: b.start_time,
          endTime: b.end_time,
          address: (b.pickup_address && b.pickup_address.trim().length > 0 && b.pickup_address !== 'Address TBD')
            ? b.pickup_address.trim()
            : 'Address TBD',
          notes: null,
          price: b.total_price ? parseFloat(b.total_price.toString()) : (hours * 120),
          signedAgreementUrl: null,
          status: 'renter_confirmed' as const,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          isSpecialPackage: false,
          listingPhotos: undefined as string[] | undefined,
          pickupLatitude: b.pickup_latitude ? Number(b.pickup_latitude) : undefined,
          pickupLongitude: b.pickup_longitude ? Number(b.pickup_longitude) : undefined,
        };
      });

    // Combine both sources
    const allRides = [...acceptedRides, ...instantBookingsAsRides];

    // Cache the data with timestamp immediately
    await AsyncStorage.setItem(cacheKey, JSON.stringify({
      allRides,
      timestamp: Date.now(),
    }));

    // Don't preload listing details here - it's expensive and not needed for initial display
    // Listing details will be loaded on-demand when user opens ride details

    if (__DEV__) {
      console.log('[Upcoming Rides Cache] Preloaded', allRides.length, 'rides');
    }
  } catch (error) {
    if (__DEV__) {
      console.error('[Upcoming Rides Cache] Error preloading:', error);
    }
    // Silent fail - preloading is not critical
  }
}

