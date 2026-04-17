import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  TouchableOpacity,
  ScrollView,
  Dimensions,
  Animated,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { Theme } from '../constants/Theme';
import { WaveAnimation } from '../components/WaveAnimation';
import { Ionicons } from '@expo/vector-icons';
import { generateTimeSlots, formatTimeToString, parseTimeToDate } from '../utils/dateTime';
import { SkeletonLoader } from '../components/SkeletonLoader';
import { s, ms, hit } from '../utils/scale';
import { useHapticPress } from '../hooks/useHapticPress';
import { triggerLightPress } from '../utils/haptics';
import { supabase } from '../utils/supabase';
import { intervalsTooCloseForRental } from '../utils/availabilityCore';

const { height: SCREEN_HEIGHT } = Dimensions.get('window');

export default function QuickPicksBookingScreen() {
  const params = useLocalSearchParams();
  const listingId = params.listingId as string;
  const ownerId = params.ownerId as string;
  const tier = params.tier as string;
  const pickupLat = params.pickupLat as string;
  const pickupLng = params.pickupLng as string;

  const [selectedDuration, setSelectedDuration] = useState<number | null>(null);
  const [selectedTime, setSelectedTime] = useState<string | null>(null);
  const [timeError, setTimeError] = useState<string | null>(null);
  const [availableTimes, setAvailableTimes] = useState<string[]>([]);
  const [isLoadingTimes, setIsLoadingTimes] = useState(false);
  const fadeAnim = useRef(new Animated.Value(0)).current;

  const durations = [1, 2, 3, 4];
  const allTimeSlots = generateTimeSlots();

  useEffect(() => {
    Animated.timing(fadeAnim, {
      toValue: 1,
      duration: 400,
      useNativeDriver: true,
    }).start();
  }, []);

  useEffect(() => {
    if (listingId && selectedDuration) {
      checkAvailableTimes();
    } else if (!selectedDuration) {
      // Reset times when duration is deselected
      setAvailableTimes([]);
      setSelectedTime(null);
      setIsLoadingTimes(false);
    }
  }, [listingId, selectedDuration]);

  const checkAvailableTimes = async () => {
    if (!listingId) return;

    setIsLoadingTimes(true);
    try {
      const today = new Date();
      const todayStr = today.toISOString().split('T')[0];
      const durationHours = selectedDuration || 1; // Default to 1 hour if not selected

      // Fetch all blocking bookings from booking_requests table (legacy)
      const { data: bookings, error } = await supabase
        .from('booking_requests')
        .select('start_time, end_time')
        .eq('listing_id', listingId)
        .in('status', [
          'OWNER_LOCKED',
          'OWNER_SENT_OFFER',
          'RENTER_ACCEPTED',
          'DETAILS_SENT',
          'DOC_SIGNED',
          'COMPLETED',
          'CONFIRMED',
        ])
        .not('start_time', 'is', null)
        .not('end_time', 'is', null);

      if (error) {
        console.error('[Quick Picks Booking] Error checking booking_requests:', error);
      }

      // Also fetch from bookings table (holds and confirmed bookings)
      const { data: bookingsTableData, error: bookingsError } = await supabase
        .from('bookings')
        .select('start_time, end_time, status, expires_at')
        .eq('listing_id', listingId)
        .or('status.eq.confirmed,status.eq.hold,status.eq.in_progress')
        .not('start_time', 'is', null)
        .not('end_time', 'is', null);

      if (bookingsError) {
        console.error('[Quick Picks Booking] Error checking bookings table:', bookingsError);
      }

      // Filter bookings table to only include confirmed OR active holds
      const activeBookings = (bookingsTableData || []).filter((booking) => {
        if (booking.status === 'confirmed' || booking.status === 'in_progress') return true;
        if (booking.status === 'hold' && booking.expires_at) {
          const expiresAt = new Date(booking.expires_at);
          return expiresAt > new Date(); // Only include holds that haven't expired
        }
        return false;
      });

      // Also fetch booking_items (for multi-listing bookings)
      let multiListingsBookings: any[] = [];
      const { data: bookingItems, error: itemsError } = await supabase
        .from('booking_items')
        .select('booking_request_id')
        .eq('listing_id', listingId);

      if (!itemsError && bookingItems && bookingItems.length > 0) {
        const bookingRequestIds = bookingItems.map((item) => item.booking_request_id);
        const { data: multiBookings, error: multiError } = await supabase
          .from('booking_requests')
          .select('start_time, end_time')
          .in('id', bookingRequestIds)
          .in('status', [
            'OWNER_LOCKED',
            'OWNER_SENT_OFFER',
            'RENTER_ACCEPTED',
            'DETAILS_SENT',
            'DOC_SIGNED',
            'COMPLETED',
            'CONFIRMED',
          ])
          .not('start_time', 'is', null)
          .not('end_time', 'is', null);

        if (!multiError && multiBookings) {
          multiListingsBookings = multiBookings;
        }
      }

      // Combine all bookings from both tables
      const allBookings = [
        ...(bookings || []),
        ...activeBookings,
        ...multiListingsBookings,
      ];

      // Filter bookings to today only and parse dates
      const todayBookings: Array<{ start: Date; end: Date }> = [];
      for (const booking of allBookings) {
        if (!booking.start_time || !booking.end_time) continue;

        const bookingStartStr = booking.start_time.toString().split('T')[0];
        if (bookingStartStr !== todayStr) continue;

        try {
          const bookingStart = new Date(booking.start_time);
          const bookingEnd = new Date(booking.end_time);
          if (!isNaN(bookingStart.getTime()) && !isNaN(bookingEnd.getTime())) {
            todayBookings.push({ start: bookingStart, end: bookingEnd });
          }
        } catch (parseError) {
          // Skip invalid date formats
          continue;
        }
      }

      // Check each time slot for availability
      const availableSlots: string[] = [];
      for (const timeSlot of allTimeSlots) {
        const startTimeDate = parseTimeToDate(timeSlot);
        const endTimeDate = new Date(startTimeDate);
        endTimeDate.setHours(endTimeDate.getHours() + durationHours);

        // Must not overlap existing blocks and must respect rental turnaround (same as map / reserve_slot).
        let isAvailable = true;
        const desiredStartMs = startTimeDate.getTime();
        const desiredEndMs = endTimeDate.getTime();
        for (const booking of todayBookings) {
          if (
            intervalsTooCloseForRental(
              desiredStartMs,
              desiredEndMs,
              booking.start.getTime(),
              booking.end.getTime()
            )
          ) {
            isAvailable = false;
            break;
          }
        }

        if (isAvailable) {
          availableSlots.push(timeSlot);
        }
      }

      setAvailableTimes(availableSlots);
    } catch (error) {
      console.error('[Quick Picks Booking] Error checking available times:', error);
      // On error, show all time slots (fail gracefully)
      setAvailableTimes(allTimeSlots);
    } finally {
      setIsLoadingTimes(false);
    }
  };

  const handleSelectDuration = (hours: number) => {
    triggerLightPress();
    setSelectedDuration(hours);
    // Recheck available times when duration changes
    if (selectedTime) {
      setSelectedTime(null);
    }
  };

  const handleSelectTime = (time: string) => {
    triggerLightPress();
    setSelectedTime(time);
    setTimeError(null);

    // Validate that selected time is at least 30 minutes in the future
    const startTimeDate = parseTimeToDate(time);
    const now = new Date();
    const gracePeriodEnd = new Date(now);
    gracePeriodEnd.setMinutes(gracePeriodEnd.getMinutes() + 30);

    if (startTimeDate < gracePeriodEnd) {
      setTimeError('Please select a time at least 30 minutes from now');
      setSelectedTime(null);
      return;
    }
  };

  const calculateEndTime = (startTime: string, hours: number): string => {
    const startDate = parseTimeToDate(startTime);
    const endDate = new Date(startDate);
    endDate.setHours(endDate.getHours() + hours);
    return formatTimeToString(endDate);
  };

  const handleContinue = useHapticPress(async () => {
    if (!selectedDuration || !selectedTime) return;

    // Validate time again - must be at least 30 minutes in the future
    const startTimeDate = parseTimeToDate(selectedTime);
    const now = new Date();
    const gracePeriodEnd = new Date(now);
    gracePeriodEnd.setMinutes(gracePeriodEnd.getMinutes() + 30);

    if (startTimeDate < gracePeriodEnd) {
      setTimeError('Please select a time at least 30 minutes from now');
      return;
    }

    const durationMinutes = selectedDuration * 60;

    // Preload checkout data before navigation for instant display
    if (pickupLat && pickupLng) {
      const { preloadCheckoutData } = await import('../utils/checkoutCache');
      preloadCheckoutData(listingId, pickupLat, pickupLng).catch(() => {
        // Silent fail - preloading is not critical
      });
    }

    // Small delay to allow preload to start
    setTimeout(() => {
      // Navigate directly to checkout (same as action flow)
      router.push({
        pathname: '/booking-checkout',
        params: {
          listingId: listingId,
          ownerId: ownerId || '',
          startTime: startTimeDate.toISOString(),
          durationMinutes: durationMinutes.toString(),
          selectedType: tier || 'standard',
          pickupLat: pickupLat || '',
          pickupLng: pickupLng || '',
        },
      });
    }, 50);
  });

  const isFormComplete = selectedDuration && selectedTime && !timeError;

  return (
    <LinearGradient
      colors={Theme.gradients.miamiOcean as [string, string, string]}
      style={styles.container}
    >
      <SafeAreaView style={styles.safeArea}>
        <WaveAnimation />

        <Animated.View style={[styles.contentWrapper, { opacity: fadeAnim }]}>
          <View style={styles.header}>
            <TouchableOpacity
              onPress={() => router.back()}
              style={styles.backButton}
              activeOpacity={0.6}
            >
              <Ionicons name="arrow-back" size={s(24)} color="#FFFFFF" />
            </TouchableOpacity>
            <Text style={styles.headerTitle}>Select Time & Duration</Text>
            <View style={styles.backButton} />
          </View>

          <ScrollView
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            bounces={false}
          >
            <View style={styles.content}>
              {/* Duration Section */}
              <View style={styles.section}>
                <View style={styles.sectionHeader}>
                  <View style={styles.sectionIconContainer}>
                    <Ionicons name="time-outline" size={s(22)} color={Theme.colors.neonBlue} />
                  </View>
                  <View style={styles.sectionTitleContainer}>
                    <Text style={styles.sectionTitle}>Rental Duration</Text>
                    <Text style={styles.sectionSubtext}>How long would you like to ride?</Text>
                  </View>
                </View>

                <View style={styles.durationContainer}>
                  {durations.map((hours) => (
                    <TouchableOpacity
                      key={hours}
                      style={[
                        styles.durationCard,
                        selectedDuration === hours && styles.durationCardSelected,
                      ]}
                      onPress={() => handleSelectDuration(hours)}
                      activeOpacity={0.85}
                    >
                      <Text
                        style={[
                          styles.durationNumber,
                          selectedDuration === hours && styles.durationNumberSelected,
                        ]}
                      >
                        {hours}
                      </Text>
                      <Text
                        style={[
                          styles.durationLabel,
                          selectedDuration === hours && styles.durationLabelSelected,
                        ]}
                      >
                        {hours === 1 ? 'Hour' : 'Hours'}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              {/* Time Selection Section */}
              <View style={styles.section}>
                <View style={styles.sectionHeader}>
                  <View style={styles.sectionIconContainer}>
                    <Ionicons name="calendar-outline" size={s(22)} color={Theme.colors.neonBlue} />
                  </View>
                  <View style={styles.sectionTitleContainer}>
                    <Text style={styles.sectionTitle}>Start Time</Text>
                    <Text style={styles.sectionSubtext}>
                      {!selectedDuration
                        ? 'Select a rental duration first'
                        : isLoadingTimes
                        ? 'Checking availability...'
                        : `Available times (${availableTimes.length} slots)`}
                    </Text>
                  </View>
                </View>

                {!selectedDuration ? (
                  <View style={styles.noTimesContainer}>
                    <Ionicons name="calendar-outline" size={s(48)} color="rgba(255, 255, 255, 0.4)" />
                    <Text style={styles.noTimesText}>
                      Select a rental duration to see available times
                    </Text>
                    <Text style={styles.noTimesSubtext}>Choose how long you'd like to ride first</Text>
                  </View>
                ) : isLoadingTimes ? (
                  <View style={styles.timeContainer}>
                    {[...Array(9)].map((_, index) => (
                      <SkeletonLoader
                        key={index}
                        width="31%"
                        height={56}
                        borderRadius={18}
                        style={styles.skeletonTimeButton}
                      />
                    ))}
                  </View>
                ) : availableTimes.length === 0 ? (
                  <View style={styles.noTimesContainer}>
                    <Ionicons name="time-outline" size={s(48)} color="rgba(255, 255, 255, 0.4)" />
                    <Text style={styles.noTimesText}>
                      No available times for the selected duration
                    </Text>
                    <Text style={styles.noTimesSubtext}>Try selecting a different duration</Text>
                  </View>
                ) : (
                  <>
                    <View style={styles.timeContainer}>
                      {availableTimes.map((time) => (
                        <TouchableOpacity
                          key={time}
                          style={[
                            styles.timeButton,
                            selectedTime === time && styles.timeButtonSelected,
                          ]}
                          onPress={() => handleSelectTime(time)}
                          activeOpacity={0.8}
                        >
                          <Text
                            style={[
                              styles.timeText,
                              selectedTime === time && styles.timeTextSelected,
                            ]}
                          >
                            {time}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>

                    {/* Time Range Display */}
                    {selectedTime && selectedDuration && (
                      <View style={styles.timeRangeCard}>
                        <Ionicons name="time" size={s(20)} color={Theme.colors.neonBlue} />
                        <View style={styles.timeRangeContent}>
                          <Text style={styles.timeRangeLabel}>Ride Duration</Text>
                          <Text style={styles.timeRangeText}>
                            {selectedTime} - {calculateEndTime(selectedTime, selectedDuration)}
                          </Text>
                        </View>
                      </View>
                    )}

                    {/* Error Message */}
                    {timeError && (
                      <View style={styles.errorCard}>
                        <Ionicons name="alert-circle" size={s(20)} color="#FF6B6B" />
                        <Text style={styles.errorText}>{timeError}</Text>
                      </View>
                    )}
                  </>
                )}
              </View>

              <TouchableOpacity
                style={[
                  styles.continueButton,
                  !isFormComplete && styles.continueButtonDisabled,
                ]}
                onPress={handleContinue}
                disabled={!isFormComplete}
                activeOpacity={0.8}
              >
                <Text style={styles.continueButtonText}>Continue to Checkout</Text>
                <Ionicons name="arrow-forward" size={s(20)} color="#FFFFFF" style={styles.continueIcon} />
              </TouchableOpacity>
            </View>
          </ScrollView>
        </Animated.View>
      </SafeAreaView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
  contentWrapper: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: s(32),
    paddingTop: s(24),
    paddingBottom: s(20),
  },
  backButton: {
    width: s(40),
    height: s(40),
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: ms(22),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    letterSpacing: 0.3,
  },
  scrollContent: {
    flexGrow: 1,
    paddingBottom: s(50),
  },
  content: {
    paddingHorizontal: s(32),
    paddingTop: s(8),
  },
  section: {
    marginBottom: s(48),
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: s(24),
  },
  sectionIconContainer: {
    width: s(44),
    height: s(44),
    borderRadius: s(22),
    backgroundColor: 'rgba(0, 180, 219, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: s(16),
  },
  sectionTitleContainer: {
    flex: 1,
    paddingTop: s(2),
  },
  sectionTitle: {
    fontSize: ms(20),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    marginBottom: s(4),
    letterSpacing: -0.2,
  },
  sectionSubtext: {
    fontSize: ms(14),
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    opacity: 0.85,
    lineHeight: ms(14) * 1.4,
  },
  durationContainer: {
    flexDirection: 'row',
    gap: s(12),
    justifyContent: 'space-between',
  },
  durationCard: {
    flex: 1,
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(20),
    borderWidth: s(2),
    borderColor: Theme.colors.glassBorder,
    paddingVertical: s(32),
    paddingHorizontal: s(12),
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: s(130),
    position: 'relative',
    ...Theme.shadows.glass,
  },
  durationCardSelected: {
    borderColor: Theme.colors.neonBlue,
    backgroundColor: 'rgba(0, 180, 219, 0.2)',
    borderWidth: s(2.5),
    shadowColor: Theme.colors.neonBlue,
    shadowOffset: { width: 0, height: s(6) },
    shadowOpacity: 0.4,
    shadowRadius: s(16),
    elevation: 10,
  },
  durationNumber: {
    fontSize: ms(42),
    fontWeight: '900',
    color: Theme.colors.textPrimary,
    marginBottom: s(6),
    letterSpacing: -1,
    lineHeight: ms(42) * 1.1,
  },
  durationNumberSelected: {
    color: '#FFFFFF',
  },
  durationLabel: {
    fontSize: ms(13),
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    opacity: 0.8,
    letterSpacing: 0.2,
    lineHeight: ms(13) * 1.4,
  },
  durationLabelSelected: {
    color: '#FFFFFF',
    opacity: 1,
    fontWeight: '700',
  },
  timeContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: s(10),
    marginBottom: s(16),
    justifyContent: 'space-between',
  },
  timeButton: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(18),
    borderWidth: s(2),
    borderColor: Theme.colors.glassBorder,
    paddingVertical: s(16),
    paddingHorizontal: s(12),
    width: '31%', // 3 columns: (100% - 2 gaps) / 3 ≈ 31%
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    minHeight: s(56),
    ...Theme.shadows.glass,
  },
  timeButtonSelected: {
    borderColor: Theme.colors.neonBlue,
    backgroundColor: 'rgba(0, 180, 219, 0.2)',
    borderWidth: s(2.5),
  },
  timeText: {
    fontSize: ms(15),
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    lineHeight: ms(15) * 1.3,
  },
  timeTextSelected: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  timeRangeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(16),
    backgroundColor: 'rgba(0, 180, 219, 0.15)',
    borderRadius: s(18),
    borderWidth: s(1.5),
    borderColor: Theme.colors.neonBlue,
    paddingVertical: s(16),
    paddingHorizontal: s(20),
    marginTop: s(8),
  },
  timeRangeContent: {
    flex: 1,
  },
  timeRangeLabel: {
    fontSize: ms(12),
    fontWeight: '500',
    color: 'rgba(255, 255, 255, 0.7)',
    marginBottom: s(4),
    letterSpacing: 0.2,
  },
  timeRangeText: {
    fontSize: ms(16),
    fontWeight: '700',
    color: '#FFFFFF',
    lineHeight: ms(16) * 1.3,
  },
  errorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(12),
    backgroundColor: 'rgba(255, 107, 107, 0.15)',
    borderRadius: s(18),
    borderWidth: s(1.5),
    borderColor: '#FF6B6B',
    paddingVertical: s(14),
    paddingHorizontal: s(20),
    marginTop: s(8),
  },
  errorText: {
    fontSize: ms(14),
    fontWeight: '600',
    color: '#FF6B6B',
    lineHeight: ms(14) * 1.3,
    flex: 1,
  },
  noTimesContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: s(40),
  },
  noTimesText: {
    fontSize: ms(16),
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    marginTop: s(16),
    textAlign: 'center',
  },
  noTimesSubtext: {
    fontSize: ms(14),
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    marginTop: s(8),
    textAlign: 'center',
  },
  continueButton: {
    backgroundColor: Theme.colors.neonBlue,
    borderRadius: s(28),
    paddingVertical: s(18),
    paddingHorizontal: s(32),
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: hit(56),
    marginTop: s(16),
    flexDirection: 'row',
    ...Theme.shadows.glass,
    shadowColor: Theme.colors.neonBlue,
    shadowOffset: { width: 0, height: s(4) },
    shadowOpacity: 0.4,
    shadowRadius: s(12),
    elevation: 8,
  },
  continueButtonDisabled: {
    opacity: 0.4,
    backgroundColor: Theme.colors.glassWhite,
  },
  continueButtonText: {
    fontSize: ms(18),
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 0.5,
    lineHeight: ms(18) * 1.2,
  },
  continueIcon: {
    marginLeft: s(8),
  },
  skeletonTimeButton: {
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: s(2),
    borderColor: Theme.colors.glassBorder,
    minHeight: s(56),
  },
});

