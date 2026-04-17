# API URL Configuration Guide

## Problem
Getting 404 HTML responses when calling backend endpoints because `EXPO_PUBLIC_API_URL` is pointing to the frontend instead of the backend.

## Solution

### Step 1: Find Your Backend URL

Your backend is deployed separately from your frontend. Find your backend URL:

**If using Vercel:**
- Go to Vercel Dashboard
- Find your **backend** project (separate from frontend)
- Copy the deployment URL (e.g., `https://wakelink-api.vercel.app`)

**If using Railway:**
- Go to Railway Dashboard
- Find your backend service
- Copy the public URL (e.g., `https://wakelink-api.railway.app`)

**If using Render:**
- Go to Render Dashboard
- Find your backend service
- Copy the public URL (e.g., `https://wakelink-api.onrender.com`)

**If using local development:**
- Use ngrok: `ngrok http 3000`
- Copy the ngrok URL (e.g., `https://abc123.ngrok.io`)

### Step 2: Create/Update `.env` File

In your project root (same level as `app.json`), create or update `.env`:

```env
# Backend API URL - MUST point to backend, not frontend
EXPO_PUBLIC_API_URL=https://your-actual-backend-url.com

# Supabase (if not already set)
EXPO_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
```

### Step 3: Verify Backend URL

Test that your backend URL is correct:

```bash
# Test health endpoint
curl https://your-backend-url.com/health

# Should return JSON:
# {"status":"ok","timestamp":"2024-01-01T00:00:00.000Z"}

# If you get HTML 404, the URL is wrong!
```

### Step 4: Restart Development Server

After updating `.env`, restart your Expo development server:

```bash
# Stop current server (Ctrl+C)
# Then restart:
npx expo start --clear
```

The `--clear` flag ensures the new environment variables are loaded.

## Common Mistakes

### ❌ Wrong: Using Frontend URL
```env
EXPO_PUBLIC_API_URL=https://wakelink.vercel.app
```
This is your **frontend** URL. It doesn't have backend routes, so you get 404 HTML errors.

### ✅ Correct: Using Backend URL
```env
EXPO_PUBLIC_API_URL=https://wakelink-api.vercel.app
```
This is your **backend** URL with all the API routes.

## Quick Check

To verify your API URL is correct, check the console logs when the app starts:

```
🔍 [Add Payment Method] API_URL: https://wakelink-api.vercel.app...
```

If you see `wakelink.vercel.app` (without `-api`), it's pointing to the frontend and needs to be fixed.

## Still Getting 404?

1. **Verify backend is deployed:**
   ```bash
   curl https://your-backend-url.com/health
   ```

2. **Check Vercel/Railway/Render logs:**
   - Look for deployment errors
   - Verify environment variables are set

3. **Test endpoint directly:**
   ```bash
   curl https://your-backend-url.com/health
   ```
   Should return JSON (not HTML 404)

4. **Clear Expo cache:**
   ```bash
   npx expo start --clear
   ```


