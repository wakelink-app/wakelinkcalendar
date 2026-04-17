/**
 * Stripe Status Service
 * 
 * Manages Stripe Connect account status in database for cross-device persistence
 * Server (Supabase) is source of truth - local storage is only a speed boost
 */

import { supabase } from '../utils/supabase';
import { updateUserProfile, getUserProfile, UserProfile } from './profileService';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

export interface StripeConnectStatus {
  accountId: string | null;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  requirementsDue: string[];
  lastCheckedAt: string | null;
}

/**
 * Get Stripe Connect status from DB (source of truth)
 */
export async function getStripeConnectStatus(userId?: string): Promise<StripeConnectStatus | null> {
  try {
    const profile = await getUserProfile(userId);
    if (!profile) {
      return null;
    }

    return {
      accountId: profile.stripe_connect_account_id || null,
      chargesEnabled: profile.stripe_charges_enabled || false,
      payoutsEnabled: profile.stripe_payouts_enabled || false,
      requirementsDue: profile.stripe_requirements_due || [],
      lastCheckedAt: profile.stripe_status_last_checked_at || null,
    };
  } catch (error) {
    if (__DEV__) {
      console.error('Error getting Stripe Connect status:', error);
    }
    return null;
  }
}

/**
 * Update Stripe Connect status in DB
 */
export async function updateStripeConnectStatus(
  updates: Partial<StripeConnectStatus>,
  userId?: string
): Promise<void> {
  try {
    const dbUpdates: Partial<UserProfile> = {};

    if (updates.accountId !== undefined) {
      dbUpdates.stripe_connect_account_id = updates.accountId || null;
    }
    if (updates.chargesEnabled !== undefined) {
      dbUpdates.stripe_charges_enabled = updates.chargesEnabled;
    }
    if (updates.payoutsEnabled !== undefined) {
      dbUpdates.stripe_payouts_enabled = updates.payoutsEnabled;
    }
    if (updates.requirementsDue !== undefined) {
      dbUpdates.stripe_requirements_due = updates.requirementsDue;
    }
    if (updates.lastCheckedAt !== undefined) {
      dbUpdates.stripe_status_last_checked_at = updates.lastCheckedAt || null;
    }

    await updateUserProfile(dbUpdates, userId);
  } catch (error) {
    if (__DEV__) {
      console.error('Error updating Stripe Connect status:', error);
    }
    throw error;
  }
}

/**
 * Refresh Stripe Connect status from Stripe API and save to DB
 * This should be called after onboarding return and during bootstrap
 */
export async function refreshStripeConnectStatus(
  accountId: string,
  userId?: string
): Promise<StripeConnectStatus | null> {
  try {
    // Get status from Stripe API (via backend)
    const API_BASE_URL = process.env.EXPO_PUBLIC_API_URL || 'https://your-api.com';
    
    if (API_BASE_URL === 'https://your-api.com' || !API_BASE_URL) {
      if (__DEV__) {
        console.warn('Stripe API not configured - cannot refresh status');
      }
      return null;
    }

    const response = await fetch(`${API_BASE_URL}/api/stripe/account-status/${accountId}`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      throw new Error('Failed to get Stripe account status');
    }

    const stripeData = await response.json();
    
    // Update DB with fresh status
    const status: StripeConnectStatus = {
      accountId,
      chargesEnabled: stripeData.chargesEnabled || false,
      payoutsEnabled: stripeData.payoutsEnabled || false,
      requirementsDue: stripeData.requirements?.due || [],
      lastCheckedAt: new Date().toISOString(),
    };

    await updateStripeConnectStatus(status, userId);

    return status;
  } catch (error) {
    if (__DEV__) {
      console.error('Error refreshing Stripe Connect status:', error);
    }
    return null;
  }
}

