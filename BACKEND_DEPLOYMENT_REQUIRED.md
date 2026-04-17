# 🚨 Backend Deployment Required

## Problem

Your app is getting **"DEPLOYMENT_NOT_FOUND"** errors because the backend is not deployed to Vercel.

**Error locations:**
- `app/booking-checkout.tsx` - Ride payment (checkout)
- `services/stripeService.ts` - Stripe account status

## Solution: Deploy Backend Now

### Quick Deploy (5 minutes)

```bash
# Step 1: Navigate to backend directory
cd backend

# Step 2: Deploy to Vercel
vercel --prod
```

**When prompted:**
- Set up and deploy? **Y**
- Link to existing project? **N** (create new)
- Project name: `wakelink-api` (or any name)
- Directory: `./` (press Enter)

**After deployment**, Vercel will show:
```
✅ Production: https://wakelink-api-abc123.vercel.app
```

**Copy this URL!**

### Set Environment Variables

1. Go to https://vercel.com/dashboard
2. Click your newly deployed project
3. **Settings** → **Environment Variables**
4. Add these 3 variables:

| Key | Value |
|-----|-------|
| `STRIPE_SECRET_KEY` | (from Stripe Dashboard — **never** commit real keys) |
| `SUPABASE_URL` | (from Supabase Dashboard → **Project URL**) |
| `SUPABASE_SERVICE_ROLE_KEY` | (from Supabase Dashboard → **service_role** — server only) |

5. Select **"All"** environments
6. Click **Save**
7. **Redeploy**: Deployments → Three dots (⋯) → Redeploy

### Update Frontend `.env`

In your project root, update `.env`:

```env
EXPO_PUBLIC_API_URL=https://wakelink-api-abc123.vercel.app
```

Replace with your actual backend URL from deployment.

### Test Backend

```bash
curl https://your-backend-url.vercel.app/health
```

Should return:
```json
{"status":"ok","timestamp":"2024-01-01T00:00:00.000Z"}
```

### Restart Frontend

```bash
cd ..
npx expo start --clear
```

## What Changed

✅ **Error handling improved:**
- `app/booking-checkout.tsx` - Now detects DEPLOYMENT_NOT_FOUND
- `services/stripeService.ts` - Now detects DEPLOYMENT_NOT_FOUND
- Both show helpful deployment instructions

✅ **Graceful degradation:**
- App won't crash when backend is missing
- Returns null gracefully instead of throwing errors
- Logs helpful deployment instructions

## Verification Checklist

- [ ] Backend deployed to Vercel
- [ ] Backend URL copied from deployment
- [ ] Environment variables set in Vercel
- [ ] Backend redeployed after adding env vars
- [ ] Health endpoint returns JSON: `curl https://your-backend-url.vercel.app/health`
- [ ] Frontend `.env` updated with backend URL
- [ ] Expo restarted with `--clear` flag

## After Deployment

Once deployed, these errors will stop:
- ❌ "DEPLOYMENT_NOT_FOUND" 
- ❌ 404 HTML responses
- ❌ Payment intent / checkout failures
- ❌ Stripe account status failures

---

**Deploy now:** `cd backend && vercel --prod`


