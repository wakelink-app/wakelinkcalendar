import AsyncStorage from '@react-native-async-storage/async-storage';
import { clearQuickPicksCache } from './quickPicksCache';

/** Call after a booking is cancelled so map / Quick Picks refetch and the slot shows free. */
export async function invalidateAvailabilityAfterBookingChange(): Promise<void> {
  try {
    await clearQuickPicksCache();
    await AsyncStorage.setItem('force_refresh_quick_picks', 'true');
  } catch {
    // Non-fatal
  }
}
