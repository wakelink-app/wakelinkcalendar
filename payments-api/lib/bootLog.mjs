/**
 * One-shot cold-start diagnostics for Vercel serverless (no secrets logged).
 * Each function bundle may log once per isolate.
 */

const STRIPE_ROUTES_CLIENT = [
  'POST /api/payments/create-payment-intent',
  'POST /api/payments/confirm-payment-intent',
  'POST /api/payments/cancel-payment-intent',
  'POST /api/payments/capture-payment',
  'POST /api/payments/complete-instant-booking',
  'POST /api/payments/refund',
  'POST /api/payments/cashout-pending',
  'GET /api/payments/held-amount',
  'GET /api/payments/connect-account-balance',
  'POST /api/payments/create-payout',
  'GET /api/payments/connect-account-payouts',
  'GET /api/payments/connect-account-transfers',
  'POST /api/stripe/create-account',
  'POST /api/stripe/create-account-link',
  'GET /api/stripe/account-status/:accountId',
  'GET /api/stripe/account-status-by-user/:userId',
  'POST /api/stripe/unlink-account',
  'POST /api/stripe/create-payout',
  'GET /api/stripe/payouts/:accountId',
  'POST /api/stripe/create-express-login-link',
  'GET /api/stripe/payment-methods',
  'DELETE /api/stripe/payment-methods/:id',
  'POST /api/stripe/create-setup-session',
  'POST /api/stripe/verify-setup-session',
  'POST /api/stripe/create-owner-subscription',
  'POST /api/stripe/complete-owner-subscription-checkout',
  'POST /api/webhooks/stripe',
];

const PAYMENTS_API_ROUTES = [
  'GET|HEAD /api → api/index.mjs (JSON manifest)',
  'GET /api/health',
  'GET /health → rewrite /api/health',
  'GET|HEAD /api/zoho/health',
  'POST /api/zoho/connect',
  'GET /api/zoho/callback',
  'GET /api/zoho/services',
  'GET /api/zoho/resources',
  'POST /api/zoho/disconnect',
  'POST /api/zoho/sync-booking',
  'other GET|POST /api/* → api/[[...slug]].mjs (404 JSON)',
];

/** Env names expected on a full Stripe backend (not read by this repo’s handlers). */
const STRIPE_ENV_NAMES_PRODUCTION = [
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'STRIPE_OWNER_SUBSCRIPTION_PRICE_ID',
];

function envStatus(name) {
  const v = process.env[name];
  if (v == null || String(v).trim() === '') return 'missing';
  return 'set';
}

function logStripeEnvHint() {
  console.log(
    '[payments-api boot] Stripe: this Vercel project does not implement Stripe HTTP routes. Client calls must use EXPO_PUBLIC_API_URL pointing at your Stripe backend.',
  );
  for (const name of STRIPE_ENV_NAMES_PRODUCTION) {
    console.log(`[payments-api boot] Stripe env (for backend project only) ${name}: ${envStatus(name)} (value hidden)`);
  }
  console.log('[payments-api boot] Stripe routes expected on the backend (not served here):');
  for (const line of STRIPE_ROUTES_CLIENT) {
    console.log(`[payments-api boot]   ${line}`);
  }
}

export function logPaymentsApiColdStart(handlerLabel) {
  const g = globalThis;
  const key = `__paymentsApiBootLogged:${handlerLabel}`;
  if (g[key]) return;
  g[key] = true;

  console.log(`[payments-api boot] handler=${handlerLabel}`);
  console.log('[payments-api boot] routes implemented on this deploy:');
  for (const r of PAYMENTS_API_ROUTES) {
    console.log(`[payments-api boot]   ${r}`);
  }
  console.log(`[payments-api boot] env PAYMENTS_API_KEY (optional): ${envStatus('PAYMENTS_API_KEY')} (value hidden)`);
  logStripeEnvHint();
}
