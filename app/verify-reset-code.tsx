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
import {
  verifyPasswordResetCode,
  getPasswordResetRemainingTime,
  clearPasswordResetData,
  generatePasswordResetCode,
  storePasswordResetCode,
  getPasswordResetEmail,
} from '../utils/passwordReset';
import { sendPasswordResetEmail } from '../services/emailService';

export default function VerifyResetCodeScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const email = params.email as string;
  
  const [code, setCode] = useState(['', '', '', '', '']);
  const [loading, setLoading] = useState(false);
  const [timeRemaining, setTimeRemaining] = useState(600);
  const [expired, setExpired] = useState(false);
  const inputRefs = useRef<(TextInput | null)[]>([]);

  useEffect(() => {
    // Start countdown timer
    const timer = setInterval(async () => {
      const remaining = await getPasswordResetRemainingTime();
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
      const { valid, expired: isExpired } = await verifyPasswordResetCode(codeString);
      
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

      // Code is valid, get email and navigate to change password page
      const resetEmail = await getPasswordResetEmail();
      
      // Navigate to change password page
      router.replace({
        pathname: '/change-password',
        params: {
          email: resetEmail || email,
        },
      });
    } catch (error: any) {
      alert('Error', error.message || 'Failed to verify code');
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    try {
      setLoading(true);
      const resetEmail = email || (await getPasswordResetEmail()) || '';
      
      if (!resetEmail) {
        alert('Error', 'Email not found. Please start over.');
        router.back();
        return;
      }

      // Generate new code
      const resetCode = generatePasswordResetCode();
      await storePasswordResetCode(resetEmail, resetCode);
      
      // Log code to console for debugging (only in dev mode)
      if (__DEV__) {
        console.log(
          '\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n' +
          `🔑 NEW PASSWORD RESET CODE FOR ${resetEmail.toUpperCase()}:\n` +
          `   ${resetCode}\n` +
          '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n'
        );
      }

      // Try to send email
      const emailSent = await sendPasswordResetEmail({
        email: resetEmail,
        code: resetCode,
      });

      if (!emailSent) {
        alert(
          'Email Not Sent',
          `We couldn't send the email. Your password reset code is:\n\n${resetCode}\n\nCheck console logs for email service configuration.`,
          [{ text: 'OK' }]
        );
      }

      setTimeRemaining(600);
      setExpired(false);
      setCode(['', '', '', '', '']);
      inputRefs.current[0]?.focus();
      alert('Code Resent', 'A new password reset code has been sent to your email.');
    } catch (error: any) {
      alert('Error', error.message || 'Failed to resend code');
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
            <Text style={styles.headerTitle}>Verify Code</Text>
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
                disabled={loading}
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
    justifyContent: 'space-between',
    marginBottom: Theme.spacing.lg,
    gap: Theme.spacing.sm,
  },
  codeInput: {
    flex: 1,
    height: 64,
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.md,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    textAlign: 'center',
    fontSize: 32,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
  },
  codeInputFilled: {
    borderColor: Theme.colors.neonBlue,
    borderWidth: 2,
  },
  timerContainer: {
    alignItems: 'center',
    marginBottom: Theme.spacing.xl,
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
    marginBottom: Theme.spacing.md,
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
    alignItems: 'center',
    paddingVertical: Theme.spacing.md,
  },
  resendText: {
    fontSize: 14,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    opacity: 0.9,
  },
});

