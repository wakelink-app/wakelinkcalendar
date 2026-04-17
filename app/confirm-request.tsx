import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Modal,
  Dimensions,
  Animated,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { Theme } from '../constants/Theme';
import { alert } from '../utils/alert';
import { s, ms, hit } from '../utils/scale';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '../utils/supabase';
import { getUserProfile } from '../services/profileService';
import { createBookingRequest } from '../services/bookingService';
import { getCachedLocation } from '../utils/locationCache';
import { getCachedConfirmRequestData } from '../utils/confirmRequestCache';
import { reverseGeocode as reverseGeocodeUtil } from '../utils/geocoding';
import { formatTimeToString } from '../utils/dateTime';
import { AnimatedLoadingSpinner } from '../components/AnimatedLoadingSpinner';
import { DrivingTimeBox } from '../components/DrivingTimeBox';
import { openAppleMaps, openGoogleMaps } from '../utils/linkingUtils';
import { HapticTouchableOpacity } from '../components/HapticTouchableOpacity';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

declare const __DEV__: boolean;

export default function ConfirmRequestScreen() {
  const params = useLocalSearchParams();
  const listingId = params.listingId as string;
  const ownerId = params.ownerId as string;
  const startTime = params.startTime as string;
  const durationMinutes = parseInt(params.durationMinutes as string, 10) || 60;
  const selectedType = params.selectedType as string;
  // Get the tapped pin coordinates from navigation params (THE EXACT PIN THE USER TAPPED)
  const pickupLatParam = params.pickupLat as string;
  const pickupLngParam = params.pickupLng as string;
  
  const insets = useSafeAreaInsets();
  const [listing, setListing] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [userName, setUserName] = useState<string>('');
  const [userId, setUserId] = useState<string>('');
  const [showPhotoViewer, setShowPhotoViewer] = useState(false);
  const [currentPhotoIndex, setCurrentPhotoIndex] = useState(0);
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const [address, setAddress] = useState<string>('Loading address...');
  const [isLoadingAddress, setIsLoadingAddress] = useState(true);
  // This is the selected pickup location from the tapped pin (single source of truth)
  const [selectedPickupLocation, setSelectedPickupLocation] = useState<{ latitude: number; longitude: number } | null>(null);

  const hours = Math.ceil(durationMinutes / 60);
  const price = listing ? (listing.price_per_hour * hours) : 0;

  useEffect(() => {
    fadeAnim.setValue(0);
    loadData();
  }, []);

  const loadData = async () => {
    try {
      setIsLoading(true);

      // Check for cached data first (preloaded from view-listing page)
      const cachedData = getCachedConfirmRequestData(listingId, pickupLatParam, pickupLngParam);
      
      if (cachedData) {
        setListing(cachedData.listing);
        setUserId(cachedData.userId);
        setUserName(cachedData.userName);
        setAddress(cachedData.address);
        setIsLoadingAddress(false);
        setSelectedPickupLocation(cachedData.pickupLocation);
        setIsLoading(false);
        // Fade in animation when content is loaded
        Animated.timing(fadeAnim, {
          toValue: 1,
          duration: 400,
          useNativeDriver: true,
        }).start();
        return;
      }

      // No cache available, load data normally

      // Load user profile
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        setUserId(user.id);
        const profile = await getUserProfile(user.id);
        if (profile?.full_name) {
          setUserName(profile.full_name);
        }
      }

      // Load listing details
      const { data, error } = await supabase
        .from('owner_listings')
        .select('*')
        .eq('id', listingId)
        .single();

      if (error) {
        console.error('[Confirm Request] Error loading listing:', error);
        alert('Error', 'Failed to load listing details');
        router.back();
        return;
      }

      setListing(data);
      
      // CRITICAL: Use the exact pin coordinates that the user tapped on the map
      // This is the single source of truth - the pin location from navigation params
      // Check if params are valid (not empty strings, not null, not undefined)
      const hasValidPinParams = pickupLatParam && 
                                 pickupLngParam && 
                                 pickupLatParam.trim() !== '' && 
                                 pickupLngParam.trim() !== '';
      
      if (hasValidPinParams) {
        const pinLat = parseFloat(pickupLatParam);
        const pinLng = parseFloat(pickupLngParam);
        
        if (!isNaN(pinLat) && !isNaN(pinLng) && isFinite(pinLat) && isFinite(pinLng)) {
          const tappedPinLocation = {
            latitude: pinLat,
            longitude: pinLng,
          };
          setSelectedPickupLocation(tappedPinLocation);
          
          // Reverse geocode to get address for display - use the exact pin coords
          await reverseGeocode(pinLat, pinLng);
        } else {
          if (__DEV__) {
            console.error('[CONFIRM_REQUEST] Invalid pin coordinates from params:', { pickupLatParam, pickupLngParam });
          }
          // Fallback: use owner's default pickup location
          await loadOwnerDefaultPickupLocation();
        }
      } else {
        // Fallback: use owner's default pickup location if pin not provided
        await loadOwnerDefaultPickupLocation();
      }
    } catch (error) {
      console.error('[Confirm Request] Error loading data:', error);
      alert('Error', 'Failed to load booking details');
      router.back();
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

  // Helper function to load owner's default pickup location (fallback only)
  // CRITICAL: This should ONLY be called if pin coordinates are NOT in params
  const loadOwnerDefaultPickupLocation = async () => {
    // Guard: Never override if we already have a pin location
    if (selectedPickupLocation && pickupLatParam && pickupLngParam) return;
    
    try {
      const { data: pickupLocations, error: pickupError } = await supabase
        .from('owner_pickup_locations')
        .select('lat, lng, address, name')
        .eq('owner_id', ownerId)
        .eq('is_active', true)
        .order('created_at', { ascending: true })
        .limit(1)
        .single();

      if (pickupLocations && !pickupError) {
        const pickupLocation = {
          latitude: pickupLocations.lat,
          longitude: pickupLocations.lng,
        };
        setSelectedPickupLocation(pickupLocation);
        // Use saved address if available, otherwise reverse geocode
        if (pickupLocations.address) {
          setAddress(pickupLocations.address);
          setIsLoadingAddress(false);
        } else {
          await reverseGeocode(pickupLocation.latitude, pickupLocation.longitude);
        }
      } else {
        // Final fallback to user location if no pickup location found
        const location = getCachedLocation();
        setSelectedPickupLocation(location);
        await reverseGeocode(location.latitude, location.longitude);
      }
    } catch (error) {
      console.error('[Confirm Request] Error loading owner default pickup location:', error);
      // Final fallback to user location
      const location = getCachedLocation();
      setSelectedPickupLocation(location);
      await reverseGeocode(location.latitude, location.longitude);
    }
  };

  const reverseGeocode = async (lat: number, lng: number) => {
    try {
      setIsLoadingAddress(true);
      const fullAddress = await reverseGeocodeUtil(lat, lng);
      setAddress(fullAddress);
    } catch (error) {
      console.error('[Confirm Request] Error reverse geocoding:', error, { lat, lng });
      setAddress('Address not available');
    } finally {
      setIsLoadingAddress(false);
    }
  };

  const handleOpenAppleMaps = () => {
    if (!selectedPickupLocation) return;
    openAppleMaps(selectedPickupLocation.latitude, selectedPickupLocation.longitude);
  };

  const handleOpenGoogleMaps = () => {
    if (!selectedPickupLocation) return;
    const { latitude: lat, longitude: lng } = selectedPickupLocation;
    openGoogleMaps(lat, lng);
  };

  const handleSendRequest = async () => {
    if (!userId || !listing) {
      alert('Error', 'Missing required information');
      return;
    }

    if (!selectedPickupLocation) {
      alert('Error', 'Pickup location is required');
      return;
    }

    try {
      setIsSubmitting(true);

      // Get user location (for renter location, not pickup)
      const userLocation = getCachedLocation();

      // CRITICAL: Use the exact tapped pin location for pickup
      // This is the single source of truth - the pin the user tapped
      const pickupLocation = {
        latitude: selectedPickupLocation.latitude,
        longitude: selectedPickupLocation.longitude,
      };

      // Create booking request
      const bookingRequest = await createBookingRequest({
        renterId: userId,
        renterName: userName || undefined,
        hours: hours,
        userLocation: {
          latitude: userLocation.latitude,
          longitude: userLocation.longitude,
        },
        jetSkiType: selectedType === 'standard' ? 'wakelink' :
                     selectedType === 'lux' ? 'wakelink-lux' :
                     selectedType === 'grande' ? 'wakelink-grande' : 'wakelink',
        pickupLocation: pickupLocation, // Use the exact tapped pin location
      });

      // Navigate to waiting screen
      router.replace({
        pathname: '/waiting-for-owner',
        params: {
          requestId: bookingRequest.id,
        },
      });
    } catch (error) {
      console.error('[Confirm Request] Error creating booking request:', error);
      alert('Error', error instanceof Error ? error.message : 'Failed to send booking request');
    } finally {
      setIsSubmitting(false);
    }
  };

  const formatDateTime = (timeString: string) => {
    try {
      const date = new Date(timeString);
      return date.toLocaleString('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      });
    } catch {
      return timeString;
    }
  };

  const calculateEndTime = () => {
    if (!startTime) return '';
    try {
      const start = new Date(startTime);
      const end = new Date(start.getTime() + durationMinutes * 60000);
      return end.toLocaleString('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      });
    } catch {
      return '';
    }
  };

  if (isLoading) {
    return (
      <LinearGradient
        colors={Theme.gradients.miamiOcean as [string, string, string]}
        style={styles.container}
      >
        <View style={styles.loadingContainer}>
          <AnimatedLoadingSpinner size={s(80)} color="#00D4FF" />
        </View>
      </LinearGradient>
    );
  }

  if (!listing) {
    return null;
  }

  return (
    <LinearGradient
      colors={Theme.gradients.miamiOcean as [string, string, string]}
      style={styles.container}
    >
      <Animated.View style={[styles.contentWrapper, { opacity: fadeAnim }]}>
        <View style={[styles.header, { paddingTop: insets.top + s(16) }]}>
          <TouchableOpacity
            onPress={() => router.back()}
            style={styles.backButton}
            activeOpacity={0.7}
          >
            <Ionicons name="arrow-back" size={s(24)} color="#FFFFFF" />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Confirm Request</Text>
          <View style={styles.backButton} />
        </View>

        <View style={styles.contentContainer}>
        {/* Jet Ski Card */}
        <View style={styles.card}>
          <View style={styles.jetSkiContent}>
            {/* Image on left */}
            <TouchableOpacity
              style={styles.jetSkiImageContainer}
              onPress={() => {
                if (listing.photos && listing.photos.length > 0) {
                  setCurrentPhotoIndex(0);
                  setShowPhotoViewer(true);
                }
              }}
              activeOpacity={0.8}
            >
              {listing.photos && listing.photos.length > 0 ? (
                <>
                  <Image
                    source={{ uri: listing.photos[0] }}
                    style={styles.jetSkiImage}
                    contentFit="cover"
                  />
                  <View style={styles.photoTapLabel}>
                    <Text style={styles.photoTapLabelText}>Tap to view</Text>
                  </View>
                </>
              ) : (
                <View style={styles.jetSkiImagePlaceholder}>
                  <Ionicons name="image-outline" size={s(32)} color="rgba(255, 255, 255, 0.5)" />
                </View>
              )}
            </TouchableOpacity>
            {/* Info on right */}
            <View style={styles.jetSkiInfo}>
              <Text style={styles.jetSkiName}>{listing.name || 'Jet Ski Rental'}</Text>
              {listing.tier && (
                <View style={[
                  styles.tierBadge,
                  listing.tier === 'grande' && styles.tierBadgeGrande,
                  listing.tier === 'lux' && styles.tierBadgeLux,
                  listing.tier === 'standard' && styles.tierBadgeStandard,
                ]}>
                  <Text style={styles.tierBadgeText}>
                    {listing.tier === 'grande' ? 'Grande' : 
                     listing.tier === 'lux' ? 'Lux' : 'Standard'}
                  </Text>
                </View>
              )}
            </View>
          </View>
        </View>

        {/* Time & Duration Card */}
        <View style={styles.card}>
          <View style={styles.infoRow}>
            <Ionicons name="time-outline" size={s(20)} color="#00D4FF" />
            <View style={styles.infoContent}>
              <Text style={styles.infoLabel}>Time & Duration</Text>
              <Text style={styles.infoValue}>
                {formatDateTime(startTime)}
              </Text>
              <Text style={styles.infoSubtext}>
                {hours} {hours === 1 ? 'hour' : 'hours'} • Ends {calculateEndTime()}
              </Text>
            </View>
          </View>
        </View>

        {/* Pickup Location Card */}
        <View style={styles.card}>
          <View style={styles.infoRow}>
            <Ionicons name="location-outline" size={s(20)} color="#00D4FF" />
            <View style={styles.infoContent}>
              <Text style={styles.infoLabel}>Pickup Location</Text>
              {isLoadingAddress ? (
                <ActivityIndicator size="small" color="#00D4FF" style={styles.addressLoader} />
              ) : (
                <Text style={styles.infoValue} numberOfLines={2}>{address}</Text>
              )}
              {selectedPickupLocation && (
                <DrivingTimeBox destination={{ lat: selectedPickupLocation.latitude, lng: selectedPickupLocation.longitude }} />
              )}
               <View style={styles.mapButtonsContainer}>
                 <HapticTouchableOpacity
                   style={[styles.mapButton, styles.appleMapButton]}
                   onPress={handleOpenAppleMaps}
                   activeOpacity={0.85}
                 >
                   <View style={styles.mapButtonGlass}>
                     <Ionicons name="map-outline" size={s(16)} color="#FFFFFF" />
                     <Text style={styles.mapButtonText}>Apple Maps</Text>
                   </View>
                 </HapticTouchableOpacity>
                 <HapticTouchableOpacity
                   style={[styles.mapButton, styles.googleMapButton]}
                   onPress={handleOpenGoogleMaps}
                   activeOpacity={0.85}
                 >
                   <View style={styles.mapButtonGlass}>
                     <Ionicons name="map-outline" size={s(16)} color="#FFFFFF" />
                     <Text style={styles.mapButtonText}>Google Maps</Text>
                   </View>
                 </HapticTouchableOpacity>
               </View>
            </View>
          </View>
        </View>

        {/* Price Card */}
        <View style={[styles.card, styles.priceCard]}>
          <View style={styles.infoRow}>
            <Ionicons name="cash-outline" size={s(20)} color="#00FF88" />
            <View style={styles.infoContent}>
              <Text style={styles.infoLabel}>Price</Text>
              <Text style={styles.priceValue}>${price.toFixed(2)}</Text>
              <Text style={styles.infoSubtext}>
                ${listing.price_per_hour}/hour × {hours} {hours === 1 ? 'hour' : 'hours'}
              </Text>
            </View>
          </View>
        </View>
      </View>

      {/* Send Booking Request Button */}
      <View style={[styles.footer, { paddingBottom: insets.bottom + s(16) }]}>
        <TouchableOpacity
          style={[styles.sendButton, isSubmitting && styles.sendButtonDisabled]}
          onPress={handleSendRequest}
          disabled={isSubmitting}
          activeOpacity={0.8}
        >
          {isSubmitting ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text style={styles.sendButtonText}>Send Booking Request</Text>
          )}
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
          {listing.photos && listing.photos.length > 0 && (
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
                {listing.photos.map((photo: string, index: number) => (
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
                  {listing.photos.map((_: string, index: number) => (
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
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: s(24),
    paddingBottom: s(16),
  },
  backButton: {
    width: s(40),
    height: s(40),
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: ms(20),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    letterSpacing: 0.3,
  },
  contentContainer: {
    flex: 1,
    paddingHorizontal: s(24),
    paddingTop: s(16),
    paddingBottom: s(24),
  },
  card: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(20),
    borderWidth: s(2),
    borderColor: '#00D4FF',
    padding: s(14),
    paddingVertical: s(14),
    marginBottom: s(12),
    minHeight: s(55),
    ...Theme.shadows.glass,
  },
  priceCard: {
    borderColor: '#00FF88',
  },
  infoRow: {
    flexDirection: 'row',
    gap: s(12),
    alignItems: 'flex-start',
  },
  infoContent: {
    flex: 1,
  },
  infoLabel: {
    fontSize: ms(12),
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: s(6),
  },
  infoValue: {
    fontSize: ms(16),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    marginBottom: s(4),
  },
  infoSubtext: {
    fontSize: ms(13),
    fontWeight: '400',
    color: Theme.colors.textTertiary,
    marginTop: s(2),
  },
  addressLoader: {
    marginVertical: s(8),
  },
  mapButtonsContainer: {
    flexDirection: 'row',
    gap: s(10),
    marginTop: s(12),
  },
  mapButton: {
    flex: 1,
    borderRadius: s(16),
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: s(2),
    overflow: 'hidden',
    minHeight: s(44),
    ...Theme.shadows.glass,
  },
  appleMapButton: {
    borderColor: Theme.colors.neonBlue,
    shadowColor: Theme.colors.neonBlue,
    shadowOpacity: 0.3,
  },
  googleMapButton: {
    borderColor: '#34C759',
    shadowColor: '#34C759',
    shadowOpacity: 0.3,
  },
  mapButtonGlass: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: s(6),
    paddingVertical: s(12),
    paddingHorizontal: s(16),
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
    minHeight: s(44),
  },
  mapButtonText: {
    fontSize: ms(14),
    fontWeight: '600',
    color: '#FFFFFF',
    letterSpacing: 0.2,
  },
  priceValue: {
    fontSize: ms(32),
    fontWeight: '800',
    color: '#00FF88',
    marginBottom: s(4),
  },
  footer: {
    paddingHorizontal: s(24),
    paddingTop: s(16),
    borderTopWidth: s(1),
    borderTopColor: 'rgba(255, 255, 255, 0.1)',
  },
  sendButton: {
    backgroundColor: '#00D4FF',
    borderRadius: s(16),
    paddingVertical: s(18),
    paddingHorizontal: s(32),
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: hit(56),
    ...Theme.shadows.button,
  },
  sendButtonDisabled: {
    opacity: 0.6,
  },
  sendButtonText: {
    fontSize: ms(18),
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 0.5,
  },
  jetSkiContent: {
    flexDirection: 'row',
    gap: s(16),
    alignItems: 'center',
  },
  jetSkiImageContainer: {
    width: s(120),
    height: s(120),
    borderRadius: s(16),
    overflow: 'hidden',
    backgroundColor: 'rgba(0, 0, 0, 0.3)',
    borderWidth: s(1),
    borderColor: 'rgba(255, 255, 255, 0.15)',
    position: 'relative',
  },
  jetSkiImage: {
    width: '100%',
    height: '100%',
  },
  photoTapLabel: {
    position: 'absolute',
    top: s(8),
    left: s(8),
    right: s(8),
    alignItems: 'center',
  },
  photoTapLabelText: {
    fontSize: ms(11),
    fontWeight: '500',
    color: 'rgba(255, 255, 255, 0.6)',
    textShadowColor: 'rgba(0, 0, 0, 0.5)',
    textShadowOffset: { width: 0, height: s(1) },
    textShadowRadius: s(2),
    letterSpacing: 0.3,
  },
  jetSkiImagePlaceholder: {
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.2)',
  },
  jetSkiInfo: {
    flex: 1,
    gap: s(10),
  },
  jetSkiName: {
    fontSize: ms(20),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
  },
  tierBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: s(12),
    paddingVertical: s(6),
    borderRadius: s(8),
    borderWidth: s(1),
  },
  tierBadgeStandard: {
    backgroundColor: 'rgba(0, 180, 219, 0.2)',
    borderColor: '#00B4DB',
  },
  tierBadgeLux: {
    backgroundColor: 'rgba(255, 215, 0, 0.2)',
    borderColor: '#FFD700',
  },
  tierBadgeGrande: {
    backgroundColor: 'rgba(0, 255, 127, 0.2)',
    borderColor: '#00FF7F',
  },
  tierBadgeText: {
    fontSize: ms(12),
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: 0.3,
  },
  // Photo Viewer Styles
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
});

