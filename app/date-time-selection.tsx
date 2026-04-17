import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  TouchableOpacity,
  ScrollView,
  Dimensions,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { Theme } from '../constants/Theme';
import { WaveAnimation } from '../components/WaveAnimation';
import { Ionicons } from '@expo/vector-icons';
import { generateTimeSlots, formatTimeToString, parseTimeToDate } from '../utils/dateTime';
import { s, ms, hit } from '../utils/scale';
import { useHapticPress } from '../hooks/useHapticPress';
import { triggerLightPress } from '../utils/haptics';

const { height: SCREEN_HEIGHT } = Dimensions.get('window');

export default function DateTimeSelectionScreen() {
  const params = useLocalSearchParams();
  const hours = parseInt(params.hours as string, 10) || 1;
  const durationMinutes = hours * 60;
  const [selectedTime, setSelectedTime] = useState<string | null>(null);
  const [timeError, setTimeError] = useState<string | null>(null);
  const timeSlots = generateTimeSlots();

  const handleSelectTime = (time: string) => {
    triggerLightPress();
    setSelectedTime(time);
    setTimeError(null);
    
    // Validate that selected time is not in the past
    const startTimeDate = parseTimeToDate(time);
    const now = new Date();
    
    if (startTimeDate < now) {
      setTimeError('Please select a future time');
      setSelectedTime(null);
      return;
    }
  };

  const handleContinue = useHapticPress(() => {
    if (!selectedTime) return;

    // Compute desiredStartAt = TODAY + selected time (local timezone)
    const startTimeDate = parseTimeToDate(selectedTime);
    const now = new Date();
    
    // Block if time is in the past
    if (startTimeDate < now) {
      setTimeError('Please select a future time');
      return;
    }
    
    console.log('[TIME_ONLY_FLOW]', {
      startTime: selectedTime,
      durationMinutes,
      desiredStartAt: startTimeDate.toISOString(),
      desiredEndAt: new Date(startTimeDate.getTime() + durationMinutes * 60000).toISOString(),
    });

    // Navigate to jet ski selection with time-only info
    router.push({
      pathname: '/jet-ski-selection',
      params: {
        hours: hours.toString(),
        durationMinutes: durationMinutes.toString(),
        startTime: startTimeDate.toISOString(),
      },
    });
  });

  const calculateEndTime = (startTime: string): string => {
    const startDate = parseTimeToDate(startTime);
    const endDate = new Date(startDate);
    endDate.setHours(endDate.getHours() + hours);
    return formatTimeToString(endDate);
  };


  return (
    <LinearGradient
      colors={Theme.gradients.miamiOcean as [string, string, string]}
      style={styles.container}
    >
      <SafeAreaView style={styles.safeArea}>
        <WaveAnimation />

        <View style={styles.header}>
          <TouchableOpacity
            onPress={() => router.back()}
            style={styles.backButton}
            activeOpacity={0.6}
          >
            <Ionicons name="arrow-back" size={s(24)} color="#FFFFFF" />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Start Time</Text>
          <View style={styles.backButton} />
        </View>

        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.content}>
            <View style={styles.titleSection}>
              <Text style={styles.question}>When do you want to ride?</Text>
            </View>

            {/* Time Selection */}
            <View style={styles.timeSection}>
              <Text style={styles.sectionLabel}>Start Time</Text>
              <View style={styles.timeContainer}>
                {timeSlots.map((time) => (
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
            </View>

            {/* Time Range Display */}
            {selectedTime && (
              <View style={styles.timeRangeCard}>
                <Ionicons name="time-outline" size={s(20)} color="#00B4DB" />
                <Text style={styles.timeRangeText}>
                  {selectedTime} - {calculateEndTime(selectedTime)}
                </Text>
              </View>
            )}

            {/* Error Message */}
            {timeError && (
              <View style={styles.errorCard}>
                <Ionicons name="alert-circle-outline" size={s(20)} color="#FF6B6B" />
                <Text style={styles.errorText}>{timeError}</Text>
              </View>
            )}

            <TouchableOpacity
              style={[
                styles.continueButton,
                !selectedTime && styles.continueButtonDisabled,
              ]}
              onPress={handleContinue}
              disabled={!selectedTime}
              activeOpacity={0.8}
            >
              <Text style={styles.continueButtonText}>Continue</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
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
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: s(32),
    paddingTop: s(24),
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
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: s(80),
  },
  content: {
    flex: 1,
    paddingHorizontal: s(32),
    paddingTop: s(40),
  },
  titleSection: {
    marginBottom: s(40),
    alignItems: 'center',
  },
  question: {
    fontSize: ms(32),
    fontWeight: '900',
    color: Theme.colors.textPrimary,
    textAlign: 'center',
    letterSpacing: -0.5,
    lineHeight: ms(32) * 1.25,
  },
  sectionLabel: {
    fontSize: ms(16),
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    marginBottom: s(16),
    opacity: 0.9,
    lineHeight: ms(16) * 1.5,
  },
  timeSection: {
    marginBottom: s(40),
  },
  timeContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: s(16),
  },
  timeButton: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(24),
    borderWidth: s(1.5),
    borderColor: Theme.colors.glassBorder,
    paddingVertical: s(18),
    paddingHorizontal: s(32),
    minWidth: s(100),
    alignItems: 'center',
    ...Theme.shadows.glass,
  },
  timeButtonSelected: {
    borderColor: Theme.colors.neonBlue,
    backgroundColor: 'rgba(0, 50, 70, 0.5)',
    borderWidth: s(2),
  },
  timeText: {
    fontSize: ms(16),
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    lineHeight: ms(16) * 1.3,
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
    borderRadius: s(24),
    borderWidth: s(1.5),
    borderColor: Theme.colors.neonBlue,
    paddingVertical: s(18),
    paddingHorizontal: s(32),
    marginBottom: s(40),
  },
  timeRangeText: {
    fontSize: ms(16),
    fontWeight: '600',
    color: '#FFFFFF',
    lineHeight: ms(16) * 1.3,
  },
  errorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(12),
    backgroundColor: 'rgba(255, 107, 107, 0.15)',
    borderRadius: s(16),
    borderWidth: s(1.5),
    borderColor: '#FF6B6B',
    paddingVertical: s(14),
    paddingHorizontal: s(20),
    marginBottom: s(20),
  },
  errorText: {
    fontSize: ms(14),
    fontWeight: '600',
    color: '#FF6B6B',
    lineHeight: ms(14) * 1.3,
  },
  continueButton: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(32),
    borderWidth: s(2),
    borderColor: Theme.colors.neonBlue,
    paddingVertical: s(18),
    paddingHorizontal: s(32),
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: hit(56),
    ...Theme.shadows.glass,
  },
  continueButtonDisabled: {
    opacity: 0.4,
    borderColor: Theme.colors.glassBorder,
  },
  continueButtonText: {
    fontSize: ms(18),
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 0.5,
    lineHeight: ms(18) * 1.2,
  },
});

