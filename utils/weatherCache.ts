/**
 * Weather cache for instant display on home screen.
 * Preloaded during app init so LiveWeather shows data immediately.
 */

import { getCurrentWeather, getHourlyForecast, getTodayHighLow, WeatherCondition, HourlyForecast } from '../services/weatherService';
import { getSeaConditions, SeaConditions } from '../services/marineService';
import { getCachedLocation } from './locationCache';

const CACHE_TTL_MS = 30 * 1000; // 30 sec - consider fresh
const CACHE_STALE_MS = 60 * 1000; // 1 min - show stale for instant display, then require refresh for real-time accuracy
const BANNER_CACHE_TTL_MS = 2 * 60 * 1000; // 2 min - hourly/sea

let cachedWeather: WeatherCondition | null = null;
let cacheTimestamp = 0;

interface BannerCache {
  hourly: HourlyForecast[];
  highLow: { maxTemp?: number; minTemp?: number } | null;
  sea: SeaConditions | null;
  timestamp: number;
}

let cachedBanner: BannerCache | null = null;

export function getCachedWeather(): WeatherCondition | null {
  if (!cachedWeather) return null;
  if (Date.now() - cacheTimestamp > CACHE_STALE_MS) return null;
  return cachedWeather;
}

export function getCachedBanner(): BannerCache | null {
  if (!cachedBanner || Date.now() - cachedBanner.timestamp > BANNER_CACHE_TTL_MS) {
    return null;
  }
  return cachedBanner;
}

export function setCachedBanner(hourly: HourlyForecast[], highLow: { maxTemp?: number; minTemp?: number } | null, sea: SeaConditions | null): void {
  cachedBanner = { hourly, highLow, sea, timestamp: Date.now() };
}

export async function preloadWeather(): Promise<void> {
  try {
    const { latitude, longitude } = getCachedLocation();
    const data = await getCurrentWeather(latitude, longitude);
    if (data) {
      cachedWeather = data;
      cacheTimestamp = Date.now();
    }
  } catch {
    // Silent fail - weather is non-critical
  }
}

/** Preload banner data (hourly, high/low, sea) for instant expand on tap */
export async function preloadBannerData(): Promise<void> {
  try {
    const { latitude, longitude } = getCachedLocation();
    const [hourly, highLow, sea] = await Promise.all([
      getHourlyForecast(latitude, longitude, 12),
      getTodayHighLow(latitude, longitude),
      getSeaConditions(latitude, longitude),
    ]);
    if (hourly) {
      setCachedBanner(hourly, highLow ?? null, sea ?? null);
    }
  } catch {
    // Silent fail
  }
}

export function setCachedWeather(weather: WeatherCondition | null): void {
  cachedWeather = weather;
  cacheTimestamp = weather ? Date.now() : 0;
}
