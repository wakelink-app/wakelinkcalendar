import React, { useState, useEffect, useRef } from 'react';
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
import Animated, { useSharedValue, useAnimatedStyle, withTiming, Easing } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { Theme } from '../constants/Theme';
import { alert } from '../utils/alert';
import { WaveAnimation } from '../components/WaveAnimation';
import { AnimatedLoadingSpinner } from '../components/AnimatedLoadingSpinner';
import { EditProfileSkeleton } from '../components/SkeletonLoader';
import { useRouter } from 'expo-router';
import { supabase } from '../utils/supabase';
import { getUserProfile, updateUserProfile, checkEmailAvailability, checkUsernameAvailability } from '../services/profileService';
import { 
  getCachedProfile, 
  setCachedProfile, 
  updateCachedProfileName,
  preloadProfile 
} from '../utils/profileCache';
import { useHapticPress } from '../hooks/useHapticPress';
import { formatPhoneNumberAsTyping, isValidPhoneNumber } from '../utils/validation';

export default function EditProfileScreen() {
  const router = useRouter();
  
  // Form fields
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  
  // UI state
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(() => {
    // Only show loading if we don't have cached profile
    return !getCachedProfile();
  });
  const [saving, setSaving] = useState(false);
  const [usernameError, setUsernameError] = useState<string | null>(null);
  const [isCheckingUsername, setIsCheckingUsername] = useState(false);
  const usernameCheckTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const originalUsernameRef = useRef<string>('');

  // Fade-in animations for individual input boxes
  const nameInputOpacity = useSharedValue(0);
  const usernameInputOpacity = useSharedValue(0);
  const phoneInputOpacity = useSharedValue(0);
  const emailInputOpacity = useSharedValue(0);
  const passwordInputOpacity = useSharedValue(0);
  const saveButtonOpacity = useSharedValue(0);
  
  // Fade in input boxes when loaded with staggered timing
  useEffect(() => {
    if (!loading) {
      const delay = 50; // Stagger delay between each input
      
      nameInputOpacity.value = withTiming(1, {
        duration: 400,
        easing: Easing.out(Easing.ease),
      });
      
      setTimeout(() => {
        usernameInputOpacity.value = withTiming(1, {
          duration: 400,
          easing: Easing.out(Easing.ease),
        });
      }, delay);
      
      setTimeout(() => {
        phoneInputOpacity.value = withTiming(1, {
          duration: 400,
          easing: Easing.out(Easing.ease),
        });
      }, delay * 2);
      
      setTimeout(() => {
        emailInputOpacity.value = withTiming(1, {
          duration: 400,
          easing: Easing.out(Easing.ease),
        });
      }, delay * 3);
      
      setTimeout(() => {
        passwordInputOpacity.value = withTiming(1, {
          duration: 400,
          easing: Easing.out(Easing.ease),
        });
      }, delay * 4);
      
      setTimeout(() => {
        saveButtonOpacity.value = withTiming(1, {
          duration: 400,
          easing: Easing.out(Easing.ease),
        });
      }, delay * 5);
    } else {
      nameInputOpacity.value = 0;
      usernameInputOpacity.value = 0;
      phoneInputOpacity.value = 0;
      emailInputOpacity.value = 0;
      passwordInputOpacity.value = 0;
      saveButtonOpacity.value = 0;
    }
  }, [loading]);

  const nameInputStyle = useAnimatedStyle(() => ({
    opacity: nameInputOpacity.value,
  }));

  const usernameInputStyle = useAnimatedStyle(() => ({
    opacity: usernameInputOpacity.value,
  }));

  const phoneInputStyle = useAnimatedStyle(() => ({
    opacity: phoneInputOpacity.value,
  }));

  const emailInputStyle = useAnimatedStyle(() => ({
    opacity: emailInputOpacity.value,
  }));

  const passwordInputStyle = useAnimatedStyle(() => ({
    opacity: passwordInputOpacity.value,
  }));

  const saveButtonStyle = useAnimatedStyle(() => ({
    opacity: saveButtonOpacity.value,
  }));

  // Check username availability in real-time with debounce
  useEffect(() => {
    // Clear previous timeout
    if (usernameCheckTimeoutRef.current) {
      clearTimeout(usernameCheckTimeoutRef.current);
    }

    // Reset error when username is empty or unchanged
    if (!username.trim()) {
      setUsernameError(null);
      setIsCheckingUsername(false);
      return;
    }

    // If username hasn't changed, don't check
    if (username.trim().toLowerCase() === originalUsernameRef.current.toLowerCase()) {
      setUsernameError(null);
      setIsCheckingUsername(false);
      return;
    }

    // Basic validation first
    const trimmedUsername = username.trim().toLowerCase();
    if (trimmedUsername.length < 3) {
      setUsernameError('Username must be at least 3 characters');
      setIsCheckingUsername(false);
      return;
    }

    if (trimmedUsername.length > 20) {
      setUsernameError('Username must be less than 20 characters');
      setIsCheckingUsername(false);
      return;
    }

    // Check for valid characters (alphanumeric and underscore only)
    if (!/^[a-z0-9_]+$/.test(trimmedUsername)) {
      setUsernameError('Username can only contain letters, numbers, and underscores');
      setIsCheckingUsername(false);
      return;
    }

    // Debounce the username check (wait 500ms after user stops typing)
    setIsCheckingUsername(true);
    usernameCheckTimeoutRef.current = setTimeout(async () => {
      try {
        const usernameCheck = await checkUsernameAvailability(username.trim());
        if (!usernameCheck.available) {
          setUsernameError(usernameCheck.error || 'Username is already taken');
        } else {
          setUsernameError(null);
        }
      } catch (error) {
        console.error('Error checking username:', error);
        setUsernameError(null); // Don't show error on check failure
      } finally {
        setIsCheckingUsername(false);
      }
    }, 500);

    // Cleanup timeout on unmount
    return () => {
      if (usernameCheckTimeoutRef.current) {
        clearTimeout(usernameCheckTimeoutRef.current);
      }
    };
  }, [username]);
  
  // Load current profile data
  useEffect(() => {
    loadProfile();
  }, []);

  const loadProfile = async () => {
    try {
      // Try to get from cache first for instant display
      const cachedProfile = getCachedProfile();
      if (cachedProfile) {
        setName(cachedProfile.name || '');
        setUsername(cachedProfile.username || '');
        originalUsernameRef.current = cachedProfile.username || '';
        // Format phone number from cache (it might be stored unformatted)
        const cachedPhone = cachedProfile.phoneNumber || '';
        setPhoneNumber(cachedPhone ? formatPhoneNumberAsTyping(cachedPhone) : '');
        setEmail(cachedProfile.email || '');
        // If we have cache, don't show loading skeleton
        setLoading(false);
      } else {
        // No cache, show loading
        setLoading(true);
      }
      
      // Then load fresh data from Supabase
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        alert('Error', 'You must be logged in to edit your profile');
        router.back();
        return;
      }
      
      const profile = await getUserProfile(user.id);
      if (profile) {
        setName(profile.full_name || '');
        setUsername(profile.username || '');
        originalUsernameRef.current = profile.username || '';
        // Format phone number when loading (it's stored as digits only)
        const phone = profile.phone_number || '';
        setPhoneNumber(phone ? formatPhoneNumberAsTyping(phone) : '');
        setEmail(profile.email || '');
      }
    } catch (error: any) {
      console.error('Error loading profile:', error);
      alert('Error', 'Failed to load profile data');
    } finally {
      setLoading(false);
    }
  };

  const handleSave = useHapticPress(async () => {
    try {
      setSaving(true);
      
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        alert('Error', 'You must be logged in to save changes');
        return;
      }
      
      // Validate name (required)
      if (!name.trim()) {
        alert('Error', 'Name is required');
        setSaving(false);
        return;
      }

      // Validate username (required)
      if (!username.trim()) {
        alert('Error', 'Username is required');
        setSaving(false);
        return;
      }

      const trimmedUsername = username.trim().toLowerCase();
      if (trimmedUsername.length < 3) {
        alert('Error', 'Username must be at least 3 characters');
        setSaving(false);
        return;
      }
      if (trimmedUsername.length > 20) {
        alert('Error', 'Username must be less than 20 characters');
        setSaving(false);
        return;
      }
      if (!/^[a-z0-9_]+$/.test(trimmedUsername)) {
        alert('Error', 'Username can only contain letters, numbers, and underscores');
        setSaving(false);
        return;
      }

      // Check if username is being changed
      const isChangingUsername = trimmedUsername !== originalUsernameRef.current.toLowerCase();
      if (isChangingUsername) {
        // Final username check before proceeding
        const usernameCheck = await checkUsernameAvailability(username.trim());
        if (!usernameCheck.available) {
          alert('Error', usernameCheck.error || 'This username is already taken');
          setSaving(false);
          return;
        }
      }

      // Validate phone number (required)
      if (!phoneNumber.trim()) {
        alert('Error', 'Phone number is required');
        setSaving(false);
        return;
      }

      if (!isValidPhoneNumber(phoneNumber.trim())) {
        alert('Error', 'Please enter a valid phone number');
        setSaving(false);
        return;
      }

      // Validate email (required)
      if (!email.trim()) {
        alert('Error', 'Email is required');
        setSaving(false);
        return;
      }
      
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(email.trim())) {
        alert('Error', 'Please enter a valid email address');
        setSaving(false);
        return;
      }
      
      // Check if password is being changed
      const isChangingPassword = password.trim().length > 0;
      if (isChangingPassword) {
        if (password.length < 6) {
          alert('Error', 'Password must be at least 6 characters');
          setSaving(false);
          return;
        }
        
        if (password !== confirmPassword) {
          alert('Error', 'Passwords do not match');
          setSaving(false);
          return;
        }
      }
      
      // Check if email is being changed
      const currentEmail = user.email || '';
      const isChangingEmail = email.trim().toLowerCase() !== currentEmail.toLowerCase();
      
      if (isChangingEmail) {
        // Check if new email is available
        const emailCheck = await checkEmailAvailability(email.trim());
        if (!emailCheck.available) {
          alert('Error', emailCheck.error || 'This email is already in use');
          setSaving(false);
          return;
        }
      }
      
      // Step 1: Update auth first (email and/or password)
      // This ensures auth is updated before profile to maintain consistency
      const authUpdates: { email?: string; password?: string } = {};
      
      if (isChangingEmail) {
        authUpdates.email = email.trim().toLowerCase();
      }
      
      if (isChangingPassword) {
        authUpdates.password = password.trim();
      }
      
      // Update auth if there are any auth changes
      if (Object.keys(authUpdates).length > 0) {
        const { error: authError } = await supabase.auth.updateUser(authUpdates);
        
        if (authError) {
          throw new Error(`Failed to update ${isChangingEmail && isChangingPassword ? 'email and password' : isChangingEmail ? 'email' : 'password'}: ${authError.message}`);
        }
        
      }
      
      // Step 2: Update profile in user_profiles table
      // Always update email in profile to keep it in sync with auth
      // Clean phone number (remove formatting) before saving
      const cleanedPhoneNumber = phoneNumber.trim().replace(/\D/g, '') || null;
      const profileUpdates: any = {
        full_name: name.trim(),
        phone_number: cleanedPhoneNumber,
        email: email.trim().toLowerCase(), // Always update to keep in sync
      };

      // Update username (always update since it's required)
      // trimmedUsername and isChangingUsername already declared above in validation section
      // Always set username since it's required
      profileUpdates.username = trimmedUsername;
      
      const updatedProfile = await updateUserProfile(profileUpdates);
      
      if (!updatedProfile) {
        throw new Error('Failed to update profile in database');
      }
      
      // Step 3: Update cache with the updated profile
      if (updatedProfile) {
        setCachedProfile({
          name: updatedProfile.full_name || '',
          username: updatedProfile.username || null,
          email: updatedProfile.email || '',
          phoneNumber: updatedProfile.phone_number || null,
          photoUri: updatedProfile.photo_url || null,
        });
        
        // Update original username ref if username was changed
        if (updatedProfile.username) {
          originalUsernameRef.current = updatedProfile.username;
        }
        
        if (updatedProfile.full_name) {
          updateCachedProfileName(updatedProfile.full_name);
        }
      }
      
      // Reload profile cache to ensure everything is fresh
      await preloadProfile();
      
      // Show success message with email verification notice if email was changed
      const successMessage = isChangingEmail
        ? 'Your profile has been updated successfully. Please check your email to verify your new email address.'
        : 'Your profile has been updated successfully';
      
      alert(
        'Success',
        successMessage,
        [
          {
            text: 'OK',
            onPress: () => router.back(),
          },
        ]
      );
    } catch (error: any) {
      console.error('Error saving profile:', error);
      alert('Error', error.message || 'Failed to save changes. Please try again.');
    } finally {
      setSaving(false);
    }
  });


  // Compute validation states
  const isPasswordMismatch = password.trim().length > 0 && password !== confirmPassword;
  const hasValidPhone = phoneNumber.trim() && isValidPhoneNumber(phoneNumber.trim());
  const isFormInvalid = 
    !name.trim() || 
    !username.trim() || 
    !phoneNumber.trim() || 
    !hasValidPhone ||
    !email.trim() || 
    isPasswordMismatch || 
    usernameError !== null || 
    isCheckingUsername;
  const isDisabled = Boolean(saving || isFormInvalid);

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
          {/* Header */}
          <View style={styles.header}>
            <TouchableOpacity
              style={styles.backButton}
              onPress={() => router.back()}
              activeOpacity={0.7}
            >
              <Ionicons name="arrow-back" size={24} color={Theme.colors.textPrimary} />
            </TouchableOpacity>
            <Text style={styles.headerTitle}>Edit Profile</Text>
            <View style={styles.headerSpacer} />
          </View>
          
          <ScrollView
            style={styles.scrollView}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {loading ? (
              <EditProfileSkeleton />
            ) : (
              <>
                {/* Name Input */}
                <Animated.View style={[styles.inputContainer, nameInputStyle]}>
              <Text style={styles.inputLabel}>Name</Text>
              <TextInput
                style={styles.input}
                value={name}
                onChangeText={setName}
                placeholder="Enter your name"
                placeholderTextColor="rgba(255, 255, 255, 0.5)"
                autoCapitalize="words"
              />
            </Animated.View>

            {/* Username Input */}
            <Animated.View style={[styles.inputContainer, usernameInputStyle]}>
              <Text style={styles.inputLabel}>Username</Text>
              <View style={styles.usernameInputWrapper}>
                <TextInput
                  style={[
                    styles.input,
                    usernameError && styles.inputError,
                  ]}
                  value={username}
                  onChangeText={(text) => {
                    setUsername(text);
                    // Clear error when user starts typing again
                    if (usernameError) {
                      setUsernameError(null);
                    }
                  }}
                  placeholder="Enter your username"
                  placeholderTextColor="rgba(255, 255, 255, 0.5)"
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                {isCheckingUsername && username.trim() && (
                  <View style={styles.checkingIndicator}>
                    <AnimatedLoadingSpinner size={20} color={Theme.colors.textSecondary} />
                  </View>
                )}
              </View>
              {usernameError && (
                <Text style={styles.errorText}>{usernameError}</Text>
              )}
              {!usernameError && username.trim() && username.trim().toLowerCase() !== originalUsernameRef.current.toLowerCase() && !isCheckingUsername && (
                <Text style={styles.successText}>Username available</Text>
              )}
            </Animated.View>

            {/* Phone Number Input */}
            <Animated.View style={[styles.inputContainer, phoneInputStyle]}>
              <Text style={styles.inputLabel}>Phone Number</Text>
              <TextInput
                style={[
                  styles.input,
                  phoneNumber.trim() && !isValidPhoneNumber(phoneNumber.trim()) && styles.inputError,
                ]}
                value={phoneNumber}
                onChangeText={(text) => {
                  // Format as user types: (000)-000-0000
                  const formatted = formatPhoneNumberAsTyping(text);
                  setPhoneNumber(formatted);
                }}
                placeholder="(000)-000-0000"
                placeholderTextColor="rgba(255, 255, 255, 0.5)"
                keyboardType="phone-pad"
                autoCapitalize="none"
                maxLength={14} // (000)-000-0000 = 14 characters
              />
              {phoneNumber.trim() && !isValidPhoneNumber(phoneNumber.trim()) && (
                <Text style={styles.errorText}>Please enter a valid phone number</Text>
              )}
            </Animated.View>

            {/* Email Input */}
            <Animated.View style={[styles.inputContainer, emailInputStyle]}>
              <Text style={styles.inputLabel}>Email</Text>
              <TextInput
                style={styles.input}
                value={email}
                onChangeText={setEmail}
                placeholder="Enter your email"
                placeholderTextColor="rgba(255, 255, 255, 0.5)"
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
              />
            </Animated.View>

            {/* Password Input */}
            <Animated.View style={[styles.inputContainer, passwordInputStyle]}>
              <Text style={styles.inputLabel}>New Password (leave blank to keep current)</Text>
              <View style={styles.passwordInputWrapper}>
                <TextInput
                  style={styles.passwordInput}
                  value={password}
                  onChangeText={setPassword}
                  placeholder="Enter new password"
                  placeholderTextColor="rgba(255, 255, 255, 0.5)"
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <TouchableOpacity
                  style={styles.eyeButton}
                  onPress={() => setShowPassword(!showPassword)}
                  activeOpacity={0.7}
                >
                  <Ionicons
                    name={showPassword ? "eye-off-outline" : "eye-outline"}
                    size={22}
                    color="rgba(255, 255, 255, 0.7)"
                  />
                </TouchableOpacity>
              </View>
            </Animated.View>

            {/* Confirm Password Input */}
            {password.trim().length > 0 && (
              <Animated.View style={[styles.inputContainer, passwordInputStyle]}>
                <Text style={styles.inputLabel}>Confirm New Password</Text>
                <View style={[
                  styles.passwordInputWrapper,
                  password && confirmPassword && password !== confirmPassword && styles.passwordInputWrapperError,
                ]}>
                  <TextInput
                    style={styles.passwordInput}
                    value={confirmPassword}
                    onChangeText={setConfirmPassword}
                    placeholder="Confirm new password"
                    placeholderTextColor="rgba(255, 255, 255, 0.5)"
                    secureTextEntry={!showConfirmPassword}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  <TouchableOpacity
                    style={styles.eyeButton}
                    onPress={() => setShowConfirmPassword(!showConfirmPassword)}
                    activeOpacity={0.7}
                  >
                    <Ionicons
                      name={showConfirmPassword ? "eye-off-outline" : "eye-outline"}
                      size={22}
                      color="rgba(255, 255, 255, 0.7)"
                    />
                  </TouchableOpacity>
                </View>
                {password && confirmPassword && password !== confirmPassword && (
                  <Text style={styles.errorText}>Passwords do not match</Text>
                )}
              </Animated.View>
            )}

            {/* Save Button */}
            <Animated.View style={saveButtonStyle}>
            <TouchableOpacity
              style={[
                styles.saveButton,
                isFormInvalid ? styles.saveButtonDisabled : null,
              ]}
              onPress={handleSave}
              activeOpacity={0.8}
              disabled={isDisabled}
            >
              {saving ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.saveButtonText}>Save Changes</Text>
              )}
            </TouchableOpacity>
            </Animated.View>
            </>
          )}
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
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: Theme.spacing.md,
  },
  loadingText: {
    fontSize: 16,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    marginTop: Theme.spacing.md,
    textAlign: 'center',
    opacity: 0.9,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
    paddingBottom: Theme.spacing.sm,
  },
  backButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 32,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.3,
    textAlign: 'center',
    flex: 1,
  },
  headerSpacer: {
    width: 36,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.xl,
    paddingBottom: 120,
  },
  inputContainer: {
    marginBottom: Theme.spacing.md + 4,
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
  usernameInputWrapper: {
    position: 'relative',
  },
  checkingIndicator: {
    position: 'absolute',
    right: Theme.spacing.md,
    top: '50%',
    transform: [{ translateY: -10 }],
  },
  inputError: {
    borderColor: '#FF6B6B',
    borderWidth: 1,
  },
  passwordInputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.md,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
  },
  passwordInputWrapperError: {
    borderColor: '#FF6B6B',
    borderWidth: 1,
  },
  passwordInput: {
    flex: 1,
    paddingVertical: Theme.spacing.md - 2,
    paddingHorizontal: Theme.spacing.md,
    fontSize: 16,
    color: Theme.colors.textPrimary,
  },
  eyeButton: {
    padding: Theme.spacing.md - 2,
    paddingRight: Theme.spacing.md,
  },
  errorText: {
    fontSize: 14,
    fontWeight: '500',
    color: '#FF6B6B',
    marginTop: Theme.spacing.xs + 2,
    marginLeft: Theme.spacing.xs,
  },
  successText: {
    fontSize: 14,
    fontWeight: '500',
    color: '#4CAF50',
    marginTop: Theme.spacing.xs + 2,
    marginLeft: Theme.spacing.xs,
  },
  saveButton: {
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
  saveButtonText: {
    fontSize: 17,
    fontWeight: '700',
    color: Theme.colors.white,
    letterSpacing: 0.3,
  },
  saveButtonDisabled: {
    opacity: 0.5,
  },
});

