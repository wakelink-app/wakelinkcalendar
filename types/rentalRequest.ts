/**
 * RentalRequest status flow:
 * pending_owner -> declined (if owner declines)
 * pending_owner -> owner_proposed (if owner accepts and proposes)
 * owner_proposed -> renter_rejected (if renter declines)
 * owner_proposed -> renter_confirmed (if renter accepts)
 * renter_confirmed -> details_sent (when owner sends address/notes)
 * details_sent -> completed (when renter acknowledges)
 */

export type RentalRequestStatus =
  | 'pending_owner'
  | 'declined'
  | 'owner_proposed'
  | 'renter_rejected'
  | 'renter_confirmed'
  | 'details_sent'
  | 'in_progress'
  | 'completed'
  | 'cancelled';

export interface RentalRequest {
  id: string;
  renterId: string;
  renterName?: string;
  ownerId: string | null;
  hours: number;
  listingId: string | null;
  jetSkiModel: string | null;
  startTime: string | null; // e.g., "9:00 AM"
  endTime: string | null; // e.g., "11:00 AM"
  address: string | null;
  notes: string | null;
  price?: number; // Price per hour or total
  signedAgreementUrl?: string | null; // URL to signed agreement document
  bookingStartedAt?: string | null; // ISO timestamp when booking started
  overtimeCharges?: number; // Total overtime charges in dollars
  status: RentalRequestStatus;
  createdAt: string; // ISO timestamp
  updatedAt: string; // ISO timestamp
}

export interface Listing {
  id: string;
  ownerId: string;
  name: string; // e.g., "Miami Beach Rentals"
  jetSkiModels: string[]; // Available jet ski models
  images: string[]; // Image URLs
  pricePerHour: number;
  rating?: number;
  location?: {
    latitude: number;
    longitude: number;
  };
}

