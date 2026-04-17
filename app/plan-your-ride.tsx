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
import { router } from 'expo-router';
import { Theme } from '../constants/Theme';
import { WaveAnimation } from '../components/WaveAnimation';
import { Ionicons } from '@expo/vector-icons';
import { generateTimeSlots, formatTimeToString, parseTimeToDate } from '../utils/dateTime';
import { s, ms, hit } from '../utils/scale';
import { useHapticPress } from '../hooks/useHapticPress';
import { triggerLightPress } from '../utils/haptics';

const { height: SCREEN_HEIGHT } = Dimensions.get('window');

type JetSkiType = 'wakelink' | 'wakelink-lux' | 'wakelink-grande';

export default function PlanYourRideScreen() {
  const [selectedDuration, setSelectedDuration] = useState<number | null>(null);
  const [selectedTime, setSelectedTime] = useState<string | null>(null);
  const [selectedType, setSelectedType] = useState<JetSkiType | null>(null);
  const [timeError, setTimeError] = useState<string | null>(null);
  const fadeAnim = useRef(new Animated.Value(0)).current;

  const durations = [1, 2, 3, 4];
  const timeSlots = generateTimeSlots();

  useEffect(() => {
    Animated.timing(fadeAnim, {
      toValue: 1,
      duration: 400,
      useNativeDriver: true,
    }).start();
  }, []);

  const handleSelectDuration = (hours: number) => {
    triggerLightPress();
    setSelectedDuration(hours);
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

  const handleSelectWakelink = useHapticPress(() => {
    setSelectedType('wakelink');
  });

  const handleSelectWakelinkLux = useHapticPress(() => {
    setSelectedType('wakelink-lux');
  });

  const handleSelectWakelinkGrande = useHapticPress(() => {
    setSelectedType('wakelink-grande');
  });

  const calculateEndTime = (startTime: string, hours: number): string => {
    const startDate = parseTimeToDate(startTime);
    const endDate = new Date(startDate);
    endDate.setHours(endDate.getHours() + hours);
    return formatTimeToString(endDate);
  };

  const handleContinue = useHapticPress(() => {
    if (!selectedDuration || !selectedTime || !selectedType) return;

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

    // Normalize selectedType to lowercase: 'standard' | 'lux' | 'grande'
    const normalizedType = selectedType === 'wakelink' ? 'standard' : 
                           selectedType === 'wakelink-lux' ? 'lux' : 
                           selectedType === 'wakelink-grande' ? 'grande' : 
                           'standard';
    
    console.log('[PLAN_YOUR_RIDE]', {
      selectedType: normalizedType,
      durationMinutes,
      startTime: startTimeDate.toISOString(),
      hours: selectedDuration,
    });

    // Navigate to location confirmation with all selections
    router.push({
      pathname: '/location-confirm',
      params: {
        hours: selectedDuration.toString(),
        durationMinutes: durationMinutes.toString(),
        startTime: startTimeDate.toISOString(),
        selectedType: normalizedType,
      },
    });
  });

  const isFormComplete = selectedDuration && selectedTime && selectedType && !timeError;

  const progressSteps = [
    { completed: !!selectedDuration, label: 'Duration' },
    { completed: !!selectedTime, label: 'Time' },
    { completed: !!selectedType, label: 'Type' },
  ];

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
          <Text style={styles.headerTitle}>Plan Your Ride</Text>
          <View style={styles.backButton} />
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          bounces={false}
        >
          <View style={styles.content}>
            {/* Progress Indicator */}
            <View style={styles.progressContainer}>
              {progressSteps.map((step, index) => (
                <React.Fragment key={step.label}>
                  <View style={styles.progressStep}>
                    <View style={[
                      styles.progressCircle,
                      step.completed && styles.progressCircleCompleted,
                    ]}>
                      {step.completed && (
                        <Ionicons name="checkmark" size={s(14)} color="#FFFFFF" />
                      )}
                    </View>
                    <Text style={[
                      styles.progressLabel,
                      step.completed && styles.progressLabelCompleted,
                    ]}>
                      {step.label}
                    </Text>
                  </View>
                  {index < progressSteps.length - 1 && (
                    <View style={[
                      styles.progressLine,
                      step.completed && styles.progressLineCompleted,
                    ]} />
                  )}
                </React.Fragment>
              ))}
            </View>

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
                  <Text style={styles.sectionSubtext}>When do you want to start?</Text>
                </View>
              </View>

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
            </View>

            {/* Jet Ski Type Section */}
            <View style={styles.section}>
              <View style={styles.sectionHeader}>
                <View style={styles.sectionIconContainer}>
                  <Ionicons name="boat-outline" size={s(22)} color={Theme.colors.neonBlue} />
                </View>
                <View style={styles.sectionTitleContainer}>
                  <Text style={styles.sectionTitle}>Jet Ski Type</Text>
                  <Text style={styles.sectionSubtext}>Choose your preferred model</Text>
                </View>
              </View>

              <View style={styles.selectionSection}>
                <TouchableOpacity
                  style={[
                    styles.optionCard,
                    selectedType === 'wakelink' && styles.optionCardSelected,
                  ]}
                  onPress={handleSelectWakelink}
                  activeOpacity={0.8}
                >
                  <View style={styles.optionContent}>
                    <View style={styles.optionHeader}>
                      <Text style={[
                        styles.optionTitle,
                        selectedType === 'wakelink' && styles.optionTitleSelected,
                      ]}>
                        Wakelink
                      </Text>
                    </View>
                    <Text style={[
                      styles.optionDescription,
                      selectedType === 'wakelink' && styles.optionDescriptionSelected,
                    ]}>
                      Standard jet ski
                    </Text>
                  </View>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.optionCard,
                    selectedType === 'wakelink-lux' && styles.optionCardSelectedLux,
                  ]}
                  onPress={handleSelectWakelinkLux}
                  activeOpacity={0.8}
                >
                  <View style={styles.optionContent}>
                    <View style={styles.optionHeader}>
                      <Text style={[
                        styles.optionTitle,
                        selectedType === 'wakelink-lux' && styles.optionTitleSelected,
                      ]}>
                        Wakelink Lux
                      </Text>
                    </View>
                    <Text style={[
                      styles.optionDescription,
                      selectedType === 'wakelink-lux' && styles.optionDescriptionSelected,
                    ]}>
                      Premium jet ski
                    </Text>
                  </View>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.optionCard,
                    selectedType === 'wakelink-grande' && styles.optionCardSelectedGrande,
                  ]}
                  onPress={handleSelectWakelinkGrande}
                  activeOpacity={0.8}
                >
                  <View style={styles.optionContent}>
                    <View style={styles.optionHeader}>
                      <Text style={[
                        styles.optionTitle,
                        selectedType === 'wakelink-grande' && styles.optionTitleSelected,
                      ]}>
                        Wakelink Grande
                      </Text>
                    </View>
                    <Text style={[
                      styles.optionDescription,
                      selectedType === 'wakelink-grande' && styles.optionDescriptionSelected,
                    ]}>
                      Large capacity jet ski
                    </Text>
                  </View>
                </TouchableOpacity>
              </View>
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
              <Text style={styles.continueButtonText}>Continue</Text>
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
  progressContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: s(40),
    paddingVertical: s(20),
  },
  progressStep: {
    alignItems: 'center',
    minWidth: s(70),
  },
  progressCircle: {
    width: s(32),
    height: s(32),
    borderRadius: s(16),
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    borderWidth: s(2),
    borderColor: 'rgba(255, 255, 255, 0.3)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: s(8),
  },
  progressCircleCompleted: {
    backgroundColor: Theme.colors.neonBlue,
    borderColor: Theme.colors.neonBlue,
  },
  progressLabel: {
    fontSize: ms(12),
    fontWeight: '500',
    color: 'rgba(255, 255, 255, 0.6)',
    letterSpacing: 0.2,
  },
  progressLabelCompleted: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
  progressLine: {
    width: s(40),
    height: s(2),
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    marginHorizontal: s(8),
    marginBottom: s(20),
  },
  progressLineCompleted: {
    backgroundColor: Theme.colors.neonBlue,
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
  durationCheck: {
    position: 'absolute',
    top: s(12),
    right: s(12),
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
  timeCheck: {
    position: 'absolute',
    top: s(6),
    right: s(6),
    width: s(20),
    height: s(20),
    borderRadius: s(10),
    backgroundColor: Theme.colors.neonBlue,
    alignItems: 'center',
    justifyContent: 'center',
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
  selectionSection: {
    gap: s(14),
  },
  optionCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(20),
    borderWidth: s(2),
    borderColor: Theme.colors.glassBorder,
    paddingVertical: s(22),
    paddingHorizontal: s(24),
    ...Theme.shadows.glass,
  },
  optionCardSelected: {
    borderColor: Theme.colors.neonBlue,
    backgroundColor: 'rgba(0, 180, 219, 0.2)',
    borderWidth: s(2.5),
  },
  optionCardSelectedLux: {
    borderColor: '#FFD700',
    backgroundColor: 'rgba(255, 215, 0, 0.15)',
    borderWidth: s(2.5),
  },
  optionCardSelectedGrande: {
    borderColor: '#00FF7F',
    backgroundColor: 'rgba(0, 255, 127, 0.15)',
    borderWidth: s(2.5),
  },
  optionContent: {
    width: '100%',
  },
  optionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: s(6),
  },
  optionTitle: {
    fontSize: ms(19),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    lineHeight: ms(19) * 1.3,
  },
  optionTitleSelected: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  optionCheck: {
    marginLeft: s(12),
  },
  optionDescription: {
    fontSize: ms(14),
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    opacity: 0.85,
    lineHeight: ms(14) * 1.4,
  },
  optionDescriptionSelected: {
    color: 'rgba(255, 255, 255, 0.9)',
    opacity: 1,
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
});
