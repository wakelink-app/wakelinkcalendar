# Complete Booking Flow Implementation

## Overview

The complete renter ↔ owner booking flow has been implemented with state-based transitions, atomic operations, and proper error handling.

## Database Schema

### Migration Files
1. **`supabase/migrations/001_create_booking_requests.sql`** - Initial booking requests table
2. **`supabase/migrations/002_update_booking_states.sql`** - Extended schema with all states and fields

### Booking States
- `SEARCHING` - Renter created request, waiting for owner
- `OWNER_LOCKED` - Owner claimed the request
- `OWNER_SENT_OFFER` - Owner selected listing and time
- `RENTER_ACCEPTED` - Renter accepted the offer
- `DETAILS_SENT` - Owner sent address and notes
- `DOC_SIGNED` - Renter signed the document
- `CANCELLED` - Request cancelled by renter or owner
- `REJECTED` - Request rejected by renter or owner
- `expired` - Request expired (backward compatibility)

## Flow Screens

### Renter Flow
1. **`rental-duration.tsx`** - Renter selects hours
2. **`waiting-for-owner.tsx`** - Waiting for owner to claim (with cancel)
3. **`waiting-for-owner-offer.tsx`** - Waiting for owner to send offer (with cancel)
4. **`renter-decision.tsx`** - Renter accepts/declines/cancels offer
5. **`waiting-for-owner-details.tsx`** - Waiting for owner to send details (with cancel)
6. **`renter-view-details.tsx`** - Renter views address and notes
7. **`renter-sign-document.tsx`** - Renter signs the document
8. **`renter-booking-complete.tsx`** - Booking completion confirmation

### Owner Flow
1. **`booking-flow.tsx`** - Owner taps notification, atomically claims request
2. **`owner-select-listing.tsx`** - Owner selects listing (with reject option)
3. **`owner-select-time.tsx`** - Owner selects start time
4. **`waiting-for-renter-decision.tsx`** - Waiting for renter to accept/decline
5. **`owner-enter-details.tsx`** - Owner enters address and notes (with reject option)
6. **`waiting-for-renter-document.tsx`** - Waiting for renter to sign document
7. **`owner-document-receipt.tsx`** - Owner receives signed document (can save to Files/Camera Roll)

## Services

### `services/bookingStateService.ts`
- `updateBookingState()` - Atomic state updates
- `getBookingRequest()` - Fetch booking request
- `cancelBookingRequest()` - Cancel request
- `rejectBookingRequest()` - Reject request
- `ownerLockRequest()` - Owner claims request
- `ownerSendOffer()` - Owner sends listing + time
- `renterAcceptOffer()` - Renter accepts offer
- `ownerSendDetails()` - Owner sends address + notes
- `renterSignDocument()` - Renter signs document
- `pollBookingState()` - Poll for state changes

## Key Features

### Atomic Operations
- All state transitions use `FOR UPDATE` row locking
- Prevents race conditions
- Ensures first-owner-wins logic

### Cancel/Reject Handling
- Renter can cancel at any time
- Owner can reject before sending details
- Both users return to Home with toast message
- State properly updated in database

### Waiting Screens
- Auto-polling every 1 second
- Automatically navigate on state change
- Show cancel button (where applicable)
- Handle cancelled/rejected states

### Document Signing
- Renter enters signature (name)
- Document URL stored in database
- Owner can save to Files (iOS) or Camera Roll
- Owner can open document

## Setup Instructions

### 1. Run Database Migrations
```sql
-- Run in Supabase SQL Editor:
-- 1. supabase/migrations/001_create_booking_requests.sql
-- 2. supabase/migrations/002_update_booking_states.sql
```

### 2. Optional Dependencies (for document saving)
```bash
npx expo install expo-file-system expo-media-library expo-sharing
```

These are optional - the flow works without them, but document saving won't function.

### 3. Environment Variables
Ensure `.env` has:
```
EXPO_PUBLIC_SUPABASE_URL=your_url
EXPO_PUBLIC_SUPABASE_ANON_KEY=your_key
EXPO_PUBLIC_PROJECT_ID=your_project_id
```

## Testing Flow

1. **Renter creates request** → `SEARCHING`
2. **Owner taps notification** → `OWNER_LOCKED`
3. **Owner selects listing** → Still `OWNER_LOCKED`
4. **Owner selects time** → `OWNER_SENT_OFFER`
5. **Renter accepts** → `RENTER_ACCEPTED`
6. **Owner sends details** → `DETAILS_SENT`
7. **Renter signs document** → `DOC_SIGNED`
8. **Flow complete**

## Error Handling

- All state transitions check for cancelled/rejected states
- Proper error messages shown to users
- Network errors handled gracefully
- Invalid states prevent further progression

## Security

- Row-level locking prevents race conditions
- State transitions are atomic
- First-owner-wins enforced server-side
- Expiration handled server-side

## Next Steps

1. Run database migrations in Supabase
2. Test the complete flow end-to-end
3. Install optional dependencies if document saving is needed
4. Customize document signing (PDF generation, etc.)
5. Add real-time subscriptions for better UX (optional)

