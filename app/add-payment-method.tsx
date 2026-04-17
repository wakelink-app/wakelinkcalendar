/**
 * Add Payment Method — Redirect to Payments
 *
 * Phase 1: Duplicate add-card flow removed. The canonical add-card flow lives in
 * app/payments.tsx (inline, with openAuthSessionAsync and proper deep link handling).
 *
 * TODO Phase 3: Re-add Stripe — ensure payments.tsx add flow remains the single source.
 */
import { useEffect } from 'react';
import { useRouter } from 'expo-router';

export default function AddPaymentMethodScreen() {
  const router = useRouter();

  useEffect(() => {
    router.replace('/payments');
  }, [router]);

  return null;
}
