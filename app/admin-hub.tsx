/**
 * Admin hub: code verification, then choose Review Issues or Affiliates.
 * Accessed via long-press on Support page.
 */
import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  KeyboardAvoidingView,
  ScrollView,
  Platform,
} from 'react-native';
import { alert } from '../utils/alert';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Animated, { useSharedValue, useAnimatedStyle, withTiming, Easing, runOnJS } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { Theme } from '../constants/Theme';
import { WaveAnimation } from '../components/WaveAnimation';
import { triggerLightPress } from '../utils/haptics';
import { getUserStorageKey } from '../utils/auth';

const API_URL = process.env.EXPO_PUBLIC_API_URL || '';

async function adminFetch(path: string, options: RequestInit): Promise<Response> {
  const opts = { ...options, cache: 'no-store' as RequestInit['cache'] };
  const withApi = `${API_URL}/api/admin${path}`;
  const res = await fetch(withApi, opts);
  if (res.status === 404) return fetch(`${API_URL}/admin${path}`, opts);
  return res;
}

export default function AdminHubScreen() {
  const router = useRouter();
  const opacity = useSharedValue(1);
  const scale = useSharedValue(1);

  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [requestSent, setRequestSent] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const goBack = () => router.back();
  const handleBack = () => {
    opacity.value = withTiming(0, { duration: 200, easing: Easing.in(Easing.cubic) });
    scale.value = withTiming(0.4, { duration: 200, easing: Easing.in(Easing.cubic) }, () => {
      'worklet';
      runOnJS(goBack)();
    });
  };

  const handleRequestCode = async () => {
    if (!API_URL || API_URL === 'https://your-api.com') {
      setError('API URL not configured');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await adminFetch('/request-admin-code', { method: 'POST', headers: { 'Content-Type': 'application/json' } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || `Error ${res.status}`);
        return;
      }
      setRequestSent(true);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Request failed');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyCode = async () => {
    if (!API_URL || API_URL === 'https://your-api.com') {
      setError('API URL not configured');
      return;
    }
    const trimmed = code.trim();
    if (!trimmed) {
      setError('Enter the code from the email');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await adminFetch('/verify-admin-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: trimmed }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Invalid or expired code');
        return;
      }
      if (data.token) {
        setAdminToken(data.token);
        setCode('');
        setRequestSent(false);
        setUnlocked(true);
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Verify failed');
    } finally {
      setLoading(false);
    }
  };

  const handleReviewIssues = () => {
    triggerLightPress();
    router.push({ pathname: '/admin-review-issues', params: { token: adminToken || '' } });
  };

  const handleAffiliates = () => {
    triggerLightPress();
    router.push({ pathname: '/admin-affiliate-dashboard', params: { token: adminToken || '' } });
  };

  const handleClearAllPayments = () => {
    triggerLightPress();
    alert(
      'Clear All Payments',
      'This will set all dollar amounts to $0 for renters (held) and owners (earnings). This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear All',
          style: 'destructive',
          onPress: async () => {
            if (!API_URL || API_URL === 'https://your-api.com') {
              alert('Error', 'API URL not configured');
              return;
            }
            setLoading(true);
            setError(null);
            try {
              const res = await adminFetch('/clear-all-payments', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-admin-key': adminToken || '' },
              });
              const data = await res.json().catch(() => ({}));
              if (!res.ok) {
                setError(data.error || `Error ${res.status}`);
                return;
              }
              // Clear local payout history for current user on this device
              try {
                const key = await getUserStorageKey('owner_payout_history');
                await AsyncStorage.removeItem(key);
              } catch (_) {}
              alert('Done', 'All payment data cleared. Renter held and owner earnings are now $0.');
            } catch (e: unknown) {
              setError(e instanceof Error ? e.message : 'Request failed');
            } finally {
              setLoading(false);
            }
          },
        },
      ]
    );
  };

  const fadeInStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ scale: scale.value }],
  }));

  return (
    <LinearGradient colors={Theme.gradients.miamiOcean as [string, string, string]} style={styles.container}>
      <Animated.View style={[styles.wrap, fadeInStyle]}>
        <SafeAreaView style={styles.safeArea}>
          <WaveAnimation />
          <View style={styles.header}>
            <TouchableOpacity style={styles.backButton} onPress={handleBack} activeOpacity={0.7}>
              <Ionicons name="arrow-back" size={24} color={Theme.colors.textPrimary} />
            </TouchableOpacity>
            <Text style={styles.headerTitle}>Admin</Text>
            <View style={styles.headerSpacer} />
          </View>

          <KeyboardAvoidingView
            style={styles.keyboard}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            keyboardVerticalOffset={80}
          >
            <ScrollView
              style={styles.keyboardInner}
              contentContainerStyle={styles.scrollContent}
              keyboardShouldPersistTaps="never"
              showsVerticalScrollIndicator={false}
            >
            {!unlocked ? (
              <View style={styles.unlockCard}>
                <View style={styles.unlockIconWrap}>
                  <Ionicons name="lock-closed" size={28} color="rgba(255,255,255,0.9)" />
                </View>
                <Text style={styles.sectionTitle}>Admin access</Text>
                <Text style={styles.hintText}>
                  A one-time code is sent only to wakelinkllc@gmail.com. Request a code, then enter it below.
                </Text>
                {!requestSent ? (
                  <TouchableOpacity
                    style={[styles.primaryButton, loading && styles.buttonDisabled]}
                    onPress={handleRequestCode}
                    disabled={loading}
                    activeOpacity={0.8}
                  >
                    {loading ? (
                      <ActivityIndicator color="#fff" size="small" />
                    ) : (
                      <>
                        <Ionicons name="mail-outline" size={20} color="#fff" style={styles.btnIcon} />
                        <Text style={styles.primaryButtonText}>Request code</Text>
                      </>
                    )}
                  </TouchableOpacity>
                ) : (
                  <>
                    <Text style={[styles.hintText, { marginBottom: 8 }]}>
                      Code sent to wakelinkllc@gmail.com. Check spam/junk.
                    </Text>
                    <TextInput
                      style={styles.input}
                      placeholder="Enter 6-digit code from email"
                      placeholderTextColor="rgba(255,255,255,0.4)"
                      value={code}
                      onChangeText={setCode}
                      keyboardType="number-pad"
                      maxLength={6}
                      autoCapitalize="none"
                      autoCorrect={false}
                    />
                    <TouchableOpacity
                      style={[styles.primaryButton, (loading || !code.trim()) && styles.buttonDisabled]}
                      onPress={handleVerifyCode}
                      disabled={loading || !code.trim()}
                      activeOpacity={0.8}
                    >
                      {loading ? (
                        <ActivityIndicator color="#fff" size="small" />
                      ) : (
                        <>
                          <Ionicons name="checkmark-circle-outline" size={20} color="#fff" style={styles.btnIcon} />
                          <Text style={styles.primaryButtonText}>Verify code</Text>
                        </>
                      )}
                    </TouchableOpacity>
                  </>
                )}
                {error ? <Text style={styles.errorText}>{error}</Text> : null}
              </View>
            ) : (
              <View style={styles.choiceSection}>
                <Text style={styles.sectionTitle}>Choose an option</Text>
                <TouchableOpacity style={styles.optionButton} onPress={handleReviewIssues} activeOpacity={0.8}>
                  <Ionicons name="warning-outline" size={28} color="rgba(255,255,255,0.9)" />
                  <View style={styles.optionTextWrap}>
                    <Text style={styles.optionTitle}>Review Issues</Text>
                    <Text style={styles.optionSubtitle}>Issue reports</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={20} color="rgba(255,255,255,0.5)" />
                </TouchableOpacity>
                <TouchableOpacity style={styles.optionButton} onPress={handleAffiliates} activeOpacity={0.8}>
                  <Ionicons name="stats-chart-outline" size={28} color="rgba(255,255,255,0.9)" />
                  <View style={styles.optionTextWrap}>
                    <Text style={styles.optionTitle}>Affiliates</Text>
                    <Text style={styles.optionSubtitle}>Owner earnings & referral payouts</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={20} color="rgba(255,255,255,0.5)" />
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.optionButton, styles.optionButtonDanger]}
                  onPress={handleClearAllPayments}
                  disabled={loading}
                  activeOpacity={0.8}
                >
                  <Ionicons name="trash-outline" size={28} color="rgba(255,150,150,0.95)" />
                  <View style={styles.optionTextWrap}>
                    <Text style={[styles.optionTitle, styles.optionTitleDanger]}>Clear All Payments</Text>
                    <Text style={styles.optionSubtitle}>Set renter held & owner earnings to $0</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={20} color="rgba(255,255,255,0.5)" />
                </TouchableOpacity>
                {error ? <Text style={styles.errorText}>{error}</Text> : null}
              </View>
            )}
            </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Animated.View>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  wrap: { flex: 1 },
  safeArea: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
    paddingBottom: Theme.spacing.sm,
  },
  backButton: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 24, fontWeight: '700', color: Theme.colors.textPrimary },
  headerSpacer: { width: 36 },
  keyboard: { flex: 1, paddingHorizontal: Theme.spacing.lg },
  keyboardInner: { flex: 1 },
  scrollContent: { flexGrow: 1, paddingBottom: 40 },
  unlockCard: {
    marginTop: 40,
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.xl,
    ...Theme.shadows.glass,
  },
  unlockIconWrap: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    marginBottom: Theme.spacing.md,
  },
  sectionTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    textAlign: 'center',
    marginBottom: Theme.spacing.sm,
  },
  hintText: {
    fontSize: 14,
    color: Theme.colors.textSecondary,
    textAlign: 'center',
    marginBottom: Theme.spacing.lg,
    lineHeight: 20,
  },
  primaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Theme.colors.primaryBlue,
    borderRadius: Theme.borderRadius.md,
    paddingVertical: 14,
    paddingHorizontal: 24,
    gap: 8,
  },
  buttonDisabled: { opacity: 0.6 },
  primaryButtonText: { fontSize: 16, fontWeight: '600', color: '#fff' },
  btnIcon: { marginRight: 4 },
  input: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: Theme.borderRadius.md,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    paddingVertical: 14,
    paddingHorizontal: 16,
    fontSize: 18,
    color: '#fff',
    marginBottom: Theme.spacing.md,
    textAlign: 'center',
  },
  errorText: {
    fontSize: 14,
    color: '#ff6b6b',
    textAlign: 'center',
    marginTop: Theme.spacing.md,
  },
  choiceSection: { marginTop: 40, gap: Theme.spacing.md },
  optionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.lg,
    ...Theme.shadows.glass,
    gap: Theme.spacing.md,
  },
  optionTextWrap: { flex: 1 },
  optionTitle: { fontSize: 18, fontWeight: '600', color: Theme.colors.textPrimary },
  optionSubtitle: { fontSize: 14, color: Theme.colors.textSecondary, marginTop: 2 },
  optionButtonDanger: { borderColor: 'rgba(255,100,100,0.4)' },
  optionTitleDanger: { color: 'rgba(255,180,180,0.95)' },
});
