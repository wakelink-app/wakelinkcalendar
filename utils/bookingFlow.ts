/**
 * @deprecated This in-memory state management is deprecated.
 * Use bookingService.ts (Supabase-based) instead.
 * This file is kept for backward compatibility but will be removed in a future version.
 * 
 * Booking flow data structures and state management
 */

export interface RentalRequest {
  id: string;
  renterName: string;
  renterId: string;
  duration: number; // hours (1, 2, 3, or 4)
  userLocation: {
    latitude: number;
    longitude: number;
  };
  status: 'pending' | 'owner_responded' | 'renter_confirmed' | 'owner_sent_details' | 'completed';
  createdAt: number;
}

export interface OwnerResponse {
  requestId: string;
  ownerId: string;
  ownerName: string;
  jetSkiId: string;
  jetSkiName: string;
  timeSlot: string; // e.g., "9:00 AM - 11:00 AM"
  startTime: string; // e.g., "9:00 AM"
}

export interface BookingDetails {
  requestId: string;
  ownerId: string;
  ownerName: string;
  renterName: string;
  renterId: string;
  jetSkiName: string;
  duration: number;
  timeSlot: string;
  startTime: string;
  address: string;
  specialNotes: string;
  status: 'pending' | 'confirmed' | 'completed';
  createdAt: number;
}

// In-memory storage (replace with actual database/API in production)
let rentalRequests: RentalRequest[] = [];
let ownerResponses: OwnerResponse[] = [];
let bookings: BookingDetails[] = [];
let declinedOwners: { requestId: string; ownerId: string }[] = [];
let acceptedOwners: { requestId: string; ownerId: string }[] = []; // Track accepted owners
let ownerIndex: { [requestId: string]: number } = {}; // Track which owner we're trying
let availableOwnersMap: { [requestId: string]: any[] } = {}; // Store available owners per request

export const BookingFlow = {
  // Create a new rental request
  createRentalRequest: (
    renterName: string,
    renterId: string,
    duration: number,
    userLocation: { latitude: number; longitude: number }
  ): RentalRequest => {
    const request: RentalRequest = {
      id: `req_${Date.now()}`,
      renterName,
      renterId,
      duration,
      userLocation,
      status: 'pending',
      createdAt: Date.now(),
    };
    rentalRequests.push(request);
    return request;
  },

  // Get rental request by ID
  getRentalRequest: (requestId: string): RentalRequest | undefined => {
    return rentalRequests.find((r) => r.id === requestId);
  },

  // Owner responds with jet ski and time
  ownerResponds: (response: OwnerResponse): void => {
    ownerResponses.push(response);
    const request = rentalRequests.find((r) => r.id === response.requestId);
    if (request) {
      request.status = 'owner_responded';
    }
  },

  // Get owner response for a request
  getOwnerResponse: (requestId: string): OwnerResponse | undefined => {
    return ownerResponses.find((r) => r.requestId === requestId);
  },

  // Renter confirms the booking
  renterConfirms: (requestId: string): void => {
    const request = rentalRequests.find((r) => r.id === requestId);
    if (request) {
      request.status = 'renter_confirmed';
    }
  },

  // Owner sends address and notes
  ownerSendsDetails: (
    requestId: string,
    address: string,
    specialNotes: string
  ): void => {
    const request = rentalRequests.find((r) => r.id === requestId);
    const response = ownerResponses.find((r) => r.requestId === requestId);
    
    if (request && response) {
      request.status = 'owner_sent_details';
      
      const booking: BookingDetails = {
        requestId,
        ownerId: response.ownerId,
        ownerName: response.ownerName,
        renterName: request.renterName,
        renterId: request.renterId,
        jetSkiName: response.jetSkiName,
        duration: request.duration,
        timeSlot: response.timeSlot,
        startTime: response.startTime,
        address,
        specialNotes,
        status: 'confirmed',
        createdAt: Date.now(),
      };
      
      bookings.push(booking);
    }
  },

  // Renter confirms receipt of details
  renterReceivesDetails: (requestId: string): void => {
    const booking = bookings.find((b) => b.requestId === requestId);
    if (booking) {
      booking.status = 'completed';
    }
  },

  // Get all bookings for a user (renter or owner)
  getUserBookings: (userId: string, userType: 'renter' | 'owner'): BookingDetails[] => {
    if (userType === 'renter') {
      return bookings.filter((b) => b.renterId === userId);
    } else {
      return bookings.filter((b) => b.ownerId === userId);
    }
  },

  // Get pending requests for an owner
  getPendingRequestsForOwner: (ownerId: string): RentalRequest[] => {
    return rentalRequests.filter((r) => r.status === 'pending');
  },

  // Get next owner to notify (simulating push notification order)
  getNextOwnerToNotify: (requestId: string, allOwners: any[]): any | null => {
    // Check if an owner has already accepted
    const accepted = acceptedOwners.find((a) => a.requestId === requestId);
    if (accepted) {
      // An owner already accepted, return that owner
      return allOwners.find((o) => o.id === accepted.ownerId) || null;
    }

    const currentIndex = ownerIndex[requestId] || 0;
    const declined = declinedOwners.filter((d) => d.requestId === requestId);
    const declinedIds = declined.map((d) => d.ownerId);

    // Find next owner that hasn't declined
    for (let i = currentIndex; i < allOwners.length; i++) {
      if (!declinedIds.includes(allOwners[i].id)) {
        ownerIndex[requestId] = i;
        return allOwners[i];
      }
    }

    return null; // No more owners to try
  },

  // Owner declines the request
  ownerDeclines: (requestId: string, ownerId: string): void => {
    declinedOwners.push({ requestId, ownerId });
  },

  // Owner accepts the request (stops trying other owners)
  ownerAccepts: (requestId: string, ownerId: string): void => {
    // Only store first acceptance
    const existing = acceptedOwners.find((a) => a.requestId === requestId);
    if (!existing) {
      acceptedOwners.push({ requestId, ownerId });
    }
  },

  // Check if an owner has already accepted
  hasAcceptedOwner: (requestId: string): boolean => {
    return acceptedOwners.some((a) => a.requestId === requestId);
  },

  // Check if all owners have been tried
  allOwnersTried: (requestId: string, totalOwners: number): boolean => {
    const declined = declinedOwners.filter((d) => d.requestId === requestId);
    return declined.length >= totalOwners;
  },

  // Store available owners for a request
  storeAvailableOwners: (requestId: string, owners: any[]): void => {
    availableOwnersMap[requestId] = owners;
  },

  // Get available owners for a request
  getAvailableOwners: (requestId: string): any[] => {
    return availableOwnersMap[requestId] || [];
  },
};

