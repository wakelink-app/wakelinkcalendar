import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  Modal,
  Keyboard,
} from 'react-native';
import Animated, { useSharedValue, useAnimatedStyle, withTiming, Easing } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { Theme } from '../constants/Theme';
import { alert } from '../utils/alert';
import { WaveAnimation } from '../components/WaveAnimation';
import { ApplyPromoCodeSkeleton } from '../components/SkeletonLoader';
import { useRouter } from 'expo-router';
import { supabase } from '../utils/supabase';
import { useHapticPress } from '../hooks/useHapticPress';
import { copyToClipboard } from '../utils/clipboard';

// Helper function to extract error message from edge function response
const extractErrorMessage = async (invokeError: any, data: any): Promise<string> => {
  // Priority 1: Check data object for error (most reliable)
  if (data && typeof data === 'object') {
    if ('error' in data) {
      return String((data as any).error);
    }
    // Sometimes error is in a nested structure
    if ((data as any).message) {
      return String((data as any).message);
    }
  }

  // Priority 2: FunctionsHttpError - context.json() or context.response has the body
  try {
    const ctx = (invokeError as any)?.context;
    if (ctx && typeof ctx.json === 'function') {
      const errorBody = await ctx.json();
      if (errorBody?.error) return String(errorBody.error);
      if (errorBody?.message) return String(errorBody.message);
    }
    const response = ctx?.response || (invokeError as any)?.response;
    if (response && typeof response.text === 'function') {
      const responseText = await response.text();
      if (responseText?.trim()) {
        try {
          const errorBody = JSON.parse(responseText);
          if (errorBody?.error) return String(errorBody.error);
          if (errorBody?.message) return String(errorBody.message);
        } catch {
          if (!responseText.includes('<!DOCTYPE')) return responseText.trim();
        }
      }
    }
  } catch (e) {
    if (__DEV__) console.warn('Error extracting from response:', e);
  }

  // Priority 3: Check error message property
  if (invokeError?.message) {
    const msg = String(invokeError.message);
    // Only "Failed to fetch" = real network error. "non-2xx" means server responded (different issue)
    if (msg.includes('Failed to fetch') || msg.includes('Network request failed')) {
      return 'Unable to connect. Check your internet and that your Supabase project is active (free tier pauses after inactivity).';
    }
    if (msg.includes('non-2xx status code')) {
      return 'Server error. Please try again in a moment.';
    }
    return msg;
  }

  // Priority 4: Check error context
  if ((invokeError as any)?.context) {
    const context = (invokeError as any).context;
    if (context.error || context.message) {
      return String(context.error || context.message);
    }
  }

  return 'Failed to redeem promo code. Please try again.';
};

// Helper function to format time string
const formatTimeString = (days: number, weeks: number, months: number): string => {
  const parts: string[] = [];
  if (months) parts.push(`${months} month${months > 1 ? 's' : ''}`);
  if (weeks) parts.push(`${weeks} week${weeks > 1 ? 's' : ''}`);
  if (days) parts.push(`${days} day${days > 1 ? 's' : ''}`);
  return parts.join(' ');
};

// Helper function to build success message
const buildSuccessMessage = (message: string, applied: any): string => {
  if (!applied) return message;

  switch (applied.type) {
    case 'affiliate':
      return message; // e.g. "You're now linked to [Name]"
    case 'credit':
      return `${message}\n\nCredits added: $${applied.value?.amount || 0}`;
    
    case 'owner_free_time': {
      const timeStr = formatTimeString(
        applied.value?.days || 0,
        applied.value?.weeks || 0,
        applied.value?.months || 0
      );
      return `${message}\n\nFree time granted: ${timeStr}`;
    }
    
    case 'waive_platform_fee': {
      const timeStr = formatTimeString(
        applied.value?.days || 0,
        applied.value?.weeks || 0,
        applied.value?.months || 0
      );
      return `${message}\n\nPlatform fees waived for: ${timeStr}`;
    }
    
    default:
      return message;
  }
};

export default function ApplyPromoCodeScreen() {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasInitialized, setHasInitialized] = useState(false);
  const [showGenerateBanner, setShowGenerateBanner] = useState(false);
  const [generateName, setGenerateName] = useState('');
  const [generateLoading, setGenerateLoading] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [displayCode, setDisplayCode] = useState<string | null>(null); // existing or newly generated
  const [fetchingCode, setFetchingCode] = useState(false);
  const [deletingCode, setDeletingCode] = useState(false);

  // Fade-in animation for content
  const contentOpacity = useSharedValue(0);

  useEffect(() => {
    // Only initialize once, not on every mount
    if (!hasInitialized) {
      const timer = setTimeout(() => {
        setHasInitialized(true);
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [hasInitialized]);

  useEffect(() => {
    // Fade in when content loads
    if (hasInitialized) {
      contentOpacity.value = withTiming(1, {
        duration: 400,
        easing: Easing.out(Easing.ease),
      });
    } else {
      // Reset opacity when loading starts
      contentOpacity.value = 0;
    }
  }, [hasInitialized]);

  const contentAnimatedStyle = useAnimatedStyle(() => ({
    opacity: contentOpacity.value,
  }));

  const handleBack = useHapticPress(() => {
    router.back();
  });

  const fetchExistingCode = async () => {
    const { data: { session } } = await supabase.auth.refreshSession();
    if (!session?.access_token) return null;
    const { data } = await supabase.functions.invoke('create-affiliate-code', {
      body: { action: 'get' },
      headers: { Authorization: `Bearer ${session.access_token}` },
    });
    return data?.code ?? null;
  };

  const handleOpenGenerateBanner = useHapticPress(async () => {
    setGenerateName('');
    setGenerateError(null);
    setDisplayCode(null);
    setShowGenerateBanner(true);
    setFetchingCode(true);
    try {
      const existing = await fetchExistingCode();
      if (existing) setDisplayCode(existing);
    } finally {
      setFetchingCode(false);
    }
  });

  const handleCloseGenerateBanner = useHapticPress(() => {
    Keyboard.dismiss();
    setShowGenerateBanner(false);
    setGenerateName('');
    setGenerateError(null);
    setDisplayCode(null);
  });

  const handleDeleteCode = useHapticPress(async () => {
    const { data: { session } } = await supabase.auth.refreshSession();
    if (!session?.access_token) return;
    setDeletingCode(true);
    try {
      await supabase.functions.invoke('create-affiliate-code', {
        body: { action: 'delete' },
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      setDisplayCode(null);
    } finally {
      setDeletingCode(false);
    }
  });

  const handleGenerate = useHapticPress(async () => {
    const name = generateName.trim();
    if (!name || name.length < 2) {
      setGenerateError('Enter at least 2 characters');
      return;
    }

    // Refresh session to ensure we have a valid token (fixes 401 with stale sessions)
    const { data: { session }, error: sessionError } = await supabase.auth.refreshSession();
    if (sessionError || !session?.access_token) {
      alert('Please Log In', 'Session expired. Please log in again.');
      return;
    }

    setGenerateLoading(true);
    setGenerateError(null);

    try {
      const { data, error: invokeError } = await supabase.functions.invoke('create-affiliate-code', {
        body: { name },
        headers: { Authorization: `Bearer ${session.access_token}` },
      });

      if (invokeError) {
        if (__DEV__) {
          console.warn('[Affiliate] invokeError:', invokeError?.message, 'data:', data, 'context:', (invokeError as any)?.context);
        }
        const errMsg = await extractErrorMessage(invokeError, data);
        setGenerateError(errMsg);
        return;
      }
      if (data?.error) {
        setGenerateError(data.error);
        return;
      }
      setDisplayCode(data?.code || null);
    } catch (err: any) {
      setGenerateError(err?.message || 'An unexpected error occurred');
    } finally {
      setGenerateLoading(false);
    }
  });

  const handleCopyDisplayCode = useHapticPress(async () => {
    if (!displayCode) return;
    const ok = await copyToClipboard(displayCode);
    if (ok) alert('Copied', 'Code copied to clipboard');
  });

  const handleCodeChange = (text: string) => {
    setCode(text.toUpperCase());
    setError(null);
  };

  const handleRedeem = useHapticPress(async () => {
    if (!code.trim()) {
      setError('Please enter a code');
      return;
    }

    // Use getUser() to ensure we have a valid, fresh token
    // This validates the token server-side and refreshes if needed
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) {
      alert('Please Log In', 'You must be logged in to redeem promo codes. Please log in again.');
      return;
    }

    // Get session after user validation to get the access token
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) {
      alert('Please Log In', 'Session expired. Please log in again.');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const { data, error: invokeError } = await supabase.functions.invoke('redeem-code', {
        body: { code: code.trim() },
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
      });

      if (invokeError) {
        // Try to get error from data first (Supabase sometimes puts response in data even on error)
        if (data && typeof data === 'object' && 'error' in data) {
          setError(String(data.error));
          return;
        }

        // Extract error from invokeError (FunctionsHttpError pattern)
        let errorMessage = 'Failed to redeem promo code';
        const context = (invokeError as any)?.context || {};
        const response = context?.response;
        const statusCode = context?.status || response?.status;
        
        try {
          // Try to read response body first
          if (response && typeof response.text === 'function') {
            try {
              const responseText = await response.text();
              if (responseText && responseText.trim().length > 0) {
                try {
                  const errorBody = JSON.parse(responseText);
                  if (errorBody?.error) {
                    errorMessage = String(errorBody.error);
                  } else if (errorBody?.message) {
                    errorMessage = String(errorBody.message);
                  }
                } catch {
                  // Not JSON, use as text if reasonable
                  if (!responseText.includes('<!DOCTYPE') && responseText.length < 500) {
                    errorMessage = responseText.trim();
                  }
                }
              }
            } catch (textError) {
              // Response might already be consumed, continue to fallbacks
              if (__DEV__) {
                console.warn('Could not read response text:', textError);
              }
            }
          }
        } catch (e) {
          if (__DEV__) {
            console.warn('Error extracting from response:', e);
          }
        }
        
        // If we still don't have a specific message, check status code
        if (errorMessage === 'Failed to redeem promo code' && statusCode) {
          if (statusCode === 401) {
            errorMessage = 'Authentication required. Please log in again.';
          } else if (statusCode === 404) {
            errorMessage = 'Promo code not found.';
          } else if (statusCode === 409) {
            errorMessage = 'You have already redeemed this promo code.';
          } else if (statusCode === 400) {
            errorMessage = 'Invalid promo code. Please check and try again.';
          }
        }

        setError(errorMessage);
        return;
      }

      if (data && typeof data === 'object' && 'error' in data) {
        setError((data as any).error);
        return;
      }

      const message = data?.message || 'Promo code redeemed successfully!';
      const successMessage = buildSuccessMessage(message, data?.applied);

      alert('Success', successMessage, [
        { text: 'OK', onPress: () => router.back() },
      ]);
    } catch (err: any) {
      console.error('Error redeeming promo code:', err);
      setError(err.message || 'An unexpected error occurred');
    } finally {
      setLoading(false);
    }
  });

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
              onPress={handleBack}
              activeOpacity={0.7}
            >
              <Ionicons name="arrow-back" size={24} color={Theme.colors.textPrimary} />
            </TouchableOpacity>
            <Text style={styles.headerTitle}>Affiliates</Text>
            <TouchableOpacity
              style={styles.plusButton}
              onPress={handleOpenGenerateBanner}
              activeOpacity={0.7}
            >
              <Ionicons name="add" size={28} color={Theme.colors.textPrimary} />
            </TouchableOpacity>
          </View>

          <ScrollView
            style={styles.scrollView}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {!hasInitialized ? (
              <ApplyPromoCodeSkeleton />
            ) : (
              <Animated.View style={[styles.content, contentAnimatedStyle]}>
                {/* Hero Section */}
                <View style={styles.heroContainer}>
                <View style={styles.iconCircle}>
                  <Ionicons name="ticket" size={48} color={Theme.colors.lightGold} />
                </View>
                <Text style={styles.openingTitle}>Redeem Code</Text>
                <Text style={styles.openingSubtitle}>
                  Enter a promo or affiliate code below
                </Text>
              </View>

              {/* Input Card */}
              <View style={[
                styles.inputCard,
                error && styles.inputCardError,
              ]}>
                <TextInput
                  style={styles.input}
                  value={code}
                  onChangeText={handleCodeChange}
                  placeholder="Enter code"
                  placeholderTextColor="rgba(255, 255, 255, 0.5)"
                  autoCapitalize="characters"
                  autoCorrect={false}
                  editable={!loading}
                />
              </View>

              {error && (
                <Text style={styles.errorText}>{error}</Text>
              )}

              {/* Redeem Button */}
              <TouchableOpacity
                style={[
                  styles.redeemButton,
                  (!code.trim() || loading) && styles.redeemButtonDisabled,
                ]}
                onPress={handleRedeem}
                disabled={!code.trim() || loading}
                activeOpacity={0.8}
              >
                <LinearGradient
                  colors={['rgba(34, 197, 94, 0.2)', 'rgba(16, 185, 129, 0.15)']}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.glassButtonGradient}
                >
                  <View style={styles.glassButtonInner}>
                    {loading ? (
                      <Text style={styles.redeemButtonText}>Redeeming...</Text>
                    ) : (
                      <Text style={styles.redeemButtonText}>Redeem Code</Text>
                    )}
                  </View>
                </LinearGradient>
              </TouchableOpacity>
              </Animated.View>
            )}
          </ScrollView>
        </KeyboardAvoidingView>

        {/* Generate Affiliate Code Banner */}
        <Modal
          visible={showGenerateBanner}
          transparent
          animationType="fade"
          statusBarTranslucent
          onRequestClose={handleCloseGenerateBanner}
        >
          <TouchableOpacity
            style={styles.bannerOverlay}
            activeOpacity={1}
            onPress={handleCloseGenerateBanner}
          >
            <TouchableOpacity
              activeOpacity={1}
              onPress={(e) => e.stopPropagation()}
              style={styles.bannerTouchable}
            >
              <View style={styles.bannerContainer}>
                <View style={styles.bannerHeader}>
                  <Text style={styles.bannerTitle}>Affiliate Code</Text>
                  <TouchableOpacity
                    onPress={handleCloseGenerateBanner}
                    style={styles.bannerCloseBtn}
                    hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                  >
                    <Ionicons name="close" size={22} color={Theme.colors.textTertiary} />
                  </TouchableOpacity>
                </View>

                {fetchingCode ? (
                  <Text style={styles.bannerLoading}>Loading...</Text>
                ) : displayCode ? (
                  <View style={styles.bannerCodeSection}>
                    <Text style={styles.bannerCodeLabel}>Your code</Text>
                    <TouchableOpacity
                      style={styles.bannerCodeChip}
                      onPress={handleCopyDisplayCode}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.bannerCodeText}>{displayCode}</Text>
                      <Ionicons name="copy-outline" size={18} color={Theme.colors.lightGold} />
                    </TouchableOpacity>
                    <Text style={styles.bannerHint}>Tap to copy · Share to refer others</Text>
                    <View style={styles.bannerActions}>
                      <TouchableOpacity
                        style={styles.bannerDeleteBtn}
                        onPress={handleDeleteCode}
                        disabled={deletingCode}
                        activeOpacity={0.8}
                      >
                        <Text style={styles.bannerDeleteText}>{deletingCode ? 'Deleting...' : 'Delete & generate new'}</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.bannerDoneBtn, { marginLeft: 12 }]}
                        onPress={handleCloseGenerateBanner}
                        activeOpacity={0.8}
                      >
                        <Text style={styles.bannerDoneBtnText}>Done</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ) : (
                  <View style={styles.bannerFormSection}>
                    <TextInput
                      style={[styles.bannerInput, generateError && styles.bannerInputError]}
                      value={generateName}
                      onChangeText={(t) => {
                        setGenerateName(t);
                        setGenerateError(null);
                      }}
                      placeholder="Your name"
                      placeholderTextColor="rgba(255, 255, 255, 0.45)"
                      autoCapitalize="words"
                      autoCorrect={false}
                      editable={!generateLoading}
                    />
                    {generateError && (
                      <Text style={styles.bannerError}>{generateError}</Text>
                    )}
                    <TouchableOpacity
                      style={[
                        styles.bannerGenerateBtn,
                        (!generateName.trim() || generateLoading) && styles.bannerGenerateBtnDisabled,
                      ]}
                      onPress={handleGenerate}
                      disabled={!generateName.trim() || generateLoading}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.bannerGenerateText}>
                        {generateLoading ? 'Generating...' : 'Generate'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            </TouchableOpacity>
          </TouchableOpacity>
        </Modal>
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
    fontSize: 36,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.5,
    textAlign: 'center',
    flex: 1,
  },
  plusButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bannerOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: Theme.spacing.lg,
  },
  bannerTouchable: {
    width: '100%',
    maxWidth: 320,
  },
  bannerContainer: {
    backgroundColor: 'rgba(0, 30, 45, 0.95)',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    padding: Theme.spacing.lg,
  },
  bannerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: Theme.spacing.md,
  },
  bannerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
  },
  bannerCloseBtn: {
    padding: 4,
  },
  bannerLoading: {
    fontSize: 15,
    color: Theme.colors.textSecondary,
    textAlign: 'center',
    paddingVertical: Theme.spacing.lg,
  },
  bannerCodeSection: {
    paddingTop: Theme.spacing.xs,
  },
  bannerCodeLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: Theme.colors.textTertiary,
    marginBottom: 8,
  },
  bannerCodeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
    marginBottom: 8,
  },
  bannerCodeText: {
    fontSize: 22,
    fontWeight: '800',
    color: Theme.colors.lightGold,
    letterSpacing: 1.5,
    marginRight: 10,
  },
  bannerHint: {
    fontSize: 12,
    color: Theme.colors.textTertiary,
    marginBottom: Theme.spacing.md,
  },
  bannerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
  },
  bannerDeleteBtn: {
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  bannerDeleteText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FF6B6B',
  },
  bannerDoneBtn: {
    backgroundColor: 'rgba(0, 180, 219, 0.25)',
    paddingVertical: 10,
    paddingHorizontal: 20,
    borderRadius: 12,
  },
  bannerDoneBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: Theme.colors.white,
  },
  bannerFormSection: {
    paddingTop: Theme.spacing.xs,
  },
  bannerInput: {
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 16,
    fontSize: 16,
    fontWeight: '500',
    color: Theme.colors.textPrimary,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  bannerInputError: {
    borderColor: '#FF6B6B',
  },
  bannerError: {
    fontSize: 12,
    color: '#FF6B6B',
    marginBottom: 8,
  },
  bannerGenerateBtn: {
    backgroundColor: 'rgba(0, 180, 219, 0.3)',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 4,
  },
  bannerGenerateBtnDisabled: {
    opacity: 0.5,
  },
  bannerGenerateText: {
    fontSize: 16,
    fontWeight: '700',
    color: Theme.colors.white,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 120,
  },
  content: {
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.xl,
  },
  heroContainer: {
    alignItems: 'center',
    marginBottom: Theme.spacing.xl,
  },
  iconCircle: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: 2,
    borderColor: Theme.colors.lightGold,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Theme.spacing.lg,
    ...Theme.shadows.glass,
  },
  openingTitle: {
    fontSize: 36,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    textAlign: 'center',
    marginBottom: Theme.spacing.sm,
    letterSpacing: -0.5,
  },
  openingSubtitle: {
    fontSize: 22,
    fontWeight: '600',
    color: Theme.colors.lightGold,
    textAlign: 'center',
    opacity: 1,
  },
  inputCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    padding: Theme.spacing.md,
    marginBottom: Theme.spacing.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    ...Theme.shadows.glass,
  },
  inputCardError: {
    borderColor: '#FF6B6B',
    borderWidth: 1.5,
  },
  input: {
    backgroundColor: 'transparent',
    fontSize: 19,
    color: Theme.colors.textPrimary,
    fontWeight: '600',
    textAlign: 'center',
    paddingVertical: Theme.spacing.xs,
    paddingHorizontal: Theme.spacing.sm,
  },
  errorText: {
    fontSize: 13,
    fontWeight: '400',
    color: 'rgba(255, 107, 107, 0.9)',
    textAlign: 'center',
    marginTop: Theme.spacing.xs,
    marginBottom: Theme.spacing.sm,
  },
  redeemButton: {
    width: '100%',
    borderRadius: Theme.borderRadius.xl,
    borderWidth: 2,
    borderColor: 'rgba(34, 197, 94, 0.4)',
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    overflow: 'hidden',
    marginTop: Theme.spacing.md,
    shadowColor: '#22C55E',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.3,
    shadowRadius: 20,
    elevation: 15,
  },
  redeemButtonDisabled: {
    opacity: 0.5,
    borderColor: 'rgba(255, 255, 255, 0.2)',
  },
  glassButtonGradient: {
    width: '100%',
  },
  glassButtonInner: {
    paddingVertical: Theme.spacing.md - 2,
    paddingHorizontal: Theme.spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  redeemButtonText: {
    fontSize: 16,
    fontWeight: '700',
    color: Theme.colors.white,
    letterSpacing: 0.5,
  },
});

