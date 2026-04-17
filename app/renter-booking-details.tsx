import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Dimensions,
  Modal,
} from 'react-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Theme } from '../constants/Theme';
import { s, ms } from '../utils/scale';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useHapticPress } from '../hooks/useHapticPress';
import { getListingByIdPublic } from '../services/listingsService';
import { AnimatedLoadingSpinner } from '../components/AnimatedLoadingSpinner';
import { DrivingTimeBox } from '../components/DrivingTimeBox';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

export default function RenterBookingDetailsScreen() {
  const params = useLocalSearchParams();
  const bookingId = params.bookingId as string;
  const listingId = params.listingId as string;
  const listingName = params.listingName as string;
  const startTime = params.startTime as string;
  const endTime = params.endTime as string;
  const address = params.address as string;
  const pickupLatParam = params.pickupLat as string | undefined;
  const pickupLngParam = params.pickupLng as string | undefined;
  const pickupLocation = pickupLatParam && pickupLngParam
    ? { lat: parseFloat(pickupLatParam), lng: parseFloat(pickupLngParam) }
    : null;

  const insets = useSafeAreaInsets();
  const [listing, setListing] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [photoIndex, setPhotoIndex] = useState(0);
  const [showPhotoViewer, setShowPhotoViewer] = useState(false);
  const [currentPhotoIndex, setCurrentPhotoIndex] = useState(0);

  useEffect(() => {
    loadListing();
  }, [listingId]);

  const loadListing = async () => {
    if (!listingId) {
      setIsLoading(false);
      return;
    }

    try {
      const listingData = await getListingByIdPublic(listingId);
      if (listingData) {
        setListing(listingData);
      }
    } catch (error) {
      console.error('[Renter Booking Details] Error loading listing:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const formatDateTime = (timeString: string) => {
    try {
      const date = new Date(timeString);
      return date.toLocaleString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      });
    } catch {
      return timeString;
    }
  };

  const calculateDuration = () => {
    try {
      const start = new Date(startTime);
      const end = new Date(endTime);
      const diffMs = end.getTime() - start.getTime();
      const diffHours = Math.round(diffMs / (1000 * 60 * 60));
      return diffHours;
    } catch {
      return 0;
    }
  };

  const handlePhotoPress = (index: number) => {
    setCurrentPhotoIndex(index);
    setShowPhotoViewer(true);
  };

  const photos = listing?.photos || [];
  const duration = calculateDuration();

  if (isLoading) {
    return (
      <LinearGradient
        colors={Theme.gradients.miamiOcean as [string, string, string]}
        style={styles.container}
      >
        <View style={styles.header}>
          <TouchableOpacity
            onPress={() => router.back()}
            style={styles.backButton}
            activeOpacity={0.7}
          >
            <Ionicons name="arrow-back" size={s(24)} color="#FFFFFF" />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Booking Details</Text>
          <View style={styles.headerSpacer} />
        </View>
        <View style={styles.loadingContainer}>
          <AnimatedLoadingSpinner size={80} color="#00B4DB" />
        </View>
      </LinearGradient>
    );
  }

  return (
    <LinearGradient
      colors={Theme.gradients.miamiOcean as [string, string, string]}
      style={styles.container}
    >
      <View style={[styles.header, { paddingTop: insets.top + s(16) }]}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={styles.backButton}
          activeOpacity={0.7}
        >
          <Ionicons name="arrow-back" size={s(24)} color="#FFFFFF" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Booking Details</Text>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Photos Section */}
        {photos.length > 0 ? (
          <View style={styles.photosSection}>
            <ScrollView
              horizontal
              pagingEnabled
              showsHorizontalScrollIndicator={false}
              style={styles.photoScroll}
              onMomentumScrollEnd={(e) => {
                const index = Math.round(e.nativeEvent.contentOffset.x / SCREEN_WIDTH);
                setPhotoIndex(index);
              }}
            >
              {photos.map((photo: string, index: number) => (
                <TouchableOpacity
                  key={index}
                  style={styles.photoContainer}
                  onPress={() => handlePhotoPress(index)}
                  activeOpacity={0.9}
                >
                  <Image
                    source={{ uri: photo }}
                    style={styles.photo}
                    contentFit="cover"
                  />
                </TouchableOpacity>
              ))}
            </ScrollView>
            {photos.length > 1 && (
              <View style={styles.photoIndicator}>
                {photos.map((_: string, index: number) => (
                  <View
                    key={index}
                    style={[
                      styles.photoDot,
                      index === photoIndex && styles.photoDotActive,
                    ]}
                  />
                ))}
              </View>
            )}
          </View>
        ) : (
          <View style={styles.photoPlaceholder}>
            <Ionicons name="boat-outline" size={s(80)} color="rgba(255, 255, 255, 0.4)" />
          </View>
        )}

        {/* Booking Details Cards */}
        <View style={styles.detailsSection}>
          {/* Jet Ski Info */}
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <Ionicons name="boat-outline" size={s(24)} color="#00D4FF" />
              <Text style={styles.cardTitle}>Jet Ski</Text>
            </View>
            <Text style={styles.cardValue}>{listingName || listing?.name || 'Jet Ski Rental'}</Text>
            {listing?.tier && (
              <View style={styles.tierBadge}>
                <Text style={styles.tierBadgeText}>
                  {listing.tier === 'grande' ? 'Grande' : 
                   listing.tier === 'lux' ? 'Luxe' : 'Standard'}
                </Text>
              </View>
            )}
          </View>

          {/* Date & Time */}
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <Ionicons name="time-outline" size={s(24)} color="#00D4FF" />
              <Text style={styles.cardTitle}>Date & Time</Text>
            </View>
            <Text style={styles.cardValue}>{formatDateTime(startTime)}</Text>
            <Text style={styles.cardSubtext}>
              {duration} {duration === 1 ? 'hour' : 'hours'} • Ends {formatDateTime(endTime)}
            </Text>
          </View>

          {/* Location */}
          {address && (
            <View style={styles.card}>
              <View style={styles.cardHeader}>
                <Ionicons name="location-outline" size={s(24)} color="#00D4FF" />
                <Text style={styles.cardTitle}>Pickup Location</Text>
              </View>
              <Text style={styles.cardValue} numberOfLines={3}>{address}</Text>
              {pickupLocation && !isNaN(pickupLocation.lat) && !isNaN(pickupLocation.lng) && (
                <DrivingTimeBox destination={pickupLocation} />
              )}
            </View>
          )}

          {/* Booking ID */}
          {bookingId && (
            <View style={styles.card}>
              <View style={styles.cardHeader}>
                <Ionicons name="receipt-outline" size={s(24)} color="#00D4FF" />
                <Text style={styles.cardTitle}>Booking ID</Text>
              </View>
              <Text style={styles.bookingIdText}>{bookingId}</Text>
            </View>
          )}
        </View>
      </ScrollView>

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
          {photos.length > 0 && (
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
                contentOffset={{ x: currentPhotoIndex * SCREEN_WIDTH, y: 0 }}
              >
                {photos.map((photo: string, index: number) => (
                  <Image
                    key={index}
                    source={{ uri: photo }}
                    style={styles.fullScreenPhoto}
                    contentFit="contain"
                  />
                ))}
              </ScrollView>
              {photos.length > 1 && (
                <View style={styles.photoViewerIndicator}>
                  {photos.map((_: string, index: number) => (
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
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: s(24),
    paddingBottom: s(16),
  },
  backButton: {
    padding: s(8),
  },
  headerTitle: {
    fontSize: ms(20),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    letterSpacing: 0.3,
  },
  headerSpacer: {
    width: s(40),
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: s(24),
  },
  photosSection: {
    marginBottom: s(16),
  },
  photoScroll: {
    height: s(300),
  },
  photoContainer: {
    width: SCREEN_WIDTH,
    height: s(300),
  },
  photo: {
    width: '100%',
    height: '100%',
  },
  photoPlaceholder: {
    height: s(200),
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: s(20),
    marginHorizontal: s(24),
    marginBottom: s(16),
  },
  photoIndicator: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: s(8),
    marginTop: s(12),
    paddingHorizontal: s(24),
  },
  photoDot: {
    width: s(8),
    height: s(8),
    borderRadius: s(4),
    backgroundColor: 'rgba(255, 255, 255, 0.3)',
  },
  photoDotActive: {
    backgroundColor: '#00D4FF',
    width: s(24),
  },
  detailsSection: {
    paddingHorizontal: s(24),
    gap: s(12),
  },
  card: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(20),
    borderWidth: s(2),
    borderColor: '#00D4FF',
    padding: s(16),
    ...Theme.shadows.glass,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(8),
    marginBottom: s(8),
  },
  cardTitle: {
    fontSize: ms(14),
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  cardValue: {
    fontSize: ms(18),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    marginBottom: s(4),
  },
  cardSubtext: {
    fontSize: ms(14),
    fontWeight: '400',
    color: Theme.colors.textTertiary,
  },
  tierBadge: {
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(0, 212, 255, 0.2)',
    borderWidth: s(1),
    borderColor: '#00D4FF',
    borderRadius: s(8),
    paddingVertical: s(4),
    paddingHorizontal: s(12),
    marginTop: s(8),
  },
  tierBadgeText: {
    fontSize: ms(12),
    fontWeight: '600',
    color: '#00D4FF',
  },
  bookingIdText: {
    fontSize: ms(14),
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    fontFamily: 'monospace',
  },
  photoViewerOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.95)',
  },
  photoViewerCloseButton: {
    position: 'absolute',
    left: s(16),
    zIndex: 10,
    width: s(44),
    height: s(44),
    borderRadius: s(22),
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  photoViewerScroll: {
    flex: 1,
  },
  fullScreenPhoto: {
    width: SCREEN_WIDTH,
    height: '100%',
  },
  photoViewerIndicator: {
    position: 'absolute',
    bottom: s(40),
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: s(8),
  },
  photoViewerDot: {
    width: s(8),
    height: s(8),
    borderRadius: s(4),
    backgroundColor: 'rgba(255, 255, 255, 0.3)',
  },
  photoViewerDotActive: {
    backgroundColor: '#00D4FF',
    width: s(24),
  },
});

