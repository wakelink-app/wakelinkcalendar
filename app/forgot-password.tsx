import React, { useState, useCallback } from 'react';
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
import { useRouter } from 'expo-router';
import { useFocusEffect } from '@react-navigation/native';
import { generatePasswordResetCode, storePasswordResetCode } from '../utils/passwordReset';
import { sendPasswordResetEmail } from '../services/emailService';
import { isValidEmail } from '../utils/validation';
import { checkEmailAvailability } from '../services/profileService';

export default function ForgotPasswordScreen() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [emailNotFound, setEmailNotFound] = useState(false);

  // Reset state when screen comes into focus (e.g., when navigating back)
  useFocusEffect(
    useCallback(() => {
      setLoading(false);
      setEmailNotFound(false);
    }, [])
  );

  const handleSendCode = async () => {
    if (!email.trim()) {
      alert('Error', 'Please enter your email');
      return;
    }

    if (!isValidEmail(email.trim())) {
      alert('Invalid Email', 'Please enter a valid email address');
      return;
    }

    try {
      setLoading(true);

      // Check if email exists in the system
      const emailCheck = await checkEmailAvailability(email.trim());
      
      // If email is available (not in use), it means the account doesn't exist
      if (emailCheck.available) {
        setEmailNotFound(true);
        setLoading(false);
        alert(
          'Email Not Found',
          'This email is not associated with any account. Would you like to create a new account?',
          [
            {
              text: 'Cancel',
              style: 'cancel',
              onPress: () => setEmailNotFound(false),
            },
            {
              text: 'Create Account',
              onPress: () => {
                router.replace('/signup');
              },
            },
          ]
        );
        return;
      }

      // Clear any previous error
      setEmailNotFound(false);

      // Email exists, proceed with password reset
      // Generate verification code
      const resetCode = generatePasswordResetCode();
      
      // Store verification code with expiration
      await storePasswordResetCode(email.trim(), resetCode);
      
      // Log code to console for debugging (only in dev mode)
      if (__DEV__) {
        console.log(
          '\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n' +
          `🔑 PASSWORD RESET CODE FOR ${email.trim().toUpperCase()}:\n` +
          `   ${resetCode}\n` +
          '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n'
        );
      }
      
      // Try to send email
      let emailSent = false;
      let emailError: string | null = null;
      try {
        emailSent = await sendPasswordResetEmail({
          email: email.trim(),
          code: resetCode,
        });
      } catch (error: any) {
        console.error('Email send error:', error);
        emailError = error.message || 'Unknown error';
      }

      // Only show alert if email failed to send
      if (!emailSent) {
        const errorMessage = emailError 
          ? `Error: ${emailError}\n\nYour password reset code is:\n\n${resetCode}\n\nCheck console logs for details.`
          : `We couldn't send the email. Your password reset code is:\n\n${resetCode}\n\nCheck console logs for email service configuration.`;
        
        alert(
          'Email Not Sent',
          errorMessage,
          [{ text: 'OK' }]
        );
      }
      // If email sent successfully, no alert - user should check their inbox

      // Navigate to verification page
      router.push({
        pathname: '/verify-reset-code',
        params: {
          email: email.trim(),
        },
      });
    } catch (error: any) {
      console.error('Error in forgot password:', error);
      alert('Error', error.message || 'Failed to send reset code');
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
            <Text style={styles.headerTitle}>Forgot Password</Text>
            <View style={styles.headerSpacer} />
          </View>

          <ScrollView
            style={styles.scrollView}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.formContainer}>
              <Text style={styles.subtitle}>
                Enter your email address and we'll send you a code to reset your password.
              </Text>

              <View style={styles.inputContainer}>
                <Text style={styles.inputLabel}>Email</Text>
                <TextInput
                  style={[
                    styles.input,
                    email.trim() && !isValidEmail(email.trim()) && styles.inputError,
                    emailNotFound && styles.inputError,
                  ]}
                  value={email}
                  onChangeText={(text) => {
                    setEmail(text);
                    // Clear error when user starts typing
                    if (emailNotFound) {
                      setEmailNotFound(false);
                    }
                  }}
                  placeholder="Enter your email"
                  placeholderTextColor="rgba(255, 255, 255, 0.5)"
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                {email.trim() && !isValidEmail(email.trim()) && (
                  <Text style={styles.errorText}>Please enter a valid email address</Text>
                )}
                {emailNotFound && (
                  <View>
                    <Text style={styles.errorText}>email is not in use</Text>
                    <TouchableOpacity
                      onPress={() => router.replace('/signup')}
                      style={styles.createAccountLink}
                    >
                      <Text style={styles.createAccountText}>Create new account</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>

              <TouchableOpacity
                style={styles.sendButton}
                onPress={handleSendCode}
                activeOpacity={0.8}
                disabled={loading}
              >
                {loading ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.sendButtonText}>Send Reset Code</Text>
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
    marginBottom: Theme.spacing.xl * 2,
    lineHeight: 24,
    opacity: 0.9,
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
  inputError: {
    borderColor: '#FF6B6B',
    borderWidth: 1,
  },
  errorText: {
    fontSize: 14,
    fontWeight: '500',
    color: '#FF6B6B',
    marginTop: Theme.spacing.xs + 2,
    marginLeft: Theme.spacing.xs,
  },
  createAccountLink: {
    marginTop: Theme.spacing.xs,
    marginLeft: Theme.spacing.xs,
  },
  createAccountText: {
    fontSize: 14,
    fontWeight: '600',
    color: Theme.colors.primaryBlue,
    textDecorationLine: 'underline',
  },
  sendButton: {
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
  sendButtonText: {
    fontSize: 17,
    fontWeight: '700',
    color: Theme.colors.white,
    letterSpacing: 0.3,
  },
});

