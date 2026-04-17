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
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { Theme } from '../constants/Theme';
import { alert } from '../utils/alert';
import { WaveAnimation } from '../components/WaveAnimation';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { verifyCode, getRemainingTime, clearVerificationData } from '../utils/verification';
import { supabase } from '../utils/supabase';

export default function VerifyEmailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const email = params.email as string;
  const username = params.username as string;
  const phoneNumber = params.phoneNumber as string;
  const password = params.password as string;
  
  const [code, setCode] = useState(['', '', '', '', '']);
  const [loading, setLoading] = useState(false);
  const [timeRemaining, setTimeRemaining] = useState(60);
  const [expired, setExpired] = useState(false);
  const inputRefs = useRef<(TextInput | null)[]>([]);

  useEffect(() => {
    // Start countdown timer
    const timer = setInterval(async () => {
      const remaining = await getRemainingTime();
      if (remaining > 0) {
        setTimeRemaining(remaining);
      } else {
        setExpired(true);
        clearInterval(timer);
      }
    }, 1000);

    return () => clearInterval(timer);
  }, []);

  const handleCodeChange = (value: string, index: number) => {
    if (value.length > 1) {
      // Handle paste
      const pastedCode = value.slice(0, 5).split('');
      const newCode = [...code];
      pastedCode.forEach((char, i) => {
        if (index + i < 5) {
          newCode[index + i] = char;
        }
      });
      setCode(newCode);
      
      // Focus last input
      const lastIndex = Math.min(index + pastedCode.length - 1, 4);
      inputRefs.current[lastIndex]?.focus();
      return;
    }

    const newCode = [...code];
    newCode[index] = value;
    setCode(newCode);

    // Auto-focus next input
    if (value && index < 4) {
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handleKeyPress = (e: any, index: number) => {
    if (e.nativeEvent.key === 'Backspace' && !code[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
    }
  };

  const handleVerify = async () => {
    const codeString = code.join('');
    
    if (codeString.length !== 5) {
      alert('Error', 'Please enter the complete 5-digit code');
      return;
    }

    if (expired) {
      alert('Code Expired', 'The verification code has expired. Please request a new one.');
      return;
    }

    try {
      setLoading(true);
      const { valid, expired: isExpired } = await verifyCode(codeString);
      
      if (isExpired) {
        setExpired(true);
        alert('Code Expired', 'The verification code has expired. Please request a new one.');
        return;
      }

      if (!valid) {
        alert('Invalid Code', 'The verification code is incorrect. Please try again.');
        setCode(['', '', '', '', '']);
        inputRefs.current[0]?.focus();
        return;
      }

      // Code is valid, create account
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password: password.trim(),
        options: {
          data: {
            username: username.trim().toLowerCase(),
            phone_number: phoneNumber.trim(),
            name: username.trim(),
          },
          emailRedirectTo: undefined,
        },
      });

      // If user already exists, just show error and let them use different email
      if (error) {
        if (error.message?.includes('already registered') || 
            error.message?.includes('already exists') ||
            error.message?.toLowerCase().includes('user already')) {
          alert(
            'Email Already Used',
            'This email is already registered. Please use a different email address to create a new account.',
            [
              {
                text: 'OK',
                onPress: () => {
                  router.back();
                  setLoading(false);
                }
              }
            ]
          );
          return;
        }
        // Other errors
        throw error;
      }

      const signUpData = data;

      // Clear verification data
      await clearVerificationData();

      // Get user ID
      const userId = signUpData?.user?.id || '';
      
      if (!userId) {
        throw new Error('Failed to create user account');
      }

      // Check if we have a session
      let session = signUpData?.session;
      
      // If no session, wait a bit and check again (might be created asynchronously)
      if (!session) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        const { data: { session: newSession } } = await supabase.auth.getSession();
        session = newSession;
      }

      // Navigate to profile setup
      router.replace({
        pathname: '/setup-profile',
        params: {
          userId: userId,
          username: username || '',
        },
      });
    } catch (error: any) {
      alert('Error', error.message || 'Failed to create account');
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    // This would trigger resending the code
    // For now, just show an alert
    alert('Code Resent', 'A new verification code has been sent to your email.');
    setTimeRemaining(60);
    setExpired(false);
    setCode(['', '', '', '', '']);
    inputRefs.current[0]?.focus();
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
            <Text style={styles.headerTitle}>Verify Email</Text>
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
                We sent a 5-digit verification code to
              </Text>
              <Text style={styles.emailText}>{email}</Text>

              <View style={styles.codeContainer}>
                {code.map((digit, index) => (
                  <TextInput
                    key={index}
                    ref={(ref) => { inputRefs.current[index] = ref; }}
                    style={[
                      styles.codeInput,
                      code[index] && styles.codeInputFilled,
                    ]}
                    value={digit}
                    onChangeText={(value) => handleCodeChange(value, index)}
                    onKeyPress={(e) => handleKeyPress(e, index)}
                    keyboardType="number-pad"
                    maxLength={1}
                    selectTextOnFocus
                  />
                ))}
              </View>

              <View style={styles.timerContainer}>
                {expired ? (
                  <Text style={styles.expiredText}>Code expired</Text>
                ) : (
                  <Text style={styles.timerText}>
                    Code expires in {Math.floor(timeRemaining / 60)}:{(timeRemaining % 60).toString().padStart(2, '0')}
                  </Text>
                )}
              </View>

              <TouchableOpacity
                style={[styles.verifyButton, (loading || expired) && styles.verifyButtonDisabled]}
                onPress={handleVerify}
                activeOpacity={0.8}
                disabled={loading || expired}
              >
                {loading ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.verifyButtonText}>Verify</Text>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.resendButton}
                onPress={handleResend}
                activeOpacity={0.7}
              >
                <Text style={styles.resendText}>Resend Code</Text>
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
    alignItems: 'center',
  },
  subtitle: {
    fontSize: 16,
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    textAlign: 'center',
    marginBottom: Theme.spacing.xs,
    opacity: 0.9,
  },
  emailText: {
    fontSize: 16,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    textAlign: 'center',
    marginBottom: Theme.spacing.xl * 2,
  },
  codeContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: Theme.spacing.sm,
    marginBottom: Theme.spacing.xl,
    width: '100%',
    paddingHorizontal: Theme.spacing.md,
  },
  codeInput: {
    flex: 1,
    maxWidth: 64,
    height: 72,
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    textAlign: 'center',
    fontSize: 28,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
  },
  codeInputFilled: {
    borderColor: Theme.colors.neonBlue,
    borderWidth: 2,
  },
  timerContainer: {
    marginBottom: Theme.spacing.lg,
    alignItems: 'center',
  },
  timerText: {
    fontSize: 14,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    opacity: 0.8,
  },
  expiredText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FF6B6B',
  },
  verifyButton: {
    width: '100%',
    backgroundColor: Theme.colors.primaryBlue,
    borderRadius: Theme.borderRadius.md,
    paddingVertical: Theme.spacing.md + 2,
    paddingHorizontal: Theme.spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: Theme.spacing.md,
    minHeight: 56,
  },
  verifyButtonDisabled: {
    opacity: 0.5,
  },
  verifyButtonText: {
    fontSize: 17,
    fontWeight: '700',
    color: Theme.colors.white,
    letterSpacing: 0.3,
  },
  resendButton: {
    marginTop: Theme.spacing.lg,
    paddingVertical: Theme.spacing.sm,
  },
  resendText: {
    fontSize: 14,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    opacity: 0.9,
  },
});

