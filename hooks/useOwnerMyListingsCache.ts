import { useState, useRef, useEffect, useCallback } from 'react';
import { useFocusEffect } from 'expo-router';
import { getOwnerListings, migrateListingsFromStorage, type OwnerListing } from '../services/ownerListingsService';
import { prefetchAllOwnerListingsPhotos } from '../utils/ownerListingsImagePrefetch';
import {
  getCachedListings,
  setCachedListings,
  isListingsCacheInitialized,
} from '../utils/listingsCache';

function sameListingOrder(a: OwnerListing[], b: OwnerListing[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].id !== b[i].id) return false;
  }
  return true;
}

function copyCachedListings(): OwnerListing[] {
  return getCachedListings().slice();
}

/**
 * Listings grid: memory/disk cache sync, one-shot network load, migration.
 * No duplicate ref + state — updates use functional setState + cache writes.
 */
export function useOwnerMyListingsCache() {
  const [listings, setListings] = useState<OwnerListing[]>(() =>
    isListingsCacheInitialized() ? copyCachedListings() : []
  );
  const [isLoadingListings, setIsLoadingListings] = useState(
    () => !isListingsCacheInitialized()
  );
  const loadRequestIdRef = useRef(0);

  const loadListings = useCallback(async (options?: { showLoadingSpinner?: boolean }) => {
    const requestId = ++loadRequestIdRef.current;
    const showLoadingSpinner = options?.showLoadingSpinner !== false;
    try {
      if (showLoadingSpinner) {
        setIsLoadingListings(true);
        const cachedListings = getCachedListings();
        if (cachedListings.length > 0) {
          setListings(cachedListings.slice());
          setIsLoadingListings(false);
        }
      }

      const loadedListings = await getOwnerListings();
      if (requestId !== loadRequestIdRef.current) return;

      setListings(loadedListings);
      setCachedListings(loadedListings);
    } catch (error) {
      console.error('Error loading listings:', error);
    } finally {
      if (showLoadingSpinner && requestId === loadRequestIdRef.current) {
        setIsLoadingListings(false);
      }
    }
  }, []);

  const prependListing = useCallback((listing: OwnerListing) => {
    setListings((prev) => {
      const next = [listing, ...prev];
      setCachedListings(next);
      return next;
    });
  }, []);

  const removeListingById = useCallback((id: string) => {
    setListings((prev) => {
      const next = prev.filter((l) => l.id !== id);
      setCachedListings(next);
      return next;
    });
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      migrateListingsFromStorage().catch(() => {});
    }, 0);
    return () => clearTimeout(t);
  }, []);

  // Debounce so a fresh prepend + immediate tap on the new card is not competing with
  // prefetch of every listing’s photos on the JS/native thread.
  useEffect(() => {
    if (listings.length === 0) return;
    let cancelled = false;
    const debounceMs = 600;
    const timeoutId = setTimeout(() => {
      if (!cancelled) prefetchAllOwnerListingsPhotos(listings);
    }, debounceMs);
    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
    };
  }, [listings]);

  useFocusEffect(
    useCallback(() => {
      if (!isListingsCacheInitialized()) {
        void loadListings({ showLoadingSpinner: true });
        return;
      }
      const cached = getCachedListings();
      setListings((prev) => (sameListingOrder(prev, cached) ? prev : cached.slice()));
      setIsLoadingListings(false);
      // Photo prefetch only via debounced [listings] effect — avoids jank when opening this screen or a sheet.
    }, [loadListings])
  );

  return {
    listings,
    isLoadingListings,
    loadListings,
    prependListing,
    removeListingById,
  };
}
