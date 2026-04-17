/**
 * Shared clipboard — static import so Metro resolves expo-clipboard correctly
 * (dynamic import() can trigger "unknown module" / async-require issues).
 */
import * as ExpoClipboard from 'expo-clipboard';

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await ExpoClipboard.setStringAsync(text);
    return true;
  } catch (e) {
    if (__DEV__) {
      console.warn('[Clipboard] copy failed:', e);
    }
    return false;
  }
}
