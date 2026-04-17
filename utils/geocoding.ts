import * as Location from 'expo-location';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

interface CachedGeocodeResult {
  address: string;
  timestamp: number;
}

interface PendingRequest {
  resolve: (address: string) => void;
  reject: (error: Error) => void;
}

// Cache geocoding results by coordinates (rounded to 4 decimal places for ~11m accuracy)
const geocodeCache = new Map<string, CachedGeocodeResult>();

// Track pending requests to avoid duplicate calls for same coordinates
const pendingRequests = new Map<string, PendingRequest[]>();

// Rate limiting: track last request time and enforce minimum delay
let lastRequestTime = 0;
const MIN_REQUEST_INTERVAL = 1000; // 1 second between requests
const CACHE_DURATION = 5 * 60 * 1000; // 5 minutes cache duration

// Queue for rate-limited requests
const requestQueue: Array<() => Promise<void>> = [];
let isProcessingQueue = false;

/**
 * Round coordinates to 4 decimal places (~11m accuracy) for cache key
 */
function getCacheKey(lat: number, lng: number): string {
  return `${lat.toFixed(4)}_${lng.toFixed(4)}`;
}

/**
 * Format address from geocoding result
 */
function formatAddress(result: Location.LocationGeocodedAddress): string {
  const parts: string[] = [];
  
  if (result.streetNumber) parts.push(result.streetNumber);
  if (result.street) parts.push(result.street);
  if (result.city) parts.push(result.city);
  if (result.region) parts.push(result.region);
  if (result.postalCode) parts.push(result.postalCode);
  
  return parts.length > 0 ? parts.join(', ') : 'Address not available';
}

/**
 * Process the request queue with rate limiting
 */
async function processQueue(): Promise<void> {
  if (isProcessingQueue || requestQueue.length === 0) {
    return;
  }

  isProcessingQueue = true;

  while (requestQueue.length > 0) {
    const now = Date.now();
    const timeSinceLastRequest = now - lastRequestTime;

    // Wait if we're making requests too quickly
    if (timeSinceLastRequest < MIN_REQUEST_INTERVAL) {
      await new Promise(resolve => 
        setTimeout(resolve, MIN_REQUEST_INTERVAL - timeSinceLastRequest)
      );
    }

    const request = requestQueue.shift();
    if (request) {
      lastRequestTime = Date.now();
      try {
        await request();
      } catch (error) {
        // Error handling is done in the request itself
        if (__DEV__) {
          console.error('[Geocoding] Error in queued request:', error);
        }
      }
    }
  }

  isProcessingQueue = false;
}

/**
 * Reverse geocode coordinates with rate limiting and caching
 * Prevents rate limit errors by:
 * 1. Caching results for 5 minutes
 * 2. Rate limiting requests (1 per second)
 * 3. Deduplicating concurrent requests for same coordinates
 * 4. Handling rate limit errors gracefully
 */
export async function reverseGeocode(
  lat: number,
  lng: number
): Promise<string> {
  // Validate inputs
  if (isNaN(lat) || isNaN(lng)) {
    return 'Address not available';
  }

  const cacheKey = getCacheKey(lat, lng);

  // Check cache first
  const cached = geocodeCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_DURATION) {
    if (__DEV__) {
      console.log('[Geocoding] Using cached result for', cacheKey);
    }
    return cached.address;
  }

  // Check if there's already a pending request for these coordinates
  const pending = pendingRequests.get(cacheKey);
  if (pending) {
    if (__DEV__) {
      console.log('[Geocoding] Waiting for pending request for', cacheKey);
    }
    // Wait for the existing request to complete
    return new Promise((resolve, reject) => {
      pending.push({ resolve, reject });
    });
  }

  // Create new pending request list
  const pendingList: PendingRequest[] = [];
  pendingRequests.set(cacheKey, pendingList);

  // Create the actual geocoding request
  const performGeocode = async (): Promise<void> => {
    try {
      if (__DEV__) {
        console.log('[Geocoding] Making request for', cacheKey);
      }

      const results = await Location.reverseGeocodeAsync({
        latitude: lat,
        longitude: lng,
      });

      let address = 'Address not available';
      
      if (results && results.length > 0) {
        address = formatAddress(results[0]);
      }

      // Cache the result
      geocodeCache.set(cacheKey, {
        address,
        timestamp: Date.now(),
      });

      // Resolve all pending requests
      pendingList.forEach(({ resolve }) => resolve(address));
    } catch (error: any) {
      // Handle rate limit errors gracefully
      const errorMessage = error?.message || String(error);
      const isRateLimit = errorMessage.includes('rate limit') || 
                         errorMessage.includes('too many requests');

      if (isRateLimit) {
        if (__DEV__) {
          console.warn('[Geocoding] Rate limit hit, using fallback for', cacheKey);
        }
        
        // Use cached result even if expired, or return fallback
        const expiredCache = geocodeCache.get(cacheKey);
        const fallbackAddress = expiredCache?.address || 'Address not available';
        
        // Resolve with fallback
        pendingList.forEach(({ resolve }) => resolve(fallbackAddress));
      } else {
        // Other errors - reject all pending requests
        if (__DEV__) {
          console.error('[Geocoding] Error reverse geocoding:', error);
        }
        pendingList.forEach(({ reject }) => reject(error));
      }
    } finally {
      // Clean up pending requests
      pendingRequests.delete(cacheKey);
    }
  };

  // Add to queue for rate limiting
  requestQueue.push(performGeocode);
  processQueue();

  // Wait for the request to complete
  return new Promise((resolve, reject) => {
    pendingList.push({ resolve, reject });
  });
}

/**
 * Clear the geocoding cache
 */
export function clearGeocodeCache(): void {
  geocodeCache.clear();
  pendingRequests.clear();
}

/**
 * Get cache statistics (for debugging)
 */
export function getGeocodeCacheStats(): {
  cacheSize: number;
  pendingRequests: number;
  queueLength: number;
} {
  return {
    cacheSize: geocodeCache.size,
    pendingRequests: pendingRequests.size,
    queueLength: requestQueue.length,
  };
}

