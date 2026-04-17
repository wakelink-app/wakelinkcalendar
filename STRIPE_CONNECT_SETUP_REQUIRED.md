# Stripe Connect Platform Profile Setup Required

## The Issue

Your backend API is deployed and working, but Stripe requires you to complete your platform profile before you can create connected accounts for owners.

Error message:
```
You must complete your platform profile to use Connect and create live connected accounts.
```

## How to Fix

### Step 1: Go to Stripe Dashboard

Visit: **https://dashboard.stripe.com/connect/accounts/overview**

Or go to:
1. https://dashboard.stripe.com
2. Click **Connect** in the left sidebar
3. Click **Get Started** or **Settings**

### Step 2: Complete the Platform Profile Questionnaire

Stripe will ask you questions about:
- Your business type
- What you're using Stripe Connect for
- Business information
- Tax information
- Bank account details (for receiving platform fees)

### Step 3: Wait for Approval

After submitting the questionnaire:
- Stripe may need to review your application
- This can take a few minutes to a few hours
- You'll receive an email when approved

### Step 4: Test Again

Once approved:
1. Try linking a bank account again from the app
2. The backend will be able to create Stripe Connect accounts
3. Owners can link their bank accounts

## Alternative: Use Test Mode First

If you want to test without completing the profile:

1. Use Stripe **Test Mode** keys instead of Live keys
2. Test mode doesn't require the platform profile
3. Switch to live keys after completing the profile

### Test Mode Keys

You can find test keys in Stripe Dashboard:
- Go to: https://dashboard.stripe.com/test/apikeys
- Copy your test publishable key (starts with `pk_test_`)
- Copy your test secret key (starts with `sk_test_`)

Update your backend environment variable:
```
STRIPE_SECRET_KEY=sk_test_...your-test-key...
```

And update your mobile app's Stripe publishable key in `constants/Stripe.ts`:
```
STRIPE_PUBLISHABLE_KEY=pk_test_...your-test-key...
```

## Important Notes

- ✅ This is a **one-time setup** - once approved, you're good to go
- ✅ The platform profile is required for **live mode** only
- ✅ Test mode works without the profile (for testing)
- ⚠️ You need to complete this to enable bank account linking in production

