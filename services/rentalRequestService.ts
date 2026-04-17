/**
 * Rental Request Service - Unified with Supabase
 * 
 * This service maintains backward compatibility with the old RentalRequest interface
 * while using the unified bookingService.ts as the backend.
 * 
 * Status Mapping:
 * - pending_owner -> SEARCHING
 * - owner_proposed -> OWNER_SENT_OFFER
 * - renter_confirmed -> RENTER_ACCEPTED
 * - details_sent -> DETAILS_SENT
 * - completed -> COMPLETED
 * - declined -> REJECTED
 * - cancelled -> CANCELLED
 */

import { RentalRequest, RentalRequestStatus } from '../types/rentalRequest';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;
import {
  getBookingRequest,
  getOwnerBookings,
  getRenterBookings,
  getPendingBookingRequests,
  updateBookingState,
  getCompletedBookingsCount,
  deleteBookingRequest,
  subscribeToRequest as subscribeToBookingRequest,
  subscribeToPendingRequests as subscribeToPendingBookingRequests,
  type BookingRequest,
  type BookingState,
} from './bookingService';

// ============================================================================
// Constants
// ============================================================================

const DEFAULT_POLL_INTERVAL_MS = 1000;
const DEFAULT_LOCATION = { latitude: 0, longitude: 0 }; // Fallback location

// ============================================================================
// Status Mapping
// ============================================================================

// Status mapping: Old RentalRequestStatus -> New BookingState
const mapToBookingState = (oldStatus: RentalRequestStatus): BookingState => {
  const mapping: Record<RentalRequestStatus, BookingState> = {
    'pending_owner': 'SEARCHING',
    'declined': 'REJECTED',
    'owner_proposed': 'OWNER_SENT_OFFER',
    'renter_rejected': 'REJECTED',
    'renter_confirmed': 'RENTER_ACCEPTED',
    'details_sent': 'DETAILS_SENT',
    'in_progress': 'DOC_SIGNED',
    'completed': 'COMPLETED',
    'cancelled': 'CANCELLED',
  };
  return mapping[oldStatus] || 'SEARCHING';
};

// Status mapping: New BookingState -> Old RentalRequestStatus
const mapToRentalStatus = (newStatus: BookingState): RentalRequestStatus => {
  const mapping: Record<BookingState, RentalRequestStatus> = {
    'SEARCHING': 'pending_owner',
    'OWNER_LOCKED': 'pending_owner',
    'OWNER_SENT_OFFER': 'owner_proposed',
    'RENTER_ACCEPTED': 'renter_confirmed',
    'DETAILS_SENT': 'details_sent',
    'DOC_SIGNED': 'in_progress',
    'COMPLETED': 'completed',
    'CANCELLED': 'cancelled',
    'REJECTED': 'declined',
    'expired': 'cancelled',
  };
  return mapping[newStatus] || 'pending_owner';
};

// ============================================================================
// Conversion Utilities
// ============================================================================

/**
 * Convert BookingRequest to RentalRequest
 */
const convertToRentalRequest = (booking: BookingRequest): RentalRequest => {
  return {
    id: booking.id,
    renterId: booking.renter_id,
    renterName: booking.renter_name || undefined,
    ownerId: booking.claimed_by_owner_id || null,
    hours: booking.hours,
    listingId: booking.listing_id || null,
    jetSkiModel: booking.listing_name || null,
    startTime: booking.start_time || null,
    endTime: booking.end_time || null,
    address: booking.address || null,
    notes: booking.special_notes || null,
    price: booking.total_price || booking.listing_price_per_hour || undefined,
    signedAgreementUrl: booking.signed_document_url || null,
    status: mapToRentalStatus(booking.status),
    createdAt: booking.created_at,
    updatedAt: booking.updated_at,
  };
};

/**
 * Convert RentalRequest to BookingRequest updates
 */
const convertToBookingUpdates = (updates?: Partial<RentalRequest>): Record<string, unknown> => {
  if (!updates) return {};
  
  const bookingUpdates: Record<string, unknown> = {};
  if (updates.listingId !== undefined) bookingUpdates.listing_id = updates.listingId;
  if (updates.ownerId !== undefined) bookingUpdates.claimed_by_owner_id = updates.ownerId;
  if (updates.startTime !== undefined) bookingUpdates.start_time = updates.startTime;
  if (updates.endTime !== undefined) bookingUpdates.end_time = updates.endTime;
  if (updates.address !== undefined) bookingUpdates.address = updates.address;
  if (updates.notes !== undefined) bookingUpdates.special_notes = updates.notes;
  if (updates.price !== undefined) bookingUpdates.total_price = updates.price;
  if (updates.signedAgreementUrl !== undefined) bookingUpdates.signed_document_url = updates.signedAgreementUrl;
  
  return bookingUpdates;
};

// ============================================================================
// Subscriber Management
// ============================================================================

const requestSubscribers = new Map<string, ((request: RentalRequest) => void)[]>();
const pendingRequestsSubscribers: ((requests: RentalRequest[]) => void)[] = [];

/**
 * Notify subscribers of a request change
 */
const notifyRequestSubscribers = (request: RentalRequest) => {
  const subscribers = requestSubscribers.get(request.id) || [];
  subscribers.forEach(cb => cb(request));
};

/**
 * Notify pending requests subscribers
 */
const notifyPendingSubscribers = async () => {
  try {
    const pending = await getPendingBookingRequests();
    const converted = pending.map(convertToRentalRequest);
    pendingRequestsSubscribers.forEach(cb => cb(converted));
  } catch (error) {
    if (__DEV__) {
      console.error('[RentalRequestService] Error notifying pending subscribers:', error);
    }
  }
};

export const rentalRequestService = {
  /**
   * Create a new rental request
   * Note: This should use bookingService.createBookingRequest instead
   */
  async createRequest(data: {
    renterId: string;
    renterName?: string;
    hours: number;
  }): Promise<RentalRequest> {
    // For backward compatibility, we need to import createBookingRequest
    const { createBookingRequest } = await import('./bookingService');
    
    const booking = await createBookingRequest({
      renterId: data.renterId,
      renterName: data.renterName,
      hours: data.hours,
      userLocation: DEFAULT_LOCATION,
    });
    
    return convertToRentalRequest(booking);
  },

  /**
   * Get a rental request by ID
   */
  async getRequest(requestId: string): Promise<RentalRequest | null> {
    try {
      const booking = await getBookingRequest(requestId);
      if (!booking) return null;
      return convertToRentalRequest(booking);
    } catch (error) {
      if (__DEV__) {
        console.error('[RentalRequestService] Error getting rental request:', error);
      }
      return null;
    }
  },

  /**
   * Subscribe to real-time updates for a rental request
   */
  subscribeToRequest(
    requestId: string,
    callback: (request: RentalRequest) => void
  ) {
    // Add to subscribers
    const subscribers = requestSubscribers.get(requestId) || [];
    subscribers.push(callback);
    requestSubscribers.set(requestId, subscribers);

    // Initial call
    this.getRequest(requestId).then(request => {
      if (request) callback(request);
    });

    // Subscribe to booking service
    const unsubscribe = subscribeToBookingRequest(
      requestId,
      (booking) => {
        if (booking) {
          const rentalRequest = convertToRentalRequest(booking);
          callback(rentalRequest);
          notifyRequestSubscribers(rentalRequest);
        }
      },
      DEFAULT_POLL_INTERVAL_MS
    );

    return () => {
      unsubscribe();
      const subs = requestSubscribers.get(requestId) || [];
      const index = subs.indexOf(callback);
      if (index > -1) {
        subs.splice(index, 1);
        if (subs.length === 0) {
          requestSubscribers.delete(requestId);
        } else {
          requestSubscribers.set(requestId, subs);
        }
      }
    };
  },

  /**
   * Update rental request status
   */
  async updateStatus(
    requestId: string,
    status: RentalRequestStatus,
    updates?: Partial<RentalRequest>
  ): Promise<void> {
    const bookingStatus = mapToBookingState(status);
    const bookingUpdates = convertToBookingUpdates(updates);
    
    const result = await updateBookingState(requestId, bookingStatus, bookingUpdates);

    if (!result.success) {
      throw new Error(result.error || 'Failed to update status');
    }

    // Notify subscribers
    const updatedRequest = await this.getRequest(requestId);
    if (updatedRequest) {
      notifyRequestSubscribers(updatedRequest);
    }

    // Notify pending subscribers if status changed
    if (status === 'pending_owner' || (updatedRequest && updatedRequest.status === 'pending_owner')) {
      await notifyPendingSubscribers();
    }
  },

  /**
   * Owner proposes a listing and time
   */
  async ownerProposes(data: {
    requestId: string;
    ownerId: string;
    listingId: string;
    jetSkiModel: string;
    startTime: string;
    endTime: string;
    price?: number;
  }): Promise<void> {
    await this.updateStatus(
      data.requestId,
      'owner_proposed',
      {
        ownerId: data.ownerId,
        listingId: data.listingId,
        jetSkiModel: data.jetSkiModel,
        startTime: data.startTime,
        endTime: data.endTime,
        price: data.price,
      }
    );
  },

  /**
   * Owner sends details (address and notes)
   */
  async ownerSendsDetails(
    requestId: string,
    address: string,
    notes: string
  ): Promise<void> {
    await this.updateStatus(
      requestId,
      'details_sent',
      {
        address,
        notes,
      }
    );
  },

  /**
   * Get all pending requests for owners
   */
  async getPendingRequests(): Promise<RentalRequest[]> {
    try {
      const pending = await getPendingBookingRequests();
      return pending.map(convertToRentalRequest);
    } catch (error) {
      if (__DEV__) {
        console.error('[RentalRequestService] Error getting pending requests:', error);
      }
      return [];
    }
  },

  /**
   * Get requests for a specific owner
   */
  async getOwnerRequests(ownerId: string): Promise<RentalRequest[]> {
    try {
      const bookings = await getOwnerBookings(ownerId);
      return bookings.map(convertToRentalRequest);
    } catch (error) {
      if (__DEV__) {
        console.error('[RentalRequestService] Error getting owner requests:', error);
      }
      return [];
    }
  },

  /**
   * Get requests for a specific renter
   */
  async getRenterRequests(renterId: string): Promise<RentalRequest[]> {
    try {
      const bookings = await getRenterBookings(renterId);
      return bookings.map(convertToRentalRequest);
    } catch (error) {
      if (__DEV__) {
        console.error('[RentalRequestService] Error getting renter requests:', error);
      }
      return [];
    }
  },

  /**
   * Get total completed bookings count for a renter
   */
  async getCompletedBookingsCount(renterId: string): Promise<number> {
    return getCompletedBookingsCount(renterId);
  },

  /**
   * Delete a rental request
   */
  async deleteRequest(requestId: string): Promise<void> {
    await deleteBookingRequest(requestId);
    await notifyPendingSubscribers();
  },

  /**
   * Subscribe to pending requests (for owners)
   */
  subscribeToPendingRequests(
    callback: (requests: RentalRequest[]) => void
  ) {
    // Add to subscribers
    pendingRequestsSubscribers.push(callback);

    // Initial call
    this.getPendingRequests().then(callback);

    // Subscribe to booking service
    const unsubscribe = subscribeToPendingBookingRequests(
      (bookings) => {
        const converted = bookings.map(convertToRentalRequest);
        callback(converted);
      },
      DEFAULT_POLL_INTERVAL_MS
    );

    return () => {
      unsubscribe();
      const index = pendingRequestsSubscribers.indexOf(callback);
      if (index > -1) {
        pendingRequestsSubscribers.splice(index, 1);
      }
    };
  },
};
