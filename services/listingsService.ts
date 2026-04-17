import AsyncStorage from '@react-native-async-storage/async-storage';
import { Listing } from '../types/rentalRequest';
import { supabase } from '../utils/supabase';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

const STORAGE_KEY = 'listings';

// Load listings from storage
const loadListings = async (): Promise<Listing[]> => {
  try {
    const data = await AsyncStorage.getItem(STORAGE_KEY);
    return data ? JSON.parse(data) : [];
  } catch (error) {
    console.error('Error loading listings from storage:', error);
    return [];
  }
};

// Save listings to storage
const saveListings = async (listings: Listing[]): Promise<void> => {
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(listings));
  } catch (error) {
    console.error('Error saving listings to storage:', error);
  }
};

// Initialize with dummy data if empty
const initializeDefaultListings = async (): Promise<void> => {
  const listings = await loadListings();
  if (listings.length === 0) {
    const defaultListings: Listing[] = [
      {
        id: 'listing_1',
        ownerId: 'owner_1',
        name: 'Miami Beach Rentals',
        jetSkiModels: ['Sea-Doo GTI 130', 'Yamaha VX Cruiser', 'Kawasaki Jet Ski SX-R'],
        images: [
          'https://images.unsplash.com/photo-1559827260-dc66d52bef19?w=800',
          'https://images.unsplash.com/photo-1571019613454-1cb2f99b2d8b?w=800',
        ],
        pricePerHour: 75,
        rating: 4.8,
        location: {
          latitude: 25.7617,
          longitude: -80.1918,
        },
      },
    ];
    await saveListings(defaultListings);
  }
};

/**
 * Get a listing by ID (public access - for renters viewing any listing)
 * This function works for renters without owner_id filtering
 * Uses RLS policies that allow public/renter access to online/active listings
 */
export async function getListingByIdPublic(listingId: string): Promise<{
  id: string;
  name: string;
  description: string;
  photos: string[];
  pricePerHour: string;
  tier: string;
  specialPackages?: any[];
} | null> {
  try {
    if (__DEV__) {
      console.log('[getListingByIdPublic] Fetching public listing', {
        listingId,
        filters: {
          id: listingId,
          is_online: true,
        },
      });
    }

    // Build query with filters
    let query = supabase
      .from('owner_listings')
      .select('*')
      .eq('id', listingId)
      .eq('is_online', true); // Only show online listings

    // Add is_active filter if column exists (check dynamically to avoid errors)
    // Note: We'll use a safe approach - try to add the filter, but if column doesn't exist,
    // the query will still work (RLS will handle it)
    // For now, we'll check if is_active column exists via a separate query
    // But to keep it simple, we'll just query and let RLS handle filtering

    const { data, error } = await query.maybeSingle();

    if (error) {
      if (__DEV__) {
        console.error('[getListingByIdPublic] Supabase error:', {
          code: error.code,
          message: error.message,
          details: error.details,
          hint: error.hint,
        });
      }
      return null;
    }

    // .maybeSingle() returns null when no rows found (this is not an error)
    if (!data) {
      if (__DEV__) {
        console.log('[getListingByIdPublic] No listing found', {
          listingId,
        });
      }
      return null;
    }

    if (__DEV__) {
      console.log('[getListingByIdPublic] Found listing', {
        listingId: data.id,
        name: data.name,
        owner_id: data.owner_id,
        is_online: data.is_online,
      });
    }

    // Transform database format to app format
    return {
      id: data.id,
      name: data.name,
      description: data.description || '',
      photos: data.photos || [],
      pricePerHour: data.price_per_hour,
      tier: data.tier || 'standard',
      specialPackages: data.special_packages || [],
    };
  } catch (error) {
    if (__DEV__) {
      console.error('[getListingByIdPublic] Unexpected error:', error);
    }
    return null;
  }
}

export const listingsService = {
  /**
   * Get all listings for an owner
   */
  async getOwnerListings(ownerId: string): Promise<Listing[]> {
    await initializeDefaultListings();
    const listings = await loadListings();
    return listings.filter(l => l.ownerId === ownerId);
  },

  /**
   * Get a listing by ID (legacy - uses AsyncStorage)
   */
  async getListingById(listingId: string): Promise<Listing | null> {
    await initializeDefaultListings();
    const listings = await loadListings();
    return listings.find(l => l.id === listingId) || null;
  },

  /**
   * Create a new listing (for future use)
   */
  async createListing(listing: Omit<Listing, 'id'>): Promise<Listing> {
    const newListing: Listing = {
      ...listing,
      id: `listing_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
    };
    
    const listings = await loadListings();
    listings.push(newListing);
    await saveListings(listings);
    
    return newListing;
  },
};
