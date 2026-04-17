import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Animated,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Theme } from '../constants/Theme';
import { alert } from '../utils/alert';
import { s, ms } from '../utils/scale';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useHapticPress } from '../hooks/useHapticPress';
import { getUserProfile } from '../services/profileService';
import { supabase } from '../utils/supabase';
import { getRenterBookings } from '../services/bookingService';
import { updateAllCaches, getCachedProfileData, getCachedOwnerBookings, getCachedNotifications, getCachedStripeStatus, getCachedLicenses } from '../services/cacheService';
import { getUserStorageKey } from '../utils/auth';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { clearQuickPicksCache } from '../utils/quickPicksCache';
import { DrivingTimeBox } from '../components/DrivingTimeBox';
import { openAppleMaps, openGoogleMaps, openWhatsApp } from '../utils/linkingUtils';
import { HapticTouchableOpacity } from '../components/HapticTouchableOpacity';
import { formatWhatsAppMessage } from '../utils/whatsapp';

export default function BookingConfirmedScreen() {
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
  const ownerId = params.ownerId as string;
  const ownerNameFromParams =
    typeof params.ownerName === 'string' && params.ownerName.trim().length > 0
      ? params.ownerName.trim()
      : '';

  const insets = useSafeAreaInsets();
  const scaleAnim = useRef(new Animated.Value(0)).current;
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const [ownerPhoneNumber, setOwnerPhoneNumber] = useState<string | null>(null);
  const [ownerDisplayName, setOwnerDisplayName] = useState<string>(ownerNameFromParams || 'Owner');
  const [isLoadingOwnerPhone, setIsLoadingOwnerPhone] = useState(true);

  useEffect(() => {
    // Animate success checkmark
    Animated.sequence([
      Animated.spring(scaleAnim, {
        toValue: 1,
        tension: 50,
        friction: 7,
        useNativeDriver: true,
      }),
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 400,
        useNativeDriver: true,
      }),
    ]).start();

    // Load owner's phone number
    if (ownerId) {
      loadOwnerPhoneNumber();
    } else {
      setIsLoadingOwnerPhone(false);
    }
  }, [ownerId]);

  const loadOwnerPhoneNumber = async () => {
    try {
      setIsLoadingOwnerPhone(true);
      const ownerProfile = await getUserProfile(ownerId);
      if (ownerProfile?.phone_number) {
        setOwnerPhoneNumber(ownerProfile.phone_number);
      }
      let name = ownerNameFromParams || 'Owner';
      if (ownerProfile?.username?.trim()) {
        name = ownerProfile.username.trim();
      } else if (ownerProfile?.full_name?.trim()) {
        name = ownerProfile.full_name.trim();
      } else if (ownerProfile?.email) {
        name = ownerProfile.email.split('@')[0] ?? name;
      }
      setOwnerDisplayName(name);
    } catch (error) {
      console.error('[Booking Confirmed] Error loading owner phone:', error);
    } finally {
      setIsLoadingOwnerPhone(false);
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

  const handleOpenAppleMaps = () => {
    if (!address) return;
    openAppleMaps(address);
  };

  const handleOpenGoogleMaps = () => {
    if (!address) return;
    openGoogleMaps(address);
  };

  const handleMessageOwner = async () => {
    if (!ownerPhoneNumber) {
      alert(
        'Phone Number Not Available',
        'The owner has not provided a phone number. Please contact support for assistance.',
        [{ text: 'OK' }]
      );
      return;
    }

    // Format phone number: remove all non-digit characters
    const cleanPhone = ownerPhoneNumber.replace(/\D/g, '');
    
    // If phone doesn't start with country code, assume US (+1)
    const phoneWithCountryCode = cleanPhone.startsWith('1') && cleanPhone.length === 11
      ? cleanPhone
      : cleanPhone.length === 10
      ? `1${cleanPhone}` // Add US country code
      : cleanPhone;

    const message = formatWhatsAppMessage(ownerDisplayName, startTime, endTime, 'renter_to_owner');

    openWhatsApp(phoneWithCountryCode, message);
  };


  const handleDone = useHapticPress(async () => {
    // Refresh bookings cache before navigating away
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        // Fetch fresh bookings
        const renterBookings = await getRenterBookings(user.id);
        
        // Also fetch from bookings table (instant bookings)
        const now = new Date().toISOString();
        const { data: instantBookings } = await supabase
          .from('bookings')
          .select('id, listing_id, owner_id, start_time, end_time, status, pickup_address, pickup_latitude, pickup_longitude')
          .eq('renter_id', user.id)
          .eq('status', 'confirmed')
          .gte('end_time', now)
          .order('start_time', { ascending: true });
        
        // Combine both sources
        const rawRenterBookings = [
          ...renterBookings,
          ...(instantBookings || []).map(b => ({
            id: b.id,
            listing_id: b.listing_id,
            claimed_by_owner_id: b.owner_id,
            start_time: b.start_time,
            end_time: b.end_time,
            status: b.status,
            address: (b.pickup_address && b.pickup_address.trim().length > 0 && b.pickup_address !== 'Address TBD')
              ? b.pickup_address.trim()
              : 'Address TBD',
          }))
        ];
        
        // Update in-memory cache
        updateAllCaches({
          profile: getCachedProfileData(),
          renterBookings: rawRenterBookings,
          ownerBookings: getCachedOwnerBookings(),
          notifications: getCachedNotifications(),
          stripeStatus: getCachedStripeStatus(),
          licenses: getCachedLicenses(),
        });
        
        // Set flag to force refresh on bookings page
        const refreshKey = await getUserStorageKey('force_refresh_bookings');
        await AsyncStorage.setItem(refreshKey, 'true');
        
        // Clear quick picks cache so booked item is removed from quick picks
        await clearQuickPicksCache();
        
        // Set flag to force refresh quick picks on home screen
        await AsyncStorage.setItem('force_refresh_quick_picks', 'true');
      }
    } catch (error) {
      console.error('[Booking Confirmed] Error refreshing cache:', error);
    }
    
    router.replace('/(tabs)/');
  });

  const duration = calculateDuration();

  return (
    <LinearGradient
      colors={Theme.gradients.miamiOcean as [string, string, string]}
      style={styles.container}
    >
      <View style={[styles.header, { paddingTop: insets.top + s(16) }]}>
        <View style={styles.headerSpacer} />
        <Text style={styles.headerTitle}>Booking Confirmed</Text>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView 
        style={styles.contentContainer}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Success Checkmark */}
        <View style={styles.successContainer}>
          <Animated.View
            style={[
              styles.checkmarkContainer,
              {
                transform: [{ scale: scaleAnim }],
              },
            ]}
          >
            <Ionicons name="checkmark-circle" size={s(100)} color="#00FF88" />
          </Animated.View>
          <Animated.View style={{ opacity: fadeAnim }}>
            <Text style={styles.successTitle}>Booking Confirmed!</Text>
            <Text style={styles.successSubtitle}>
              Your booking has been confirmed and payment processed
            </Text>
          </Animated.View>
        </View>

        {/* Booking Details Card */}
        <Animated.View style={[styles.card, { opacity: fadeAnim }]}>
          <View style={styles.infoRow}>
            <Ionicons name="time-outline" size={s(20)} color="#00D4FF" />
            <View style={styles.infoContent}>
              <Text style={styles.infoLabel}>Date & Time</Text>
              <Text style={styles.infoValue}>{formatDateTime(startTime)}</Text>
              <Text style={styles.infoSubtext}>
                {duration} {duration === 1 ? 'hour' : 'hours'} • Ends {formatDateTime(endTime)}
              </Text>
            </View>
          </View>
        </Animated.View>

        {/* Listing Card */}
        <Animated.View style={[styles.card, { opacity: fadeAnim }]}>
          <View style={styles.infoRow}>
            <Ionicons name="boat-outline" size={s(20)} color="#00D4FF" />
            <View style={styles.infoContent}>
              <Text style={styles.infoLabel}>Jet Ski</Text>
              <Text style={styles.infoValue}>{listingName || 'Jet Ski Rental'}</Text>
            </View>
          </View>
        </Animated.View>

        {/* Pickup Location Card */}
        {address && (
          <Animated.View style={[styles.card, { opacity: fadeAnim }]}>
            <View style={styles.infoRow}>
              <Ionicons name="location-outline" size={s(20)} color="#00D4FF" />
              <View style={styles.infoContent}>
                <Text style={styles.infoLabel}>Pickup Location</Text>
                <Text style={styles.infoValue} numberOfLines={3}>{address}</Text>
                {pickupLocation && !isNaN(pickupLocation.lat) && !isNaN(pickupLocation.lng) && (
                  <View style={styles.driveTimeWrapper}>
                    <DrivingTimeBox destination={pickupLocation} />
                  </View>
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
          </Animated.View>
        )}

        {/* Action Buttons */}
        <Animated.View style={[styles.actionsContainer, { opacity: fadeAnim }]}>
          <HapticTouchableOpacity
            style={styles.whatsappButton}
            onPress={handleMessageOwner}
            activeOpacity={0.8}
            disabled={isLoadingOwnerPhone || !ownerPhoneNumber}
          >
            <View style={styles.whatsappButtonContent}>
              <Ionicons name="logo-whatsapp" size={s(22)} color="#FFFFFF" />
              <Text style={styles.whatsappButtonText}>
                {isLoadingOwnerPhone ? 'Loading...' : 'WhatsApp Owner'}
              </Text>
            </View>
          </HapticTouchableOpacity>

        </Animated.View>
      </ScrollView>

      {/* Done Button */}
      <View style={[styles.footer, { paddingBottom: insets.bottom + s(16) }]}>
        <TouchableOpacity
          style={styles.doneButton}
          onPress={handleDone}
          activeOpacity={0.8}
        >
          <Text style={styles.doneButtonText}>Done</Text>
        </TouchableOpacity>
      </View>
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
  headerSpacer: {
    width: s(40),
  },
  headerTitle: {
    fontSize: ms(20),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    letterSpacing: 0.3,
  },
  contentContainer: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: s(24),
    paddingTop: s(16),
    paddingBottom: s(24),
  },
  successContainer: {
    alignItems: 'center',
    paddingVertical: s(40),
  },
  checkmarkContainer: {
    marginBottom: s(24),
  },
  successTitle: {
    fontSize: ms(28),
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    textAlign: 'center',
    marginBottom: s(8),
  },
  successSubtitle: {
    fontSize: ms(16),
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    textAlign: 'center',
    paddingHorizontal: s(32),
  },
  card: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(20),
    borderWidth: s(2),
    borderColor: '#00D4FF',
    padding: s(14),
    marginBottom: s(12),
    ...Theme.shadows.glass,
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
  driveTimeWrapper: {
    marginLeft: -s(8),
  },
  mapButtonsContainer: {
    flexDirection: 'row',
    gap: s(10),
    marginTop: s(12),
    marginLeft: -s(8),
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
  actionsContainer: {
    gap: s(12),
    marginTop: s(8),
  },
  actionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: s(8),
    backgroundColor: '#00D4FF',
    borderRadius: s(16),
    paddingVertical: s(16),
    paddingHorizontal: s(24),
    ...Theme.shadows.button,
  },
  actionButtonSecondary: {
    backgroundColor: 'transparent',
    borderWidth: s(2),
    borderColor: '#00D4FF',
  },
  actionButtonText: {
    fontSize: ms(16),
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: 0.3,
  },
  actionButtonTextSecondary: {
    color: '#00D4FF',
  },
  whatsappButton: {
    backgroundColor: '#25D366', // WhatsApp green
    borderRadius: s(16),
    paddingVertical: s(16),
    paddingHorizontal: s(24),
    ...Theme.shadows.button,
    shadowColor: '#25D366',
    shadowOpacity: 0.4,
    elevation: 8,
  },
  whatsappButtonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: s(10),
  },
  whatsappButtonText: {
    fontSize: ms(16),
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: 0.3,
  },
  footer: {
    paddingHorizontal: s(24),
    paddingTop: s(16),
    borderTopWidth: s(1),
    borderTopColor: 'rgba(255, 255, 255, 0.1)',
  },
  doneButton: {
    backgroundColor: '#00D4FF',
    borderRadius: s(16),
    paddingVertical: s(18),
    paddingHorizontal: s(32),
    alignItems: 'center',
    justifyContent: 'center',
    ...Theme.shadows.button,
  },
  doneButtonText: {
    fontSize: ms(18),
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 0.5,
  },
});

