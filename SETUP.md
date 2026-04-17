# Real-time Booking Flow Setup

## Supabase Configuration

This app uses Supabase for real-time data synchronization. You need to set up your Supabase project and configure the following:

### 1. Environment Variables

Create a `.env` file in the root directory:

```
EXPO_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
```

### 2. Database Schema

Create the following tables in your Supabase database:

#### `rental_requests` table

```sql
CREATE TABLE rental_requests (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  renter_id TEXT NOT NULL,
  renter_name TEXT,
  owner_id TEXT,
  hours INTEGER NOT NULL,
  listing_id TEXT,
  jet_ski_model TEXT,
  start_time TEXT,
  end_time TEXT,
  address TEXT,
  notes TEXT,
  price DECIMAL,
  status TEXT NOT NULL CHECK (status IN (
    'pending_owner',
    'declined',
    'owner_proposed',
    'renter_rejected',
    'renter_confirmed',
    'details_sent',
    'completed'
  )),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Enable real-time
ALTER PUBLICATION supabase_realtime ADD TABLE rental_requests;

-- Create indexes
CREATE INDEX idx_rental_requests_status ON rental_requests(status);
CREATE INDEX idx_rental_requests_renter_id ON rental_requests(renter_id);
CREATE INDEX idx_rental_requests_owner_id ON rental_requests(owner_id);
```

#### `listings` table

```sql
CREATE TABLE listings (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  jet_ski_models JSONB NOT NULL, -- Array of jet ski model names
  images JSONB NOT NULL, -- Array of image URLs
  price_per_hour DECIMAL NOT NULL,
  rating DECIMAL,
  location JSONB, -- {latitude: number, longitude: number}
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Create index
CREATE INDEX idx_listings_owner_id ON listings(owner_id);
```

### 3. Row Level Security (RLS)

Configure RLS policies based on your authentication setup. For now, you may want to disable RLS for development:

```sql
ALTER TABLE rental_requests DISABLE ROW LEVEL SECURITY;
ALTER TABLE listings DISABLE ROW LEVEL SECURITY;
```

**Note:** In production, you should enable RLS with proper policies based on your auth setup.

### 4. Real-time Setup

Ensure real-time is enabled in your Supabase project:
- Go to Database → Replication
- Enable replication for `rental_requests` table

## Flow Overview

### Renter Flow
1. **rental-duration** → User selects hours
2. **finding-owner** → Real-time wait for owner response
3. **renter-review-proposal** → View owner's proposal (listing, jet ski, time)
4. **waiting-for-owner-details** → Wait for address/notes
5. **renter-booking-details** → Final booking summary

### Owner Flow
1. **owner-incoming-requests** → List of pending requests
2. **owner-request-decision** → Accept/decline request
3. **owner-select-listing-time** → Choose listing, jet ski, and time
4. **waiting-for-renter** → Wait for renter confirmation
5. **owner-enter-details** → Enter address and notes
6. **owner-final-waiting** → Wait for renter acknowledgment
7. **owner-booking-confirmed** → Final confirmation screen

## Status Flow

```
pending_owner → declined (if owner declines)
pending_owner → owner_proposed (if owner accepts)
owner_proposed → renter_rejected (if renter declines)
owner_proposed → renter_confirmed (if renter accepts)
renter_confirmed → details_sent (when owner sends address)
details_sent → completed (when renter acknowledges)
```

## Next Steps

1. Set up your Supabase project
2. Create the database tables
3. Configure environment variables
4. Test the flow end-to-end
5. Add authentication (replace hardcoded user IDs)
6. Add proper error handling and loading states
7. Implement the listings service with actual data

