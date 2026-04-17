# Setting Up Service Role Key

⚠️ **SECURITY WARNING**: The service role key has full admin access to your Supabase project. Never commit it to version control or use it in client-side code.

## Your Service Role Key

Copy the value from **Supabase Dashboard → Project Settings → API → service_role** (`sb_secret_…`). Do not paste real keys into this repo.

## Step 1: Set as Supabase Secret (Recommended)

### Using Supabase CLI:

```bash
supabase secrets set SUPABASE_SERVICE_ROLE_KEY=YOUR_SERVICE_ROLE_KEY_HERE
```

### Using Supabase Dashboard:

1. Go to your Supabase Dashboard
2. Navigate to **Settings** → **Edge Functions** → **Secrets**
3. Add a new secret:
   - **Name**: `SUPABASE_SERVICE_ROLE_KEY`
   - **Value**: (paste from Dashboard only — never commit the real value)
4. Click **Save**

## Step 2: Deploy the Edge Function

```bash
supabase functions deploy update-password
```

## Step 3: Verify It's Set Up

The Edge Function will automatically use the secret when deployed. You can test it using the password reset flow in your app.

## Security Checklist

- ✅ Secret is stored in Supabase (not in code)
- ✅ `.env` file is in `.gitignore` (if you create one locally)
- ✅ Secret is NOT in any code files
- ✅ Secret is NOT in version control
- ✅ Only used in Edge Functions (server-side)

## Important Notes

- The service role key gives FULL ACCESS to your database
- Never share this key publicly
- Never commit it to Git
- Never use it in client-side code (React Native app)
- Only use it in Supabase Edge Functions or other server-side code
