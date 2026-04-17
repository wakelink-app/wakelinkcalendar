/**
 * @deprecated This service is deprecated. Use bookingService.ts instead.
 * This file re-exports from bookingService.ts for backward compatibility.
 * It will be removed in a future version - migrate to bookingService.ts.
 */

// Re-export all types and functions from the unified service
export {
  type BookingState,
  type BookingRequest,
  type StateUpdateResult,
  updateBookingState,
  getBookingRequest,
  cancelBookingRequest,
  rejectBookingRequest,
  ownerLockRequest,
  ownerSendOffer,
  renterAcceptOffer,
  ownerSendDetails,
  renterSignDocument,
  getRenterBookings,
  getOwnerBookings,
  pollBookingState,
} from './bookingService';
