/**
 * Referral / Affiliate Service
 * Helper queries for referral payouts. Use via backend admin API or Supabase Studio (service role).
 * RLS on referral_payouts/affiliates restricts direct client access.
 */

import { supabase } from '../utils/supabase';

export interface ReferralPayout {
  id: string;
  referrer_id: string;
  owner_id: string;
  booking_id: string | null;
  booking_request_id: string | null;
  booking_total: number;
  platform_fee_amount: number;
  referral_percent: number;
  referral_amount: number;
  status: 'pending' | 'paid' | 'cancelled';
  created_at: string;
}

export interface Affiliate {
  id: string;
  full_name: string;
  email: string | null;
  created_at: string;
}

/**
 * Get all referral payouts for a referrer.
 * Note: Requires service role or backend API - RLS may block from app client.
 */
export async function getReferralPayoutsForReferrer(referrerId: string): Promise<ReferralPayout[]> {
  const { data, error } = await supabase
    .from('referral_payouts')
    .select('*')
    .eq('referrer_id', referrerId)
    .order('created_at', { ascending: false });

  if (error) throw error;
  return data || [];
}

/**
 * Get total pending referral amount for a referrer.
 */
export async function getTotalPendingReferralPayouts(referrerId: string): Promise<number> {
  const { data, error } = await supabase
    .from('referral_payouts')
    .select('referral_amount')
    .eq('referrer_id', referrerId)
    .eq('status', 'pending');

  if (error) throw error;
  return (data || []).reduce((sum, row) => sum + Number(row.referral_amount || 0), 0);
}

/**
 * Get referral payouts for a specific owner.
 */
export async function getReferralPayoutsForOwner(ownerId: string): Promise<ReferralPayout[]> {
  const { data, error } = await supabase
    .from('referral_payouts')
    .select('*')
    .eq('owner_id', ownerId)
    .order('created_at', { ascending: false });

  if (error) throw error;
  return data || [];
}

/**
 * Get owner lifetime earnings (owner, lifetime total earned, lifetime platform fee).
 */
export async function getOwnerEarningsSummary(): Promise<
  { owner_id: string; owner_name: string | null; owner_email: string; lifetime_owner_earnings: number; lifetime_platform_fee: number; lifetime_booking_total: number }[]
> {
  const { data, error } = await supabase.from('owner_earnings_summary').select('*');
  if (error) throw error;
  return data || [];
}

/**
 * Get affiliates with their referred owners and each owner's lifetime totals.
 */
export async function getAffiliateOwnerEarnings(): Promise<
  { affiliate_id: string; affiliate_name: string; affiliate_email: string | null; owner_id: string; owner_name: string | null; owner_email: string; lifetime_owner_earnings: number; lifetime_platform_fee: number; lifetime_booking_total: number }[]
> {
  const { data, error } = await supabase.from('affiliate_owner_earnings').select('*');
  if (error) throw error;
  return data || [];
}

/**
 * Get all referral payouts with booking info (for admin view of which bookings generated payouts).
 */
export async function getReferralPayoutsWithBookingInfo(): Promise<
  (ReferralPayout & { booking_source: 'bookings' | 'booking_requests'; source_id: string })[]
> {
  const { data, error } = await supabase
    .from('referral_payouts')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) throw error;

  return (data || []).map((row) => ({
    ...row,
    booking_source: row.booking_id ? 'bookings' : 'booking_requests',
    source_id: row.booking_id || row.booking_request_id,
  }));
}
