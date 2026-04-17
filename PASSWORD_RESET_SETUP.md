# Password Reset Setup Guide

This guide explains how to set up the password reset functionality using the Supabase Edge Function.

## Prerequisites

1. Supabase project with Edge Functions enabled
2. Service role key from your Supabase project

## Step 1: Get Your Service Role Key

1. Go to your Supabase Dashboard: https://supabase.com/dashboard
2. Select your project
3. Go to **Settings** → **API**
4. Find the **service_role** key (NOT the anon key)
5. Copy this key - you'll need it for the Edge Function

⚠️ **Important**: The service role key has admin privileges. Never expose it in client-side code or commit it to version control.

## Step 2: Deploy the Edge Function

### Option A: Using Supabase CLI (Recommended)

1. Install Supabase CLI if you haven't already:
   ```bash
   npm install -g supabase
   ```

2. Login to Supabase:
   ```bash
   supabase login
   ```

3. Link your project:
   ```bash
   supabase link --project-ref your-project-ref
   ```
   (You can find your project ref in your Supabase project URL)

4. Set the service role key as a secret:
   ```bash
   supabase secrets set SUPABASE_SERVICE_ROLE_KEY=your-service-role-key-here
   ```

5. Deploy the function:
   ```bash
   supabase functions deploy update-password
   ```

### Option B: Using Supabase Dashboard

1. Go to your Supabase Dashboard
2. Navigate to **Edge Functions** in the left sidebar
3. Click **Create a new function**
4. Name it `update-password`
5. Copy the code from `supabase/functions/update-password/index.ts`
6. Paste it into the function editor
7. Click **Deploy**

8. Set the environment variable:
   - Go to **Settings** → **Edge Functions** → **Secrets**
   - Add a new secret:
     - Name: `SUPABASE_SERVICE_ROLE_KEY`
     - Value: Your service role key (from Step 1)
   - Save the secret

## Step 3: Test the Function

You can test the function using curl or Postman:

```bash
curl -X POST 'https://your-project-ref.supabase.co/functions/v1/update-password' \
  -H 'Authorization: Bearer YOUR_ANON_KEY' \
  -H 'Content-Type: application/json' \
  -d '{
    "email": "test@example.com",
    "newPassword": "newpassword123"
  }'
```

## Step 4: Verify Password Reset Flow

1. Go to the login page in your app
2. Click "Forgot Password?"
3. Enter your email address
4. Check your email for the 5-digit code
5. Enter the code on the verification page
6. Enter your new password
7. Try logging in with the new password

## Troubleshooting

### Function returns 404
- Make sure the function is deployed
- Check that you're using the correct URL format: `/functions/v1/update-password`

### Function returns 500 error
- Check that `SUPABASE_SERVICE_ROLE_KEY` is set as a secret
- Verify the service role key is correct
- Check the Edge Function logs in the Supabase Dashboard

### Password doesn't update
- Verify the email address is correct
- Check that the user exists in Supabase Auth
- Review the Edge Function logs for errors

## Security Notes

- The service role key should **NEVER** be used in client-side code
- The Edge Function validates input and requires proper authentication
- Passwords are hashed by Supabase automatically
- The function uses CORS headers to allow requests from your app

## Additional Resources

- [Supabase Edge Functions Documentation](https://supabase.com/docs/guides/functions)
- [Supabase Auth Admin API](https://supabase.com/docs/reference/javascript/auth-admin-api)

