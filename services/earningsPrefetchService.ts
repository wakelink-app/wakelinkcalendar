/**
 * Prefetches earnings data when owner-hub loads so earnings page shows instantly.
 * Uses earningsCache for storage - earnings page reads from cache on mount.
 */
import { supabase } from '../utils/supabase';
import { getCachedEarnings, setCachedEarnings } from '../utils/earningsCache';

const PLATFORM_FEE_PERCENT = 25;

export async function prefetchEarnings(): Promise<void> {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    const [earningsData, payoutsData] = await Promise.all([
      fetchEarningsData(user.id),
      fetchPayoutsData(user.id),
    ]);

    if (earningsData && payoutsData) {
      setCachedEarnings({
        balance: earningsData.balance,
        cashableBalance: earningsData.cashableBalance,
        weeklyEarnings: earningsData.weeklyEarnings,
        monthlyEarnings: earningsData.monthlyEarnings,
        payouts: payoutsData,
      });
    }
  } catch (error) {
    if (__DEV__) console.error('[Earnings Prefetch] Error:', error);
  }
}

async function fetchEarningsData(userId: string) {
  const [legacyResult, instantResult] = await Promise.all([
    supabase
      .from('booking_requests')
      .select('id, owner_payout_amount, total_price, payment_status, payment_transferred_at')
      .eq('claimed_by_owner_id', userId)
      .eq('status', 'COMPLETED')
      .in('payment_status', ['held', 'pending_payout']),
    supabase
      .from('bookings')
      .select('id, owner_payout_amount, total_price, payment_status, payment_transferred_at')
      .eq('owner_id', userId)
      .eq('status', 'completed')
      .in('payment_status', ['held', 'pending_payout']),
  ]);

  const allEligibleBookings = [...(legacyResult.data || []), ...(instantResult.data || [])];
  const availableBalance = allEligibleBookings.reduce((sum, b) => {
    if (b.payment_status === 'refunded') return sum;
    const payout = b.owner_payout_amount ?? (b.total_price ? (b.total_price * (100 - PLATFORM_FEE_PERCENT)) / 100 : 0);
    return sum + payout;
  }, 0);

  const pendingPayoutBookings = allEligibleBookings.filter(b => b.payment_status === 'pending_payout');
  const cashableBalance = pendingPayoutBookings.reduce((sum, b) => {
    const payout = b.owner_payout_amount ?? (b.total_price ? (b.total_price * (100 - PLATFORM_FEE_PERCENT)) / 100 : 0);
    return sum + payout;
  }, 0);

  const [paidLegacy, paidInstant] = await Promise.all([
    supabase
      .from('booking_requests')
      .select('id, owner_payout_amount, payment_transferred_at')
      .eq('claimed_by_owner_id', userId)
      .eq('status', 'COMPLETED')
      .not('payment_transferred_at', 'is', null)
      .neq('payment_status', 'refunded'),
    supabase
      .from('bookings')
      .select('id, owner_payout_amount, payment_transferred_at')
      .eq('owner_id', userId)
      .eq('status', 'completed')
      .not('payment_transferred_at', 'is', null)
      .neq('payment_status', 'refunded'),
  ]);

  const legacyPaid = paidLegacy.data || [];
  const instantPaid = paidInstant.data || [];
  const now = new Date();

  // This week: Sunday 00:00 through now (calendar week)
  const dayOfWeek = now.getDay();
  const weekStart = new Date(now);
  weekStart.setDate(now.getDate() - dayOfWeek);
  weekStart.setHours(0, 0, 0, 0);
  const weekStartStr = weekStart.toISOString();

  // This month: 1st through last day (restarts 1st of next month)
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const nextMonthStart = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const monthStartStr = monthStart.toISOString();
  const nextMonthStartStr = nextMonthStart.toISOString();

  let weeklyEarnings = 0;
  let monthlyEarnings = 0;
  for (const b of legacyPaid) {
    const ts = b.payment_transferred_at;
    if (!ts) continue;
    const amt = Number(b.owner_payout_amount) || 0;
    if (ts >= weekStartStr) weeklyEarnings += amt;
    if (ts >= monthStartStr && ts < nextMonthStartStr) monthlyEarnings += amt;
  }
  for (const b of instantPaid) {
    const rideTs = b.payment_transferred_at;
    if (rideTs) {
      const rideAmt = Number(b.owner_payout_amount) || 0;
      if (rideTs >= weekStartStr) weeklyEarnings += rideAmt;
      if (rideTs >= monthStartStr && rideTs < nextMonthStartStr) monthlyEarnings += rideAmt;
    }
  }

  return { balance: availableBalance, cashableBalance, weeklyEarnings, monthlyEarnings };
}

async function fetchPayoutsData(userId: string) {
  const [legacyResult, instantResult] = await Promise.all([
    supabase
      .from('booking_requests')
      .select('id, renter_name, owner_payout_amount, payment_transferred_at')
      .eq('claimed_by_owner_id', userId)
      .eq('status', 'COMPLETED')
      .not('payment_transferred_at', 'is', null)
      .neq('payment_status', 'refunded')
      .order('payment_transferred_at', { ascending: false })
      .limit(20),
    supabase
      .from('bookings')
      .select('id, renter_name, owner_payout_amount, payment_transferred_at')
      .eq('owner_id', userId)
      .eq('status', 'completed')
      .not('payment_transferred_at', 'is', null)
      .neq('payment_status', 'refunded')
      .order('payment_transferred_at', { ascending: false })
      .limit(20),
  ]);

  const allPaidBookings = [...(legacyResult.data || []), ...(instantResult.data || [])]
    .sort((a, b) => new Date(b.payment_transferred_at || 0).getTime() - new Date(a.payment_transferred_at || 0).getTime())
    .slice(0, 20);

  return allPaidBookings.map((b) => ({
    id: b.id,
    amount: b.owner_payout_amount || 0,
    date: new Date(b.payment_transferred_at!).toLocaleDateString('en-US', { month: 'long', day: 'numeric' }),
    status: 'paid',
    renterName: b.renter_name || 'Guest',
  }));
}
