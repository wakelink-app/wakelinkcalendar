import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import Animated, { useSharedValue, useAnimatedStyle, withTiming, Easing } from 'react-native-reanimated';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  AppState,
  AppStateStatus,
  RefreshControl,
  InteractionManager,
  Share,
} from 'react-native';
import { alert } from '../utils/alert';
import { copyToClipboard } from '../utils/clipboard';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useFocusEffect } from 'expo-router';
import * as Linking from 'expo-linking';
import { Theme } from '../constants/Theme';
import { WaveAnimation } from '../components/WaveAnimation';
import { AnimatedLoadingSpinner } from '../components/AnimatedLoadingSpinner';
import { stripeService } from '../services/stripeService';
import { supabase } from '../utils/supabase';
import {
  getLifetimePayoutsCache,
  setLifetimePayoutsCache,
  clearLifetimePayoutsCache,
  readLifetimePayoutsFromMemory,
} from '../utils/lifetimePayoutsCache';

interface Payout {
  id: string;
  amount: number;
  date: string;
  status: 'paid' | 'pending' | 'in_transit';
  requestId?: string;
  renterName?: string;
  method?: string;
}

function formatUsd2(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return '--';
  return `$${n.toFixed(2)}`;
}

function PayoutListSkeleton() {
  return (
    <>
      {[0, 1, 2, 3, 4].map((i) => (
        <View key={i} style={styles.payoutCard}>
          <View style={styles.payoutInfo}>
            <View style={styles.payoutLeft}>
              <View style={[styles.payoutIconContainer, styles.payoutSkeletonCircle]} />
              <View style={styles.payoutSkeletonTextCol}>
                <View style={[styles.payoutSkeletonLine, { width: '42%' }]} />
                <View style={[styles.payoutSkeletonLine, styles.payoutSkeletonLineShort]} />
              </View>
            </View>
            <View style={styles.payoutRight}>
              <View style={[styles.payoutSkeletonLine, styles.payoutSkeletonAmount]} />
              <View style={styles.payoutSkeletonBadge} />
            </View>
          </View>
        </View>
      ))}
    </>
  );
}

export default function EarningsScreen() {
  const router = useRouter();
  const [stripeAvailableBalance, setStripeAvailableBalance] = useState<number | null>(null);
  const [stripePendingBalance, setStripePendingBalance] = useState<number | null>(null);
  const [isEarningsLoaded, setIsEarningsLoaded] = useState(false);
  const [weeklyEarnings, setWeeklyEarnings] = useState(0);
  const [monthlyEarnings, setMonthlyEarnings] = useState(0);
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [loading, setLoading] = useState(false);
  const [stripeAccountId, setStripeAccountId] = useState<string | null>(null);
  const [isStripeOnboarded, setIsStripeOnboarded] = useState(false);
  const [isOnboarding, setIsOnboarding] = useState(false);
  const [isProcessingPayout, setIsProcessingPayout] = useState(false);
  const [isUnlinking, setIsUnlinking] = useState(false);
  const [isCheckingBankStatus, setIsCheckingBankStatus] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [payoutsExpanded, setPayoutsExpanded] = useState(false);
  const [loadingAllPayouts, setLoadingAllPayouts] = useState(false);
  /** True until the latest Recent Payouts fetch finishes (avoids empty state flash on first load). */
  const [payoutsListLoading, setPayoutsListLoading] = useState(true);
  const [chargesEnabled, setChargesEnabled] = useState(false);
  const [payoutsEnabled, setPayoutsEnabled] = useState(false);
  const [requirements, setRequirements] = useState<{
    currentlyDue: string[];
    eventuallyDue: string[];
    pastDue: string[];
  } | null>(null);
  const appStateRef = useRef(AppState.currentState);
  /** When true, refresh/focus reloads full payout history (Stripe pagination), not just the first page. */
  const payoutsExpandedRef = useRef(false);
  /** Incremented when user taps Show Less so a slow lifetime fetch cannot re-expand over the collapse. */
  const payoutsCollapseNonceRef = useRef(0);
  const [ownerAuthEmail, setOwnerAuthEmail] = useState<string | null>(null);
  const [isOpeningExpressDashboard, setIsOpeningExpressDashboard] = useState(false);

  // Fade-in animation for payouts content
  const payoutsOpacity = useSharedValue(0);
  const balanceAmountOpacity = useSharedValue(0);

  useEffect(() => {
    payoutsOpacity.value = withTiming(1, {
      duration: 300,
      easing: Easing.out(Easing.ease),
    });
  }, []);

  useEffect(() => {
    if (isEarningsLoaded) {
      balanceAmountOpacity.value = 0;
      balanceAmountOpacity.value = withTiming(1, {
        duration: 400,
        easing: Easing.out(Easing.ease),
      });
    }
  }, [isEarningsLoaded]);

  const payoutsAnimatedStyle = useAnimatedStyle(() => ({
    opacity: payoutsOpacity.value,
  }));

  const balanceAmountAnimatedStyle = useAnimatedStyle(() => ({
    opacity: balanceAmountOpacity.value,
  }));

  useEffect(() => {
    loadStripeAccount();
    loadEarningsData();
    loadPayouts(true);
  }, []);

  // Refresh once when screen gains focus (e.g., returning from Stripe)
  useFocusEffect(
    useCallback(() => {
      Promise.all([loadStripeAccount(), loadEarningsData(), loadPayouts(true)]);
    }, [])
  );

  // Handle deep links and app state changes to check bank status
  useEffect(() => {
    // Handle deep links when app is opened via deep link
    const handleDeepLink = async (event: { url: string }) => {
      const url = event.url;
      if (__DEV__) console.log('[Bank Status] Deep link:', url);
      
      // Check if this is a return from Stripe onboarding
      if (url.includes('stripe/return') || url.includes('stripe/refresh') || url.includes('owner-hub-earnings')) {
        Promise.all([loadStripeAccount(), loadEarningsData(), loadPayouts(true)]);
      }
    };

    // Get initial URL if app was opened via deep link
    Linking.getInitialURL().then((url) => {
      if (url) {
        handleDeepLink({ url });
      }
    });

    // Listen for deep links while app is running
    const subscription = Linking.addEventListener('url', handleDeepLink);

    // Handle app state changes (when app comes to foreground)
    const handleAppStateChange = (nextAppState: AppStateStatus) => {
      if (
        appStateRef.current.match(/inactive|background/) &&
        nextAppState === 'active'
      ) {
        Promise.all([loadStripeAccount(), loadEarningsData(), loadPayouts(true)]);
      }
      appStateRef.current = nextAppState;
    };

    const appStateSubscription = AppState.addEventListener('change', handleAppStateChange);

    return () => {
      subscription.remove();
      appStateSubscription.remove();
    };
  }, []);

  const loadStripeAccount = async () => {
    try {
      setIsCheckingBankStatus(true);
      
      // ALWAYS check from backend - never trust local cache
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        setOwnerAuthEmail(null);
        setIsStripeOnboarded(false);
        setIsCheckingBankStatus(false);
        return;
      }

      setOwnerAuthEmail(user.email ?? null);

      // Use new backend endpoint that checks by userId
      const status = await stripeService.getAccountStatusByUserId(user.id);
      
      if (status) {
        // Backend returns status even if no account (with accountId: null)
        if (status.accountId) {
          setStripeAccountId(status.accountId);
          
          // Use backend's isOnboarded (which is isFullyOnboarded = chargesEnabled && payoutsEnabled)
          // Do NOT check detailsSubmitted - payouts can be disabled even after details are submitted
          const isFullyOnboarded = status.isOnboarded === true;
          setIsStripeOnboarded(isFullyOnboarded);
          setChargesEnabled(status.chargesEnabled || false);
          setPayoutsEnabled(status.payoutsEnabled || false);
          
          // Store requirements for KYC detection
          if (status.requirements) {
            setRequirements({
              currentlyDue: status.requirements.currentlyDue || [],
              eventuallyDue: status.requirements.eventuallyDue || [],
              pastDue: status.requirements.pastDue || [],
            });
            
            if (__DEV__) {
              console.log('[Bank Status]', status.accountId, 'chargesEnabled:', status.chargesEnabled, 'payoutsEnabled:', status.payoutsEnabled);
            }
          } else {
            setRequirements(null);
          }
          
          // Update local cache only if actually fully onboarded
          if (isFullyOnboarded) {
            await stripeService.markOnboardingComplete();
          } else {
            // Clear incorrect cache
            await stripeService.clearOnboardingStatus();
          }
        } else {
          // No account exists (backend returned accountId: null)
          setStripeAccountId(null);
          setIsStripeOnboarded(false);
          setChargesEnabled(false);
          setPayoutsEnabled(false);
          setRequirements(null);
        }
      } else {
        setStripeAccountId(null);
        setIsStripeOnboarded(false);
        setChargesEnabled(false);
        setPayoutsEnabled(false);
        setRequirements(null);
      }
    } catch (error) {
      if (__DEV__) console.error('[Bank Status] Error:', error);
      setIsStripeOnboarded(false);
    } finally {
      setIsCheckingBankStatus(false);
    }
  };

  // Pull-to-refresh handler
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        loadStripeAccount(),
        loadEarningsData(),
        loadPayouts(true),
      ]);
    } catch (error) {
      console.error('[Refresh] Error refreshing data:', error);
    } finally {
      setRefreshing(false);
    }
  }, []);

  const openStripeExpressShareMenu = useCallback(() => {
    const email = ownerAuthEmail?.trim() ?? '';
    const expressUrl = stripeService.getStripeExpressSelfServeLoginUrl(email || null);

    const doShare = async () => {
      try {
        await Share.share({
          message: expressUrl,
          url: expressUrl,
        });
      } catch {
        // dismissed
      }
    };

    const doCopy = async () => {
      const ok = await copyToClipboard(expressUrl);
      if (ok) {
        alert('Copied successfully', 'Stripe Express link is on your clipboard.', [{ text: 'OK' }], {
          autoDismissAfterMs: 1500,
        });
      } else {
        alert('Copy failed', 'Try Share instead.');
      }
    };

    alert(
      'Stripe Express link',
      'Copy or share the sign-in page URL (AirDrop and more appear under Share).',
      [
        { text: 'Share', onPress: doShare },
        { text: 'Copy link', onPress: doCopy },
        { text: 'Cancel', style: 'cancel' },
      ]
    );
  }, [ownerAuthEmail]);

  const handlePayoutPress = async () => {
    try {
      // If bank is not linked, open Stripe Connect directly
      if (!stripeAccountId || !isStripeOnboarded) {
        await startStripeOnboarding();
        return;
      }

      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        alert('Error', 'Please sign in to cash out.');
        return;
      }

      // Fetch fresh balance before checking (avoids stale state)
      const freshBal = await stripeService.getConnectAccountBalance(user.id);
      const available = (typeof freshBal?.available === 'number' ? freshBal.available : stripeAvailableBalance) ?? 0;
      if (Math.round(available * 100) < 100) {
        const pending = freshBal?.pending ?? stripePendingBalance ?? 0;
        const msg = pending >= 0.01
          ? 'Pending money in check. Try cash out again once funds move to Available.'
          : 'You need funds in Available before you can cash out.';
        alert('No payout available', msg);
        return;
      }

      // Update state with fresh balance so confirmation shows correct amount
      setStripeAvailableBalance(available);
      await processPayout(available);
    } catch (err) {
      console.error('[Payout] handlePayoutPress error:', err);
      alert('Error', err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    }
  };

  const startStripeOnboarding = async () => {
    try {
      setIsOnboarding(true);
      
      // Get user email and ID for Stripe Connect Express onboarding
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        throw new Error('User not authenticated');
      }
      const userEmail = user.email || undefined;
      const userId = user.id;

      try {
        // First, check database for existing account (source of truth)
        let accountId = stripeAccountId;
        
        // If no account in state, try to get from service (checks AsyncStorage as fallback)
        if (!accountId) {
          accountId = await stripeService.getConnectedAccountId();
        }

        // If still no account, create one
        if (!accountId) {
          console.log('[Onboarding] Creating new Stripe Connect account...');
          const account = await stripeService.createConnectAccount(userEmail);
          if (!account) {
            throw new Error('Failed to create Stripe account. Please try again.');
          }
          accountId = account.accountId;
          setStripeAccountId(accountId); // Update state immediately
        }

        // Get account link URL - always create fresh link with proper deep links
        const returnUrl = 'wakelink://stripe/return';
        const refreshUrl = 'wakelink://stripe/refresh';
        const accountLinkUrl = await stripeService.createAccountLink(accountId, refreshUrl, returnUrl);
        
        if (!accountLinkUrl) {
          throw new Error('Failed to create account link. Please check your backend API configuration.');
        }

        if (__DEV__) {
          console.log('[Stripe Connect] Opening onboarding userId:', userId, 'accountId:', accountId);
        }

        // Open browser - this will redirect back to app when done
        await stripeService.openOnboardingUrl(accountLinkUrl);
        
        // Status will be automatically checked when user returns via useFocusEffect
        // Reset button state after a short delay to allow browser to open
        setTimeout(() => {
          setIsOnboarding(false);
        }, 1000);

      } catch (error: any) {
        if (__DEV__) console.error('[Stripe Connect] Onboarding error:', error);
        alert(
          'Error',
          error?.message || 'Failed to start bank account linking. Please try again.',
          [{ text: 'OK' }]
        );
        setIsOnboarding(false);
      }
    } catch (error: any) {
      if (__DEV__) console.error('[Stripe Connect] Fatal error:', error);
      alert(
        'Error',
        error?.message || 'Failed to start account linking. Please try again.',
        [{ text: 'OK' }]
      );
      setIsOnboarding(false);
    }
  };

  const processPayout = async (availableAmount?: number) => {
    if (!stripeAccountId) return;
    const available = availableAmount ?? stripeAvailableBalance ?? 0;
    if (Math.round(available * 100) < 100) return;

    let user: { id: string } | null = null;
    try {
      const res = await supabase.auth.getUser();
      user = res.data?.user ?? null;
    } catch (authErr) {
      console.error('[Payout] Auth error:', authErr);
      alert('Error', 'User not found');
      return;
    }
    if (!user) {
      alert('Error', 'User not found');
      return;
    }

    if (__DEV__) {
      console.log('[Payout Debug] ownerId:', user.id, 'available:', available, 'payoutsEnabled:', payoutsEnabled);
    }

    const amountStr = available.toLocaleString();

    alert(
      'Cash Out',
      `Transfer $${amountStr} from your balance to your linked bank account?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Cash Out',
          onPress: async () => {
            try {
              setIsProcessingPayout(true);

              const result = await stripeService.createPayoutFromBalance(user!.id);

              if (result.success && result.amount != null) {
                const payoutAmountStr = typeof result.amount === 'number' && !isNaN(result.amount)
                  ? result.amount.toLocaleString()
                  : '0';

                alert(
                  'Cash Out Successful',
                  `$${payoutAmountStr} has been sent to your bank account.\n\n• Check "Recent Payouts" below to see it\n• Funds arrive in 1-2 business days`,
                  [{ text: 'OK' }]
                );

                InteractionManager.runAfterInteractions(() => {
                  Promise.all([
                    loadEarningsData(),
                    loadPayouts(true),
                  ]).catch((e) => console.warn('[Payout] Refresh error:', e));
                });
                return;
              }

              if (result.code === 'NO_AVAILABLE_BALANCE' || (result.error && result.error.toLowerCase().includes('no available funds'))) {
                alert(
                  'No payout available',
                  'No available funds to cash out.'
                );
                return;
              }

              if (result.code === 'NO_CONNECTED_ACCOUNT' || result.code === 'PAYOUTS_NOT_ENABLED') {
                alert(
                  'Bank setup incomplete',
                  'Finish your payout setup before cashing out.'
                );
                return;
              }

              alert(
                'Error',
                result.error || 'Failed to cash out. Please try again.'
              );
            } catch (error: unknown) {
              const errMsg = error instanceof Error ? error.message : 'Failed to cash out. Please try again.';
              console.error('[Payout] Error:', error);
              alert('Error', errMsg);
            } finally {
              setIsProcessingPayout(false);
            }
          },
        },
      ]
    );
  };

  const loadEarningsData = async () => {
    try {
      setIsEarningsLoaded(false);
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        setStripeAvailableBalance(null);
        setStripePendingBalance(null);
        setWeeklyEarnings(0);
        setMonthlyEarnings(0);
        setIsEarningsLoaded(true);
        return;
      }

      // Fetch real Stripe connected account balance (source of truth)
      const stripeBal = await stripeService.getConnectAccountBalance(user.id);
      const available = stripeBal?.available ?? null;
      const pending = stripeBal?.pending ?? null;
      setStripeAvailableBalance(available);
      setStripePendingBalance(pending);

      // This week / This month: sum of owner_payout_amount (75% share) only - NOT total revenue
      const now = new Date();
      const dayOfWeek = now.getDay();
      const weekStart = new Date(now);
      weekStart.setDate(now.getDate() - dayOfWeek);
      weekStart.setHours(0, 0, 0, 0);
      const weekStartStr = weekStart.toISOString();
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
      const nextMonthStart = new Date(now.getFullYear(), now.getMonth() + 1, 1);
      const monthStartStr = monthStart.toISOString();
      const nextMonthStartStr = nextMonthStart.toISOString();

      // Only completed rides: payment_transferred_at can be set before the ride ends (e.g. capture),
      // so we must not count in_progress / confirmed rows toward this week / month.
      const [legacyResult, instantResult] = await Promise.all([
        supabase
          .from('booking_requests')
          .select('owner_payout_amount, payment_transferred_at')
          .eq('claimed_by_owner_id', user.id)
          .eq('status', 'COMPLETED')
          .in('payment_status', ['paid_out', 'pending_payout'])
          .not('payment_transferred_at', 'is', null),
        supabase
          .from('bookings')
          .select('owner_payout_amount, payment_transferred_at')
          .eq('owner_id', user.id)
          .eq('status', 'completed')
          .in('payment_status', ['paid_out', 'pending_payout'])
          .not('payment_transferred_at', 'is', null),
      ]);

      const legacyRows = legacyResult.data || [];
      const instantRows = instantResult.data || [];
      let weeklyTotal = 0;
      let monthlyTotal = 0;
      for (const b of legacyRows) {
        const amt = Number(b.owner_payout_amount) || 0;
        const ts = b.payment_transferred_at;
        if (!ts) continue;
        if (ts >= weekStartStr) weeklyTotal += amt;
        if (ts >= monthStartStr && ts < nextMonthStartStr) monthlyTotal += amt;
      }
      for (const b of instantRows) {
        const ridePayout = Number(b.owner_payout_amount) || 0;
        const rideTs = b.payment_transferred_at;
        if (rideTs) {
          if (rideTs >= weekStartStr) weeklyTotal += ridePayout;
          if (rideTs >= monthStartStr && rideTs < nextMonthStartStr) monthlyTotal += ridePayout;
        }
      }

      setWeeklyEarnings(weeklyTotal);
      setMonthlyEarnings(monthlyTotal);
      setIsEarningsLoaded(true);
    } catch (error) {
      console.error('Error loading earnings data:', error);
      setIsEarningsLoaded(true);
    }
  };

  const RECENT_PAYOUTS_VISIBLE = 5;

  const mapStripePayoutRows = (
    rows: Awaited<ReturnType<typeof stripeService.getConnectAccountPayouts>>
  ): Payout[] =>
    rows.map((p) => ({
      id: p.id,
      amount: p.amount,
      date: p.date,
      status: (p.status === 'paid' ? 'paid' : p.status === 'in_transit' ? 'in_transit' : 'pending') as
        | 'paid'
        | 'pending'
        | 'in_transit',
      requestId: p.id,
      renterName: 'Payout',
      method: p.method,
    }));

  const applyLifetimePayoutsUi = (payoutList: Payout[], showShortfallAlerts: boolean) => {
    const n = payoutList.length;
    setPayouts(payoutList);
    if (n > RECENT_PAYOUTS_VISIBLE) {
      payoutsExpandedRef.current = true;
      setPayoutsExpanded(true);
    } else {
      payoutsExpandedRef.current = false;
      setPayoutsExpanded(false);
      if (showShortfallAlerts) {
        if (n === 0) {
          alert('Payouts', 'No payouts yet.', [{ text: 'OK' }]);
        } else {
          alert('Payouts', 'You are already seeing all your payouts.', [{ text: 'OK' }]);
        }
      }
    }
  };

  const revalidateLifetimePayoutsInBackground = async (userId: string) => {
    try {
      const payoutsData = await stripeService.getConnectAccountPayouts(userId, { fetchAllPages: true });
      const payoutList = mapStripePayoutRows(payoutsData);
      await setLifetimePayoutsCache(userId, payoutList);
      // Only merge data — do not call applyLifetimePayoutsUi (it collapses n<=5 and feels like "tap did nothing").
      setPayouts(payoutList);
    } catch (e) {
      if (__DEV__) console.warn('[Lifetime payouts] Background refresh failed:', e);
    }
  };

  const loadPayouts = async (skipLoadingState = false): Promise<Payout[]> => {
    setPayoutsListLoading(true);
    try {
      if (!skipLoadingState) setLoading(true);
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        setPayouts([]);
        return [];
      }

      // Fetch actual Stripe payouts (connected account → bank) - real payout records only
      const fetchAllPages = payoutsExpandedRef.current;
      const payoutsData = await stripeService.getConnectAccountPayouts(user.id, { fetchAllPages });
      const payoutList = mapStripePayoutRows(payoutsData);
      setPayouts(payoutList);
      if (fetchAllPages) {
        await setLifetimePayoutsCache(user.id, payoutList);
      }
      return payoutList;
    } catch (error) {
      console.error('Error loading payouts:', error);
      return [];
    } finally {
      setPayoutsListLoading(false);
      if (!skipLoadingState) setLoading(false);
    }
  };

  const loadLifetimePayouts = async () => {
    if (loadingAllPayouts) return;

    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      alert('Error', 'Please sign in to view payouts.', [{ text: 'OK' }]);
      return;
    }

    const fromMem = readLifetimePayoutsFromMemory(user.id);
    if (fromMem !== undefined) {
      if (fromMem.length > 0 && fromMem.length <= RECENT_PAYOUTS_VISIBLE) {
        alert('Payouts', 'You are already seeing all your payouts.', [{ text: 'OK' }]);
      }
      applyLifetimePayoutsUi(fromMem as Payout[], fromMem.length === 0);
      void revalidateLifetimePayoutsInBackground(user.id);
      return;
    }

    const cached = await getLifetimePayoutsCache(user.id);
    if (cached !== null) {
      if (cached.length > 0 && cached.length <= RECENT_PAYOUTS_VISIBLE) {
        alert('Payouts', 'You are already seeing all your payouts.', [{ text: 'OK' }]);
      }
      applyLifetimePayoutsUi(cached as Payout[], cached.length === 0);
      void revalidateLifetimePayoutsInBackground(user.id);
      return;
    }

    setLoadingAllPayouts(true);
    const nonceAtStart = payoutsCollapseNonceRef.current;
    try {
      payoutsExpandedRef.current = true;
      const payoutList = await loadPayouts(true);
      if (payoutsCollapseNonceRef.current !== nonceAtStart) {
        setPayouts(payoutList);
        payoutsExpandedRef.current = false;
        setPayoutsExpanded(false);
      } else {
        applyLifetimePayoutsUi(payoutList, true);
      }
    } catch (e) {
      console.error('Error loading full payout history:', e);
      payoutsExpandedRef.current = false;
      setPayoutsExpanded(false);
    } finally {
      setLoadingAllPayouts(false);
    }
  };

  const onShowLessPayouts = useCallback(() => {
    payoutsCollapseNonceRef.current += 1;
    payoutsExpandedRef.current = false;
    setPayoutsExpanded(false);
  }, []);

  const visiblePayouts = useMemo(
    () => (payoutsExpanded ? payouts : payouts.slice(0, RECENT_PAYOUTS_VISIBLE)),
    [payoutsExpanded, payouts]
  );
  /** Shown whenever collapsed and bank status is known (empty + not onboarded still needs a tap target). */
  const canShowLifetimePayoutsCta = !payoutsExpanded && !isCheckingBankStatus;

  // Total Earnings = connected account available balance (real Stripe data)
  const totalEarnings = stripeAvailableBalance ?? 0;
  const cashOutAmount = stripeAvailableBalance ?? 0;
  // Enable when: not loading, and (not onboarded → Finish Bank Setup) or (onboarded + data loaded → Cash Out)
  const canCashOut = !isProcessingPayout && !isOnboarding && !isCheckingBankStatus && (!isStripeOnboarded || isEarningsLoaded);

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
            activeOpacity={0.7}
          >
            <Ionicons name="arrow-back" size={24} color="#FFFFFF" />
          </TouchableOpacity>
          <Text style={styles.title}>Earnings & Payouts</Text>
          <TouchableOpacity
            onPress={() => {
              setRefreshing(true);
              Promise.all([loadStripeAccount(), loadEarningsData(), loadPayouts(true)]).finally(() => setRefreshing(false));
            }}
            style={styles.reloadButton}
            disabled={refreshing}
            activeOpacity={0.7}
          >
            <Ionicons name="refresh" size={24} color="#FFFFFF" />
          </TouchableOpacity>
        </View>

        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor="#FFFFFF"
              colors={['#00B4DB']}
            />
          }
        >
          {/* Identity Verification or Finish Bank Setup Banner */}
          {!isCheckingBankStatus && !isStripeOnboarded && chargesEnabled && !payoutsEnabled && (() => {
            // Compute missing requirements
            const missing = requirements ? [
              ...(requirements.currentlyDue || []),
              ...(requirements.pastDue || []),
              ...(requirements.eventuallyDue || [])
            ] : [];
            
            // Check if KYC fields are required
            const kycFields = ['individual.dob.day', 'individual.dob.month', 'individual.dob.year', 'individual.ssn_last_4'];
            const requiresKYC = missing.some(req => kycFields.includes(req));
            
            if (requiresKYC) {
              // Get the specific missing KYC fields
              const missingKYCFields = missing.filter(req => kycFields.includes(req));
              const kycFieldNames: { [key: string]: string } = {
                'individual.dob.day': 'Date of Birth (Day)',
                'individual.dob.month': 'Date of Birth (Month)',
                'individual.dob.year': 'Date of Birth (Year)',
                'individual.ssn_last_4': 'Last 4 digits of SSN',
              };
              const missingKYCNames = missingKYCFields.map(field => kycFieldNames[field] || field);
              
              return (
                <View style={styles.identityVerificationBanner}>
                  <View style={styles.identityVerificationHeader}>
                    <Ionicons name="shield-checkmark-outline" size={20} color="#00B4DB" />
                    <Text style={styles.identityVerificationTitle}>Identity Verification Required</Text>
                  </View>
                  <Text style={styles.identityVerificationText}>
                    Stripe requires identity verification before enabling payouts. This is a secure Stripe step.
                  </Text>
                  <View style={styles.missingInfoSection}>
                    <Text style={styles.missingInfoTitle}>Additional info needed:</Text>
                    {missingKYCNames.map((name, idx) => (
                      <Text key={idx} style={styles.missingInfoItem}>• {name}</Text>
                    ))}
                  </View>
                  <TouchableOpacity
                    style={styles.verifyButton}
                    onPress={startStripeOnboarding}
                    disabled={isOnboarding}
                    activeOpacity={0.8}
                  >
                    {isOnboarding ? (
                      <AnimatedLoadingSpinner size={16} color="#FFFFFF" />
                    ) : (
                      <Ionicons name="shield-checkmark" size={16} color="#FFFFFF" />
                    )}
                    <Text style={styles.verifyButtonText}>
                      {isOnboarding ? 'Opening...' : 'Verify with Stripe'}
                    </Text>
                  </TouchableOpacity>
                  <Text style={styles.thenRefreshText}>Then refresh page</Text>
                </View>
              );
            }
            
            // Otherwise show "Finish Bank Setup" banner
            return (
              <View style={styles.almostReadyBanner}>
                <View style={styles.almostReadyHeader}>
                  <Ionicons name="card-outline" size={20} color="#00B4DB" />
                  <Text style={styles.almostReadyTitle}>Finish Bank Setup</Text>
                </View>
                <Text style={styles.almostReadyText}>
                  Complete your bank account setup to enable payouts.
                </Text>
                <Text style={styles.almostReadySubtext}>
                  Tap "Finish Bank Setup" below to connect your bank account.
                </Text>
                <Text style={styles.almostReadyRefreshText}>Then refresh page</Text>
              </View>
            );
          })()}

          {/* Main Balance Card */}
          <View style={styles.balanceCard}>
            <Text style={styles.balanceLabel}>Available Balance</Text>
            {isEarningsLoaded ? (
              <>
                <Animated.Text style={[styles.balanceAmount, balanceAmountAnimatedStyle]}>
                  {stripeAvailableBalance !== null || stripePendingBalance != null
                    ? formatUsd2(stripeAvailableBalance ?? 0)
                    : '--'}
                </Animated.Text>
                {stripePendingBalance != null && stripePendingBalance >= 0.01 && (
                  <Text style={styles.pendingBalanceText}>Pending money in check</Text>
                )}
              </>
            ) : (
              <Text style={styles.balanceAmount}>--</Text>
            )}
            
            {/* Bank Status */}
            {!isCheckingBankStatus && (
              <>
                <View style={[
                  styles.bankStatusBadge,
                  isStripeOnboarded ? styles.bankStatusBadgeLinked : styles.bankStatusBadgeNotLinked
                ]}>
                  <Ionicons 
                    name={isStripeOnboarded ? "checkmark-circle" : "alert-circle"} 
                    size={16} 
                    color={isStripeOnboarded ? '#00FF88' : '#FF3366'} 
                  />
                  <Text style={[
                    styles.bankStatusText,
                    isStripeOnboarded ? styles.bankStatusTextLinked : styles.bankStatusTextNotLinked
                  ]}>
                    {isStripeOnboarded ? 'Bank Linked' : 'Bank Not Linked'}
                  </Text>
                </View>
                {!isStripeOnboarded && (
                  <>
                    <Text style={styles.bankStatusHelpText}>
                      Tap "Finish Bank Setup" below to complete the secure Stripe form. You'll need to provide your bank account details to receive payouts.
                    </Text>
                    <Text style={styles.bankStatusThenRefresh}>Then refresh page</Text>
                  </>
                )}
              </>
            )}
            
            {/* Payout Button */}
            <TouchableOpacity
              style={[
                styles.payoutButton,
                !canCashOut && styles.payoutButtonDisabled
              ]}
              onPress={handlePayoutPress}
              activeOpacity={0.8}
              disabled={!canCashOut}
            >
              {isProcessingPayout || isOnboarding ? (
                <AnimatedLoadingSpinner size={20} color="#FFFFFF" />
              ) : !isCheckingBankStatus && (
                <Ionicons 
                  name={!isStripeOnboarded ? "card-outline" : "cash"} 
                  size={20} 
                  color="#FFFFFF" 
                />
              )}
              <Text style={styles.payoutButtonText}>
                {isProcessingPayout 
                  ? 'Processing...' 
                  : isOnboarding 
                  ? 'Connecting...' 
                  : isCheckingBankStatus
                  ? 'Checking...'
                  : !isStripeOnboarded
                  ? 'Finish Bank Setup'
                  : 'Cash Out'}
              </Text>
            </TouchableOpacity>
            {/* Render last so touches win over full-width balance text (sibling z-order). */}
            {isStripeOnboarded && (
              <TouchableOpacity
                style={styles.unlinkButton}
                hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}
                onPress={() => {
                  alert(
                    'Unlink Bank',
                    'Are you sure you want to unlink your bank account? You can link a different bank later.',
                    [
                      { text: 'Cancel', style: 'cancel' },
                      {
                        text: 'Unlink',
                        style: 'destructive',
                        onPress: async () => {
                          const { data: { user } } = await supabase.auth.getUser();
                          if (!user) return;
                          setIsUnlinking(true);
                          try {
                            const result = await stripeService.unlinkAccount(user.id);
                            if (result.success) {
                              clearLifetimePayoutsCache(user.id);
                              setStripeAccountId(null);
                              setIsStripeOnboarded(false);
                              setChargesEnabled(false);
                              setPayoutsEnabled(false);
                              setRequirements(null);
                              await loadStripeAccount();
                              alert('Done', 'Bank account unlinked. You can link a new bank anytime.');
                            } else {
                              alert('Error', result.error || 'Failed to unlink');
                            }
                          } catch (e) {
                            alert('Error', e instanceof Error ? e.message : 'Failed to unlink');
                          } finally {
                            setIsUnlinking(false);
                          }
                        },
                      },
                    ]
                  );
                }}
                disabled={isUnlinking}
                activeOpacity={0.7}
                accessibilityLabel="Bank options"
              >
                <Ionicons name="ellipsis-vertical" size={22} color={Theme.colors.textSecondary} />
              </TouchableOpacity>
            )}
          </View>

          {/* Stripe Express — only after bank is linked */}
          {isStripeOnboarded && !isCheckingBankStatus && (
            <View style={styles.stripeExpressCard}>
              <View style={styles.stripeExpressHeadRow}>
                <Ionicons name="wallet-outline" size={18} color="#635BFF" />
                <Text style={styles.stripeExpressHeadline} numberOfLines={2}>
                  Track payments with Stripe
                </Text>
                <TouchableOpacity
                  style={styles.stripeExpressMenuBtn}
                  onPress={openStripeExpressShareMenu}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  accessibilityLabel="Share or copy Stripe reminder"
                  activeOpacity={0.7}
                >
                  <Ionicons name="ellipsis-vertical" size={20} color={Theme.colors.textSecondary} />
                </TouchableOpacity>
              </View>
              {!!ownerAuthEmail?.trim() ? (
                <Text style={styles.stripeExpressSub} numberOfLines={2}>
                  <Text style={styles.stripeExpressSubMuted}>Sign in with </Text>
                  <Text style={styles.stripeExpressEmail}>{ownerAuthEmail.trim()}</Text>
                </Text>
              ) : (
                <Text style={styles.stripeExpressSubMuted}>
                  Sign in on the next screen with the email you used for payouts.
                </Text>
              )}
              <TouchableOpacity
                style={[
                  styles.stripeExpressButton,
                  isOpeningExpressDashboard && styles.stripeExpressButtonDisabled,
                ]}
                activeOpacity={0.85}
                disabled={isOpeningExpressDashboard}
                onPress={async () => {
                  const { data: { user } } = await supabase.auth.getUser();
                  if (!user) {
                    alert('Sign in required', 'Please sign in to open Stripe.');
                    return;
                  }
                  const email = (user.email ?? ownerAuthEmail)?.trim() || null;
                  setIsOpeningExpressDashboard(true);
                  try {
                    const result = await stripeService.openExpressDashboard({
                      userId: user.id,
                      connectAccountId: stripeAccountId,
                      fallbackEmail: email,
                    });
                    if (!result.ok) {
                      alert('Could not open Stripe', result.error || 'Try again in a moment.');
                    }
                  } finally {
                    setIsOpeningExpressDashboard(false);
                  }
                }}
              >
                {isOpeningExpressDashboard ? (
                  <AnimatedLoadingSpinner size={14} color="#FFFFFF" />
                ) : (
                  <Ionicons name="open-outline" size={15} color="#FFFFFF" />
                )}
                <Text style={styles.stripeExpressButtonText}>
                  {isOpeningExpressDashboard ? 'Opening…' : 'Open Stripe'}
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Stats Cards */}
          <View style={styles.statsGrid}>
            <View style={styles.statCard}>
              <View style={styles.statHeader}>
                <Ionicons name="trending-up" size={20} color="#00B4DB" />
                <Text style={styles.statLabel}>This Week</Text>
              </View>
              {isEarningsLoaded ? (
                <Animated.Text style={[styles.statAmount, balanceAmountAnimatedStyle]}>
                  {formatUsd2(weeklyEarnings)}
                </Animated.Text>
              ) : (
                <Text style={styles.statAmount}>--</Text>
              )}
            </View>
            <View style={styles.statCard}>
              <View style={styles.statHeader}>
                <Ionicons name="calendar" size={20} color="#00B4DB" />
                <Text style={styles.statLabel}>This Month</Text>
              </View>
              {isEarningsLoaded ? (
                <Animated.Text style={[styles.statAmount, balanceAmountAnimatedStyle]}>
                  {formatUsd2(monthlyEarnings)}
                </Animated.Text>
              ) : (
                <Text style={styles.statAmount}>--</Text>
              )}
            </View>
          </View>

          {/* Payouts Section */}
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>
                {payoutsExpanded ? 'All Payouts' : 'Recent Payouts'}
              </Text>
              {canShowLifetimePayoutsCta && (
                <TouchableOpacity
                  onPress={loadLifetimePayouts}
                  disabled={loadingAllPayouts}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.viewAllText, loadingAllPayouts && styles.viewAllTextDimmed]}>
                    Lifetime payouts
                  </Text>
                </TouchableOpacity>
              )}
              {payoutsExpanded && (
                <TouchableOpacity onPress={onShowLessPayouts} activeOpacity={0.7}>
                  <Text style={styles.viewAllText}>Show Less</Text>
                </TouchableOpacity>
              )}
            </View>

          {/* Payouts List */}
          {loadingAllPayouts || (payoutsListLoading && payouts.length === 0) ? (
            <Animated.View style={payoutsAnimatedStyle}>
              <PayoutListSkeleton />
            </Animated.View>
          ) : payouts.length === 0 ? (
            <Animated.View style={payoutsAnimatedStyle}>
              <View style={styles.emptyContainer}>
                <Ionicons name="cash-outline" size={48} color={Theme.colors.textSecondary} />
                <Text style={styles.emptyText}>No payouts yet</Text>
                <Text style={styles.emptySubtext}>Cash outs will appear here</Text>
              </View>
            </Animated.View>
          ) : (
            <Animated.View style={payoutsAnimatedStyle}>
              {visiblePayouts.map((payout) => (
                <View key={payout.id} style={styles.payoutCard}>
                  <View style={styles.payoutInfo}>
                    <View style={styles.payoutLeft}>
                      <View style={styles.payoutIconContainer}>
                        <Ionicons
                          name={payout.status === 'paid' ? 'checkmark-circle' : 'time-outline'}
                          size={20}
                          color={payout.status === 'paid' ? '#00FF88' : '#FFD700'}
                        />
                      </View>
                      <View>
                        <Text style={styles.payoutLabel}>
                          {payout.renterName || 'Payout'}
                        </Text>
                        <Text style={styles.payoutDate}>{payout.date}</Text>
                      </View>
                    </View>
                    <View style={styles.payoutRight}>
                      <Text style={styles.payoutAmount}>${payout.amount.toLocaleString()}</Text>
                      <View style={[
                        styles.statusBadge,
                        payout.status === 'paid' && styles.statusBadgePaid
                      ]}>
                        <Text style={[
                          styles.statusBadgeText,
                          payout.status === 'paid' && styles.statusBadgeTextPaid
                        ]}>
                          {payout.status === 'paid' ? 'Paid' : payout.status === 'in_transit' ? 'In Transit' : 'Pending'}
                        </Text>
                      </View>
                    </View>
                  </View>
                </View>
              ))}
            </Animated.View>
          )}
          </View>
        </ScrollView>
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
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
    paddingBottom: Theme.spacing.sm,
  },
  backButton: {
    padding: Theme.spacing.xs,
  },
  title: {
    fontSize: 28,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.5,
  },
  reloadButton: {
    padding: Theme.spacing.xs,
    opacity: 0.9,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
    paddingBottom: 120,
  },
  // Balance Card
  balanceCard: {
    position: 'relative',
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: '#39FF14',
    padding: Theme.spacing.xl,
    marginBottom: Theme.spacing.md,
    alignItems: 'center',
    ...Theme.shadows.glass,
  },
  balanceLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    marginBottom: Theme.spacing.xs,
    marginLeft: 6,
    opacity: 0.8,
    alignSelf: 'stretch',
    textAlign: 'center',
  },
  balanceAmount: {
    fontSize: 48,
    fontWeight: '800',
    color: '#39FF14',
    marginBottom: Theme.spacing.xs,
    alignSelf: 'stretch',
    textAlign: 'center',
  },
  balanceSubLabel: {
    fontSize: 12,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    marginBottom: Theme.spacing.xs / 2,
    opacity: 0.8,
  },
  pendingBalanceText: {
    fontSize: 12,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    marginTop: Theme.spacing.xs,
    opacity: 0.7,
    alignSelf: 'stretch',
    textAlign: 'center',
  },
  balanceSubtext: {
    fontSize: 12,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    opacity: 0.7,
    marginBottom: Theme.spacing.md,
    textAlign: 'center',
  },
  payoutButton: {
    alignSelf: 'stretch',
    marginTop: Theme.spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#00B4DB',
    borderRadius: Theme.borderRadius.md,
    paddingVertical: Theme.spacing.md,
    paddingHorizontal: Theme.spacing.lg,
    gap: Theme.spacing.xs,
    ...Theme.shadows.button,
  },
  unlinkButton: {
    position: 'absolute',
    top: Theme.spacing.md,
    right: Theme.spacing.md,
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 20,
    elevation: 20,
  },
  payoutButtonDisabled: {
    backgroundColor: 'rgba(0, 180, 219, 0.3)',
    opacity: 0.6,
  },
  payoutButtonText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  bankStatusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 20,
    marginTop: Theme.spacing.md,
    marginBottom: Theme.spacing.sm,
    gap: 8,
  },
  bankStatusBadgeLinked: {
    backgroundColor: 'rgba(0, 255, 136, 0.15)',
  },
  bankStatusBadgeNotLinked: {
    backgroundColor: 'rgba(255, 51, 102, 0.15)',
  },
  bankStatusText: {
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
  },
  bankStatusTextLinked: {
    color: '#00FF88',
  },
  bankStatusTextNotLinked: {
    color: '#FF3366',
  },
  bankAccountInfo: {
    fontSize: 12,
    fontWeight: '500',
    color: '#00FF88',
    marginTop: Theme.spacing.xs,
    opacity: 0.9,
  },
  bankAccountInfoWarning: {
    fontSize: 12,
    fontWeight: '500',
    color: '#FFD700',
    marginTop: Theme.spacing.xs,
    opacity: 0.9,
  },
  bankStatusHelpText: {
    fontSize: 12,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    textAlign: 'center',
    marginTop: Theme.spacing.xs,
    paddingHorizontal: Theme.spacing.sm,
    opacity: 0.8,
    lineHeight: 16,
  },
  bankStatusThenRefresh: {
    fontSize: 14,
    fontWeight: '600',
    color: '#00B4DB',
    marginTop: Theme.spacing.md,
    textAlign: 'center',
  },
  stripeExpressCard: {
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderRadius: Theme.borderRadius.md,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    paddingVertical: 10,
    paddingHorizontal: Theme.spacing.md,
    marginBottom: Theme.spacing.sm,
    gap: 8,
  },
  stripeExpressHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  stripeExpressMenuBtn: {
    padding: 4,
    marginRight: -4,
    justifyContent: 'center',
    alignItems: 'center',
  },
  stripeExpressHeadline: {
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.25,
    lineHeight: 19,
  },
  stripeExpressSub: {
    fontSize: 12,
    lineHeight: 16,
  },
  stripeExpressSubMuted: {
    fontSize: 12,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    lineHeight: 16,
    opacity: 0.82,
  },
  stripeExpressButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#635BFF',
    borderRadius: Theme.borderRadius.sm,
    paddingVertical: 9,
    paddingHorizontal: Theme.spacing.md,
    marginTop: 2,
  },
  stripeExpressButtonDisabled: {
    opacity: 0.65,
  },
  stripeExpressButtonText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  stripeExpressEmail: {
    fontWeight: '700',
    fontSize: 12,
    color: Theme.colors.textPrimary,
  },
  // Stats Grid
  statsGrid: {
    flexDirection: 'row',
    gap: Theme.spacing.sm,
    marginBottom: Theme.spacing.lg,
  },
  statCard: {
    flex: 1,
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.lg,
    ...Theme.shadows.glass,
  },
  statHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Theme.spacing.xs,
    marginBottom: Theme.spacing.sm,
  },
  statLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    opacity: 0.9,
  },
  statAmount: {
    fontSize: 24,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
  },
  // Section
  section: {
    marginBottom: Theme.spacing.lg,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: Theme.spacing.md,
  },
  sectionTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
  },
  viewAllText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#00B4DB',
  },
  viewAllTextDimmed: {
    opacity: 0.45,
  },
  payoutSkeletonCircle: {
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
  },
  payoutSkeletonTextCol: {
    flex: 1,
    gap: 10,
    justifyContent: 'center',
  },
  payoutSkeletonLine: {
    height: 13,
    borderRadius: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
  },
  payoutSkeletonLineShort: {
    width: '30%',
    height: 11,
  },
  payoutSkeletonAmount: {
    width: 64,
    height: 18,
    borderRadius: 6,
    marginBottom: 8,
  },
  payoutSkeletonBadge: {
    width: 52,
    height: 22,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
  },
  // Payout Cards
  payoutCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.md,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.md,
    marginBottom: Theme.spacing.sm,
    ...Theme.shadows.glass,
  },
  payoutInfo: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  payoutLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: Theme.spacing.sm,
  },
  payoutIconContainer: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(0, 180, 219, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  payoutLabel: {
    fontSize: 16,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    marginBottom: 4,
  },
  payoutDate: {
    fontSize: 12,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    opacity: 0.7,
  },
  payoutRight: {
    alignItems: 'flex-end',
  },
  payoutAmount: {
    fontSize: 20,
    fontWeight: '800',
    color: '#00FF88',
    marginBottom: 6,
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 215, 0, 0.2)',
    borderWidth: 1,
    borderColor: 'rgba(255, 215, 0, 0.4)',
  },
  statusBadgePaid: {
    backgroundColor: 'rgba(0, 255, 136, 0.2)',
    borderColor: 'rgba(0, 255, 136, 0.4)',
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#FFD700',
    letterSpacing: 0.3,
  },
  statusBadgeTextPaid: {
    color: '#00FF88',
  },
  // Loading & Empty States
  loadingContainer: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.md,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.lg,
    alignItems: 'center',
    gap: Theme.spacing.md,
    ...Theme.shadows.glass,
  },
  loadingText: {
    fontSize: 16,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    marginTop: Theme.spacing.md,
    textAlign: 'center',
    opacity: 0.9,
  },
  emptyContainer: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.md,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.xl,
    alignItems: 'center',
    ...Theme.shadows.glass,
  },
  emptyText: {
    fontSize: 18,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    marginTop: Theme.spacing.md,
  },
  emptySubtext: {
    fontSize: 14,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    marginTop: Theme.spacing.xs,
    opacity: 0.8,
    textAlign: 'center',
  },
  almostReadyBanner: {
    ...Theme.banner,
    marginBottom: Theme.spacing.md,
  },
  almostReadyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Theme.spacing.xs,
    marginBottom: Theme.spacing.xs,
  },
  almostReadyTitle: {
    ...Theme.bannerTitle,
    fontSize: 16,
    fontWeight: '700',
  },
  almostReadyText: {
    fontSize: 14,
    fontWeight: '500',
    color: Theme.colors.textPrimary,
    opacity: 0.9,
    marginBottom: Theme.spacing.xs,
    lineHeight: 20,
  },
  almostReadySubtext: {
    fontSize: 13,
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    opacity: 0.8,
  },
  almostReadyRefreshText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFD700',
    marginTop: Theme.spacing.md,
  },
  identityVerificationBanner: {
    ...Theme.banner,
    marginBottom: Theme.spacing.md,
  },
  identityVerificationHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Theme.spacing.xs,
    marginBottom: Theme.spacing.xs,
  },
  identityVerificationTitle: {
    ...Theme.bannerTitle,
    fontSize: 16,
    fontWeight: '700',
  },
  identityVerificationText: {
    fontSize: 14,
    fontWeight: '500',
    color: Theme.colors.textPrimary,
    opacity: 0.9,
    marginBottom: Theme.spacing.xs,
    lineHeight: 20,
  },
  identityVerificationSubtext: {
    fontSize: 13,
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    opacity: 0.8,
    marginBottom: Theme.spacing.sm,
  },
  verifyButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FF6B6B',
    borderRadius: Theme.borderRadius.md,
    paddingVertical: Theme.spacing.sm,
    paddingHorizontal: Theme.spacing.md,
    gap: Theme.spacing.xs,
    ...Theme.shadows.button,
  },
  verifyButtonText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  thenRefreshText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FF6B6B',
    marginTop: Theme.spacing.md,
    textAlign: 'center',
  },
  missingInfoSection: {
    marginTop: Theme.spacing.xs,
    marginBottom: Theme.spacing.sm,
    paddingLeft: Theme.spacing.xs,
  },
  missingInfoTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    marginBottom: Theme.spacing.xs / 2,
  },
  missingInfoItem: {
    fontSize: 12,
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    marginLeft: Theme.spacing.xs,
    marginBottom: 2,
  },
  requirementsList: {
    marginTop: Theme.spacing.xs,
    marginBottom: Theme.spacing.xs,
  },
  requirementsTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    marginBottom: Theme.spacing.xs / 2,
  },
  requirementItem: {
    fontSize: 12,
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    marginLeft: Theme.spacing.xs,
    marginBottom: 2,
  },
});

