import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  TouchableOpacity,
  Dimensions,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { Theme } from '../constants/Theme';
import { WaveAnimation } from '../components/WaveAnimation';
import { Ionicons } from '@expo/vector-icons';
import { s, ms, hit } from '../utils/scale';
import { useHapticPress } from '../hooks/useHapticPress';
import { triggerLightPress } from '../utils/haptics';

const { height: SCREEN_HEIGHT } = Dimensions.get('window');

type JetSkiType = 'wakelink' | 'wakelink-lux' | 'wakelink-grande';

export default function JetSkiSelectionScreen() {
  const params = useLocalSearchParams();
  const hours = parseInt(params.hours as string, 10) || 1;
  const durationMinutes = parseInt(params.durationMinutes as string, 10) || hours * 60;
  const startTime = params.startTime as string;
  const [selectedType, setSelectedType] = useState<JetSkiType | null>(null);

  const handleContinue = useHapticPress(() => {
    if (!selectedType) return;

    // Normalize selectedType to lowercase: 'standard' | 'lux' | 'grande'
    const normalizedType = selectedType === 'wakelink' ? 'standard' : 
                           selectedType === 'wakelink-lux' ? 'lux' : 
                           selectedType === 'wakelink-grande' ? 'grande' : 
                           'standard';
    
    console.log('[TIME_ONLY_FLOW]', {
      selectedType: normalizedType,
      durationMinutes,
      startTime,
    });

    // Navigate to location confirmation with jet ski type (same flow for all options)
    router.push({
      pathname: '/location-confirm',
      params: {
        hours: hours.toString(),
        durationMinutes: durationMinutes.toString(),
        startTime: startTime,
        selectedType: normalizedType, // Pass normalized type
      },
    });
  });

  const handleSelectWakelink = useHapticPress(() => {
    setSelectedType('wakelink');
  });

  const handleSelectWakelinkLux = useHapticPress(() => {
    setSelectedType('wakelink-lux');
  });

  const handleSelectWakelinkGrande = useHapticPress(() => {
    setSelectedType('wakelink-grande');
  });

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
          <Text style={styles.headerTitle}>Jet Ski Type</Text>
          <View style={styles.backButton} />
        </View>

        <View style={styles.content}>
            <View style={styles.titleSection}>
              <Text style={styles.question}>What type of jet ski do you want?</Text>
            </View>

            {/* Jet Ski Selection */}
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
                    {selectedType === 'wakelink' && (
                      <View style={styles.checkIcon}>
                        <Ionicons name="checkmark-circle" size={s(28)} color="#00B4DB" />
                      </View>
                    )}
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
                    {selectedType === 'wakelink-lux' && (
                      <View style={styles.checkIcon}>
                        <Ionicons name="checkmark-circle" size={s(28)} color="#FFD700" />
                      </View>
                    )}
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
                    {selectedType === 'wakelink-grande' && (
                      <View style={styles.checkIcon}>
                        <Ionicons name="checkmark-circle" size={s(28)} color="#00FF7F" />
                      </View>
                    )}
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

            <TouchableOpacity
              style={[
                styles.continueButton,
                !selectedType && styles.continueButtonDisabled,
              ]}
              onPress={handleContinue}
              disabled={!selectedType}
              activeOpacity={0.8}
            >
              <Text style={styles.continueButtonText}>Continue</Text>
            </TouchableOpacity>
          </View>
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
  content: {
    flex: 1,
    paddingHorizontal: s(32),
    paddingTop: s(16),
    paddingBottom: s(40),
    justifyContent: 'space-between',
  },
  titleSection: {
    marginBottom: s(24),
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
  selectionSection: {
    marginBottom: s(24),
    gap: s(20),
  },
  optionCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(24),
    borderWidth: s(1.5),
    borderColor: Theme.colors.glassBorder,
    paddingVertical: s(24),
    paddingHorizontal: s(32),
    ...Theme.shadows.glass,
  },
  optionCardSelected: {
    borderColor: Theme.colors.neonBlue,
    backgroundColor: 'rgba(0, 50, 70, 0.5)',
    borderWidth: s(2),
  },
  optionCardSelectedLux: {
    borderColor: '#FFD700',
    backgroundColor: 'rgba(255, 215, 0, 0.15)',
    borderWidth: s(2),
  },
  optionCardSelectedGrande: {
    borderColor: '#00FF7F',
    backgroundColor: 'rgba(0, 255, 127, 0.15)',
    borderWidth: s(2),
  },
  optionContent: {
    width: '100%',
  },
  optionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: s(8),
  },
  optionTitle: {
    fontSize: ms(24),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    lineHeight: ms(24) * 1.3,
  },
  optionTitleSelected: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
  checkIcon: {
    marginLeft: s(12),
  },
  optionDescription: {
    fontSize: ms(16),
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    lineHeight: ms(16) * 1.4,
  },
  optionDescriptionSelected: {
    color: 'rgba(255, 255, 255, 0.9)',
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

