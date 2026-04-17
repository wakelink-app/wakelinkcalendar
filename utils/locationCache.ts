import * as Location from 'expo-location';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

interface CachedLocation {
  latitude: number;
  longitude: number;
  timestamp: number; // When location was cached
}

// Default location (Miami) for instant map load
const DEFAULT_LOCATION: CachedLocation = {
  latitude: 25.7617,
  longitude: -80.1918,
  timestamp: 0,
};

// Cache location in memory for instant access
let cachedLocation: CachedLocation | null = null;
let locationCacheInitialized = false;
let isLoadingLocation = false;

/**
 * Preload location from device GPS
 * Call this early in app initialization for instant map loading
 */
export async function preloadLocation(): Promise<void> {
  // Don't reload if already loading or if we have recent location
  if (isLoadingLocation) {
    return;
  }

  // If we have a location less than 15 seconds old, use it (fresher = better drive times)
  if (cachedLocation && cachedLocation.timestamp > 0 && Date.now() - cachedLocation.timestamp < 15000) {
    locationCacheInitialized = true;
    return;
  }

  // Set default location IMMEDIATELY (before async work) - instant access!
  cachedLocation = DEFAULT_LOCATION;
  locationCacheInitialized = true;

  try {
    isLoadingLocation = true;

    // Try to get last known position first (instant, no GPS needed)
    try {
      const lastKnownPosition = await Location.getLastKnownPositionAsync({
        maxAge: 10000, // Use only if less than 10 seconds old (avoids stale/wrong spot)
      });
      
      if (lastKnownPosition) {
        const { latitude, longitude } = lastKnownPosition.coords;
        cachedLocation = {
          latitude,
          longitude,
          timestamp: Date.now(),
        };
        isLoadingLocation = false;
        if (__DEV__) {
          console.log('[Location Cache] Using last known position:', latitude, longitude);
        }
        return; // Exit early with last known position
      }
    } catch (lastKnownError) {
      // Fall through to getting fresh location
    }

    // Request permission
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') {
      if (__DEV__) {
        console.log('[Location Cache] Location permission not granted - using default');
      }
      // Default already set above
      isLoadingLocation = false;
      return;
    }

    // Get fresh location - use High for accuracy (GPS, not cell/WiFi)
    const currentLocation = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.High,
    });

    const { latitude, longitude } = currentLocation.coords;
    
    cachedLocation = {
      latitude,
      longitude,
      timestamp: Date.now(),
    };

    if (__DEV__) {
      console.log('[Location Cache] Location preloaded:', latitude, longitude);
    }
  } catch (error) {
    if (__DEV__) {
      console.error('[Location Cache] Error preloading location:', error);
    }
    // Default already set above
  } finally {
    isLoadingLocation = false;
  }
}

/**
 * Get cached location as { lat, lng } for drive time APIs.
 * Single format used by drivingTimeService, DrivingTimeBox, OwnerListingsBottomSheet.
 */
export function getCachedLocationAsLatLng(): { lat: number; lng: number } {
  const c = getCachedLocation();
  return { lat: c.latitude, lng: c.longitude };
}

/**
 * Get cached location (synchronous, instant)
 * Returns default location if not yet loaded
 */
export function getCachedLocation(): { latitude: number; longitude: number } {
  if (cachedLocation) {
    return {
      latitude: cachedLocation.latitude,
      longitude: cachedLocation.longitude,
    };
  }
  
  // Return default location if not loaded yet
  return {
    latitude: DEFAULT_LOCATION.latitude,
    longitude: DEFAULT_LOCATION.longitude,
  };
}

/**
 * Update cached location (call after getting fresh location)
 */
export function updateCachedLocation(latitude: number, longitude: number): void {
  cachedLocation = {
    latitude,
    longitude,
    timestamp: Date.now(),
  };
  locationCacheInitialized = true;
}

/**
 * Get current location (async) - updates cache automatically
 * Use this when you need fresh location data
 */
export async function getCurrentLocation(): Promise<{ latitude: number; longitude: number }> {
  try {
    // Request permission if needed
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') {
      // Return cached or default location if permission not granted
      return getCachedLocation();
    }

    // Get current location with GPS accuracy
    const currentLocation = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.High,
    });

    const { latitude, longitude } = currentLocation.coords;
    
    // Update cache with fresh location
    updateCachedLocation(latitude, longitude);
    
    return { latitude, longitude };
  } catch (error) {
    if (__DEV__) {
      console.error('[Location Cache] Error getting current location:', error);
    }
    // Return cached or default location on error
    return getCachedLocation();
  }
}

/**
 * Check if cache is initialized
 */
export function isLocationCacheInitialized(): boolean {
  return locationCacheInitialized;
}

/**
 * Check if location is fresh (less than 30 seconds old)
 */
export function isLocationFresh(): boolean {
  if (!cachedLocation) {
    return false;
  }
  return Date.now() - cachedLocation.timestamp < 30000;
}

/**
 * True when we're using the default Miami location (no real GPS fix yet).
 * Use this to avoid showing drive times when origin would be wrong.
 */
export function isDefaultLocation(): boolean {
  return !cachedLocation || cachedLocation.timestamp === 0;
}

/**
 * True when location is too old for accurate drive times (> 2 min).
 * Use to avoid fetching with stale origin when user may have moved.
 */
export function isLocationTooStale(): boolean {
  if (!cachedLocation || cachedLocation.timestamp === 0) return true;
  return Date.now() - cachedLocation.timestamp > 120000;
}

/**
 * Clear the location cache (e.g., on logout or when you want to force refresh)
 */
export function clearLocationCache(): void {
  cachedLocation = null;
  locationCacheInitialized = false;
  isLoadingLocation = false;
}

