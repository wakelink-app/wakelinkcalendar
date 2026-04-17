/**
 * Fast linking utils - open Maps and WhatsApp with minimal latency.
 * Skips canOpenURL (adds ~100-300ms) and fires openURL directly.
 */

import { Linking, Platform } from 'react-native';
import { alert } from './alert';

/** Open location in Apple Maps. Uses native app on iOS, web fallback otherwise. */
export async function openAppleMaps(lat: number, lng: number): Promise<void>;
export async function openAppleMaps(address: string): Promise<void>;
export async function openAppleMaps(latOrAddress: number | string, lng?: number): Promise<void> {
  const isCoords = typeof latOrAddress === 'number' && lng != null;
  const q = isCoords ? `${latOrAddress},${lng}` : encodeURIComponent(latOrAddress as string);
  const nativeUrl = `maps://?q=${q}`;
  const webUrl = `https://maps.apple.com/?q=${q}`;

  try {
    if (Platform.OS === 'ios') {
      await Linking.openURL(nativeUrl);
      return;
    }
    await Linking.openURL(webUrl);
  } catch {
    try {
      await Linking.openURL(webUrl);
    } catch (e) {
      alert('Error', 'Could not open Apple Maps.');
    }
  }
}

/** Open location in Google Maps. Uses native app first, web fallback. */
export async function openGoogleMaps(lat: number, lng: number): Promise<void>;
export async function openGoogleMaps(address: string): Promise<void>;
export async function openGoogleMaps(latOrAddress: number | string, lng?: number): Promise<void> {
  const isCoords = typeof latOrAddress === 'number' && lng != null;
  const q = isCoords ? `${latOrAddress},${lng}` : encodeURIComponent(latOrAddress as string);
  const nativeUrl = Platform.OS === 'ios'
    ? `comgooglemaps://?q=${q}`
    : isCoords ? `geo:${latOrAddress},${lng}?q=${latOrAddress},${lng}` : `geo:0,0?q=${q}`;
  const webUrl = `https://www.google.com/maps/search/?api=1&query=${q}`;

  try {
    await Linking.openURL(nativeUrl);
  } catch {
    try {
      await Linking.openURL(webUrl);
    } catch (e) {
      alert('Error', 'Could not open Google Maps.');
    }
  }
}

/** Open WhatsApp with phone and message. Skips canOpenURL for instant open. */
export async function openWhatsApp(phoneWithCountryCode: string, message: string): Promise<void> {
  const text = encodeURIComponent(message);
  const nativeUrl = `whatsapp://send?phone=${phoneWithCountryCode}&text=${text}`;
  const webUrl = `https://wa.me/${phoneWithCountryCode}?text=${text}`;

  try {
    await Linking.openURL(nativeUrl);
  } catch {
    try {
      await Linking.openURL(webUrl);
    } catch (e) {
      alert('Open WhatsApp', `To message, open WhatsApp and send to:\n\n+${phoneWithCountryCode}`, [{ text: 'OK' }]);
    }
  }
}
