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
import { router } from 'expo-router';
import { Theme } from '../constants/Theme';
import { WaveAnimation } from '../components/WaveAnimation';
import { Ionicons } from '@expo/vector-icons';
import { s, ms, hit } from '../utils/scale';

const { height: SCREEN_HEIGHT } = Dimensions.get('window');

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

export default function RentalDurationScreen() {
  const [selectedDuration, setSelectedDuration] = useState<number | null>(null);

  const durations = [1, 2, 3, 4];

  const handleContinue = () => {
    if (!selectedDuration) return;

    // NEW FLOW: Just collect duration, navigate to date/time selection
    // Collect intent first, notify owners last
    router.push({
      pathname: '/date-time-selection',
      params: {
        hours: selectedDuration.toString(),
      },
    });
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
          <Text style={styles.headerTitle}>Rental Duration</Text>
          <View style={styles.backButton} />
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          bounces={false}
        >
          <View style={styles.content}>
            <View style={styles.titleSection}>
              <Text style={styles.question}>How long do you want to rent?</Text>
              <Text style={styles.subtext}>Select the number of hours</Text>
            </View>

            <View style={styles.durationContainer}>
              {durations.map((hours) => (
                <TouchableOpacity
                  key={hours}
                  style={[
                    styles.durationCard,
                    selectedDuration === hours && styles.durationCardSelected,
                  ]}
                  onPress={() => setSelectedDuration(hours)}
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
                    {hours === 1 ? 'Hr' : 'Hrs'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <TouchableOpacity
              style={[
                styles.continueButton,
                !selectedDuration && styles.continueButtonDisabled,
              ]}
              onPress={handleContinue}
              disabled={!selectedDuration}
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
  scrollContent: {
    flexGrow: 1,
    paddingBottom: s(40),
  },
  content: {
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
    marginBottom: s(8),
    letterSpacing: -0.5,
    lineHeight: ms(32) * 1.25,
  },
  subtext: {
    fontSize: ms(16),
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    textAlign: 'center',
    opacity: 0.8,
    lineHeight: ms(16) * 1.5,
  },
  durationContainer: {
    flexDirection: 'row',
    gap: s(16),
    marginBottom: s(40),
    justifyContent: 'space-between',
  },
  durationCard: {
    flex: 1,
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(24),
    borderWidth: s(1.5),
    borderColor: Theme.colors.glassBorder,
    paddingVertical: s(60),
    paddingHorizontal: s(16),
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: s(140),
    ...Theme.shadows.glass,
  },
  durationCardSelected: {
    borderColor: Theme.colors.neonBlue,
    backgroundColor: 'rgba(0, 50, 70, 0.5)',
    borderWidth: s(2),
    shadowColor: Theme.colors.neonBlue,
    shadowOffset: { width: 0, height: s(4) },
    shadowOpacity: 0.3,
    shadowRadius: s(12),
    elevation: 8,
  },
  durationNumber: {
    fontSize: ms(48),
    fontWeight: '900',
    color: Theme.colors.textPrimary,
    marginBottom: s(8),
    letterSpacing: -1,
    lineHeight: ms(48) * 1.1,
  },
  durationNumberSelected: {
    color: '#FFFFFF',
  },
  durationLabel: {
    fontSize: ms(13),
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    opacity: 0.85,
    letterSpacing: 0.3,
    lineHeight: ms(13) * 1.4,
  },
  durationLabelSelected: {
    color: '#FFFFFF',
    opacity: 1,
    fontWeight: '700',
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
