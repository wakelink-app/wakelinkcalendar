import React, { useState, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  TextInput,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { Theme } from '../constants/Theme';
import { WaveAnimation } from '../components/WaveAnimation';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { updateUserProfile } from '../services/profileService';
import { supabase } from '../utils/supabase';


export default function PersonalizeScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();

  const [loading, setLoading] = useState(false);
  const [selectedEmoji, setSelectedEmoji] = useState<string>('');
  const emojiInputRef = useRef<TextInput>(null);
  const [aboutYou, setAboutYou] = useState<string>('');
  const [userId, setUserId] = useState<string | null>(null);
  
  const placeholders = [
    'What are you about?',
    'Say something real.',
    'What should people know about you?',
    'How would your friends describe you?',
  ];
  const [currentPlaceholder, setCurrentPlaceholder] = useState(placeholders[0]);

  // Get userId from params or from auth session
  React.useEffect(() => {
    const getUserId = async () => {
      const paramUserId = params.userId as string;
      if (paramUserId) {
        setUserId(paramUserId);
      } else {
        // Try to get from auth session
        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
          setUserId(user.id);
        }
      }
    };
    getUserId();
  }, [params.userId]);

  const handleEmojiChange = (text: string) => {
    // Only allow one emoji
    const emojis = text.match(/[\u{1F300}-\u{1F9FF}]|[\u{2600}-\u{26FF}]|[\u{2700}-\u{27BF}]/gu);
    if (emojis && emojis.length > 0) {
      setSelectedEmoji(emojis[0]);
      emojiInputRef.current?.blur();
    } else if (text.length === 0) {
      setSelectedEmoji('');
    }
  };

  const openEmojiPicker = () => {
    emojiInputRef.current?.focus();
  };

  // Rotate placeholder on focus
  const handleAboutFocus = () => {
    const randomIndex = Math.floor(Math.random() * placeholders.length);
    setCurrentPlaceholder(placeholders[randomIndex]);
  };

  const handleContinue = async () => {
    try {
      setLoading(true);

      // Save preferences to user profile
      // You can extend the user_profiles table to include these fields if needed
      // Navigate to profile page
      
      // Small delay to show completion
      await new Promise((resolve) => setTimeout(resolve, 500));

      router.replace('/(tabs)/profile');
    } catch (error: any) {
      console.error('Error saving preferences:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleSkip = () => {
    router.replace('/(tabs)/profile');
  };

  return (
    <LinearGradient
      colors={Theme.gradients.miamiOcean as [string, string, string]}
      style={styles.container}
    >
      <SafeAreaView style={styles.safeArea}>
        <WaveAnimation />
        
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.keyboardView}
        >
          <View style={styles.header}>
            <Text style={styles.headerTitle}>Personalize Your Experience</Text>
            <Text style={styles.headerSubtitle}>
              Help us tailor Wakelink just for you
            </Text>
          </View>

          <ScrollView
            style={styles.scrollView}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            {/* About You Section */}
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>About you</Text>
              <Text style={styles.sectionDescription}>
                A line or two that says who you are.
              </Text>

              <TextInput
                style={styles.aboutInput}
                value={aboutYou}
                onChangeText={(text) => {
                  // Limit to 100 characters
                  if (text.length <= 100) {
                    setAboutYou(text);
                  }
                }}
                placeholder={currentPlaceholder}
                placeholderTextColor="rgba(255, 255, 255, 0.5)"
                multiline
                numberOfLines={2}
                maxLength={100}
                onFocus={handleAboutFocus}
                textAlignVertical="top"
              />
              <Text style={styles.characterCount}>
                {aboutYou.length}/100
              </Text>
            </View>

            {/* Emoji Picker Section */}
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Your Vibe</Text>
              <Text style={styles.sectionDescription}>
                Choose an emoji that represents your energy
              </Text>
              
              <TouchableOpacity
                style={styles.emojiPickerButton}
                onPress={openEmojiPicker}
                activeOpacity={0.8}
              >
                {selectedEmoji ? (
                  <Text style={styles.selectedEmoji}>{selectedEmoji}</Text>
                ) : (
                  <View style={styles.emojiPlaceholder}>
                    <Ionicons name="happy-outline" size={40} color="rgba(255, 255, 255, 0.5)" />
                    <Text style={styles.emojiPlaceholderText}>Tap to add emoji</Text>
                  </View>
                )}
              </TouchableOpacity>

              <TextInput
                ref={emojiInputRef}
                style={styles.hiddenEmojiInput}
                value={selectedEmoji}
                onChangeText={handleEmojiChange}
                placeholder=""
                maxLength={2}
                keyboardType="default"
                returnKeyType="done"
              />
            </View>

            {/* Continue Button */}
            <TouchableOpacity
              style={styles.continueButton}
              onPress={handleContinue}
              activeOpacity={0.8}
              disabled={loading}
            >
              {loading ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.continueButtonText}>
                  Continue to Wakelink
                </Text>
              )}
            </TouchableOpacity>

            {/* Skip Button */}
            <TouchableOpacity
              style={styles.skipButton}
              onPress={handleSkip}
              activeOpacity={0.7}
              disabled={loading}
            >
              <Text style={styles.skipButtonText}>Skip for now</Text>
            </TouchableOpacity>
          </ScrollView>
        </KeyboardAvoidingView>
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
  keyboardView: {
    flex: 1,
  },
  header: {
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
    paddingBottom: Theme.spacing.md,
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 28,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.3,
    textAlign: 'center',
    marginBottom: Theme.spacing.xs,
  },
  headerSubtitle: {
    fontSize: 16,
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    textAlign: 'center',
    opacity: 0.9,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.xl,
    paddingBottom: 120,
  },
  section: {
    marginBottom: Theme.spacing.xl * 2,
  },
  emojiPickerButton: {
    width: '100%',
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.md,
    borderWidth: 2,
    borderColor: Theme.colors.glassBorder,
    paddingVertical: Theme.spacing.xl * 1.5,
    paddingHorizontal: Theme.spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 140,
    marginTop: Theme.spacing.md,
  },
  selectedEmoji: {
    fontSize: 72,
  },
  emojiPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  emojiPlaceholderText: {
    fontSize: 14,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    marginTop: Theme.spacing.sm,
    opacity: 0.7,
  },
  hiddenEmojiInput: {
    position: 'absolute',
    width: 0,
    height: 0,
    opacity: 0,
  },
  sectionTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    marginBottom: Theme.spacing.xs,
  },
  sectionDescription: {
    fontSize: 14,
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    marginBottom: Theme.spacing.lg,
    opacity: 0.8,
  },
  aboutInput: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.md,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    paddingVertical: Theme.spacing.md,
    paddingHorizontal: Theme.spacing.md,
    fontSize: 16,
    color: Theme.colors.textPrimary,
    minHeight: 80,
    maxHeight: 100,
    marginTop: Theme.spacing.sm,
  },
  characterCount: {
    fontSize: 11,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    textAlign: 'right',
    marginTop: Theme.spacing.xs,
    opacity: 0.6,
  },
  continueButton: {
    width: '100%',
    backgroundColor: Theme.colors.primaryBlue,
    borderRadius: Theme.borderRadius.md,
    paddingVertical: Theme.spacing.md + 2,
    paddingHorizontal: Theme.spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: Theme.spacing.xl * 2,
    minHeight: 56,
  },
  continueButtonText: {
    fontSize: 17,
    fontWeight: '700',
    color: Theme.colors.white,
    letterSpacing: 0.3,
  },
  skipButton: {
    marginTop: Theme.spacing.md,
    paddingVertical: Theme.spacing.sm,
    alignItems: 'center',
  },
  skipButtonText: {
    fontSize: 14,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    opacity: 0.9,
  },
});

