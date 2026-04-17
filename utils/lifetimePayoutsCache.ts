import AsyncStorage from '@react-native-async-storage/async-storage';

export interface CachedLifetimePayout {
  id: string;
  amount: number;
  date: string;
  status: 'paid' | 'pending' | 'in_transit';
  requestId?: string;
  renterName?: string;
  method?: string;
}

const storageKey = (userId: string) => `wakelink:lifetime_payouts_v1:${userId}`;

let memory: { userId: string; payouts: CachedLifetimePayout[] } | null = null;

/** Same-session instant read (no I/O). Undefined if nothing cached in memory for this user yet. */
export function readLifetimePayoutsFromMemory(userId: string): CachedLifetimePayout[] | undefined {
  if (memory?.userId !== userId) return undefined;
  return memory.payouts;
}

export async function getLifetimePayoutsCache(userId: string): Promise<CachedLifetimePayout[] | null> {
  if (memory?.userId === userId) {
    return memory.payouts;
  }
  try {
    const raw = await AsyncStorage.getItem(storageKey(userId));
    if (raw == null) return null;
    const parsed = JSON.parse(raw) as { payouts?: CachedLifetimePayout[] };
    const payouts = Array.isArray(parsed.payouts) ? parsed.payouts : null;
    if (payouts == null) return null;
    memory = { userId, payouts };
    return payouts;
  } catch {
    return null;
  }
}

export async function setLifetimePayoutsCache(userId: string, payouts: CachedLifetimePayout[]): Promise<void> {
  memory = { userId, payouts };
  try {
    await AsyncStorage.setItem(storageKey(userId), JSON.stringify({ payouts, fetchedAt: Date.now() }));
  } catch {
    // ignore persistence errors; memory still holds latest
  }
}

export function clearLifetimePayoutsCache(userId: string): void {
  if (memory?.userId === userId) {
    memory = null;
  }
  AsyncStorage.removeItem(storageKey(userId)).catch(() => {});
}
