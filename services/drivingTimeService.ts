/**
 * Single source of truth for drive time across the app.
 * All "X min drive • Arrive by X:XX" displays use this service.
 * Usages: DrivingTimeBox, OwnerListingsBottomSheet.
 *
 * Provider order: Google > TomTom > OSRM.
 * Google and TomTom are traffic-aware; OSRM is fallback (no traffic).
 *
 * IMPORTANT: For consistent times across all screens, origin is resolved from
 * a shared cache. Use getDrivingTimeFromCurrentLocation(destination) so every
 * screen uses the same "current location" logic.
 *
 * Caching: Results cached by destination for 3 min. Uses location cache for origin
 * when available for instant display.
 */

import * as Location from 'expo-location';
import { getCachedLocationAsLatLng, isDefaultLocation } from '../utils/locationCache';

export interface DrivingTimeResult {
  durationMinutes: number;
  distanceMiles: number;
}

// Support both process.env (Expo) and Constants.expoConfig.extra for API keys
const getEnv = (key: string): string => {
  if (typeof process !== 'undefined' && process.env?.[key]?.trim?.()) return process.env[key].trim();
  try {
    const Constants = require('expo-constants').default;
    const extra = Constants?.expoConfig?.extra;
    const map: Record<string, string> = {
      EXPO_PUBLIC_GOOGLE_MAPS_API_KEY: extra?.googleMapsApiKey ?? '',
      EXPO_PUBLIC_TOMTOM_API_KEY: extra?.tomtomApiKey ?? '',
    };
    return map[key]?.trim?.() ?? '';
  } catch {
    return '';
  }
};
const GOOGLE_KEY = getEnv('EXPO_PUBLIC_GOOGLE_MAPS_API_KEY');
const TOMTOM_KEY = getEnv('EXPO_PUBLIC_TOMTOM_API_KEY');

/**
 * Google Distance Matrix API – traffic-aware, matches Google Maps.
 * Enable "Distance Matrix API" in Google Cloud Console.
 */
async function getGoogleDrivingTime(
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number }
): Promise<DrivingTimeResult | null> {
  if (!GOOGLE_KEY) {
    if (__DEV__) console.warn('[DrivingTime] Google skipped: EXPO_PUBLIC_GOOGLE_MAPS_API_KEY not set. Add to .env and enable Distance Matrix API in Google Cloud.');
    return null;
  }
  try {
    const departureTime = Math.floor(Date.now() / 1000);
    const orig = `${Number(origin.lat).toFixed(6)},${Number(origin.lng).toFixed(6)}`;
    const dest = `${Number(destination.lat).toFixed(6)},${Number(destination.lng).toFixed(6)}`;
    const params = new URLSearchParams({
      origins: orig,
      destinations: dest,
      mode: 'driving',
      departure_time: departureTime.toString(),
      traffic_model: 'best_guess',
      key: GOOGLE_KEY,
    });
    const url = `https://maps.googleapis.com/maps/api/distancematrix/json?${params}`;
    const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
    if (!res.ok) {
      if (__DEV__) console.warn('[DrivingTime] Google failed:', res.status, res.statusText);
      return null;
    }
    const data = await res.json();
    if (data?.status !== 'OK') {
      if (__DEV__) console.warn('[DrivingTime] Google Distance Matrix status:', data?.status, data?.error_message || '');
      if (data?.status === 'REQUEST_DENIED' && __DEV__) {
        console.warn('[DrivingTime] Enable "Distance Matrix API" in Google Cloud Console → APIs & Services → Library');
      }
      return null;
    }
    const el = data?.rows?.[0]?.elements?.[0];
    if (!el || el?.status !== 'OK') {
      if (__DEV__) console.warn('[DrivingTime] Google element status:', el?.status || 'no element');
      return null;
    }
    // Prefer duration_in_traffic (live traffic); else duration (historical average)
    const durationSec = el?.duration_in_traffic?.value ?? el?.duration?.value;
    const distanceMeters = el?.distance?.value;
    if (typeof durationSec !== 'number' || durationSec <= 0) return null;
    const durationMinutes = Math.max(1, Math.round(durationSec / 60)); // Round for accuracy; min 1 for valid route
    const distanceMiles = typeof distanceMeters === 'number' && distanceMeters >= 0
      ? Math.round((distanceMeters / 1609.34) * 10) / 10
      : 0;
    return { durationMinutes, distanceMiles };
  } catch {
    return null;
  }
}

/**
 * TomTom Routing API with real-time traffic.
 * Uses traffic=true for live congestion, incidents, and typical speeds.
 */
async function getTomTomDrivingTime(
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number }
): Promise<DrivingTimeResult | null> {
  if (!TOMTOM_KEY) return null;
  try {
    const locs = `${Number(origin.lat).toFixed(6)},${Number(origin.lng).toFixed(6)}:${Number(destination.lat).toFixed(6)},${Number(destination.lng).toFixed(6)}`;
    const departAt = new Date().toISOString();
    const params = new URLSearchParams({
      key: TOMTOM_KEY,
      traffic: 'true',
      travelMode: 'car',
      routeType: 'fastest',
      routeRepresentation: 'summaryOnly',
      departAt,
      computeTravelTimeFor: 'all',
    });
    const url = `https://api.tomtom.com/routing/1/calculateRoute/${locs}/json?${params}`;
    const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      if (__DEV__) {
        console.warn('[DrivingTime] TomTom failed:', res.status, res.statusText, errBody.slice(0, 200));
        if (res.status === 403 || res.status === 401) {
          console.warn('[DrivingTime] Enable Routing API at developer.tomtom.com → Your App → Products');
        }
      }
      return null;
    }
    const data = await res.json();
    const summary = data?.routes?.[0]?.summary;
    // Prefer live traffic incidents time (most conservative, Apple-like); else travelTimeInSeconds
    const travelTimeSec =
      summary?.liveTrafficIncidentsTravelTimeInSeconds ??
      summary?.historicTrafficTravelTimeInSeconds ??
      summary?.travelTimeInSeconds;
    const lengthMeters = summary?.lengthInMeters;
    if (typeof travelTimeSec !== 'number' || travelTimeSec <= 0) return null;
    const durationMinutes = Math.round(travelTimeSec / 60);
    const distanceMiles = typeof lengthMeters === 'number' && lengthMeters >= 0
      ? Math.round((lengthMeters / 1609.34) * 10) / 10
      : 0;
    return { durationMinutes, distanceMiles };
  } catch {
    return null;
  }
}

/**
 * OSRM fallback (no traffic, static speeds).
 */
async function getOSRMDrivingTime(
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number }
): Promise<DrivingTimeResult | null> {
  try {
    const coords = `${origin.lng},${origin.lat};${destination.lng},${destination.lat}`;
    const url = `https://router.project-osrm.org/route/v1/driving/${coords}?overview=false`;
    const res = await fetch(url, { headers: { 'User-Agent': 'Wakelink/1.0' } });
    if (!res.ok) return null;
    const data = await res.json();
    const durationSec = data?.routes?.[0]?.duration;
    const distanceMeters = data?.routes?.[0]?.distance;
    if (typeof durationSec !== 'number' || durationSec <= 0) return null;
    const durationMinutes = Math.round(durationSec / 60);
    const distanceMiles = typeof distanceMeters === 'number' && distanceMeters >= 0
      ? Math.round((distanceMeters / 1609.34) * 10) / 10
      : 0;
    return { durationMinutes, distanceMiles };
  } catch {
    return null;
  }
}

const DRIVE_TIME_CACHE_TTL_MS = 3 * 60 * 1000; // 3 min
const cache = new Map<string, { result: DrivingTimeResult; ts: number }>();

function cacheKey(dest: { lat: number; lng: number }): string {
  return `${Number(dest.lat).toFixed(4)},${Number(dest.lng).toFixed(4)}`;
}

function getCachedDriveTime(dest: { lat: number; lng: number }): DrivingTimeResult | null {
  const k = cacheKey(dest);
  const entry = cache.get(k);
  if (!entry || Date.now() - entry.ts > DRIVE_TIME_CACHE_TTL_MS) return null;
  return entry.result;
}

/** Get cached drive time for instant display (sync). Returns null if not cached. */
export function getCachedDriveTimeForDestination(
  destination: { lat?: number; lng?: number } | { latitude?: number; longitude?: number }
): DrivingTimeResult | null {
  const d = normalizeCoords(destination);
  return d ? getCachedDriveTime(d) : null;
}

function setCachedDriveTime(dest: { lat: number; lng: number }, result: DrivingTimeResult): void {
  cache.set(cacheKey(dest), { result, ts: Date.now() });
}

/** Normalize coords to { lat, lng } and validate. Returns null if invalid. */
function normalizeCoords(
  c: { lat?: number; lng?: number } | { latitude?: number; longitude?: number }
): { lat: number; lng: number } | null {
  const lat = (c as any).lat ?? (c as any).latitude;
  const lng = (c as any).lng ?? (c as any).longitude;
  if (typeof lat !== 'number' || typeof lng !== 'number' || isNaN(lat) || isNaN(lng)) return null;
  return { lat, lng };
}

/**
 * Get fresh GPS for drive time – no cache. Same process every time.
 */
async function getFreshLocationForDriveTime(): Promise<{ lat: number; lng: number } | null> {
  try {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') return null;
    const loc = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.High,
    });
    return { lat: loc.coords.latitude, lng: loc.coords.longitude };
  } catch {
    return null;
  }
}

/**
 * Fetch drive time from current location.
 * Uses cached location when available for instant display; checks result cache first.
 * Same process for all screens.
 */
export async function getDrivingTimeFromCurrentLocation(
  destination: { lat?: number; lng?: number } | { latitude?: number; longitude?: number }
): Promise<DrivingTimeResult | null> {
  const d = normalizeCoords(destination);
  if (!d) return null;

  // Check result cache first (instant)
  const cached = getCachedDriveTime(d);
  if (cached) return cached;

  // Use cached location (fast). Only fetch fresh GPS when we have default (Miami) - no real fix yet
  let o = getCachedLocationAsLatLng();
  if (isDefaultLocation()) {
    const fresh = await getFreshLocationForDriveTime();
    if (fresh) o = fresh;
  }
  const result = await getDrivingTimeAndDistanceInternal(o, d);
  if (result) setCachedDriveTime(d, result);
  return result;
}

const LONG_DRIVE_THRESHOLD_MIN = 85; // 1:25 and up
const LONG_DRIVE_BUFFER_MIN = 3;

async function getDrivingTimeAndDistanceInternal(
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number }
): Promise<DrivingTimeResult | null> {
  let result: DrivingTimeResult | null = null;
  const google = await getGoogleDrivingTime(origin, destination);
  if (google) {
    if (__DEV__) console.log('[DrivingTime] Using Google (traffic-aware):', google.durationMinutes, 'min');
    result = google;
  } else {
    const tomtom = await getTomTomDrivingTime(origin, destination);
    if (tomtom) {
      if (__DEV__) console.log('[DrivingTime] Using TomTom (traffic-aware):', tomtom.durationMinutes, 'min');
      result = tomtom;
    } else if (!GOOGLE_KEY) {
      const osrm = await getOSRMDrivingTime(origin, destination);
      if (osrm && __DEV__) console.warn('[DrivingTime] Using OSRM (no traffic). Set Google key for accurate times.');
      result = osrm;
    } else {
      if (__DEV__) console.warn('[DrivingTime] Google failed – enable Distance Matrix API. Not using OSRM (no traffic = wrong times).');
    }
  }
  if (result && result.durationMinutes >= LONG_DRIVE_THRESHOLD_MIN) {
    result = { ...result, durationMinutes: result.durationMinutes + LONG_DRIVE_BUFFER_MIN };
  }
  return result;
}

/**
 * Fetch real-time driving time and distance.
 * Prefer getDrivingTimeFromCurrentLocation() for consistent times across all screens.
 * This overload accepts explicit origin (for backward compatibility).
 */
export async function getDrivingTimeAndDistance(
  origin: { lat?: number; lng?: number } | { latitude?: number; longitude?: number },
  destination: { lat?: number; lng?: number } | { latitude?: number; longitude?: number }
): Promise<DrivingTimeResult | null> {
  const o = normalizeCoords(origin);
  const d = normalizeCoords(destination);
  if (!o || !d) return null;
  return getDrivingTimeAndDistanceInternal(o, d);
}

/**
 * Fetch real-time driving time estimate. Uses Google > OSRM.
 * Returns duration in minutes or null on error.
 * Uses Google > TomTom > OSRM.
 */
export async function getDrivingTimeMinutes(
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number }
): Promise<number | null> {
  const result = await getDrivingTimeAndDistance(origin, destination);
  return result ? result.durationMinutes : null;
}
