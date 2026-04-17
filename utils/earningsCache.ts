/**
 * Simple cache for earnings data - prefetched when owner hub loads
 * so earnings screen can show data immediately when navigated to
 */

export interface EarningsCache {
  balance: number;
  cashableBalance: number;
  weeklyEarnings: number;
  monthlyEarnings: number;
  payouts: Array<{ id: string; amount: number; date: string; status: string; renterName?: string }>;
  fetchedAt: number;
}

let cache: EarningsCache | null = null;
const CACHE_TTL_MS = 60 * 1000; // 1 minute

export function getCachedEarnings(): EarningsCache | null {
  if (!cache) return null;
  if (Date.now() - cache.fetchedAt > CACHE_TTL_MS) return null;
  return cache;
}

export function setCachedEarnings(data: Omit<EarningsCache, 'fetchedAt'>) {
  cache = { ...data, fetchedAt: Date.now() };
}

export function clearEarningsCache() {
  cache = null;
}
