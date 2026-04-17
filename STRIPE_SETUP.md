# Stripe Connect Setup Guide

This app uses Stripe Connect to handle bank account linking and payouts for owners.

## Stripe Keys Configuration

✅ **Publishable Key**: Configured in `constants/Stripe.ts` and initialized in the app via `StripeProvider` in `app/_layout.tsx`

⚠️ **Secret Key**: The secret key is stored in `constants/Stripe.ts` for reference but should **ONLY** be used in your backend API. Set it as an environment variable in your backend:

```bash
STRIPE_SECRET_KEY=sk_live_YOUR_SECRET_KEY_FROM_STRIPE_DASHBOARD
```

**IMPORTANT**: Never commit the secret key to version control or use it in client-side code. Always use environment variables in your backend.

## Backend API Requirements

You need to create a backend API that handles Stripe Connect operations. The following endpoints are required:

### 1. Create Stripe Connect Account
**POST** `/api/stripe/create-account`

Request body:
```json
{
  "ownerId": "owner_1",
  "email": "owner@example.com"
}
```

Response:
```json
{
  "accountId": "acct_xxxxx",
  "email": "owner@example.com",
  "detailsSubmitted": false,
  "chargesEnabled": false,
  "payoutsEnabled": false
}
```

### 2. Create Account Link
**POST** `/api/stripe/create-account-link`

Request body:
```json
{
  "accountId": "acct_xxxxx",
  "refreshUrl": "wakelink://owner-hub-earnings",
  "returnUrl": "wakelink://owner-hub-earnings"
}
```

Response:
```json
{
  "url": "https://connect.stripe.com/setup/...",
  "expires_at": 1234567890
}
```

### 3. Get Account Status
**GET** `/api/stripe/account-status/:accountId`

Response:
```json
{
  "accountId": "acct_xxxxx",
  "email": "owner@example.com",
  "detailsSubmitted": true,
  "chargesEnabled": true,
  "payoutsEnabled": true
}
```

### 4. Create Payout
**POST** `/api/stripe/create-payout`

Request body:
```json
{
  "accountId": "acct_xxxxx",
  "ownerId": "owner_1",
  "amount": 10000
}
```

Response:
```json
{
  "id": "po_xxxxx",
  "amount": 10000,
  "status": "pending",
  "arrival_date": 1234567890
}
```

### 5. Get Payout History
**GET** `/api/stripe/payouts/:accountId`

Response:
```json
{
  "payouts": [
    {
      "id": "po_xxxxx",
      "amount": 10000,
      "status": "paid",
      "arrival_date": 1234567890
    }
  ]
}
```

## Environment Variables

### Mobile App (Optional - for backend API URL)

Set the following in your `.env` file if you have a backend API:

```
EXPO_PUBLIC_API_URL=https://your-api.com
```

### Backend API (Required)

Set the following environment variable in your backend API:

```
STRIPE_SECRET_KEY=sk_live_YOUR_SECRET_KEY_FROM_STRIPE_DASHBOARD
```

## Example Backend Implementation (Node.js/Express)

```javascript
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);

// Create Connect account
app.post('/api/stripe/create-account', async (req, res) => {
  try {
    const account = await stripe.accounts.create({
      type: 'express',
      country: 'US',
      email: req.body.email,
      capabilities: {
        card_payments: { requested: true },
        transfers: { requested: true },
      },
    });
    
    res.json({
      accountId: account.id,
      email: account.email,
      detailsSubmitted: account.details_submitted,
      chargesEnabled: account.charges_enabled,
      payoutsEnabled: account.payouts_enabled,
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Create account link
app.post('/api/stripe/create-account-link', async (req, res) => {
  try {
    const accountLink = await stripe.accountLinks.create({
      account: req.body.accountId,
      refresh_url: req.body.refreshUrl,
      return_url: req.body.returnUrl,
      type: 'account_onboarding',
    });
    
    res.json({
      url: accountLink.url,
      expires_at: accountLink.expires_at,
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get account status
app.get('/api/stripe/account-status/:accountId', async (req, res) => {
  try {
    const account = await stripe.accounts.retrieve(req.params.accountId);
    
    res.json({
      accountId: account.id,
      email: account.email,
      detailsSubmitted: account.details_submitted,
      chargesEnabled: account.charges_enabled,
      payoutsEnabled: account.payouts_enabled,
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Create payout
app.post('/api/stripe/create-payout', async (req, res) => {
  try {
    const transfer = await stripe.transfers.create({
      amount: req.body.amount,
      currency: 'usd',
      destination: req.body.accountId,
    });
    
    res.json({
      id: transfer.id,
      amount: transfer.amount,
      status: transfer.status,
      arrival_date: transfer.created,
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Get payout history
app.get('/api/stripe/payouts/:accountId', async (req, res) => {
  try {
    const transfers = await stripe.transfers.list({
      destination: req.params.accountId,
      limit: 100,
    });
    
    res.json({
      payouts: transfers.data.map(t => ({
        id: t.id,
        amount: t.amount,
        status: t.reversed ? 'reversed' : 'paid',
        arrival_date: t.created,
      })),
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});
```

## Testing

For development/testing, the app will create mock accounts if the API is not available. However, for production, you must implement the backend API endpoints.

## Security Notes

- Never expose your Stripe secret key in the mobile app
- All Stripe operations should be done server-side
- Use environment variables for API keys
- Implement proper authentication/authorization for API endpoints
- Store Stripe account IDs securely (encrypted if possible)

