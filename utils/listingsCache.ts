import { getOwnerListings, type OwnerListing } from '../services/ownerListingsService';
import { supabase } from './supabase';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

const SNAPSHOT_KEY_PREFIX = 'owner_listings_ui_snapshot_';

// Cache listings data in memory for instant display
let cachedListings: OwnerListing[] = [];
let listingsCacheInitialized = false;

function snapshotKeyForUser(userId: string): string {
  return `${SNAPSHOT_KEY_PREFIX}${userId}`;
}

async function persistListingsSnapshot(listings: OwnerListing[]): Promise<void> {
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const uid = session?.user?.id;
    if (!uid) return;
    const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
    await AsyncStorage.setItem(snapshotKeyForUser(uid), JSON.stringify(listings));
  } catch {
    // non-fatal
  }
}

/**
 * Restore last known listings from disk (call once per bootstrap before UI).
 * Only applies non-empty snapshots so "never loaded" stays uninitialized.
 */
export async function hydrateListingsFromDisk(userId: string): Promise<void> {
  try {
    const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
    const raw = await AsyncStorage.getItem(snapshotKeyForUser(userId));
    if (!raw) return;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return;
    setCachedListings(parsed as OwnerListing[], { persist: false });
  } catch {
    // corrupt or missing
  }
}

/** Remove persisted snapshot (e.g. logout). */
export async function removeListingsDiskSnapshot(userId: string): Promise<void> {
  try {
    const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
    await AsyncStorage.removeItem(snapshotKeyForUser(userId));
  } catch {
    // ignore
  }
}

/**
 * Preload listings data from Supabase
 * Call this early (e.g., on profile page) so listings are ready when user navigates
 */
export async function preloadListings(): Promise<void> {
  try {
    const listings = await getOwnerListings();
    setCachedListings(listings);
    if (__DEV__) {
      console.log(`[Listings Cache] Preloaded ${listings.length} listings`);
    }
  } catch (error) {
    if (__DEV__) {
      console.error('[Listings Cache] Error preloading:', error);
    }
    // Keep existing hydrated / in-memory cache on failure
  }
}

/**
 * Get cached listings (synchronous, instant)
 */
export function getCachedListings(): OwnerListing[] {
  return listingsCacheInitialized ? cachedListings : [];
}

/**
 * Update cached listings (and persist a copy for next cold start unless `persist: false`).
 */
export function setCachedListings(
  listings: OwnerListing[],
  opts?: { persist?: boolean }
): void {
  cachedListings = listings;
  listingsCacheInitialized = true;
  if (opts?.persist !== false) {
    void persistListingsSnapshot(listings);
  }
}

/**
 * Check if cache is initialized
 */
export function isListingsCacheInitialized(): boolean {
  return listingsCacheInitialized;
}

/**
 * Clear the listings cache (e.g., on logout)
 */
export function clearListingsCache(): void {
  cachedListings = [];
  listingsCacheInitialized = false;
}
