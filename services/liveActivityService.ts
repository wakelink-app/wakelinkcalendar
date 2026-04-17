import { NativeModules, Platform } from 'react-native';

const { BookingLiveActivity } = NativeModules;

export interface StartLiveActivityParams {
  bookingId: string;
  startTime: number; // Unix timestamp in milliseconds
  endTime: number; // Unix timestamp in milliseconds
  jetSkiName?: string;
}

export interface UpdateLiveActivityParams {
  bookingId: string;
  startTime?: number;
  endTime?: number;
  jetSkiName?: string;
}

class LiveActivityService {
  /**
   * Check if Live Activities are supported on this device
   */
  async isSupported(): Promise<boolean> {
    if (Platform.OS !== 'ios') {
      console.log('Live Activities: iOS only');
      return false;
    }

    if (!BookingLiveActivity) {
      console.warn('Live Activities: Native module not available. Make sure you are using a development build (npx expo run:ios), not Expo Go.');
      return false;
    }

    try {
      const supported = await BookingLiveActivity.isSupported || false;
      if (!supported) {
        console.warn('Live Activities: Not supported on this device. Requires iOS 16.1+ and proper setup.');
      }
      return supported;
    } catch (error) {
      console.error('Error checking Live Activities support:', error);
      return false;
    }
  }

  /**
   * Start a Live Activity for a booking
   */
  async startLiveActivity(params: StartLiveActivityParams): Promise<void> {
    if (Platform.OS !== 'ios') {
      console.warn('Live Activities are only supported on iOS');
      return;
    }

    if (!BookingLiveActivity) {
      console.warn('BookingLiveActivity native module not available');
      return;
    }

    try {
      const isSupported = await this.isSupported();
      if (!isSupported) {
        console.warn('Live Activities not supported on this device');
        return;
      }

      await BookingLiveActivity.startLiveActivity({
        bookingId: params.bookingId,
        startTime: params.startTime,
        endTime: params.endTime,
        jetSkiName: params.jetSkiName || null,
      });

      console.log(`✅ Started Live Activity for booking ${params.bookingId}`);
    } catch (error) {
      console.error('Error starting Live Activity:', error);
      // Don't throw - Live Activities are optional
    }
  }

  /**
   * Update an existing Live Activity
   */
  async updateLiveActivity(params: UpdateLiveActivityParams): Promise<void> {
    if (Platform.OS !== 'ios') {
      return;
    }

    if (!BookingLiveActivity) {
      return;
    }

    try {
      await BookingLiveActivity.updateLiveActivity({
        bookingId: params.bookingId,
        startTime: params.startTime || null,
        endTime: params.endTime || null,
        jetSkiName: params.jetSkiName || null,
      });
    } catch (error) {
      console.error('Error updating Live Activity:', error);
      // Don't throw - updates are optional
    }
  }

  /**
   * End a Live Activity for a specific booking
   */
  async endLiveActivity(bookingId: string): Promise<void> {
    if (Platform.OS !== 'ios') {
      return;
    }

    if (!BookingLiveActivity) {
      return;
    }

    try {
      await BookingLiveActivity.endLiveActivity(bookingId);
      console.log(`✅ Ended Live Activity for booking ${bookingId}`);
    } catch (error) {
      console.error('Error ending Live Activity:', error);
      // Don't throw - ending is optional
    }
  }

  /**
   * End all active Live Activities (useful for logout)
   */
  async endAllLiveActivities(): Promise<void> {
    if (Platform.OS !== 'ios') {
      return;
    }

    if (!BookingLiveActivity) {
      return;
    }

    try {
      await BookingLiveActivity.endAllLiveActivities();
      console.log('✅ Ended all Live Activities');
    } catch (error) {
      console.error('Error ending all Live Activities:', error);
      // Don't throw
    }
  }

  /**
   * Helper: Convert Date to Unix timestamp in milliseconds
   */
  dateToTimestamp(date: Date): number {
    return date.getTime();
  }

  /**
   * Helper: Convert ISO string to Unix timestamp in milliseconds
   */
  isoToTimestamp(isoString: string): number {
    return new Date(isoString).getTime();
  }
}

export const liveActivityService = new LiveActivityService();

