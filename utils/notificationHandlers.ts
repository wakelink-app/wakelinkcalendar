/**
 * Notification handler utilities
 * Centralized logic for handling booking request notifications
 */

import { router } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { createLogger } from './logger';

const logger = createLogger('Notifications');

/**
 * Check if notification data is a valid booking request
 */
function isValidBookingRequest(data: unknown): data is { type: string; booking_request_id: string } {
  return (
    typeof data === 'object' &&
    data !== null &&
    'type' in data &&
    data.type === 'BOOKING_REQUEST' &&
    'booking_request_id' in data &&
    typeof (data as { booking_request_id: unknown }).booking_request_id === 'string'
  );
}

/**
 * Handle booking request notification navigation
 */
function handleBookingRequestNavigation(requestId: string): void {
  router.push({
    pathname: '/booking-flow',
    params: { request_id: requestId },
  });
}

/**
 * Create notification received listener for booking requests
 * NOTE: This only logs the notification - navigation only happens when user taps (response listener)
 */
export function createBookingRequestReceivedListener() {
  return Notifications.addNotificationReceivedListener((notification) => {
    const data = notification.request.content.data;
    if (isValidBookingRequest(data)) {
      logger.debug('Booking request notification received (not navigating - user must tap):', data.booking_request_id);
      // Don't auto-navigate - only navigate when user taps the notification
    }
  });
}

/**
 * Create notification response listener for booking requests
 */
export function createBookingRequestResponseListener() {
  return Notifications.addNotificationResponseReceivedListener((response) => {
    const data = response.notification.request.content.data;
    if (isValidBookingRequest(data)) {
      logger.debug('Booking request notification tapped:', data.booking_request_id);
      handleBookingRequestNavigation(data.booking_request_id);
    }
  });
}

