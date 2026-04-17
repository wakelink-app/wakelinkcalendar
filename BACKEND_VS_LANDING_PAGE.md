# Backend vs Landing Page - Keep Them Separate

## The Problem

If `EXPO_PUBLIC_API_URL` points to your **landing page** Vercel project instead of your **backend** project, Stripe and all payment APIs will fail with 404 or "Stripe not configured."

## Correct Setup

| Project | Purpose | URL Example | Handles |
|---------|---------|-------------|---------|
| **Landing page** | Marketing site, docs | wakelink.com, www.wakelink.com | Static pages, no `/api/*` |
| **Backend** | API, Stripe, payments | wakelink-api.vercel.app or wakelink.vercel.app | `/api/stripe/*`, `/api/payments/*`, `/health` |

## Steps to Fix

### 1. Deploy Backend as Its Own Project

```bash
cd backend
vercel --prod
```

Copy the URL Vercel prints (e.g. `https://wakelink-kq4l2skoo-wakelink1.vercel.app`).

### 2. Set Backend Environment Variables (Vercel Dashboard)

In your **backend** Vercel project → Settings → Environment Variables:

- `STRIPE_SECRET_KEY` (sk_live_... or sk_test_...)
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`

### 3. Update .env (Mobile App Root)

```env
# Must point to BACKEND URL, not landing page
EXPO_PUBLIC_API_URL=https://your-backend-url.vercel.app
```

### 4. Verify

```bash
# Backend health (should return JSON)
curl https://your-backend-url.vercel.app/health

# Stripe test (should return connected or 503 with keyPresent)
curl https://your-backend-url.vercel.app/api/stripe/test-connection
```

### 5. Restart Expo

```bash
npx expo start --clear
```

## Debug Logs

At app startup and when fetching payment methods, you'll see:

```
🔍 [API Config] app startup: env=development configured=true EXPO_PUBLIC_API_URL=https://your-backend...
🌐 [Payment Methods] fetchUrl: https://your-backend.../api/stripe/payment-methods?userId=***&email=***
```

If `EXPO_PUBLIC_API_URL` is empty or points to the wrong project, you'll see warnings.

## If wakelink.vercel.app Is Your Backend

If you deployed from `backend/` and it's aliased to `https://wakelink.vercel.app`, then that URL **is** your backend. The issue would be:

- Another Vercel project (landing page) might also be using wakelink.vercel.app
- Last deployment wins – if you deploy the landing page to the same project, it overwrites the backend

**Solution:** Use separate Vercel projects:
- Backend: `wakelink-api` → https://wakelink-api.vercel.app
- Landing: `wakelink` → https://wakelink.vercel.app (or your custom domain)

Then set `EXPO_PUBLIC_API_URL=https://wakelink-api.vercel.app`.
