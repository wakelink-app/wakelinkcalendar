/**
 * In-memory cache for ride details - instant display when navigating from upcoming rides list.
 */

import type { RentalRequest } from '../types/rentalRequest';

const CACHE_TTL_MS = 60 * 1000; // 1 min
const cache = new Map<string, { ride: RentalRequest; ts: number }>();

export function getCachedRide(requestId: string): RentalRequest | null {
  const entry = cache.get(requestId);
  if (!entry || Date.now() - entry.ts > CACHE_TTL_MS) return null;
  return entry.ride;
}

export function setCachedRide(requestId: string, ride: RentalRequest): void {
  cache.set(requestId, { ride, ts: Date.now() });
}
