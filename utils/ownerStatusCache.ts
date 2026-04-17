import AsyncStorage from '@react-native-async-storage/async-storage';

const OWNER_STATUS_KEY = 'owner_online_status';

// Cache status in memory for instant display
let cachedOnlineStatus: boolean | null = null;
let statusCacheInitialized = false;

/**
 * Preload owner status from AsyncStorage
 * Call this early in app initialization
 */
export async function preloadOwnerStatus(): Promise<void> {
  try {
    const { getUserStorageKey } = await import('./auth');
    const statusKey = await getUserStorageKey(OWNER_STATUS_KEY);
    const status = await AsyncStorage.getItem(statusKey);
    cachedOnlineStatus = status === 'true';
    statusCacheInitialized = true;
    console.log('📡 [Owner Status Cache] Preloaded from AsyncStorage:', { statusKey, status, cachedOnlineStatus });
  } catch (error) {
    console.error('❌ [Owner Status Cache] Error preloading:', error);
    cachedOnlineStatus = false;
    statusCacheInitialized = true;
  }
}

/**
 * Get cached owner status (synchronous, instant)
 */
export function getCachedOwnerStatus(): boolean | null {
  return statusCacheInitialized ? cachedOnlineStatus : null;
}

/**
 * Update cached owner status
 */
export function setCachedOwnerStatus(value: boolean): void {
  cachedOnlineStatus = value;
  statusCacheInitialized = true;
}

/**
 * Check if cache is initialized
 */
export function isCacheInitialized(): boolean {
  return statusCacheInitialized;
}

