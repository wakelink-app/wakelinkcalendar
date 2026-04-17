/**
 * Booking Status Sync Service
 * Provides real-time synchronization of booking status changes between Owner and Renter
 * Listens for updates to both booking_requests and bookings tables
 */

import { supabase } from '../utils/supabase';
import { RealtimeChannel } from '@supabase/supabase-js';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

type BookingStatusCallback = (
  bookingId: string, 
  newStatus: string, 
  table: 'booking_requests' | 'bookings',
  bookingData?: any // Full booking data for instant updates
) => void;

interface SubscriptionState {
  channel: RealtimeChannel | null;
  isSubscribed: boolean;
  currentUserId: string | null;
  callbacks: Set<BookingStatusCallback>;
}

let subscriptionState: SubscriptionState = {
  channel: null,
  isSubscribed: false,
  currentUserId: null,
  callbacks: new Set(),
};

/**
 * Subscribe to booking status changes for the current user
 * @param userId - The current user's ID (owner or renter)
 * @param callback - Function to call when a booking status changes
 * @returns Unsubscribe function
 */
export function subscribeToBookingStatusChanges(
  userId: string,
  callback: BookingStatusCallback
): () => void {
  // Add callback to set
  subscriptionState.callbacks.add(callback);

  // If already subscribed for this user, just return unsubscribe function
  if (subscriptionState.isSubscribed && subscriptionState.currentUserId === userId) {
    return () => {
      subscriptionState.callbacks.delete(callback);
      // If no more callbacks, unsubscribe
      if (subscriptionState.callbacks.size === 0) {
        unsubscribeFromBookingStatusChanges();
      }
    };
  }

  // If user changed or not subscribed, set up new subscription
  if (subscriptionState.currentUserId !== userId || !subscriptionState.isSubscribed) {
    subscriptionState.currentUserId = userId;
    setupSubscription(userId);
  }

  // Return unsubscribe function
  return () => {
    subscriptionState.callbacks.delete(callback);
    // If no more callbacks, unsubscribe
    if (subscriptionState.callbacks.size === 0) {
      unsubscribeFromBookingStatusChanges();
    }
  };
}

/**
 * Set up Supabase real-time subscription for booking status changes
 */
async function setupSubscription(userId: string): Promise<void> {
  // Unsubscribe from existing channel if any
  if (subscriptionState.channel) {
    await supabase.removeChannel(subscriptionState.channel);
  }

  try {
    // Create a new channel for booking status changes
    // Subscribe to all UPDATE events and filter in callback to work with RLS
    const channel = supabase
      .channel(`booking_status_sync_${userId}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'booking_requests',
        },
        (payload) => {
          // Filter in callback to ensure RLS policies are respected
          const booking = payload.new as any;
          const oldBooking = payload.old as any;
          
          // Only process if this booking belongs to the current user
          if (booking.renter_id === userId || booking.claimed_by_owner_id === userId) {
            // Check if status changed
            if (oldBooking?.status !== booking.status) {
              handleStatusChange(
                booking.id,
                booking.status,
                'booking_requests',
                oldBooking?.status,
                false,
                booking // Pass full booking data
              );
            }
            // Also trigger callback if booking_started_at exists or changed (to sync in_progress status)
            // This ensures renter side updates when owner starts the booking
            const oldStartedAt = oldBooking?.booking_started_at;
            const newStartedAt = booking.booking_started_at;
            const startedAtChanged = oldStartedAt !== newStartedAt;
            const justStarted = !oldStartedAt && newStartedAt; // Was null, now has value
            const hasStartedAt = !!newStartedAt; // booking_started_at exists in new data
            
            // Trigger if booking_started_at changed OR if it exists (in case old value wasn't in payload)
            if (startedAtChanged || justStarted || (hasStartedAt && !oldStartedAt)) {
              if (__DEV__) {
                console.log('[Booking Status Sync] booking_started_at detected/changed:', {
                  bookingId: booking.id,
                  oldStartedAt,
                  newStartedAt,
                  startedAtChanged,
                  justStarted,
                  hasStartedAt
                });
              }
              handleStatusChange(
                booking.id,
                booking.status,
                'booking_requests',
                oldBooking?.status,
                true, // Force callback even if status hasn't changed
                booking // Pass full booking data for instant update
              );
            }

            const timerPauseChanged =
              oldBooking?.booking_timer_paused_at !== booking.booking_timer_paused_at ||
              Number(oldBooking?.booking_timer_total_paused_ms ?? 0) !==
                Number(booking.booking_timer_total_paused_ms ?? 0);
            if (timerPauseChanged) {
              handleStatusChange(
                booking.id,
                booking.status,
                'booking_requests',
                oldBooking?.status,
                true,
                booking
              );
            }
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'bookings',
        },
        (payload) => {
          // Filter in callback to ensure RLS policies are respected
          const booking = payload.new as any;
          const oldBooking = payload.old as any;
          
          // Only process if this booking belongs to the current user
          if (booking.renter_id === userId || booking.owner_id === userId) {
            if (__DEV__) {
              console.log('[Booking Status Sync] bookings table UPDATE received:', {
                bookingId: booking.id.substring(0, 8),
                renterId: booking.renter_id?.substring(0, 8),
                ownerId: booking.owner_id?.substring(0, 8),
                currentUserId: userId.substring(0, 8),
                oldStatus: oldBooking?.status,
                newStatus: booking.status,
                statusChanged: oldBooking?.status !== booking.status,
                isRenter: booking.renter_id === userId,
                isOwner: booking.owner_id === userId
              });
            }
            
            // Check if status changed
            if (oldBooking?.status !== booking.status) {
              if (__DEV__) {
                console.log('[Booking Status Sync] ✅ Status changed, triggering callback:', {
                  bookingId: booking.id.substring(0, 8),
                  oldStatus: oldBooking?.status,
                  newStatus: booking.status
                });
              }
              handleStatusChange(
                booking.id,
                booking.status,
                'bookings',
                oldBooking?.status,
                false,
                booking // Pass full booking data
              );
            }
            // Also trigger callback if booking_started_at changed (to sync in_progress status)
            // This ensures renter side updates when owner starts the booking
            if (oldBooking?.booking_started_at !== booking.booking_started_at) {
              if (__DEV__) {
                console.log('[Booking Status Sync] ✅ booking_started_at changed, triggering callback:', {
                  bookingId: booking.id.substring(0, 8),
                  oldStartedAt: oldBooking?.booking_started_at,
                  newStartedAt: booking.booking_started_at
                });
              }
              handleStatusChange(
                booking.id,
                booking.status,
                'bookings',
                oldBooking?.status,
                true, // Force callback even if status hasn't changed
                booking // Pass full booking data for instant update
              );
            }

            const instantTimerPauseChanged =
              oldBooking?.booking_timer_paused_at !== booking.booking_timer_paused_at ||
              Number(oldBooking?.booking_timer_total_paused_ms ?? 0) !==
                Number(booking.booking_timer_total_paused_ms ?? 0);
            if (instantTimerPauseChanged) {
              handleStatusChange(
                booking.id,
                booking.status,
                'bookings',
                oldBooking?.status,
                true,
                booking
              );
            }
          } else if (__DEV__) {
            console.log('[Booking Status Sync] ⚠️ Ignoring update - booking does not belong to user:', {
              bookingId: booking.id.substring(0, 8),
              bookingRenterId: booking.renter_id?.substring(0, 8),
              bookingOwnerId: booking.owner_id?.substring(0, 8),
              currentUserId: userId.substring(0, 8)
            });
          }
        }
      )
      .subscribe((status) => {
        if (__DEV__) {
          console.log(`[Booking Status Sync] Subscription status:`, status);
        }
        if (status === 'SUBSCRIBED') {
          subscriptionState.isSubscribed = true;
          if (__DEV__) {
            console.log('[Booking Status Sync] Successfully subscribed to booking status changes');
          }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          subscriptionState.isSubscribed = false;
          if (__DEV__) {
            console.warn('[Booking Status Sync] Subscription error:', status);
          }
          // Attempt to resubscribe after a delay
          setTimeout(() => {
            if (subscriptionState.currentUserId && subscriptionState.callbacks.size > 0) {
              setupSubscription(subscriptionState.currentUserId);
            }
          }, 5000);
        }
      });

    subscriptionState.channel = channel;
  } catch (error) {
    if (__DEV__) {
      console.error('[Booking Status Sync] Error setting up subscription:', error);
    }
    subscriptionState.isSubscribed = false;
  }
}

/**
 * Handle status change event
 * @param force - If true, trigger callback even if status hasn't changed (e.g., booking_started_at changed)
 * @param bookingData - Full booking data for instant updates
 */
function handleStatusChange(
  bookingId: string,
  newStatus: string,
  table: 'booking_requests' | 'bookings',
  oldStatus?: string,
  force?: boolean,
  bookingData?: any
): void {
  // Only trigger callbacks if status actually changed, or if forced (e.g., booking_started_at changed)
  if (!force && oldStatus && oldStatus === newStatus) {
    return;
  }

  if (__DEV__) {
    console.log('[Booking Status Sync] Status change detected:', {
      bookingId,
      oldStatus,
      newStatus,
      table,
      force,
      hasBookingData: !!bookingData,
    });
  }

  // Notify all callbacks
  subscriptionState.callbacks.forEach((callback) => {
    try {
      callback(bookingId, newStatus, table, bookingData);
    } catch (error) {
      if (__DEV__) {
        console.error('[Booking Status Sync] Error in callback:', error);
      }
    }
  });
}

/**
 * Unsubscribe from booking status changes
 */
export async function unsubscribeFromBookingStatusChanges(): Promise<void> {
  if (subscriptionState.channel) {
    await supabase.removeChannel(subscriptionState.channel);
    subscriptionState.channel = null;
  }
  subscriptionState.isSubscribed = false;
  subscriptionState.currentUserId = null;
  subscriptionState.callbacks.clear();

  if (__DEV__) {
    console.log('[Booking Status Sync] Unsubscribed from booking status changes');
  }
}

/**
 * Check if currently subscribed
 */
export function isSubscribedToBookingStatusChanges(): boolean {
  return subscriptionState.isSubscribed;
}

