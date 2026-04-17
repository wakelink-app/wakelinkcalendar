# Listings Persistence Setup

## Problem Fixed
Listings were being stored in AsyncStorage (device-specific) instead of Supabase database. This caused listings to not persist across devices.

## Solution
All listings are now stored in Supabase database (`owner_listings` table) for cross-device persistence. The app automatically migrates existing listings from AsyncStorage to Supabase on first load.

## Changes Made

### 1. Created Database Migration (`supabase/migrations/025_create_owner_listings_table.sql`)
- Creates `owner_listings` table with proper structure
- Sets up Row Level Security (RLS) policies
- Creates indexes for efficient queries
- Adds automatic `updated_at` trigger

### 2. Created Owner Listings Service (`services/ownerListingsService.ts`)
- `getOwnerListings()` - Get all listings for current user
- `getOwnerListingById()` - Get a specific listing
- `createOwnerListing()` - Create a new listing
- `updateOwnerListing()` - Update an existing listing
- `deleteOwnerListing()` - Delete a listing
- `migrateListingsFromStorage()` - One-time migration from AsyncStorage

### 3. Updated Components
- **`app/owner-hub-my-listings.tsx`** - Now uses Supabase instead of AsyncStorage
  - Loads listings from Supabase on mount
  - Automatically migrates from AsyncStorage if needed
  - Saves to Supabase when creating/updating/deleting

## Required Setup

### 1. Run Database Migration

1. Go to your Supabase Dashboard
2. Navigate to **SQL Editor** in the left sidebar
3. Click **New Query**
4. Open file: `supabase/migrations/025_create_owner_listings_table.sql`
5. Copy ALL the SQL code
6. Paste into SQL Editor
7. Click **Run** (or press Cmd+Enter)
8. ✅ Should see "Success. No rows returned"

### 2. Verify Table Created

1. Click **Table Editor** in left sidebar
2. Look for `owner_listings` table
3. ✅ If you see it, database is ready!

## Migration Behavior

- On first app load after update, existing listings from AsyncStorage are automatically migrated to Supabase
- Migration only runs if:
  - User is authenticated
  - No listings exist in Supabase yet
  - Listings exist in AsyncStorage
- After migration, AsyncStorage data is kept as backup but Supabase becomes source of truth

## Data Structure

### Database Schema
```sql
owner_listings (
  id TEXT PRIMARY KEY,
  owner_id UUID REFERENCES auth.users(id),
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  photos JSONB, -- Array of image URLs
  price_per_hour TEXT NOT NULL,
  special_packages JSONB, -- Array of {hours: string, price: string}
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
)
```

### App Interface
```typescript
interface OwnerListing {
  id: string;
  name: string;
  description: string;
  photos: string[];
  pricePerHour: string;
  specialPackages: SpecialPackage[];
}
```

## Notes

- Listings are now persistent across all devices
- Real-time sync is available (can be enabled if needed)
- RLS policies ensure users can only access their own listings
- All CRUD operations are handled through the service layer
- Images in listings are already uploaded to Supabase Storage (from previous fix)

