import AsyncStorage from '@react-native-async-storage/async-storage';
import { getUserStorageKey } from './auth';

const BOATING_LICENSE_STORAGE_KEY = 'user_boating_license';
const ID_DOCUMENTS_STORAGE_KEY = 'user_id_documents';

interface BoatingLicense {
  uri: string;
  uploadedAt: string;
}

interface IDDocument {
  id: string;
  uri: string;
  uploadedAt: string;
}

// Cache licenses in memory for instant display
let cachedBoatingLicense: BoatingLicense | null = null;
let cachedIdDocument: IDDocument | null = null;
let licensesCacheInitialized = false;

/**
 * Preload licenses from AsyncStorage
 * Call this early in app initialization or when user logs in
 */
export async function preloadLicenses(): Promise<void> {
  try {
    const licenseKey = await getUserStorageKey(BOATING_LICENSE_STORAGE_KEY);
    const idKey = await getUserStorageKey(ID_DOCUMENTS_STORAGE_KEY);
    
    // Load both in parallel
    const [licenseData, idData] = await Promise.all([
      AsyncStorage.getItem(licenseKey),
      AsyncStorage.getItem(idKey),
    ]);

    // Parse and cache boating license
    if (licenseData) {
      try {
        cachedBoatingLicense = JSON.parse(licenseData);
      } catch (error) {
        console.error('Error parsing boating license:', error);
        cachedBoatingLicense = null;
      }
    } else {
      cachedBoatingLicense = null;
    }

    // Parse and cache ID document
    if (idData) {
      try {
        const parsed = JSON.parse(idData);
        // Handle both old array format and new single format
        if (Array.isArray(parsed) && parsed.length > 0) {
          cachedIdDocument = parsed[0];
        } else if (!Array.isArray(parsed)) {
          cachedIdDocument = parsed;
        } else {
          cachedIdDocument = null;
        }
      } catch (error) {
        console.error('Error parsing ID document:', error);
        cachedIdDocument = null;
      }
    } else {
      cachedIdDocument = null;
    }

    licensesCacheInitialized = true;
  } catch (error) {
    console.error('❌ [Licenses Cache] Error preloading:', error);
    cachedBoatingLicense = null;
    cachedIdDocument = null;
    licensesCacheInitialized = true;
  }
}

/**
 * Get cached boating license (synchronous, instant)
 */
export function getCachedBoatingLicense(): BoatingLicense | null {
  return licensesCacheInitialized ? cachedBoatingLicense : null;
}

/**
 * Get cached ID document (synchronous, instant)
 */
export function getCachedIdDocument(): IDDocument | null {
  return licensesCacheInitialized ? cachedIdDocument : null;
}

/**
 * Update cached boating license
 */
export function setCachedBoatingLicense(license: BoatingLicense | null): void {
  cachedBoatingLicense = license;
  licensesCacheInitialized = true;
}

/**
 * Update cached ID document
 */
export function setCachedIdDocument(document: IDDocument | null): void {
  cachedIdDocument = document;
  licensesCacheInitialized = true;
}

/**
 * Check if cache is initialized
 */
export function isLicensesCacheInitialized(): boolean {
  return licensesCacheInitialized;
}

/**
 * Clear the licenses cache (e.g., on logout)
 */
export function clearLicensesCache(): void {
  cachedBoatingLicense = null;
  cachedIdDocument = null;
  licensesCacheInitialized = false;
}

