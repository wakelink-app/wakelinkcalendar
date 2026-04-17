# Step-by-Step: Find Your Backend URL

## Method 1: Vercel Dashboard (Easiest)

### Step 1: Open Vercel Dashboard
1. Go to: **https://vercel.com/dashboard**
2. Log in if needed

### Step 2: Find Your Project
1. Look for a project named **"wakelink"**
   - Your project ID is: `prj_pevhQaKE8ypxWo7s6ARV4rIsLNsR`
2. Click on the project

### Step 3: Get the URL
1. At the top of the project page, you'll see the **deployment URL**
2. It will look like one of these:
   - `https://wakelink.vercel.app`
   - `https://wakelink-xyz123.vercel.app`
   - `https://wakelink-git-main-xyz123.vercel.app`
3. **Copy this URL** - this is your backend URL!

### Step 4: Test It
```bash
# Replace with your actual URL
curl https://wakelink.vercel.app/health
```

Should return: `{"status":"ok","timestamp":"..."}`

---

## Method 2: Check Recent Deployments

1. In Vercel Dashboard → Your Project
2. Click **"Deployments"** tab
3. Look at the latest deployment
4. Click on it to see details
5. The URL will be shown at the top

---

## Method 3: If Backend Not Deployed Yet

If you don't see a backend project, deploy it now:

```bash
cd backend
vercel --prod
```

When it finishes, Vercel will show you the URL like:
```
✅ Production: https://wakelink-xyz123.vercel.app [copied to clipboard]
```

**Copy that URL!**

---

## Method 4: Check Project Settings

1. Vercel Dashboard → Your Project
2. Click **Settings**
3. Look for **"Domains"** or **"Deployment URL"**
4. Copy the production URL

---

## Quick Test Commands

Once you have a URL, test these common patterns:

```bash
# Test 1: Main project URL
curl https://wakelink.vercel.app/health

# Test 2: If separate backend project
curl https://wakelink-api.vercel.app/health

# Test 3: If backend project
curl https://wakelink-backend.vercel.app/health
```

**The one that returns JSON (not HTML) is your backend!**

---

## What to Look For

✅ **Correct Response (Backend):**
```json
{"status":"ok","timestamp":"2024-01-01T00:00:00.000Z"}
```

❌ **Wrong Response (Frontend):**
```html
<!DOCTYPE html>
<html>
...
```

---

## Still Can't Find It?

1. **Check if backend is deployed:**
   - Look in Vercel Dashboard for any project with "api" or "backend" in the name
   - Check all your Vercel projects

2. **Deploy it now:**
   ```bash
   cd backend
   vercel --prod
   ```
   This will create a new deployment and show you the URL

3. **Check deployment logs:**
   - Vercel Dashboard → Your Project → Deployments
   - Look for any successful deployments
   - Click on one to see the URL

---

## Once You Find It

1. **Update your `.env` file:**
   ```env
   EXPO_PUBLIC_API_URL=https://your-backend-url.vercel.app
   ```

2. **Test it:**
   ```bash
   curl https://your-backend-url.vercel.app/health
   ```

3. **Restart Expo:**
   ```bash
   npx expo start --clear
   ```

---

**Need more help?** Share what you see in your Vercel dashboard and I'll help you identify the correct URL!


