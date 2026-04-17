/**
 * @deprecated This service is deprecated. Use bookingService.ts instead.
 * This file re-exports from bookingService.ts for backward compatibility.
 * It will be removed in a future version - migrate to bookingService.ts.
 */

// Re-export all types and functions from the unified service
export {
  type BookingRequest,
  type CreateBookingRequestParams,
  type ClaimBookingRequestResult,
  createBookingRequest,
  claimBookingRequest,
  getBookingRequest,
  getPendingBookingRequests,
  getNearbyOnlineOwners,
} from './bookingService';
