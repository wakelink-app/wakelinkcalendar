import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Modal,
  Dimensions,
  Animated,
  InteractionManager,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { Theme } from '../constants/Theme';
import { s, ms } from '../utils/scale';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '../utils/supabase';
import { ListingCard, ListingCardData } from '../components/ListingCard';
import { ListingDetailView, ListingDetailData } from '../components/ListingDetailView';
import { ViewListingSkeleton } from '../components/SkeletonLoader';
import { preloadConfirmRequestData } from '../utils/confirmRequestCache';
import { getCachedViewListingData } from '../utils/viewListingCache';
import { getOwnerListingById } from '../services/ownerListingsService';
import { getListingByIdPublic } from '../services/listingsService';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

// Helper function to normalize param value (handle string or string[])
function normalizeParam(param: string | string[] | undefined): string | null {
  if (!param) return null;
  if (Array.isArray(param)) {
    return param.length > 0 ? String(param[0]) : null;
  }
  return String(param);
}

export default function ViewListingScreen() {
  const params = useLocalSearchParams();
  
  // Normalize params - support both 'listingId' and 'id', handle arrays
  const rawListingId = params.listingId || params.id;
  const normalizedListingId = normalizeParam(rawListingId);
  const ownerId = normalizeParam(params.ownerId);
  const startTime = normalizeParam(params.startTime);
  const durationMinutes = normalizeParam(params.durationMinutes);
  const selectedType = normalizeParam(params.selectedType);
  const pickupLat = normalizeParam(params.pickupLat);
  const pickupLng = normalizeParam(params.pickupLng);

  const insets = useSafeAreaInsets();
  const [listing, setListing] = useState<ListingCardData | null>(null);
  const [listingDetail, setListingDetail] = useState<ListingDetailData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showPhotoViewer, setShowPhotoViewer] = useState(false);
  const [showListingDetail, setShowListingDetail] = useState(false);
  const [currentPhotoIndex, setCurrentPhotoIndex] = useState(0);
  const [authReady, setAuthReady] = useState(false);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const fadeAnim = useRef(new Animated.Value(0)).current;

  // Show cached data immediately (before auth) for instant load — cache doesn't need auth
  useEffect(() => {
    if (!normalizedListingId) return;
    const cached = getCachedViewListingData(normalizedListingId);
    if (cached) {
      setListing(cached.listing);
      setListingDetail(cached.listingDetail);
      setIsLoading(false);
      Animated.timing(fadeAnim, { toValue: 1, duration: 300, useNativeDriver: true }).start();
    }
  }, [normalizedListingId]);

  useEffect(() => {
    const checkAuth = async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        setCurrentUserId(user?.id || null);
        setAuthReady(true);
      } catch {
        setAuthReady(true);
      }
    };
    checkAuth();
  }, []);

  useEffect(() => {
    if (!authReady || !normalizedListingId) return;

    // Do not call fadeAnim.setValue(0) here — auth resolves shortly after mount; resetting
    // opacity makes Ride Details blink (invisible → fade in) even when cache already showed content.
    setError(null);

    if (!normalizedListingId) {
      setError('No listing ID provided');
      setIsLoading(false);
      return;
    }

    loadListing();
    
    // Defer preload until after first paint (keeps listing load fast)
    if (pickupLat && pickupLng) {
      InteractionManager.runAfterInteractions(() => {
        preloadConfirmRequestData(normalizedListingId, pickupLat, pickupLng).catch(() => {});
      });
    }
  }, [normalizedListingId, authReady, currentUserId]);

  const loadListing = async () => {
    if (!normalizedListingId) {
      setError('No listing ID provided');
      setIsLoading(false);
      return;
    }

    try {
      const cachedData = getCachedViewListingData(normalizedListingId);
      if (cachedData) {
        setListing(cachedData.listing);
        setListingDetail(cachedData.listingDetail);
        setIsLoading(false);
        Animated.timing(fadeAnim, { toValue: 1, duration: 300, useNativeDriver: true }).start();
        return;
      }

      setIsLoading(true);
      fadeAnim.setValue(0);
      setError(null);

      // Decide which function to call based on context:
      // - If we are in Owner Hub context AND session user is the owner: call getOwnerListingById
      // - Otherwise call getListingByIdPublic
      const isOwnerContext = currentUserId && ownerId && currentUserId === ownerId;
      
      let listingData: any = null;
      
      if (isOwnerContext && currentUserId) {
        // Owner viewing their own listing - use owner-scoped function
        const ownerListing = await getOwnerListingById(normalizedListingId, currentUserId);
        if (ownerListing) {
          listingData = {
            id: ownerListing.id,
            name: ownerListing.name,
            description: ownerListing.description || '',
            photos: ownerListing.photos || [],
            pricePerHour: ownerListing.pricePerHour,
            tier: ownerListing.tier || 'standard',
            specialPackages: ownerListing.specialPackages || [],
          };
        }
      } else {
        // Renter or public access - use public function
        // This works for both authenticated renters and unauthenticated users
        const publicListing = await getListingByIdPublic(normalizedListingId);
        if (publicListing) {
          listingData = {
            id: publicListing.id,
            name: publicListing.name,
            description: publicListing.description || '',
            photos: publicListing.photos || [],
            pricePerHour: publicListing.pricePerHour,
            tier: publicListing.tier || 'standard',
            specialPackages: publicListing.specialPackages || [],
          };
        }
      }

      if (listingData) {
        setListing({
          id: listingData.id,
          name: listingData.name,
          description: listingData.description,
          photos: listingData.photos,
          pricePerHour: listingData.pricePerHour,
          tier: listingData.tier,
        });
        setListingDetail({
          id: listingData.id,
          name: listingData.name,
          description: listingData.description,
          photos: listingData.photos,
          pricePerHour: listingData.pricePerHour,
          tier: listingData.tier,
          specialPackages: listingData.specialPackages || [],
        });
        setIsLoading(false);
        Animated.timing(fadeAnim, {
          toValue: 1,
          duration: 400,
          useNativeDriver: true,
        }).start();
        return;
      }

      // If listing not found, show error state (no console error spam)
      setError('Listing not found');
      setIsLoading(false);
    } catch (error: any) {
      console.error('[View Listing] Unexpected error:', error);
      setError(error?.message || 'An unexpected error occurred');
    } finally {
      setIsLoading(false);
      // Fade in animation when content is loaded
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 400,
        useNativeDriver: true,
      }).start();
    }
  };

  const handleCardPress = () => {
    // Open the same full listing detail modal as in My Listings
    setShowListingDetail(true);
  };

  const handleBook = async () => {
    if (!listing) return;
    
    setShowListingDetail(false);
    
    // Preload checkout data before navigation for instant display
    if (pickupLat && pickupLng) {
      const { preloadCheckoutData } = await import('../utils/checkoutCache');
      preloadCheckoutData(listing.id, pickupLat, pickupLng).catch(() => {
        // Silent fail - preloading is not critical
      });
    }
    
    // Small delay to allow preload to start
    setTimeout(() => {
      // Navigate directly to checkout (instant booking)
      // Pass the tapped pin coordinates so checkout uses the exact pin location
      router.push({
        pathname: '/booking-checkout',
        params: {
          listingId: listing.id,
          ownerId: ownerId || '',
          startTime: startTime || '',
          durationMinutes: durationMinutes || '',
          selectedType: selectedType || '',
          pickupLat: pickupLat || '',
          pickupLng: pickupLng || '',
        },
      });
    }, 50);
  };

  const handleRetry = () => {
    setError(null);
    loadListing();
  };

  const handleCloseDetail = () => {
    setShowListingDetail(false);
  };

  const handlePhotoPress = () => {
    if (listing && listing.photos.length > 0) {
      setCurrentPhotoIndex(0);
      setShowPhotoViewer(true);
    }
  };

  if (isLoading) {
    return (
      <LinearGradient
        colors={Theme.gradients.miamiOcean as [string, string, string]}
        style={styles.container}
      >
        <ViewListingSkeleton />
      </LinearGradient>
    );
  }

  // Error state - show error UI instead of navigating back
  if (error || !listing) {
    return (
      <LinearGradient
        colors={Theme.gradients.miamiOcean as [string, string, string]}
        style={styles.container}
      >
        <View style={styles.errorContainer}>
          <TouchableOpacity
            style={[styles.backButton, { top: insets.top + s(16) }]}
            onPress={() => router.back()}
            activeOpacity={0.7}
          >
            <Ionicons name="arrow-back" size={s(24)} color="#FFFFFF" />
          </TouchableOpacity>
          
          <View style={styles.errorContent}>
            <Ionicons name="alert-circle-outline" size={s(64)} color="rgba(255, 255, 255, 0.7)" />
            <Text style={styles.errorTitle}>Listing Not Found</Text>
            <Text style={styles.errorMessage}>
              {error || 'The listing you\'re looking for could not be found.'}
            </Text>
            <TouchableOpacity
              style={styles.retryButton}
              onPress={handleRetry}
              activeOpacity={0.8}
            >
              <Text style={styles.retryButtonText}>Retry</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.backButtonText}
              onPress={() => router.back()}
              activeOpacity={0.7}
            >
              <Text style={styles.backButtonTextLabel}>Go Back</Text>
            </TouchableOpacity>
          </View>
        </View>
      </LinearGradient>
    );
  }

  return (
    <LinearGradient
      colors={Theme.gradients.miamiOcean as [string, string, string]}
      style={styles.container}
    >
      <Animated.View style={[styles.contentWrapper, { opacity: fadeAnim }]}>
        {/* Back Button */}
        <TouchableOpacity
          style={[styles.backButton, { top: insets.top + s(16) }]}
          onPress={() => {
            // Go back to location-confirm, which will reopen the bottom sheet
            router.back();
          }}
          activeOpacity={0.7}
        >
          <Ionicons name="arrow-back" size={s(24)} color="#FFFFFF" />
        </TouchableOpacity>

        {/* Header */}
        <View style={[styles.header, { paddingTop: insets.top + s(16) }]}>
          <Text style={styles.headerTitle}>Ride Details</Text>
        </View>

        {/* Centered Card in Middle of Screen */}
        <View style={styles.centerContainer}>
          <Text style={styles.hintText}>Tap on card to view details</Text>
          <View style={styles.cardContainer}>
            <ListingCard
              listing={listing}
              onPress={handleCardPress}
              onPhotoPress={handlePhotoPress}
            />
          </View>
          <TouchableOpacity
            style={styles.bookButton}
            onPress={handleBook}
            activeOpacity={0.8}
          >
            <Text style={styles.bookButtonText}>Book Now</Text>
          </TouchableOpacity>
        </View>
      </Animated.View>

      {/* Full Screen Photo Viewer Modal */}
      <Modal
        visible={showPhotoViewer}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setShowPhotoViewer(false)}
        statusBarTranslucent={true}
        presentationStyle="overFullScreen"
      >
        <View style={styles.photoViewerOverlay}>
          <TouchableOpacity
            style={[styles.photoViewerCloseButton, { top: insets.top + s(16) }]}
            onPress={() => setShowPhotoViewer(false)}
            activeOpacity={0.7}
          >
            <Ionicons name="close" size={s(24)} color="#FFFFFF" />
          </TouchableOpacity>
          {listing.photos.length > 0 && (
            <>
              <ScrollView
                horizontal
                pagingEnabled
                showsHorizontalScrollIndicator={false}
                onMomentumScrollEnd={(e) => {
                  const index = Math.round(e.nativeEvent.contentOffset.x / SCREEN_WIDTH);
                  setCurrentPhotoIndex(index);
                }}
                style={styles.photoViewerScroll}
              >
                {listing.photos.map((photo, index) => (
                  <Image
                    key={index}
                    source={{ uri: photo }}
                    style={styles.fullScreenPhoto}
                    contentFit="contain"
                  />
                ))}
              </ScrollView>
              {listing.photos.length > 1 && (
                <View style={styles.photoViewerIndicator}>
                  {listing.photos.map((_, index) => (
                    <View
                      key={index}
                      style={[
                        styles.photoViewerDot,
                        index === currentPhotoIndex && styles.photoViewerDotActive,
                      ]}
                    />
                  ))}
                </View>
              )}
            </>
          )}
        </View>
      </Modal>

      {/* Full Listing Detail Modal - Same as My Listings */}
      <Modal
        visible={showListingDetail}
        animationType="slide"
        transparent={true}
        onRequestClose={handleCloseDetail}
        statusBarTranslucent={true}
        presentationStyle="overFullScreen"
      >
        {listingDetail && (
          <ListingDetailView
            listing={listingDetail}
            mode="renter"
            onClose={handleCloseDetail}
            onBook={handleBook}
            showCloseButton={true}
          />
        )}
      </Modal>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  contentWrapper: {
    flex: 1,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  backButton: {
    position: 'absolute',
    left: s(20),
    width: s(40),
    height: s(40),
    borderRadius: s(20),
    backgroundColor: 'rgba(0, 0, 0, 0.3)',
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 10,
    borderWidth: s(1),
    borderColor: 'rgba(255, 255, 255, 0.2)',
  },
  header: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: s(16),
    zIndex: 5,
  },
  headerTitle: {
    fontSize: ms(28),
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: -0.5,
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: s(24),
    paddingTop: s(80),
  },
  hintText: {
    fontSize: ms(14),
    fontWeight: '400',
    color: 'rgba(255, 255, 255, 0.5)',
    marginBottom: s(16),
    textAlign: 'center',
  },
  cardContainer: {
    width: '100%',
    maxWidth: s(500),
    alignItems: 'center',
  },
  bookButton: {
    backgroundColor: '#00D4FF',
    borderRadius: s(16),
    paddingVertical: s(18),
    paddingHorizontal: s(48),
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: s(24),
    width: '100%',
    maxWidth: s(500),
    shadowColor: '#00D4FF',
    shadowOffset: { width: 0, height: s(4) },
    shadowOpacity: 0.5,
    shadowRadius: s(12),
    elevation: 8,
  },
  bookButtonText: {
    fontSize: ms(18),
    fontWeight: '700',
    color: '#FFFFFF',
  },
  // Photo Viewer styles
  photoViewerOverlay: {
    flex: 1,
    width: '100%',
    height: '100%',
    backgroundColor: '#000000',
    justifyContent: 'center',
    alignItems: 'center',
  },
  photoViewerCloseButton: {
    position: 'absolute',
    left: s(32),
    width: s(44),
    height: s(44),
    borderRadius: s(22),
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 100,
    borderWidth: s(1),
    borderColor: 'rgba(255, 255, 255, 0.3)',
  },
  photoViewerScroll: {
    width: '100%',
    height: '100%',
  },
  fullScreenPhoto: {
    width: SCREEN_WIDTH,
    height: '100%',
    paddingHorizontal: s(24),
    paddingVertical: s(40),
  },
  photoViewerIndicator: {
    position: 'absolute',
    bottom: s(40),
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: s(8),
  },
  photoViewerDot: {
    width: s(8),
    height: s(8),
    borderRadius: s(4),
    backgroundColor: 'rgba(255, 255, 255, 0.4)',
  },
  photoViewerDotActive: {
    backgroundColor: '#FFFFFF',
    width: s(24),
  },
  // Error state styles
  errorContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: s(32),
  },
  errorContent: {
    alignItems: 'center',
    justifyContent: 'center',
    maxWidth: s(400),
  },
  errorTitle: {
    fontSize: ms(24),
    fontWeight: '800',
    color: '#FFFFFF',
    marginTop: s(24),
    marginBottom: s(12),
    textAlign: 'center',
  },
  errorMessage: {
    fontSize: ms(16),
    fontWeight: '400',
    color: 'rgba(255, 255, 255, 0.8)',
    textAlign: 'center',
    marginBottom: s(32),
    lineHeight: ms(16) * 1.5,
  },
  retryButton: {
    backgroundColor: '#00D4FF',
    borderRadius: s(16),
    paddingVertical: s(16),
    paddingHorizontal: s(48),
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: s(16),
    minWidth: s(200),
    shadowColor: '#00D4FF',
    shadowOffset: { width: 0, height: s(4) },
    shadowOpacity: 0.5,
    shadowRadius: s(12),
    elevation: 8,
  },
  retryButtonText: {
    fontSize: ms(18),
    fontWeight: '700',
    color: '#FFFFFF',
  },
  backButtonText: {
    paddingVertical: s(12),
    paddingHorizontal: s(24),
  },
  backButtonTextLabel: {
    fontSize: ms(16),
    fontWeight: '600',
    color: 'rgba(255, 255, 255, 0.7)',
    textDecorationLine: 'underline',
  },
});
