# OAuth Provider Setup Guide

This guide explains how to get the secret keys and client IDs for Apple, Google, and Facebook OAuth providers and configure them in Supabase.

## Overview

For OAuth to work properly, you need:
- **Client ID** (public identifier)
- **Client Secret** (private key - keep this secure!)
- **Redirect URL** (where users are sent after authentication)

## 1. Apple OAuth Setup

### Step 1: Sign in to Apple Developer Portal

1. Go to: https://developer.apple.com/account/
2. Sign in with your Apple ID (the one you use for App Store Connect)
3. If you don't have an account, you need to enroll in the Apple Developer Program ($99/year)

### Step 2: Find Your Team ID

**Where to find it:**
1. After signing in, look at the **top right corner** of the page
2. You'll see your name/account
3. Below your name, you'll see **Team ID**: `XXXXXXXXXX` (10 characters)
4. **Write this down** - you'll need it for Supabase

**Visual guide:**
```
[Your Name] ▼
Team ID: ABC123DEF4  ← This is what you need
```

### Step 3: Create or Find Your Services ID (Client ID)

**Direct Link**: https://developer.apple.com/account/resources/identifiers/list

**How to navigate:**
1. In the left sidebar, click **Certificates, Identifiers & Profiles**
2. Click **Identifiers** in the submenu
3. Look for an existing **Services ID** (type: "Services IDs")
   - If you see one, click it to view details
   - If you don't have one, click the **+** button in the top right

**If creating new Services ID:**
1. Click **+** button (top right)
2. Select **Services IDs** → Click **Continue**
3. Fill in:
   - **Description**: Can be anything (e.g., "Wakelink Web Authentication" or your name)
   - **Identifier**: `com.wakelink.app.web` (or `com.yourname.wakelink.web` - can use your name/company)
     - ⚠️ **Format must be**: `com.` + your name/company + `.` + app name + `.web`
     - Examples: `com.john.wakelink.web`, `com.smith.wakelink.web`, `com.wakelink.app.web`
     - Must be lowercase, no spaces, use dots to separate
4. Check the box for **Sign in with Apple**
5. Click **Continue** → **Register**
6. Click on your newly created Services ID
7. Check **Sign in with Apple** → Click **Configure**
8. Select your **Primary App ID** (or create one if needed)
9. Add **Website URLs**:
   - **Domains**: `your-project-id.supabase.co` (get this from Supabase Dashboard → Settings → API)
   - **Return URLs**: `https://your-project-id.supabase.co/auth/v1/callback`
10. Click **Save** → **Continue** → **Register**

**Your Services ID** (e.g., `com.wakelink.app.web`) is your **Client ID** - write this down!

### Step 4: Create Key for Sign in with Apple (.p8 file)

**Direct Link**: https://developer.apple.com/account/resources/authkeys/list

**How to navigate:**
1. In the left sidebar, click **Certificates, Identifiers & Profiles**
2. Click **Keys** in the submenu
3. Look for an existing key with "Sign in with Apple" enabled
   - If you have one, click it to see the **Key ID**
   - If you don't have one, click **+** button (top right)

**If creating new key:**
1. Click **+** button (top right)
2. Fill in:
   - **Key Name**: Can be anything (e.g., "Wakelink Sign in with Apple Key" or "John's Apple Key" or just your name)
     - This is just a label for your reference - use whatever makes sense to you
3. Check the box for **Sign in with Apple**
4. Click **Configure** next to Sign in with Apple
5. Select your **Primary App ID**
6. Click **Save**
7. Click **Continue** → **Register**
8. **IMPORTANT**: You'll see a page with your key details
   - **Key ID**: Write this down! (e.g., `ABC123DEF4`)
   - **Download the key**: Click **Download** button to get the `.p8` file
   - **⚠️ WARNING**: You can only download this file ONCE! Save it securely.

**What you need:**
- **Key ID**: The 10-character ID shown (e.g., `ABC123DEF4`)
- **.p8 file**: The file you downloaded (open it in a text editor to get the secret key content)

### Step 5: Get Your Supabase Project Domain

**How to find it:**
1. Go to: https://supabase.com/dashboard
2. Select your project
3. Go to **Settings** (gear icon in left sidebar)
4. Click **API** in the settings menu
5. Find **Project URL**: `https://xxxxxxxxxxxxx.supabase.co`
6. Copy the domain part: `xxxxxxxxxxxxx.supabase.co` (without https://)

### Step 6: Configure in Supabase

**Direct Link**: https://supabase.com/dashboard/project/_/auth/providers
(Replace `_` with your project reference, or navigate manually)

**How to navigate:**
1. Go to: https://supabase.com/dashboard
2. Select your project
3. In the left sidebar, click **Authentication**
4. Click **Providers** in the submenu
5. Find **Apple** in the list and click it

**Fill in the form:**
1. **Enabled**: Toggle the switch to ON
2. **Client ID (Services ID)**: Paste your Services ID from Step 3 (e.g., `com.wakelink.app.web`)
3. **Secret Key**: 
   - Open the `.p8` file you downloaded in Step 4
   - Copy ALL the contents (including `-----BEGIN PRIVATE KEY-----` and `-----END PRIVATE KEY-----`)
   - Paste it here
4. **Key ID**: Paste the Key ID from Step 4 (e.g., `ABC123DEF4`)
5. **Team ID**: Paste your Team ID from Step 2 (e.g., `ABC123DEF4`)
6. Click **Save**

**Summary of what goes where:**
- **Client ID**: Your Services ID (e.g., `com.wakelink.app.web`)
- **Secret Key**: Contents of the `.p8` file (the entire file content)
- **Key ID**: From the Keys page (10 characters)
- **Team ID**: From top right of Apple Developer Portal (10 characters)

**Apple Credentials:**
- **Client ID**: Your Services ID (e.g., `com.wakelink.app.web`)
- **Secret Key**: Contents of `.p8` file
- **Key ID**: From the key you created
- **Team ID**: Your Apple Developer Team ID

---

## 2. Google OAuth Setup (Easier than Apple!)

### Step 1: Sign in to Google Cloud Console

**Direct Link**: https://console.cloud.google.com/

1. Go to: https://console.cloud.google.com/
2. Sign in with your Google account
3. If you don't have a Google Cloud account, you'll need to create one (free)

### Step 2: Create or Select a Project

**How to navigate:**
1. At the top of the page, you'll see a project dropdown (next to "Google Cloud")
2. Click it to see your projects
3. Either:
   - **Select an existing project**, OR
   - **Click "New Project"** to create one
     - Project name: "Wakelink" (or anything you want)
     - Click **Create**
     - Wait a few seconds, then select it from the dropdown

### Step 3: Configure OAuth Consent Screen (Required First Step)

**Direct Link**: https://console.cloud.google.com/apis/credentials/consent

**How to navigate:**
1. In the left sidebar, click **APIs & Services**
2. Click **OAuth consent screen**

**Fill in the form:**
1. **User Type**: Select **External** (unless you're using Google Workspace, then use Internal)
2. Click **Create**
3. Fill in:
   - **App name**: **Expo** (This is what will show in the OAuth prompt: "Expo wants to use Google")
   - **User support email**: Your email address
   - **App logo**: (Optional - can skip)
   - **Application home page**: (Optional - can skip)
   - **Application privacy policy link**: (Optional for testing, required for production)
   - **Application terms of service link**: (Optional for testing, required for production)
   - **Authorized domains**: (Can skip for now)
   - **Developer contact information**: Your email address
4. Click **Save and Continue**

**⚠️ IMPORTANT**: The **App name** field controls what appears in the OAuth prompt. If you want it to say "Expo wants to use Google", set the App name to **"Expo"**.

**Add Scopes:**
1. Click **Add or Remove Scopes**
2. Check these scopes:
   - `.../auth/userinfo.email`
   - `.../auth/userinfo.profile`
   - `openid`
3. Click **Update** → **Save and Continue**

**Add Test Users (if in Testing mode):**
1. If you see "Test users" section, click **Add Users**
2. Add your email address (the one you'll test with)
3. Click **Add** → **Save and Continue**
4. Click **Back to Dashboard**

### Step 4: Get Your Supabase Project Domain

**How to find it:**
1. Go to: https://supabase.com/dashboard
2. Select your project
3. Go to **Settings** (gear icon in left sidebar)
4. Click **API** in the settings menu
5. Find **Project URL**: `https://xxxxxxxxxxxxx.supabase.co`
6. Copy the full URL: `https://xxxxxxxxxxxxx.supabase.co/auth/v1/callback`
   - You'll need this exact URL in the next step

### Step 5: Create OAuth Client ID and Secret

**Direct Link**: https://console.cloud.google.com/apis/credentials

**How to navigate:**
1. In Google Cloud Console, left sidebar: **APIs & Services**
2. Click **Credentials**
3. Click **+ CREATE CREDENTIALS** button (top of page)
4. Select **OAuth client ID**

**Fill in the form:**
1. **Application type**: Select **Web application**
2. **Name**: Wakelink Web Client (or anything you want)
3. **Authorized JavaScript origins**: 
   - Click **+ ADD URI**
   - Add: `https://xxxxxxxxxxxxx.supabase.co` (your Supabase domain, without `/auth/v1/callback`)
4. **Authorized redirect URIs**: 
   - Click **+ ADD URI**
   - Add: `https://xxxxxxxxxxxxx.supabase.co/auth/v1/callback` (your full Supabase callback URL from Step 4)
   - Click **+ ADD URI** again
   - Add: `wakelink://auth/callback` (for mobile app)
5. Click **Create**

**IMPORTANT - Copy Your Credentials:**
1. A popup will appear with your credentials
2. **Client ID**: Copy this immediately (looks like: `123456789-abcdefghijklmnop.apps.googleusercontent.com`)
3. **Client secret**: Copy this immediately (looks like: `GOCSPX-abcdefghijklmnopqrstuvwxyz`)
4. **⚠️ WARNING**: You can only see the client secret ONCE! Copy it now or you'll have to create a new one.
5. Click **OK**

**If you missed copying the secret:**
- Go back to **Credentials** page
- Find your OAuth client in the list
- Click the edit icon (pencil) next to it
- You'll see the Client ID, but the secret will be hidden
- Click **Reset Secret** to generate a new one (and copy it this time!)

### Step 6: Configure in Supabase

**Direct Link**: https://supabase.com/dashboard/project/_/auth/providers
(Replace `_` with your project reference, or navigate manually)

**How to navigate:**
1. Go to: https://supabase.com/dashboard
2. Select your project
3. In the left sidebar, click **Authentication**
4. Click **Providers** in the submenu
5. Find **Google** in the list and click it

**Fill in the form:**
1. **Enabled**: Toggle the switch to ON
2. **Client ID (for OAuth)**: Paste your Google Client ID from Step 5
3. **Client Secret (for OAuth)**: Paste your Google Client Secret from Step 5
4. Click **Save**

**That's it!** Google OAuth is now configured.

**To change the OAuth prompt text:**
- The prompt shows: "[App name] wants to use Google"
- To make it say "Expo wants to use Google", go back to **Step 3** (OAuth consent screen)
- Edit the **App name** field to **"Expo"**
- Click **Save and Continue** → **Back to Dashboard**
- The change will take effect immediately (no need to recreate credentials)

**Google Credentials Summary:**
- **Client ID**: From Google Cloud Console → Credentials (starts with numbers, ends with `.apps.googleusercontent.com`)
- **Client Secret**: From Google Cloud Console → Credentials (starts with `GOCSPX-`)

---

## 3. Facebook OAuth Setup

### Step 1: Create Facebook App

1. Go to [Facebook Developers](https://developers.facebook.com/)
2. Click **My Apps** → **Create App**
3. Select **Consumer** as app type → **Next**
4. Fill in:
   - **App Display Name**: Wakelink
   - **App Contact Email**: Your email
5. Click **Create App**

### Step 2: Add Facebook Login Product

1. In your app dashboard, find **Add a Product**
2. Click **Set Up** on **Facebook Login**
3. Select **Web** as platform
4. Fill in:
   - **Site URL**: `https://your-project.supabase.co`
5. Click **Save** → **Continue**

### Step 3: Configure Settings

1. Go to **Settings** → **Basic**
2. Note your **App ID** and **App Secret**
3. Click **Show** next to App Secret and copy it
4. Add **App Domains**: `your-project.supabase.co`
5. In **Settings** → **Basic**, add **Privacy Policy URL** and **Terms of Service URL** (required for production)
6. Go to **Facebook Login** → **Settings**
7. Add **Valid OAuth Redirect URIs**:
   - `https://your-project.supabase.co/auth/v1/callback`
   - `wakelink://auth/callback`

### Step 4: Configure in Supabase

1. Go to [Supabase Dashboard](https://supabase.com/dashboard)
2. Select your project
3. Navigate to **Authentication** → **Providers**
4. Find **Facebook** and click to configure
5. Fill in:
   - **Enabled**: Toggle ON
   - **Client ID (for OAuth)**: Your Facebook App ID
   - **Client Secret (for OAuth)**: Your Facebook App Secret
6. Click **Save**

**Facebook Credentials:**
- **Client ID**: Your Facebook App ID
- **Client Secret**: Your Facebook App Secret

---

## 4. Configure Redirect URL in Supabase

1. In Supabase Dashboard, go to **Authentication** → **URL Configuration**
2. Add to **Redirect URLs**:
   - `wakelink://auth/callback`
   - `exp://localhost:8081` (for Expo development)
3. Click **Save**

---

## 5. Environment Variables (Optional)

If you want to use environment variables for the redirect URL in your app, add to `.env`:

```env
EXPO_PUBLIC_SUPABASE_REDIRECT_URL=wakelink://auth/callback
```

---

## Security Notes

⚠️ **IMPORTANT**:
- **Never commit** client secrets to version control
- **Never share** client secrets publicly
- Store secrets only in Supabase Dashboard (server-side)
- Client IDs can be public (they're in your app code)
- Client secrets must remain private

---

## Testing

After configuring all providers:

1. Restart your Expo development server
2. Try logging in with each provider:
   - **Continue with Apple**
   - **Continue with Google**
   - **Continue with Facebook**
3. Each should redirect to the provider's login page
4. After authentication, you should be redirected back to your app

---

## Troubleshooting

### "Invalid redirect URI"
- Make sure the redirect URI in Supabase matches exactly what's configured in the OAuth provider
- For mobile: `wakelink://auth/callback`
- For web: `https://your-project.supabase.co/auth/v1/callback`

### "App not verified" (Google/Facebook)
- Complete the OAuth consent screen setup
- For production, you may need to submit your app for verification

### Apple Sign In not working
- Make sure your Bundle ID matches exactly
- Verify the `.p8` key file is correct
- Check that Team ID and Key ID are correct

---

## Quick Reference

| Provider | Client ID Location | Secret Location | Where to Configure |
|----------|-------------------|-----------------|-------------------|
| **Apple** | Services ID | `.p8` key file | Supabase Dashboard → Auth → Providers → Apple |
| **Google** | Google Cloud Console | Google Cloud Console | Supabase Dashboard → Auth → Providers → Google |
| **Facebook** | Facebook App Dashboard | Facebook App Dashboard | Supabase Dashboard → Auth → Providers → Facebook |

