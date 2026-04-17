# Cashout Endpoint - Correct Implementation

## POST `/api/payments/cashout-pending`

**Request Body:**
```json
{
  "owner_id": "owner_user_id",
  "owner_stripe_account_id": "acct_xxxxx",
  "booking_ids": ["booking_id_1", "booking_id_2"],
  "payment_intent_ids": ["pi_xxxxx1", "pi_xxxxx2"],
  "total_amount": 13500,  // Total owner payout in cents (after platform fee)
  "currency": "usd"
}
```

**Response:**
```json
{
  "transfer_id": "tr_xxxxx",
  "success": true,
  "transferred_count": 2,
  "total_amount": 13500
}
```

**Backend Implementation:**
```javascript
app.post('/api/payments/cashout-pending', async (req, res) => {
  try {
    const {
      owner_id,
      owner_stripe_account_id,
      booking_ids,
      total_amount,
      currency = 'usd'
    } = req.body;

    // Create a single transfer to owner's Stripe Connect account for all pending payments
    const transfer = await stripe.transfers.create({
      amount: total_amount,
      currency,
      destination: owner_stripe_account_id,
      metadata: {
        owner_id,
        booking_ids: booking_ids.join(','),
        cashout_type: 'pending_payouts',
      },
    });

    res.json({
      transfer_id: transfer.id,
      success: true,
      transferred_count: booking_ids.length,
      total_amount: total_amount,
    });
  } catch (error) {
    console.error('Error cashing out payments:', error);
    res.status(500).json({ error: error.message });
  }
});
```

