import AsyncStorage from '@react-native-async-storage/async-storage';
import { getUserStorageKey } from '../utils/auth';
import { supabase } from '../utils/supabase';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

export interface RenterNotification {
  id: string;
  type: 'booking_confirmed' | 'booking_finished' | 'booking_cancelled' | 'system';
  title: string;
  message: string;
  timestamp: Date;
  read: boolean;
  actionUrl?: string;
}

export interface OwnerNotification {
  id: string;
  type: 'booking_confirmed' | 'booking_finished' | 'renter_cancelled' | 'payment_sent' | 'payment_refunded' | 'refund_requested' | 'system';
  title: string;
  message: string;
  timestamp: Date;
  read: boolean;
  actionUrl?: string;
}

// Unified notification interface for DB
export interface Notification {
  id: string;
  user_id: string;
  type: 'booking_confirmed' | 'booking_finished' | 'booking_cancelled' | 'system' | 'booking_request' | 'owner_booking_confirmed';
  title: string;
  body: string;
  data?: Record<string, any>;
  read_at: string | null;
  created_at: string;
}

const RENTER_NOTIFICATIONS_KEY = 'notifications';
const OWNER_NOTIFICATIONS_KEY = 'owner_notifications_storage';

/**
 * Save notification to DB (source of truth for cross-device persistence)
 */
async function saveNotificationToDB(
  userId: string,
  type: Notification['type'],
  title: string,
  body: string,
  data?: Record<string, any>
): Promise<void> {
  try {
    const { error } = await supabase
      .from('notifications')
      .insert({
        user_id: userId,
        type,
        title,
        body,
        data: data || null,
      });

    if (error) {
      if (__DEV__) {
        console.error('Error saving notification to DB:', error);
      }
      // Fallback to AsyncStorage if DB write fails
      throw error;
    }
  } catch (error) {
    if (__DEV__) {
      console.error('Error saving notification to DB:', error);
    }
    // Continue - fallback will handle it
  }
}

/**
 * Get notifications from DB (latest N notifications)
 */
export async function getNotificationsFromDB(userId: string, limit: number = 100): Promise<Notification[]> {
  try {
    const { data, error } = await supabase
      .from('notifications')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) {
      if (__DEV__) {
        console.error('Error fetching notifications from DB:', error);
      }
      return [];
    }

    return (data || []).map(n => ({
      id: n.id,
      user_id: n.user_id,
      type: n.type,
      title: n.title,
      body: n.body,
      data: n.data,
      read_at: n.read_at,
      created_at: n.created_at,
    }));
  } catch (error) {
    if (__DEV__) {
      console.error('Error fetching notifications from DB:', error);
    }
    return [];
  }
}

/**
 * Mark notification as read in DB
 */
export async function markNotificationAsRead(notificationId: string): Promise<void> {
  try {
    const { error } = await supabase
      .from('notifications')
      .update({ read_at: new Date().toISOString() })
      .eq('id', notificationId);

    if (error) {
      if (__DEV__) {
        console.error('Error marking notification as read:', error);
      }
    }
  } catch (error) {
    if (__DEV__) {
      console.error('Error marking notification as read:', error);
    }
  }
}

/**
 * Save a renter notification persistently (to DB)
 */
export async function saveRenterNotification(notification: RenterNotification): Promise<void> {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    // Save to DB (source of truth)
    await saveNotificationToDB(
      user.id,
      notification.type,
      notification.title,
      notification.message,
      notification.actionUrl ? { actionUrl: notification.actionUrl } : undefined
    );

    // Also save to AsyncStorage for backward compatibility and speed boost
    const notificationsKey = await getUserStorageKey(RENTER_NOTIFICATIONS_KEY);
    const existing = await AsyncStorage.getItem(notificationsKey);
    const notifications = existing ? JSON.parse(existing) : [];
    
    // Check if notification already exists
    if (!notifications.find((n: any) => n.id === notification.id)) {
      // Add new notification at the beginning
      notifications.unshift({
        ...notification,
        timestamp: notification.timestamp.toISOString(),
      });
      
      // Keep only last 100 notifications
      const trimmed = notifications.slice(0, 100);
      await AsyncStorage.setItem(notificationsKey, JSON.stringify(trimmed));
    }
  } catch (error) {
    if (__DEV__) {
      console.error('Error saving renter notification:', error);
    }
  }
}

/**
 * Save an owner notification persistently (to DB)
 * @param notification - The notification to save
 * @param ownerId - Optional owner user ID. If not provided, uses current logged-in user
 */
export async function saveOwnerNotification(
  notification: OwnerNotification,
  ownerId?: string
): Promise<void> {
  try {
    // If ownerId is provided, use it; otherwise get current user
    let userId: string | undefined;
    if (ownerId) {
      userId = ownerId;
    } else {
      const { data: { user } } = await supabase.auth.getUser();
      userId = user?.id;
    }

    if (!userId) {
      if (__DEV__) {
        console.warn('[Notification Service] No user ID available to save owner notification');
      }
      return;
    }

    // Map owner notification type to DB type
    const dbType: Notification['type'] = notification.type === 'renter_cancelled' 
      ? 'booking_cancelled' 
      : notification.type === 'payment_sent' || notification.type === 'payment_refunded' || notification.type === 'refund_requested'
      ? 'system'
      : notification.type;

    // Save to DB (source of truth) - save to the owner's account
    await saveNotificationToDB(
      userId,
      dbType,
      notification.title,
      notification.message,
      notification.actionUrl ? { actionUrl: notification.actionUrl } : undefined
    );

    // Also save to AsyncStorage for backward compatibility and speed boost
    // Note: This uses the owner's storage key, not the current user's
    const notificationsKey = await getUserStorageKey(OWNER_NOTIFICATIONS_KEY, userId);
    const existing = await AsyncStorage.getItem(notificationsKey);
    const notifications = existing ? JSON.parse(existing) : [];
    
    // Check if notification already exists
    if (!notifications.find((n: any) => n.id === notification.id)) {
      // Add new notification at the beginning
      notifications.unshift({
        ...notification,
        timestamp: notification.timestamp.toISOString(),
      });
      
      // Keep only last 100 notifications
      const trimmed = notifications.slice(0, 100);
      await AsyncStorage.setItem(notificationsKey, JSON.stringify(trimmed));
    }
  } catch (error) {
    if (__DEV__) {
      console.error('Error saving owner notification:', error);
    }
  }
}

/**
 * Create a booking confirmed notification for renter
 */
export async function createRenterBookingConfirmedNotification(
  requestId: string,
  ownerName?: string
): Promise<void> {
  await saveRenterNotification({
    id: `booking_${requestId}`,
    type: 'booking_confirmed',
    title: 'Booking Confirmed',
    message: ownerName ? `Your ride with ${ownerName} is confirmed` : 'Your ride is confirmed',
    timestamp: new Date(),
    read: false,
    actionUrl: '/(tabs)/bookings',
  });
}

/**
 * Create a booking finished notification for renter
 */
export async function createRenterBookingFinishedNotification(
  requestId: string,
  ownerName?: string
): Promise<void> {
  await saveRenterNotification({
    id: `booking_finished_${requestId}`,
    type: 'booking_finished',
    title: 'Ride Completed',
    message: ownerName ? `Your ride with ${ownerName} has been completed` : 'Your ride has been completed',
    timestamp: new Date(),
    read: false,
    actionUrl: '/(tabs)/bookings',
  });
}

/**
 * Create a booking confirmed notification for owner
 */
export async function createOwnerBookingConfirmedNotification(
  requestId: string,
  renterName?: string,
  hours?: number
): Promise<void> {
  await saveOwnerNotification({
    id: `booking_${requestId}`,
    type: 'booking_confirmed',
    title: 'Booking Confirmed',
    message: renterName && hours 
      ? `${renterName} confirmed the booking for ${hours} ${hours === 1 ? 'hour' : 'hours'}`
      : 'A renter confirmed the booking',
    timestamp: new Date(),
    read: false,
    actionUrl: '/owner-hub-upcoming-rides',
  });
}

/**
 * Create a booking finished notification for owner
 */
export async function createOwnerBookingFinishedNotification(
  requestId: string,
  renterName?: string
): Promise<void> {
  await saveOwnerNotification({
    id: `booking_finished_${requestId}`,
    type: 'booking_finished',
    title: 'Ride Completed',
    message: renterName ? `Your ride with ${renterName} has been completed` : 'Your ride has been completed',
    timestamp: new Date(),
    read: false,
    actionUrl: `/owner-booking-complete?requestId=${requestId}`,
  });
}

/**
 * Create a renter cancelled notification for owner
 */
export async function createOwnerRenterCancelledNotification(
  requestId: string,
  renterName?: string
): Promise<void> {
  await saveOwnerNotification({
    id: `renter_cancelled_${requestId}`,
    type: 'renter_cancelled',
    title: 'Booking Cancelled',
    message: renterName ? `${renterName} cancelled the booking` : 'The renter cancelled the booking',
    timestamp: new Date(),
    read: false,
  });
}

/**
 * Create a refund request notification for owner
 */
export async function createOwnerRefundRequestNotification(
  requestId: string,
  renterName?: string,
  jetSkiName?: string,
  ownerId?: string
): Promise<void> {
  await saveOwnerNotification({
    id: `refund_request_${requestId}`,
    type: 'refund_requested',
    title: 'Refund Request',
    message: renterName && jetSkiName
      ? `${renterName} has requested a refund for their completed booking (${jetSkiName})`
      : renterName
      ? `${renterName} has requested a refund for their completed booking`
      : 'A renter has requested a refund for their completed booking',
    timestamp: new Date(),
    read: false,
    actionUrl: '/owner-notifications',
  }, ownerId);
}

