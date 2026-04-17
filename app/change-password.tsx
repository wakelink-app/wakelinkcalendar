import React, { useState } from 'react';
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
import { WaveAnimation } from '../components/WaveAnimation';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { clearPasswordResetData } from '../utils/passwordReset';
import { supabase } from '../utils/supabase';

export default function ChangePasswordScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const emailParam = params.email as string;
  
  const [email, setEmail] = useState<string>(emailParam || '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  // If email wasn't passed as param, try to get it from stored password reset data
  React.useEffect(() => {
    const getEmailFromStorage = async () => {
      // Use emailParam first if available
      if (emailParam) {
        setEmail(emailParam);
        return;
      }
      
      // If no email yet, try to get from storage
      if (!email) {
        try {
          const { getPasswordResetEmail } = await import('../utils/passwordReset');
          const storedEmail = await getPasswordResetEmail();
          if (storedEmail) {
            setEmail(storedEmail);
          }
        } catch (error) {
          console.error('Error getting email from storage:', error);
        }
      }
    };
    getEmailFromStorage();
  }, [emailParam]);

  const handleChangePassword = async () => {
    // Validate email is available
    const emailToUse = email?.trim() || emailParam?.trim();
    if (!emailToUse) {
      alert('Error', 'Unable to determine which account to update. Please start the password reset process again.');
      router.replace('/forgot-password');
      return;
    }

    if (!password.trim()) {
      alert('Error', 'Please enter a new password');
      return;
    }

    if (password.length < 6) {
      alert('Error', 'Password must be at least 6 characters');
      return;
    }

    if (password !== confirmPassword) {
      alert('Error', 'Passwords do not match');
      return;
    }

    try {
      setLoading(true);

      // Call backend function to update password using service role key
      const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL || '';
      const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '';
      
      if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
        throw new Error('Supabase configuration is missing');
      }

      // Ensure we have valid values
      const emailValue = emailToUse.trim();
      const passwordValue = password.trim();

      // Double check values are not empty
      if (!emailValue || emailValue.length === 0) {
        alert('Error', 'Email is required. Please start the password reset process again.');
        router.replace('/forgot-password');
        return;
      }

      if (!passwordValue || passwordValue.length === 0) {
        alert('Error', 'Password is required');
        setLoading(false);
        return;
      }

      // Call the Edge Function to update password
      // Note: We can't use supabase.auth.updateUser() because user is not logged in during password reset
      let response: Response;
      try {
        // Final validation - ensure values are valid strings
        if (!emailValue || typeof emailValue !== 'string' || emailValue.trim().length === 0) {
          console.error('❌ Email is invalid:', { email, emailParam, emailToUse, emailValue });
          alert('Error', 'Email is missing. Please start the password reset process again.');
          router.replace('/forgot-password');
          setLoading(false);
          return;
        }

        if (!passwordValue || typeof passwordValue !== 'string' || passwordValue.trim().length === 0) {
          console.error('❌ Password is invalid:', { passwordValue, passwordLength: passwordValue?.length });
          alert('Error', 'Password cannot be empty');
          setLoading(false);
          return;
        }

        // Prepare request body - ensure no undefined values
        const trimmedEmail = String(emailValue).trim();
        const trimmedPassword = String(passwordValue).trim();
        
        const requestBody = {
          email: trimmedEmail,
          newPassword: trimmedPassword,
        };

        // Validate before stringifying
        if (!requestBody.email || requestBody.email === '') {
          throw new Error('Email cannot be empty');
        }
        if (!requestBody.newPassword || requestBody.newPassword === '') {
          throw new Error('Password cannot be empty');
        }

        // Make the fetch request
        const requestUrl = `${SUPABASE_URL}/functions/v1/update-password`;
        const requestBodyString = JSON.stringify(requestBody);
        
        const requestOptions = {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
            'apikey': SUPABASE_ANON_KEY,
          },
          body: requestBodyString,
        };

        response = await fetch(requestUrl, requestOptions);
      } catch (fetchError: any) {
        throw new Error('Network error. Please check your connection and try again.');
      }

      // Handle 404 - function might not be deployed
      if (response.status === 404) {
        alert(
          'Password Update Service Not Available',
          'The password update service needs to be set up. Please deploy the Edge Function in your Supabase dashboard:\n\n1. Go to Edge Functions\n2. Create function: update-password\n3. Set SUPABASE_SERVICE_ROLE_KEY secret\n\nSee PASSWORD_RESET_SETUP.md for details.',
          [{ text: 'OK' }]
        );
        throw new Error('Password update service is not deployed. Please deploy the update-password Edge Function.');
      }

      // Try to parse response as JSON
      let responseData: any;
      try {
        const text = await response.text();
        if (!text) {
          throw new Error('Empty response from server');
        }
        responseData = JSON.parse(text);
      } catch (parseError) {
        // If response isn't JSON, use status text
        throw new Error(`Server error (${response.status}): ${response.statusText || 'Unknown error'}`);
      }

      if (!response.ok) {
        // Log detailed error for debugging
        console.error('❌ Password update failed:', {
          status: response.status,
          statusText: response.statusText,
          responseData,
        });
        
        const errorMessage = responseData?.error || responseData?.message || 'Failed to update password';
        throw new Error(errorMessage);
      }

      // Verify success response
      if (!responseData?.success) {
        throw new Error(responseData?.error || responseData?.message || 'Password update may have failed');
      }


      // Password updated successfully
      await clearPasswordResetData();
      
      alert(
        'Password Changed',
        'Your password has been successfully changed. You can now log in with your new password.',
        [
          {
            text: 'OK',
            onPress: () => {
              router.replace('/(tabs)/profile');
            },
          },
        ]
      );
    } catch (error: any) {
      if (__DEV__) {
        console.error('Error changing password:', error);
      }
      
      alert(
        'Error',
        error.message || 'Failed to change password. Please try again.',
        [
          {
            text: 'OK',
          },
        ]
      );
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
            <TouchableOpacity
              style={styles.backButton}
              onPress={() => router.back()}
              activeOpacity={0.7}
            >
              <Ionicons name="arrow-back" size={24} color={Theme.colors.textPrimary} />
            </TouchableOpacity>
            <Text style={styles.headerTitle}>New Password</Text>
            <View style={styles.headerSpacer} />
          </View>

          <ScrollView
            style={styles.scrollView}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.formContainer}>
              {email && (
                <Text style={styles.subtitle}>
                  Changing password for:
                </Text>
              )}
              {email && (
                <Text style={styles.emailText}>{email}</Text>
              )}
              {!email && !emailParam && (
                <View style={styles.warningContainer}>
                  <Text style={styles.warningText}>
                    Email not found. Please start the password reset process again.
                  </Text>
                  <TouchableOpacity
                    style={styles.backToForgotButton}
                    onPress={() => router.replace('/forgot-password')}
                  >
                    <Text style={styles.backToForgotText}>Go to Forgot Password</Text>
                  </TouchableOpacity>
                </View>
              )}
              {!email && emailParam && (
                <Text style={styles.subtitle}>
                  Enter your new password below.
                </Text>
              )}

              <View style={styles.inputContainer}>
                <Text style={styles.inputLabel}>New Password</Text>
                <View style={styles.passwordInputWrapper}>
                  <TextInput
                    style={styles.passwordInput}
                    value={password}
                    onChangeText={setPassword}
                    placeholder="Enter new password"
                    placeholderTextColor="rgba(255, 255, 255, 0.5)"
                    secureTextEntry={!showPassword}
                    autoCapitalize="none"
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
              </View>

              <View style={styles.inputContainer}>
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
              </View>

              <TouchableOpacity
                style={[
                  styles.changeButton,
                  ((!email && !emailParam) || !password.trim() || !confirmPassword.trim() || (password && confirmPassword && password !== confirmPassword)) ? styles.changeButtonDisabled : undefined,
                ]}
                onPress={handleChangePassword}
                activeOpacity={0.8}
                disabled={loading || (!email && !emailParam) || !password.trim() || !confirmPassword.trim() || Boolean(password && confirmPassword && password !== confirmPassword)}
              >
                {loading ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.changeButtonText}>Change Password</Text>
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
    paddingTop: Theme.spacing.xl * 2,
    paddingBottom: 120,
  },
  formContainer: {
    width: '100%',
  },
  subtitle: {
    fontSize: 16,
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    textAlign: 'center',
    marginBottom: Theme.spacing.xs,
    lineHeight: 24,
    opacity: 0.9,
  },
  emailText: {
    fontSize: 16,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    textAlign: 'center',
    marginBottom: Theme.spacing.xl * 2,
  },
  warningContainer: {
    backgroundColor: 'rgba(255, 107, 107, 0.1)',
    borderRadius: Theme.borderRadius.md,
    padding: Theme.spacing.md,
    marginBottom: Theme.spacing.lg,
    borderWidth: 1,
    borderColor: '#FF6B6B',
  },
  warningText: {
    fontSize: 14,
    color: '#FF6B6B',
    textAlign: 'center',
    marginBottom: Theme.spacing.sm,
  },
  backToForgotButton: {
    paddingVertical: Theme.spacing.sm,
    alignItems: 'center',
  },
  backToForgotText: {
    fontSize: 14,
    fontWeight: '600',
    color: Theme.colors.primaryBlue,
    textDecorationLine: 'underline',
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
  changeButton: {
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
  changeButtonText: {
    fontSize: 17,
    fontWeight: '700',
    color: Theme.colors.white,
    letterSpacing: 0.3,
  },
  changeButtonDisabled: {
    opacity: 0.5,
  },
});

