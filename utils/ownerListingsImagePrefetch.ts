import { Image } from 'expo-image';
import type { OwnerListing } from '../services/ownerListingsService';

/**
 * Warm expo-image memory-disk cache for listing photos (grid + detail hero).
 * Safe to call often; duplicates are deduped.
 */
export function prefetchListingPhotos(photos: readonly string[]): void {
  if (!photos.length) return;
  const unique = [...new Set(photos.filter(Boolean))];
  if (!unique.length) return;
  try {
    void Image.prefetch(unique, 'memory-disk');
  } catch {
    // ignore
  }
}

export function prefetchAllOwnerListingsPhotos(listings: readonly Pick<OwnerListing, 'photos'>[]): void {
  if (!listings.length) return;
  const uris = new Set<string>();
  for (const l of listings) {
    for (const p of l.photos) {
      if (p) uris.add(p);
    }
  }
  prefetchListingPhotos([...uris]);
}
