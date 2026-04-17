/**
 * Unified Booking Service
 * Single source of truth for all booking operations
 * Uses Supabase as the backend
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase, isSupabaseConfigured } from '../utils/supabase';
import { getUserStorageKey } from '../utils/auth';
import { calculateDistance } from '../utils/location';
import { DUMMY_OWNERS, Owner } from '../utils/location';
import {
  fetchConflictingListingIds,
  fetchOwnerIdsPassingDiscoveryRules,
} from './listingTimeConflicts';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

// ============================================================================
// Types
// ============================================================================

export type BookingState =
  | 'SEARCHING'
  | 'OWNER_LOCKED'
  | 'OWNER_SENT_OFFER'
  | 'RENTER_ACCEPTED'
  | 'DETAILS_SENT'
  | 'DOC_SIGNED'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'REJECTED'
  | 'expired';

export interface BookingRequest {
  id: string;
  renter_id: string;
  renter_name?: string;
  hours: number;
  status: BookingState;
  expires_at: string;
  claimed_by_owner_id?: string | null;
  listing_id?: string | null;
  listing_name?: string | null;
  listing_description?: string | null;
  listing_photos?: unknown;
  listing_price_per_hour?: number | null;
  total_price?: number | null;
  pricing_type?: 'special' | 'hourly' | null;
  special_id?: string | null;
  special_label?: string | null;
  start_time?: string | null;
  end_time?: string | null;
  address?: string | null;
  special_notes?: string | null;
  signed_document_url?: string | null;
  cancelled_by?: string | null;
  rejected_by?: string | null;
  rejection_reason?: string | null;
  renter_latitude?: number | null;
  renter_longitude?: number | null;
  jet_ski_type?: string | null; // 'wakelink', 'wakelink-lux', 'wakelink-grande', or 'two-skis'
  booking_started_at?: string | null; // Timestamp when owner started the booking timer
  created_at: string;
  updated_at: string;
}

export interface CreateBookingRequestParams {
  renterId: string;
  renterName?: string;
  hours: number;
  userLocation: {
    latitude: number;
    longitude: number;
  };
  jetSkiType?: string; // 'wakelink', 'wakelink-lux', 'wakelink-grande', or 'two-skis'
  pickupLocation?: {
    latitude: number;
    longitude: number;
  }; // Pickup center (pinned center on map) - defaults to userLocation if not provided
}

export interface ClaimBookingRequestResult {
  success: boolean;
  error?: string;
  request_id?: string;
  owner_id?: string;
  renter_id?: string;
  renter_name?: string;
  hours?: number;
  claimed_by?: string;
}

export interface StateUpdateResult {
  success: boolean;
  error?: string;
  request_id?: string;
  status?: BookingState;
}

// ============================================================================
// Constants
// ============================================================================

const BOOKING_REQUEST_EXPIRY_SECONDS = 15; // 15 seconds to search for owners
const DEFAULT_POLL_INTERVAL_MS = 1000;
const ACTIVE_BOOKING_STATES: readonly BookingState[] = ['RENTER_ACCEPTED', 'DETAILS_SENT', 'DOC_SIGNED', 'COMPLETED'] as const;

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Check if error is a network error
 */
function isNetworkError(error: unknown): boolean {
  if (error && typeof error === 'object' && 'message' in error) {
    const message = String((error as { message: unknown }).message);
    return message.includes('Network request failed') || message.includes('ECONNREFUSED');
  }
  return false;
}

/**
 * Create error message for network failures
 */
function getNetworkErrorMessage(): string {
  return 'Network request failed. Please check your Supabase configuration and internet connection.';
}

/**
 * Handle Supabase query error
 */
function handleSupabaseError(error: unknown, defaultMessage: string): Error {
  if (isNetworkError(error)) {
    return new Error(getNetworkErrorMessage());
  }
  if (error && typeof error === 'object' && 'message' in error) {
    return new Error(`${defaultMessage}: ${String((error as { message: unknown }).message)}`);
  }
  return new Error(defaultMessage);
}

// ============================================================================
// Request Creation & Claiming
// ============================================================================

/**
 * Create a new booking request with 15-second expiration
 */
export async function createBookingRequest(
  params: CreateBookingRequestParams
): Promise<BookingRequest> {
  if (!isSupabaseConfigured()) {
    throw new Error(
      'Supabase is not configured. Please set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in your .env file.'
    );
  }

  const expiresAt = new Date();
  expiresAt.setSeconds(expiresAt.getSeconds() + BOOKING_REQUEST_EXPIRY_SECONDS);
  
  // Set accept deadline (90 seconds window for small radius owners to accept)
  const ACCEPT_WINDOW_SECONDS = 90;
  const acceptDeadlineAt = new Date();
  acceptDeadlineAt.setSeconds(acceptDeadlineAt.getSeconds() + ACCEPT_WINDOW_SECONDS);

  console.log('📝 [Booking Service] Creating booking request...', {
    renterId: params.renterId,
    renterName: params.renterName,
    hours: params.hours,
    location: params.userLocation,
    jetSkiType: params.jetSkiType,
    expiresAt: expiresAt.toISOString(),
    acceptDeadlineAt: acceptDeadlineAt.toISOString(),
  });

  try {
    // Use pickup location if provided, otherwise use user location
    const pickupLat = params.pickupLocation?.latitude ?? params.userLocation.latitude;
    const pickupLng = params.pickupLocation?.longitude ?? params.userLocation.longitude;
    // Use single 10-mile radius
    const radiusMiles = 10;
    
    const insertStartTime = Date.now();
    const { data, error } = await supabase
      .from('booking_requests')
      .insert({
        renter_id: params.renterId,
        renter_name: params.renterName,
        hours: params.hours,
        status: 'SEARCHING',
        expires_at: expiresAt.toISOString(),
        renter_latitude: params.userLocation.latitude,
        renter_longitude: params.userLocation.longitude,
        jet_ski_type: params.jetSkiType || null,
        accept_deadline_at: acceptDeadlineAt.toISOString(),
        pickup_latitude: pickupLat,
        pickup_longitude: pickupLng,
        radius_stage: null, // No longer using stages, just single 10-mile radius
        radius_miles: radiusMiles,
      })
      .select()
      .single();

    const insertTime = Date.now() - insertStartTime;

    if (error) {
      console.error('❌ [Booking Service] Error creating request:', error);
      throw handleSupabaseError(error, 'Failed to create booking request');
    }

    if (!data) {
      console.error('❌ [Booking Service] No data returned from insert');
      throw new Error('Failed to create booking request: No data returned');
    }

    console.log(`✅ [Booking Service] Request created successfully (${insertTime}ms)`, {
      requestId: data.id,
      status: data.status,
      expiresAt: data.expires_at,
    });

    return data;
  } catch (error) {
    // Re-throw configuration errors as-is
    if (error instanceof Error && error.message.includes('Supabase is not configured')) {
      throw error;
    }
    // Re-throw already handled errors
    if (error instanceof Error && isNetworkError(error)) {
      throw error;
    }
    // Handle unexpected errors
    throw handleSupabaseError(error, 'Failed to create booking request');
  }
}

/**
 * Atomically accept a booking request
 * Validates deadline, re-checks eligibility, and prevents race conditions
 */
export async function acceptBookingRequest(
  requestId: string,
  ownerId: string,
  listingIds?: string[]
): Promise<{ success: boolean; error?: string; request_id?: string; status?: string }> {
  if (!isSupabaseConfigured()) {
    throw new Error(
      'Supabase is not configured. Please set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in your .env file.'
    );
  }

  try {
    const { data, error } = await supabase.rpc('accept_booking_request', {
      p_request_id: requestId,
      p_owner_id: ownerId,
      p_listing_ids: listingIds || null,
    });

    if (error) {
      console.error('[Booking Service] Error accepting request:', error);
      return {
        success: false,
        error: error.message || 'Failed to accept booking request',
      };
    }

    const result = data as { success: boolean; error?: string; request_id?: string; status?: string };
    return result;
  } catch (error) {
    console.error('[Booking Service] Error accepting request:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to accept booking request',
    };
  }
}

/**
 * Atomically claim a booking request
 */
export async function claimBookingRequest(
  requestId: string,
  ownerId: string
): Promise<ClaimBookingRequestResult> {
  const { data, error } = await supabase.rpc('claim_booking_request', {
    p_request_id: requestId,
    p_owner_id: ownerId,
  });

  if (error) {
    return {
      success: false,
      error: error.message || 'Failed to claim booking request',
    };
  }

  return data as ClaimBookingRequestResult;
}

/**
 * Owner locks the request (after claiming)
 */
export async function ownerLockRequest(
  requestId: string,
  ownerId: string
): Promise<StateUpdateResult> {
  // First verify claim, then update state
  const { data: claimResult, error: claimError } = await supabase.rpc('claim_booking_request', {
    p_request_id: requestId,
    p_owner_id: ownerId,
  });

  if (claimError || !claimResult) {
    const errorMsg = claimError?.message || 'Failed to claim request';
    return {
      success: false,
      error: errorMsg,
    };
  }

  const result = claimResult as ClaimBookingRequestResult;
  if (!result.success) {
    return {
      success: false,
      error: result.error || 'Failed to claim request',
    };
  }

  // Check if status is already OWNER_LOCKED (claim function sets it)
  const currentRequest = await getBookingRequest(requestId);
  if (currentRequest?.status === 'OWNER_LOCKED') {
    return {
      success: true,
      request_id: requestId,
      status: 'OWNER_LOCKED',
    };
  }

  // Update state to OWNER_LOCKED (fallback if claim function didn't set it)
  return updateBookingState(requestId, 'OWNER_LOCKED');
}

// ============================================================================
// State Management
// ============================================================================

/**
 * Update booking state atomically
 */
export async function updateBookingState(
  requestId: string,
  newStatus: BookingState,
  updates?: {
    listing_id?: string;
    listing_name?: string;
    listing_description?: string;
    listing_photos?: unknown;
    listing_price_per_hour?: number;
    total_price?: number;
    pricing_type?: 'special' | 'hourly';
    special_id?: string | null;
    special_label?: string | null;
    start_time?: string;
    end_time?: string;
    address?: string;
    special_notes?: string;
    signed_document_url?: string;
    cancelled_by?: string;
    rejected_by?: string;
    rejection_reason?: string;
    renter_latitude?: number;
    renter_longitude?: number;
    jet_ski_type?: string;
  }
): Promise<StateUpdateResult> {
  const updatesJson: Record<string, unknown> = {};
  if (updates) {
    Object.keys(updates).forEach(key => {
      const value = updates[key as keyof typeof updates];
      if (value !== undefined) {
        updatesJson[key] = value;
      }
    });
  }

  const { data, error } = await supabase.rpc('update_booking_state', {
    p_request_id: requestId,
    p_new_status: newStatus,
    p_updates: updatesJson,
  });

  if (error) {
    return {
      success: false,
      error: error.message || 'Failed to update booking state',
    };
  }

  // If booking is marked as COMPLETED, transfer payment to owner and increment total_bookings
  if (newStatus === 'COMPLETED' && data?.success) {
    try {
      // Get the booking request to find the renter_id and owner_id
      const { data: bookingRequest, error: bookingError } = await supabase
        .from('booking_requests')
        .select('renter_id, claimed_by_owner_id, renter_name')
        .eq('id', requestId)
        .single();

      if (!bookingError && bookingRequest) {
        // Increment total bookings for renter and owner when booking is completed
        const { incrementTotalBookings } = await import('./profileService');
        if (bookingRequest.renter_id) {
          await incrementTotalBookings(bookingRequest.renter_id);
        }
        if (bookingRequest.claimed_by_owner_id) {
          await incrementTotalBookings(bookingRequest.claimed_by_owner_id);
        }

        // Send notification to owner in background
        if (bookingRequest.claimed_by_owner_id) {
          (async () => {
            try {
              const { sendPushNotification } = await import('./pushNotificationService');
              await sendPushNotification(
                [bookingRequest.claimed_by_owner_id],
                'Booking Complete!',
                `Renter has confirmed pickup details for booking ${requestId.substring(0, 8)}...`,
                {
                  booking_request_id: requestId,
                  type: 'COMPLETED',
                },
                'COMPLETED'
              );

              // Also create a notification for the owner
              const { createOwnerBookingFinishedNotification } = await import('./notificationService');
              await createOwnerBookingFinishedNotification(
                requestId,
                bookingRequest.renter_name || undefined
              );
            } catch (notificationError) {
              if (__DEV__) {
                console.error('[Booking Service] Error sending notification to owner:', notificationError);
              }
            }
          })();
        }

        // Transfer payment to owner (capture + mark pending_payout so Held Balance shows)
        try {
          const { transferPaymentToOwner } = await import('./paymentService');
          transferPaymentToOwner(requestId)
            .then((result) => {
              if (__DEV__) {
                console.log('[Booking Service] Payment transfer result:', result.success ? 'OK' : result.error, { requestId: requestId.slice(0, 8) });
              }
            })
            .catch((error) => {
              console.error('[Booking Service] Error transferring payment:', error?.message || error, { requestId });
              if (__DEV__) {
                console.warn('⚠️ Booking completed but payment transfer failed. Held Balance may still show if DB was updated.');
              }
            });
        } catch (paymentError) {
          if (__DEV__) {
            console.warn('[Booking Service] Payment transfer setup failed:', paymentError);
          }
        }
      }
    } catch (incrementError) {
      // Log error but don't fail the booking update
      if (__DEV__) {
        console.error('[Booking Service] Error incrementing total bookings:', incrementError);
      }
    }
  }

  return data as StateUpdateResult;
}

/**
 * Get booking request by ID
 */
export async function getBookingRequest(requestId: string): Promise<BookingRequest | null> {
  // Handle temporary IDs that haven't been created yet
  // Temporary IDs are used for immediate navigation before the booking request is created
  if (requestId.startsWith('temp_')) {
    return null; // Booking request not yet created, return null gracefully
  }

  const { data, error } = await supabase
    .from('booking_requests')
    .select('*')
    .eq('id', requestId)
    .single();

  if (error) {
    if (error.code === 'PGRST116') {
      return null; // Not found
    }
    throw new Error(`Failed to get booking request: ${error.message}`);
  }

  return data;
}

/**
 * Cancel booking request
 * This also refunds any held payment if payment was held
 */
export async function cancelBookingRequest(
  requestId: string,
  cancelledBy: 'renter' | 'owner',
  userId: string
): Promise<StateUpdateResult> {
  // Refund first so we never leave a renter cancelled without money back when a charge exists.
  try {
    const { data: payRow, error: payErr } = await supabase
      .from('booking_requests')
      .select('payment_intent_id, payment_status')
      .eq('id', requestId)
      .maybeSingle();

    if (payErr) {
      return {
        success: false,
        error: payErr.message || 'Could not read booking payment state.',
      };
    }

    if (payRow?.payment_intent_id && payRow.payment_status !== 'refunded') {
      const { refundPaymentToRenter } = await import('./paymentService');
      const refundResult = await refundPaymentToRenter(requestId);
      if (!refundResult.success) {
        return {
          success: false,
          error:
            refundResult.error ||
            'Could not refund your payment. The booking was not cancelled. Please try again or contact support.',
        };
      }
    }
  } catch (paymentError) {
    if (__DEV__) {
      console.warn('[Booking Service] Pre-cancel refund check failed:', paymentError);
    }
    return {
      success: false,
      error:
        paymentError instanceof Error
          ? paymentError.message
          : 'Could not verify payment for cancellation.',
    };
  }

  return updateBookingState(requestId, 'CANCELLED', {
    cancelled_by: `${cancelledBy}:${userId}`,
  });
}

/**
 * Reject booking request
 * This also refunds any held payment if payment was held
 */
export async function rejectBookingRequest(
  requestId: string,
  rejectedBy: 'renter' | 'owner',
  userId: string,
  reason?: string
): Promise<StateUpdateResult> {
  // If renter declines, reopen the request instead of rejecting
  if (rejectedBy === 'renter') {
    const result = await reopenBookingRequest(requestId);
    
    // If reopening succeeded and payment was held, refund it
    if (result.success) {
      try {
        const { refundPaymentToRenter } = await import('./paymentService');
        refundPaymentToRenter(requestId).catch((error) => {
          // Log error but don't fail the rejection
          console.error('[Booking Service] Error refunding payment:', error);
          if (__DEV__) {
            console.warn('⚠️ Booking rejected but payment refund failed. Refund can be processed manually later.');
          }
        });
      } catch (paymentError) {
        if (__DEV__) {
          console.warn('[Booking Service] Payment refund setup failed:', paymentError);
        }
      }
    }
    
    return result;
  }
  
  const result = await updateBookingState(requestId, 'REJECTED', {
    rejected_by: `${rejectedBy}:${userId}`,
    rejection_reason: reason,
  });

  // If rejection succeeded and payment was held, refund it
  if (result.success) {
    try {
      const { refundPaymentToRenter } = await import('./paymentService');
      refundPaymentToRenter(requestId).catch((error) => {
        // Log error but don't fail the rejection
        console.error('[Booking Service] Error refunding payment:', error);
        if (__DEV__) {
          console.warn('⚠️ Booking rejected but payment refund failed. Refund can be processed manually later.');
        }
      });
    } catch (paymentError) {
      if (__DEV__) {
        console.warn('[Booking Service] Payment refund setup failed:', paymentError);
      }
    }
  }

  return result;
}

/**
 * Reopen a booking request when renter declines
 * Sets status back to SEARCHING and clears claimed_by_owner_id
 * This allows other owners to claim the request
 */
export async function reopenBookingRequest(requestId: string): Promise<StateUpdateResult> {
  try {
    const { data, error } = await supabase
      .from('booking_requests')
      .update({
        status: 'SEARCHING',
        claimed_by_owner_id: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', requestId)
      .select()
      .single();

    if (error) {
      return {
        success: false,
        error: error.message || 'Failed to reopen booking request',
      };
    }

    return {
      success: true,
      request_id: requestId,
      status: 'SEARCHING',
    };
  } catch (error: unknown) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to reopen booking request',
    };
  }
}

// ============================================================================
// Owner Actions
// ============================================================================

/**
 * Owner sends offer (listing + time)
 */
export async function ownerSendOffer(
  requestId: string,
  listingId: string,
  listingName: string,
  listingDescription: string,
  listingPhotos: unknown,
  listingPricePerHour: number,
  startTime: string,
  endTime: string,
  finalPrice: number,
  pricingType?: 'special' | 'hourly',
  specialId?: string | null,
  specialLabel?: string | null
): Promise<StateUpdateResult> {
  const result = await updateBookingState(requestId, 'OWNER_SENT_OFFER', {
    listing_id: listingId,
    listing_name: listingName,
    listing_description: listingDescription,
    listing_photos: listingPhotos,
    listing_price_per_hour: listingPricePerHour,
    total_price: finalPrice,
    pricing_type: pricingType,
    special_id: specialId || null,
    special_label: specialLabel || null,
    start_time: startTime,
    end_time: endTime,
  });

  // Send notification to renter in background (don't block on notification)
  if (result.success) {
    (async () => {
      try {
        const booking = await getBookingRequest(requestId);
        if (booking?.renter_id) {
          const { sendPushNotification } = await import('./pushNotificationService');
          await sendPushNotification(
            [booking.renter_id],
            'New Offer Received!',
            `Owner sent you an offer for ${listingName}`,
            {
              booking_request_id: requestId,
              type: 'OWNER_SENT_OFFER',
            },
            'OWNER_SENT_OFFER'
          );
        }
      } catch (error) {
        if (__DEV__) {
          console.error('[Booking Service] Error sending notification for owner offer:', error);
        }
      }
    })();
  }

  return result;
}

/**
 * Owner sends details (address + notes)
 */
export async function ownerSendDetails(
  requestId: string,
  address: string,
  specialNotes: string
): Promise<StateUpdateResult> {
  const result = await updateBookingState(requestId, 'DETAILS_SENT', {
    address,
    special_notes: specialNotes,
  });

  // Send notification to renter in background (don't block on notification)
  if (result.success) {
    (async () => {
      try {
        const booking = await getBookingRequest(requestId);
        if (booking?.renter_id) {
          const { sendPushNotification } = await import('./pushNotificationService');
          await sendPushNotification(
            [booking.renter_id],
            'Booking Details Received!',
            `Owner sent you the meeting details`,
            {
              booking_request_id: requestId,
              type: 'DETAILS_SENT',
            },
            'DETAILS_SENT'
          );
        }
      } catch (error) {
        if (__DEV__) {
          console.error('[Booking Service] Error sending notification for owner details:', error);
        }
      }
    })();
  }

  return result;
}

// ============================================================================
// Renter Actions
// ============================================================================

/**
 * Renter accepts offer
 * This also triggers payment hold when booking is confirmed
 */
export async function renterAcceptOffer(requestId: string): Promise<StateUpdateResult> {
  const result = await updateBookingState(requestId, 'RENTER_ACCEPTED');
  
  // If booking update succeeded, hold payment and send notification
  if (result.success) {
    try {
      // Get booking details to calculate payment amount and notify owner
      const booking = await getBookingRequest(requestId);
      if (booking) {
        // Hold payment in background (don't fail booking if payment fails initially)
        if (booking.total_price && booking.renter_id) {
          // Import payment service dynamically to avoid circular dependencies
          const { holdPaymentForBooking } = await import('./paymentService');
          
          holdPaymentForBooking(
            requestId,
            parseFloat(booking.total_price.toString()),
            booking.renter_id
          ).catch((error) => {
            // Log error but don't fail the booking confirmation
            console.error('[Booking Service] Error holding payment:', error);
            if (__DEV__) {
              console.warn('⚠️ Booking confirmed but payment hold failed. Payment can be held later.');
            }
          });
        }

        // Send notification to owner in background
        const ownerId = booking.claimed_by_owner_id;
        if (ownerId) {
          (async () => {
            try {
              const { sendPushNotification } = await import('./pushNotificationService');
              await sendPushNotification(
                [ownerId],
                'Booking Confirmed!',
                `Renter accepted your offer`,
                {
                  booking_request_id: requestId,
                  type: 'RENTER_ACCEPTED',
                },
                'RENTER_ACCEPTED'
              );
            } catch (error) {
              if (__DEV__) {
                console.error('[Booking Service] Error sending notification for renter acceptance:', error);
              }
            }
          })();
        }
      }
    } catch (error) {
      // Don't fail booking confirmation if payment setup fails
      if (__DEV__) {
        console.warn('[Booking Service] Payment hold setup failed:', error);
      }
    }
  }
  
  return result;
}

/**
 * Renter signs document
 */
export async function renterSignDocument(
  requestId: string,
  signedDocumentUrl: string
): Promise<StateUpdateResult> {
  const result = await updateBookingState(requestId, 'DOC_SIGNED', {
    signed_document_url: signedDocumentUrl,
  });

  // Send notification to owner in background (don't block on notification)
  if (result.success) {
    (async () => {
      try {
        const booking = await getBookingRequest(requestId);
        const ownerId = booking?.claimed_by_owner_id;
        if (ownerId) {
          const { sendPushNotification } = await import('./pushNotificationService');
          await sendPushNotification(
            [ownerId],
            'Document Signed!',
            `Renter signed the rental document`,
            {
              booking_request_id: requestId,
              type: 'DOC_SIGNED',
            },
            'DOC_SIGNED'
          );
        }
      } catch (error) {
        if (__DEV__) {
          console.error('[Booking Service] Error sending notification for document signing:', error);
        }
      }
    })();
  }

  return result;
}

// ============================================================================
// Polling & Real-time
// ============================================================================

/**
 * Poll for booking state changes
 */
export async function pollBookingState(
  requestId: string,
  currentStatus: BookingState,
  onStateChange: (request: BookingRequest) => void,
  onError?: (error: Error) => void
): Promise<() => void> {
  let isPolling = true;

  const poll = async () => {
    while (isPolling) {
      try {
        const request = await getBookingRequest(requestId);
        if (request && request.status !== currentStatus) {
          onStateChange(request);
          isPolling = false;
          return;
        }
      } catch (error) {
        if (onError) {
          onError(error as Error);
        }
        isPolling = false;
        return;
      }
      await new Promise(resolve => setTimeout(resolve, DEFAULT_POLL_INTERVAL_MS));
    }
  };

  poll();

  return () => {
    isPolling = false;
  };
}

// ============================================================================
// Owner Discovery
// ============================================================================

/**
 * Get nearby owners for push notifications
 * Filters by distance and online status
 * CRITICAL: Only returns users with role='owner' to prevent renters from receiving notifications
 * 
 * @param userLocation - The pickup location (ping center), NOT renter's current GPS location
 * @param excludeUserId - Optional user ID to exclude from results (e.g., renter's own ID)
 * @param tier - Optional tier filter ('standard', 'lux', 'grande')
 * @param jetSkiType - Optional jet ski type filter ('wakelink', 'wakelink-lux', 'wakelink-grande', 'two-skis')
 * @param startTime - Optional start time for time-based availability checking (ISO string)
 * @param endTime - Optional end time for time-based availability checking (ISO string)
 * 
 * NOTE: Distance is calculated FROM the pickup location (circle center) TO each owner's location
 * NOTE: If jetSkiType is 'two-skis', only owners with 2+ online listings available at the specified time are returned
 * NOTE: If startTime/endTime are provided, only owners with at least 1 available listing at that time are returned
 *       (if all listings are booked at that time, owner won't receive notification)
 * NOTE: If jetSkiType is specified, it takes precedence over tier parameter
 * NOTE: For two-ski bookings, startTime and endTime are required to check availability
 */
export async function getNearbyOnlineOwners(
  userLocation: { latitude: number; longitude: number },
  excludeUserId?: string,
  tier?: 'standard' | 'lux' | 'grande' | null,
  jetSkiType?: string | null,
  startTime?: string | null,
  endTime?: string | null
): Promise<Owner[]> {
  const lookupStartTime = Date.now();
  console.log('🔍 [Booking Service] Finding nearby online owners...', {
    location: { lat: userLocation.latitude, lng: userLocation.longitude },
    tier,
    jetSkiType,
    startTime,
    endTime,
  });

  // For testing: Add a test owner at the user's exact location
  const testOwnerAtUserLocation: Owner = {
    id: 'owner_1',
    name: 'Test Owner (Your Location)',
    location: {
      latitude: userLocation.latitude,
      longitude: userLocation.longitude,
    },
    jetSkiCount: 2,
    rating: 4.9,
    pricePerHour: 75,
    distance: 0,
  };

  const allOwners = [testOwnerAtUserLocation, ...DUMMY_OWNERS];

  // Calculate distances for all owners
  const ownersWithDistance = allOwners
    .map((owner) => {
      const distance = calculateDistance(
        userLocation.latitude,
        userLocation.longitude,
        owner.location.latitude,
        owner.location.longitude
      );
      return {
        ...owner,
        distance: Math.round(distance * 10) / 10,
      };
    })
    .sort((a, b) => (a.distance || 0) - (b.distance || 0));

  // Filter by online listings - query Supabase for owners with online listings
  // Only owners with at least one listing set to is_online=true will receive notifications
  const onlineOwners: Owner[] = [];
  
  try {
    console.log('🔍 [Booking Service] Querying Supabase for owners with online listings...');
    const queryStartTime = Date.now();
    
    // Query for owners who have at least one online listing
    // Join owner_listings to get owners with is_online=true
    // Filter by tier or jet ski type if provided
    let query = supabase
      .from('owner_listings')
      .select('owner_id, id, name, tier')
      .eq('is_online', true);
    
    // Filter by jet ski type if specified (takes precedence over tier)
    if (jetSkiType === 'two-skis') {
      // For two-skis, we'll filter after querying to check for 2+ listings per owner
      // Don't filter by tier here
    } else if (jetSkiType === 'wakelink-lux' || jetSkiType === 'wakelink-grande' || jetSkiType === 'wakelink') {
      // Map jet_ski_type to tier
      let targetTier: string;
      if (jetSkiType === 'wakelink-lux') {
        targetTier = 'lux';
      } else if (jetSkiType === 'wakelink-grande') {
        targetTier = 'grande';
      } else {
        targetTier = 'standard';
      }
      // CRITICAL: Only include listings with exact tier match (exclude NULL)
      query = query.eq('tier', targetTier).not('tier', 'is', null);
    } else if (tier) {
      // Filter by tier if specified (fallback if jetSkiType not provided)
      // CRITICAL: Only include listings with exact tier match (exclude NULL)
      query = query.eq('tier', tier).not('tier', 'is', null);
    } else {
      // If no tier specified, default to 'standard' for backward compatibility
      // Include both 'standard' tier and NULL (treated as standard)
      query = query.or('tier.is.null,tier.eq.standard');
    }
    
    const { data: onlineListings, error } = await query;
    
    if (error) {
      if (__DEV__) {
        console.error('[Booking Service] Error querying online listings:', error);
        if (error.code === '42703' || error.message?.includes('is_online')) {
          console.warn('[Booking Service] Run migration: supabase/migrations/027_add_listing_online_status.sql');
        }
      }
      // Fallback to old behavior if migration not run yet
      const { data: onlineUsers } = await supabase
        .from('user_profiles')
        .select('id, online_status, full_name, role')
        .eq('online_status', true)
        .eq('role', 'owner');
      
      if (onlineUsers && onlineUsers.length > 0) {
        const ownerIds = new Set(onlineUsers.map(u => u.id));
        ownersWithDistance.forEach((owner) => {
          if (ownerIds.has(owner.id)) {
            onlineOwners.push(owner);
          }
        });
      }
    } else if (onlineListings && onlineListings.length > 0) {
      // Check time-based availability for all booking types if startTime/endTime provided
      let validOwnerIds: Set<string>;
      
      // If startTime and endTime are provided, check for time conflicts
      if (startTime && endTime) {
        const listingIds = onlineListings.map((l: any) => l.id);
        const conflictingListingIds = await fetchConflictingListingIds(
          listingIds,
          startTime,
          endTime
        );

        const availableListings = onlineListings.filter(
          (listing: any) => !conflictingListingIds.has(listing.id)
        );
        
        // Count available listings per owner
        const ownerListingCounts = new Map<string, number>();
        availableListings.forEach((listing: any) => {
          const count = ownerListingCounts.get(listing.owner_id) || 0;
          ownerListingCounts.set(listing.owner_id, count + 1);
        });
        
        // Filter based on jet ski type requirements
        if (jetSkiType === 'two-skis') {
          // For two-skis: require 2+ available listings at this time
          validOwnerIds = new Set(
            Array.from(ownerListingCounts.entries())
              .filter(([_, count]) => count >= 2)
              .map(([ownerId]) => ownerId)
          );
          
          if (__DEV__) {
            console.log(`[Booking Service] Two-ski time-based filtering: ${onlineListings.length} total listings, ${conflictingListingIds.size} conflicting, ${availableListings.length} available -> ${validOwnerIds.size} owners with 2+ available listings at ${startTime} to ${endTime}`);
          }
        } else {
          // For single-ski bookings: require at least 1 available listing at this time
          // If all listings are booked, owner won't receive notification
          validOwnerIds = new Set(
            Array.from(ownerListingCounts.entries())
              .filter(([_, count]) => count >= 1)
              .map(([ownerId]) => ownerId)
          );
          
          if (__DEV__) {
            console.log(`[Booking Service] Single-ski time-based filtering: ${onlineListings.length} total listings, ${conflictingListingIds.size} conflicting, ${availableListings.length} available -> ${validOwnerIds.size} owners with 1+ available listings at ${startTime} to ${endTime}`);
          }
        }
      } else {
        // No time specified - use basic filtering
        if (jetSkiType === 'two-skis') {
          // Count listings per owner
          const ownerListingCounts = new Map<string, number>();
          onlineListings.forEach((listing: any) => {
            const count = ownerListingCounts.get(listing.owner_id) || 0;
            ownerListingCounts.set(listing.owner_id, count + 1);
          });
          
          // Filter to owners with 2+ online listings
          validOwnerIds = new Set(
            Array.from(ownerListingCounts.entries())
              .filter(([_, count]) => count >= 2)
              .map(([ownerId]) => ownerId)
          );
          
          if (__DEV__) {
            console.log(`[Booking Service] Two-ski filtering (no time check): ${onlineListings.length} listings -> ${validOwnerIds.size} owners with 2+ online listings`);
          }
        } else {
          // For other types, use all owners with online listings
          validOwnerIds = new Set(onlineListings.map((l: any) => l.owner_id));
        }
      }
      
      // Determine target tier for verification
      let targetTier: string | null = null;
      if (jetSkiType === 'wakelink-lux') {
        targetTier = 'lux';
      } else if (jetSkiType === 'wakelink-grande') {
        targetTier = 'grande';
      } else if (jetSkiType === 'wakelink') {
        targetTier = 'standard';
      } else if (tier) {
        targetTier = tier;
      }
      
      // CRITICAL: For non-two-ski bookings with tier specified, verify owners actually have listings of that tier
      // This ensures we don't send notifications to owners who don't have the requested jet ski type
      if (targetTier && jetSkiType !== 'two-skis') {
        // Filter onlineListings to only include listings of the matching tier
        // CRITICAL: For 'standard', exclude NULL tiers (only exact match)
        const matchingTierListings = onlineListings.filter((listing: any) => {
          const listingTier = listing.tier;
          // For 'standard', only match if tier is exactly 'standard' (not NULL)
          if (targetTier === 'standard') {
            return listingTier === 'standard';
          }
          // For other tiers, match exactly
          return listingTier === targetTier;
        });
        
        // Rebuild validOwnerIds to only include owners with listings of the matching tier
        const ownersWithMatchingTier = new Set(matchingTierListings.map((l: any) => l.owner_id));
        validOwnerIds = new Set(
          Array.from(validOwnerIds).filter(ownerId => ownersWithMatchingTier.has(ownerId))
        );
        
        if (__DEV__) {
          console.log(`[Booking Service] Tier verification (${targetTier}): ${onlineListings.length} total listings, ${matchingTierListings.length} matching tier -> ${validOwnerIds.size} owners with matching tier listings`);
        }
      }

      if (startTime && endTime && validOwnerIds.size > 0) {
        const discoveryAllowed = await fetchOwnerIdsPassingDiscoveryRules(
          Array.from(validOwnerIds),
          startTime,
          endTime
        );
        validOwnerIds = new Set(
          Array.from(validOwnerIds).filter((id) => discoveryAllowed.has(String(id)))
        );
      }
      
      // Also get listing_id for the first online listing per owner (for notifications)
      // Prefer listing that matches the requested tier if available
      const ownerListingMap = new Map<string, { listing_id: string; listing_name: string; tier: string }>();
      onlineListings.forEach((listing: any) => {
        // Only process listings for valid owners
        if (!validOwnerIds.has(listing.owner_id)) {
          return;
        }
        
        // For tier-based filtering, only include listings of the matching tier
        // CRITICAL: For 'standard', exclude NULL tiers (only exact match)
        if (targetTier && jetSkiType !== 'two-skis') {
          const listingTier = listing.tier;
          // For 'standard', only match if tier is exactly 'standard' (not NULL)
          if (targetTier === 'standard') {
            if (listingTier !== 'standard') {
              return; // Skip listings that aren't exactly 'standard'
            }
          } else {
            // For other tiers, match exactly
            if (listingTier !== targetTier) {
              return; // Skip listings that don't match
            }
          }
        }
        
        if (!ownerListingMap.has(listing.owner_id)) {
          ownerListingMap.set(listing.owner_id, {
            listing_id: listing.id,
            listing_name: listing.name,
            tier: listing.tier || 'standard',
          });
        } else {
          // Prefer listing that matches requested tier/jet ski type
          const currentTier = ownerListingMap.get(listing.owner_id)?.tier;
          const listingTier = listing.tier || 'standard';
          
          // If this listing matches the target tier better, use it
          if (targetTier && listingTier === targetTier && currentTier !== targetTier) {
            ownerListingMap.set(listing.owner_id, {
              listing_id: listing.id,
              listing_name: listing.name,
              tier: listingTier,
            });
          }
        }
      });
      
      // Filter owners by those who have valid online listings
      ownersWithDistance.forEach((owner) => {
        if (validOwnerIds.has(owner.id)) {
          // Store listing info on owner object for later use
          const listingInfo = ownerListingMap.get(owner.id);
          if (listingInfo) {
            (owner as any).online_listing_id = listingInfo.listing_id;
            (owner as any).online_listing_name = listingInfo.listing_name;
          }
          onlineOwners.push(owner);
        }
      });
      
      const queryTime = Date.now() - queryStartTime;
      console.log(`✅ [Booking Service] Query completed (${queryTime}ms)`, {
        onlineOwnersFound: onlineOwners.length,
        onlineListingsFound: onlineListings.length,
      });
      
      // Filter out excluded user (e.g., renter's own ID)
      if (excludeUserId) {
        const excludeUserIdStr = String(excludeUserId);
        const filteredOwners = onlineOwners.filter(owner => {
          const ownerIdStr = String(owner.id);
          if (ownerIdStr === excludeUserIdStr) {
            if (__DEV__) {
              console.log(`[Booking Service] Excluding renter from owner list: ${ownerIdStr}`);
            }
            return false;
          }
          return true;
        });
        
        if (filteredOwners.length < onlineOwners.length && __DEV__) {
          console.log(`[Booking Service] Filtered ${onlineOwners.length - filteredOwners.length} owner(s) (excluded renter)`);
        }
        
        // Also verify owners have role='owner' AND online_status=true by checking user_profiles
        // CRITICAL: Only owners who are online can receive booking requests
        // This prevents renters from receiving notifications and offline owners from receiving requests
        const ownerIds = Array.from(new Set(filteredOwners.map(o => o.id)));
        if (ownerIds.length > 0) {
          console.log(`🔍 [Booking Service] Checking online status for ${ownerIds.length} owner(s)...`);
          const { data: ownerProfiles } = await supabase
            .from('user_profiles')
            .select('id, role, online_status')
            .in('id', ownerIds);
          
          if (ownerProfiles) {
            const onlineOwnersList = ownerProfiles.filter(p => (p as any).role === 'owner' && (p as any).online_status === true);
            const offlineOwnersList = ownerProfiles.filter(p => (p as any).role === 'owner' && (p as any).online_status !== true);
            
            console.log(`📊 [Booking Service] Online status check:`, {
              total: ownerProfiles.length,
              online: onlineOwnersList.length,
              offline: offlineOwnersList.length,
              offlineOwnerIds: offlineOwnersList.map(p => p.id)
            });
            
            if (offlineOwnersList.length > 0) {
              console.log(`🚫 [Booking Service] Filtered out ${offlineOwnersList.length} offline owner(s) - they will NOT receive booking requests`);
            }
            
            const validOwnerIds = new Set(
              onlineOwnersList.map(p => p.id)
            );
            
            const finalOwners = filteredOwners.filter(owner => validOwnerIds.has(owner.id));
            onlineOwners.length = 0;
            onlineOwners.push(...finalOwners);
            
            console.log(`✅ [Booking Service] Final result: ${finalOwners.length} online owner(s) eligible for booking requests`);
          }
        } else {
          onlineOwners.length = 0;
          onlineOwners.push(...filteredOwners);
        }
      }
    }
  } catch (error) {
    if (__DEV__) {
      console.error('[Booking Service] Error checking online status:', error);
    }
    // On error, include all owners to avoid blocking (fallback behavior)
    const lookupTime = Date.now() - lookupStartTime;
    console.log(`✅ [Booking Service] Owner lookup complete (${lookupTime}ms) - returning dummy owners (error fallback)`);
    return ownersWithDistance;
  }

  const lookupTime = Date.now() - lookupStartTime;
  console.log(`✅ [Booking Service] Owner lookup complete (${lookupTime}ms)`, {
    totalOwners: onlineOwners.length,
  });
  return onlineOwners;
}

/**
 * Get pending booking requests for an owner
 */
export async function getPendingBookingRequests(): Promise<BookingRequest[]> {
  const { data, error } = await supabase
    .from('booking_requests')
    .select('*')
    .eq('status', 'SEARCHING')
    .gt('expires_at', new Date().toISOString())
    .is('claimed_by_owner_id', null)
    .order('created_at', { ascending: false });

  if (error) {
    throw new Error(`Failed to get pending requests: ${error.message}`);
  }

  return data || [];
}

/**
 * Get all bookings for an owner (completed and confirmed bookings)
 */
export async function getOwnerBookings(ownerId: string): Promise<BookingRequest[]> {
  const { data, error } = await supabase
    .from('booking_requests')
    .select('*')
    .eq('claimed_by_owner_id', ownerId)
    .in('status', ACTIVE_BOOKING_STATES)
    .order('created_at', { ascending: false });

  if (error) {
    throw new Error(`Failed to get owner bookings: ${error.message}`);
  }

  return data || [];
}

/**
 * Get all bookings for a renter (completed and confirmed bookings)
 */
export async function getRenterBookings(renterId: string): Promise<BookingRequest[]> {
  const { data, error } = await supabase
    .from('booking_requests')
    .select('*')
    .eq('renter_id', renterId)
    .in('status', ACTIVE_BOOKING_STATES)
    .order('created_at', { ascending: false });

  if (error) {
    throw new Error(`Failed to get renter bookings: ${error.message}`);
  }

  return data || [];
}

/**
 * Get total completed bookings count for a renter
 * First tries to get from user_profiles.total_bookings (persistent)
 * Falls back to counting COMPLETED bookings in booking_requests if total_bookings is not set
 */
export async function getCompletedBookingsCount(renterId: string): Promise<number> {
  try {
    // First, try to get from user_profiles.total_bookings (persistent value)
    const { data: profile, error: profileError } = await supabase
      .from('user_profiles')
      .select('total_bookings')
      .eq('id', renterId)
      .maybeSingle();

    if (!profileError && profile && profile.total_bookings !== null && profile.total_bookings !== undefined) {
      // Return the persistent value from Supabase
      return profile.total_bookings;
    }

    // Fallback: Count COMPLETED bookings from booking_requests table
    const { data: completedBookings, error: bookingError } = await supabase
      .from('booking_requests')
      .select('id', { count: 'exact', head: false })
      .eq('renter_id', renterId)
      .eq('status', 'COMPLETED');

    if (bookingError) {
      if (__DEV__) {
        console.error('[Booking Service] Error getting completed bookings count:', bookingError);
      }
      return 0;
    }

    return completedBookings?.length || 0;
  } catch (error) {
    if (__DEV__) {
      console.error('[Booking Service] Error getting completed bookings count:', error);
    }
    return 0;
  }
}

/**
 * Subscribe to real-time updates for a booking request
 * Uses polling since Supabase real-time requires setup
 */
export function subscribeToRequest(
  requestId: string,
  callback: (request: BookingRequest | null) => void,
  pollInterval: number = DEFAULT_POLL_INTERVAL_MS
): () => void {
  let isSubscribed = true;

  // Initial call
  getBookingRequest(requestId).then(callback);

  // Poll for changes
  const interval = setInterval(async () => {
    if (!isSubscribed) return;
    try {
      const request = await getBookingRequest(requestId);
      callback(request);
    } catch (error) {
      callback(null);
    }
  }, pollInterval);

  return () => {
    isSubscribed = false;
    clearInterval(interval);
  };
}

/**
 * Subscribe to pending booking requests (for owners)
 * Uses polling since Supabase real-time requires setup
 */
export function subscribeToPendingRequests(
  callback: (requests: BookingRequest[]) => void,
  pollInterval: number = DEFAULT_POLL_INTERVAL_MS
): () => void {
  let isSubscribed = true;

  // Initial call
  getPendingBookingRequests().then(callback);

  // Poll for changes
  const interval = setInterval(async () => {
    if (!isSubscribed) return;
    try {
      const requests = await getPendingBookingRequests();
      callback(requests);
    } catch (error) {
      callback([]);
    }
  }, pollInterval);

  return () => {
    isSubscribed = false;
    clearInterval(interval);
  };
}

/**
 * Delete a booking request (soft delete by updating status)
 */
export async function deleteBookingRequest(requestId: string): Promise<void> {
  await updateBookingState(requestId, 'CANCELLED', {
    cancelled_by: `system:${Date.now()}`,
  });
}

/**
 * Renter "Delete" on completed bookings: instant rows live in `bookings` (RPC would not find them),
 * so we hide IDs in user-scoped AsyncStorage; legacy rows use `update_booking_state` → CANCELLED.
 */
export async function removeCompletedBookingFromRenterTab(
  bookingId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const { data: auth } = await supabase.auth.getUser();
    const userId = auth?.user?.id;
    if (!userId) {
      return { success: false, error: 'Please sign in to manage bookings.' };
    }

    const { data: instantRow } = await supabase
      .from('bookings')
      .select('id, status')
      .eq('id', bookingId)
      .eq('renter_id', userId)
      .maybeSingle();

    if (instantRow?.id) {
      if (instantRow.status !== 'completed') {
        return { success: false, error: 'Only completed bookings can be removed from your list.' };
      }
      const key = await getUserStorageKey('deleted_completed_bookings');
      const raw = await AsyncStorage.getItem(key);
      let ids: string[] = [];
      try {
        ids = raw ? JSON.parse(raw) : [];
        if (!Array.isArray(ids)) ids = [];
      } catch {
        ids = [];
      }
      if (!ids.includes(bookingId)) {
        ids.push(bookingId);
        await AsyncStorage.setItem(key, JSON.stringify(ids));
      }
      return { success: true };
    }

    const result = await updateBookingState(bookingId, 'CANCELLED', {
      cancelled_by: `renter_completed_delete:${Date.now()}`,
    });
    if (!result.success) {
      return { success: false, error: result.error || 'Failed to delete booking.' };
    }
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e?.message || 'Failed to delete booking.' };
  }
}

/**
 * Request a refund for a completed booking
 * Marks the booking as refund_requested and notifies the owner
 */
export async function requestRefund(requestId: string, renterId: string): Promise<{ success: boolean; error?: string }> {
  try {
    // Get booking details
    const booking = await getBookingRequest(requestId);
    if (!booking) {
      return {
        success: false,
        error: 'Booking not found',
      };
    }

    // Verify booking is completed
    if (booking.status !== 'COMPLETED') {
      return {
        success: false,
        error: 'Refund can only be requested for completed bookings',
      };
    }

    // Verify renter owns this booking
    if (booking.renter_id !== renterId) {
      return {
        success: false,
        error: 'You can only request refunds for your own bookings',
      };
    }

    // Check if refund already requested
    const { data: existingBooking } = await supabase
      .from('booking_requests')
      .select('refund_requested')
      .eq('id', requestId)
      .single();

    if (existingBooking?.refund_requested) {
      return {
        success: false,
        error: 'Refund has already been requested for this booking',
      };
    }

    // Update booking to mark refund as requested
    const { error: updateError } = await supabase
      .from('booking_requests')
      .update({
        refund_requested: true,
        refund_requested_at: new Date().toISOString(),
      })
      .eq('id', requestId);

    if (updateError) {
      if (__DEV__) {
        console.error('[Booking Service] Error requesting refund:', updateError);
      }
      return {
        success: false,
        error: `Failed to request refund: ${updateError.message}`,
      };
    }

    // Get owner ID and renter name for notification
    const ownerId = booking.claimed_by_owner_id;
    const renterName = booking.renter_name || 'A renter';

    if (ownerId) {
      // Send push notification to owner via edge function
      try {
        const { sendRefundRequestNotification } = await import('./pushNotificationService');
        await sendRefundRequestNotification(
          [ownerId],
          requestId,
          renterName,
          booking.listing_name || 'Jet Ski'
        );
      } catch (pushError) {
        if (__DEV__) {
          console.warn('[Booking Service] Failed to send push notification:', pushError);
        }
        // Continue even if push notification fails
      }

      // Save owner notification
      try {
        const { createOwnerRefundRequestNotification } = await import('./notificationService');
        await createOwnerRefundRequestNotification(
          requestId,
          renterName,
          booking.listing_name || 'Jet Ski',
          ownerId // Pass the owner's ID so notification is saved to their account
        );
      } catch (notifError) {
        if (__DEV__) {
          console.warn('[Booking Service] Failed to save owner notification:', notifError);
        }
        // Continue even if notification save fails
      }
    }

    return {
      success: true,
    };
  } catch (error: any) {
    if (__DEV__) {
      console.error('[Booking Service] Error requesting refund:', error);
    }
    return {
      success: false,
      error: error.message || 'Failed to request refund',
    };
  }
}

