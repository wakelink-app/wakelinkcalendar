import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { Theme } from '../constants/Theme';
import { alert } from '../utils/alert';
import { WaveAnimation } from '../components/WaveAnimation';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { updateUserProfile } from '../services/profileService';
import { supabase } from '../utils/supabase';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

// Constants
const SESSION_RETRY_DELAY_MS = 500;
const PROFILE_SAVE_DELAY_MS = 300;
const MAX_SESSION_RETRIES = 10;

export default function SetupProfileScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();
  
  const [fullName, setFullName] = useState(params.username as string || '');
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);

  // Get userId from params or from auth session
  useEffect(() => {
    const getUserId = async () => {
      // First try params
      const paramUserId = params.userId as string;
      if (paramUserId) {
        setUserId(paramUserId);
        return;
      }
      
      // Try to get from auth session
      try {
        // Try session first (faster and doesn't throw if no session)
        const { data: { session }, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) {
          // Session error is expected if user isn't logged in yet - not a real error
          return;
        }
        
        if (session?.user?.id) {
          setUserId(session.user.id);
          return;
        }
        
        // Only try getUser if we have a session (getUser requires a session)
        if (session) {
          const { data: { user }, error: userError } = await supabase.auth.getUser();
          if (userError) {
            // Only log if it's not a session missing error (which is expected)
            if (__DEV__ && userError.message && !userError.message.includes('session missing')) {
              console.error('Error getting user in useEffect:', userError);
            }
            return;
          }
          if (user?.id) {
            setUserId(user.id);
          }
        }
      } catch (error: any) {
        // Only log unexpected errors
        if (__DEV__ && error?.message && !error.message.includes('session missing')) {
          console.error('Error in getUserId useEffect:', error);
        }
      }
    };
    getUserId();
  }, [params.userId]);


  const handlePickPhoto = async () => {
    try {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') {
        alert('Permission needed', 'Please grant camera roll permissions to add a photo.');
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.6, // Lower quality for faster initial processing
      });

      if (!result.canceled && result.assets[0]) {
        setPhotoUri(result.assets[0].uri);
      }
      } catch (error) {
        if (__DEV__) {
          console.error('Error picking image:', error);
        }
        alert('Error', 'Failed to pick image. Please try again.');
      }
  };

  const handleComplete = async () => {
    if (!fullName.trim()) {
      alert('Error', 'Please enter your display name');
      return;
    }

    try {
      setLoading(true);

      // Get userId from multiple sources
      let currentUserId = userId || (params.userId as string) || null;
      
      // Clean up userId (remove empty strings)
      if (currentUserId === '') {
        currentUserId = null;
      }
      
      const { supabase } = await import('../utils/supabase');
      
      // Try to get from auth session - we need a session for RLS to work
      let session = null;
      let sessionRetries = MAX_SESSION_RETRIES; // Try up to 10 times (5 seconds total)
      
      while (sessionRetries > 0 && !session) {
        const { data: { session: currentSession }, error: sessionError } = await supabase.auth.getSession();
        if (currentSession) {
          session = currentSession;
          if (!currentUserId && currentSession.user?.id) {
            currentUserId = currentSession.user.id;
            setUserId(currentSession.user.id);
          }
          break;
        }
        
        // Wait a bit before retrying (session might be created asynchronously)
        if (sessionRetries > 1) {
          await new Promise(resolve => setTimeout(resolve, SESSION_RETRY_DELAY_MS));
        }
        sessionRetries--;
      }
      
      // If still no session, the profile should have been created by trigger
      // We can try to update it, but UPDATE also requires RLS (auth.uid() = id)
      // So we still need a session. Let the error handler below deal with it.

      // If still no userId, try to get it from params or throw error
      if (!currentUserId) {
        if (__DEV__) {
          console.error('User ID not available from any source:', { 
            userId, 
            paramsUserId: params.userId,
            hasSession: !!session
          });
        }
        alert(
          'Authentication Required', 
          'Please verify your email and try again. If you just created your account, check your email for a verification link.'
        );
        setLoading(false);
        return;
      }

      // If no session, we can't create/update profile due to RLS
      // But the trigger should have created the profile, so we can try to update it
      // However, UPDATE also requires auth.uid() = id, so we still need a session
      if (!session) {
        if (__DEV__) {
          console.error('No session available - cannot save profile due to RLS policy');
        }
        alert(
          'Email Confirmation Required',
          'Please check your email and confirm your account to continue. Once confirmed, you can complete your profile setup.'
        );
        setLoading(false);
        // Navigate back or to a page where they can check email
        router.back();
        return;
      }

      // Upload photo to Supabase Storage if provided
      let photoUrl = photoUri;
      if (photoUri && (photoUri.startsWith('file://') || photoUri.startsWith('ph://') || photoUri.startsWith('content://'))) {
        try {
          const { uploadImageToStorage } = await import('../utils/imageUpload');
          photoUrl = await uploadImageToStorage(photoUri, 'images', 'profiles', {
            compress: 0.7, // Compress to 70% for smaller file size
            maxWidth: 500, // Resize to max 500px width
            maxHeight: 500, // Resize to max 500px height
          });
        } catch (error: any) {
          if (__DEV__) {
            console.error('Error uploading photo:', error);
          }
          // Show error if bucket is missing, otherwise continue without photo
          if (error?.message?.includes('Storage bucket')) {
            alert('Error', error.message);
            setLoading(false);
            return;
          }
          // Continue without photo if upload fails for other reasons
          photoUrl = null;
        }
      }

      // Update profile in Supabase
      const updatedProfile = await updateUserProfile(
        {
          full_name: fullName.trim(),
          photo_url: photoUrl || null,
        },
        currentUserId
      );
      
      // Verify profile was saved successfully
      if (!updatedProfile) {
        throw new Error('Failed to save profile - no data returned');
      }
      
      // Verify the saved profile has the correct data
      if (__DEV__ && updatedProfile.full_name !== fullName.trim()) {
        console.warn('Profile full_name mismatch after save:', { expected: fullName.trim(), got: updatedProfile.full_name });
      }
      
      // Small delay to ensure database write is complete
      await new Promise(resolve => setTimeout(resolve, PROFILE_SAVE_DELAY_MS));

      // Navigate to profile tab
      router.replace('/(tabs)/profile');
    } catch (error: any) {
      if (__DEV__) {
        console.error('Error saving profile:', error);
      }
      alert('Error', error.message || 'Failed to save profile. Please try again.');
    } finally {
      setLoading(false);
    }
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
            <Text style={styles.headerTitle}>Setup Profile</Text>
          </View>

          <ScrollView
            style={styles.scrollView}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.formContainer}>
              <Text style={styles.subtitle}>
                Complete your profile to get started
              </Text>

              {/* Photo Section */}
              <View style={styles.photoSection}>
                <TouchableOpacity
                  style={styles.photoContainer}
                  onPress={handlePickPhoto}
                  activeOpacity={0.8}
                >
                  {photoUri ? (
                    <Image
                      source={{ uri: photoUri }}
                      style={styles.photo}
                      contentFit="cover"
                    />
                  ) : (
                    <View style={styles.photoPlaceholder}>
                      <Ionicons name="camera" size={48} color="rgba(255, 255, 255, 0.7)" />
                    </View>
                  )}
                  <View style={styles.photoEditBadge}>
                    <Ionicons name="pencil" size={16} color="#FFFFFF" />
                  </View>
                </TouchableOpacity>
                <Text style={styles.photoHint}>Tap to add a photo</Text>
              </View>

              {/* Name Input */}
              <View style={styles.inputContainer}>
                <Text style={styles.inputLabel}>Display name</Text>
                <TextInput
                  style={styles.input}
                  value={fullName}
                  onChangeText={setFullName}
                  placeholder="Enter your display name"
                  placeholderTextColor="rgba(255, 255, 255, 0.5)"
                  autoCapitalize="words"
                />
              </View>

              {/* Complete Button */}
              <TouchableOpacity
                style={styles.completeButton}
                onPress={handleComplete}
                activeOpacity={0.8}
                disabled={loading}
              >
                {loading ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.completeButtonText}>Complete Setup</Text>
                )}
              </TouchableOpacity>
            </View>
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
    paddingBottom: Theme.spacing.sm,
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 32,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.3,
    textAlign: 'center',
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.xl * 2,
    paddingBottom: 120,
  },
  formContainer: {
    width: '100%',
    alignItems: 'center',
  },
  subtitle: {
    fontSize: 16,
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    textAlign: 'center',
    marginBottom: Theme.spacing.xl * 2,
    opacity: 0.9,
  },
  photoSection: {
    alignItems: 'center',
    marginBottom: Theme.spacing.xl * 2,
  },
  photoContainer: {
    width: 140,
    height: 140,
    borderRadius: 70,
    marginBottom: Theme.spacing.md,
    position: 'relative',
  },
  photo: {
    width: 140,
    height: 140,
    borderRadius: 70,
    borderWidth: 3,
    borderColor: Theme.colors.neonBlue,
  },
  photoPlaceholder: {
    width: 140,
    height: 140,
    borderRadius: 70,
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: 3,
    borderColor: Theme.colors.neonBlue,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoEditBadge: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: Theme.colors.primaryBlue,
    borderWidth: 3,
    borderColor: Theme.colors.glassWhite,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoHint: {
    fontSize: 14,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    opacity: 0.8,
  },
  inputContainer: {
    width: '100%',
    marginBottom: Theme.spacing.lg,
  },
  inputLabel: {
    fontSize: 13,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    marginBottom: Theme.spacing.xs + 2,
    opacity: 0.9,
  },
  input: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.md,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    paddingVertical: Theme.spacing.md - 2,
    paddingHorizontal: Theme.spacing.md,
    fontSize: 16,
    color: Theme.colors.textPrimary,
  },
  completeButton: {
    width: '100%',
    backgroundColor: Theme.colors.primaryBlue,
    borderRadius: Theme.borderRadius.md,
    paddingVertical: Theme.spacing.md + 2,
    paddingHorizontal: Theme.spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: Theme.spacing.xl,
    minHeight: 56,
  },
  completeButtonText: {
    fontSize: 17,
    fontWeight: '700',
    color: Theme.colors.white,
    letterSpacing: 0.3,
  },
});

