/**
 * Date and time formatting utilities
 */

/**
 * Format drive time duration: "45 min" for < 60 min, "1:01" for 61+ min
 */
export function formatDriveTimeDuration(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h}:${m.toString().padStart(2, '0')}`;
}

/**
 * Format time string to "H:MM AM/PM" format
 */
export function formatTime(timeString: string | null): string {
  if (!timeString) return 'TBD';
  
  // Check if it's already in "H:MM AM/PM" format (time string)
  if (timeString.includes('AM') || timeString.includes('PM')) {
    return timeString;
  }
  
  // Try to parse as ISO date string
  const date = new Date(timeString);
  if (isNaN(date.getTime())) {
    // If parsing fails, return the original string
    return timeString;
  }
  
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const ampm = hours >= 12 ? 'PM' : 'AM';
  const displayHours = hours % 12 || 12;
  const displayMinutes = minutes.toString().padStart(2, '0');
  return `${displayHours}:${displayMinutes} ${ampm}`;
}

/**
 * Format time range from start and end times
 */
export function formatTimeRange(startTime: string | null, endTime: string | null): string {
  if (!startTime || !endTime) return 'TBD';
  return `${formatTime(startTime)} - ${formatTime(endTime)}`;
}

/**
 * Format date to time string (e.g., "10:30 AM")
 */
export function formatTimeToString(date: Date): string {
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const ampm = hours >= 12 ? 'PM' : 'AM';
  const displayHours = hours % 12 || 12;
  const displayMinutes = `:${minutes.toString().padStart(2, '0')}`;
  
  return `${displayHours}${displayMinutes} ${ampm}`;
}

/**
 * Generate time slots starting from the next 15-minute interval after a 30-minute grace period
 * First slot is on a 15-minute mark (15, 30, 45, or 00)
 * Subsequent slots are on regular hour/half-hour marks (00 or 30)
 * Returns the next 3 hours worth of slots
 * Does not show slots within 30 minutes of the current time
 */
export function generateTimeSlots(): string[] {
  const now = new Date();
  
  // Add 30-minute grace period
  const gracePeriodEnd = new Date(now);
  gracePeriodEnd.setMinutes(gracePeriodEnd.getMinutes() + 30);
  
  // Round up to the next 15-minute interval after grace period for FIRST slot
  const currentHour = gracePeriodEnd.getHours();
  const currentMinutes = gracePeriodEnd.getMinutes();
  let firstSlotHour = currentHour;
  let firstSlotMinutes: number;
  
  if (currentMinutes <= 14) {
    firstSlotMinutes = 15;
  } else if (currentMinutes <= 29) {
    firstSlotMinutes = 30;
  } else if (currentMinutes <= 44) {
    firstSlotMinutes = 45;
  } else {
    // Round to next hour (00 minutes)
    firstSlotMinutes = 0;
    firstSlotHour = currentHour + 1;
  }
  
  // Set first slot time
  const firstSlot = new Date(gracePeriodEnd);
  firstSlot.setHours(firstSlotHour);
  firstSlot.setMinutes(firstSlotMinutes);
  firstSlot.setSeconds(0);
  firstSlot.setMilliseconds(0);
  
  const slots: string[] = [];
  slots.push(formatTimeToString(firstSlot));
  
  // Calculate the next regular slot (on hour or half-hour)
  // Find the next 00 or 30 minute mark after the first slot
  const firstSlotMinutesValue = firstSlot.getMinutes();
  let nextRegularSlot = new Date(firstSlot);
  
  if (firstSlotMinutesValue === 0) {
    // First slot is on the hour, next is at :30
    nextRegularSlot.setMinutes(30);
  } else if (firstSlotMinutesValue === 15) {
    // First slot is at :15, next is at :30
    nextRegularSlot.setMinutes(30);
  } else if (firstSlotMinutesValue === 30) {
    // First slot is at :30, next is at :00 (next hour)
    nextRegularSlot.setHours(nextRegularSlot.getHours() + 1);
    nextRegularSlot.setMinutes(0);
  } else if (firstSlotMinutesValue === 45) {
    // First slot is at :45, next is at :00 (next hour)
    nextRegularSlot.setHours(nextRegularSlot.getHours() + 1);
    nextRegularSlot.setMinutes(0);
  }
  
  // Generate remaining 5 slots on regular 30-minute intervals (00 or 30)
  for (let i = 0; i < 5; i++) {
    const slotTime = new Date(nextRegularSlot);
    slotTime.setMinutes(slotTime.getMinutes() + i * 30);
    slots.push(formatTimeToString(slotTime));
  }
  
  return slots;
}

/**
 * Parse time string to Date object
 * Handles "H:MM AM/PM" format
 */
export function parseTimeToDate(timeString: string): Date {
  const now = new Date();
  const [time, ampm] = timeString.split(' ');
  const [hours, minutes = '0'] = time.split(':');
  
  let hour24 = parseInt(hours);
  if (ampm === 'PM' && hour24 !== 12) {
    hour24 += 12;
  } else if (ampm === 'AM' && hour24 === 12) {
    hour24 = 0;
  }
  
  const date = new Date(now);
  date.setHours(hour24, parseInt(minutes), 0, 0);
  
  // If the time is earlier than now, assume it's tomorrow
  if (date < now) {
    date.setDate(date.getDate() + 1);
  }
  
  return date;
}

/**
 * Format timestamp for notifications (shows "Today", "Yesterday", or date)
 */
export function formatTimestamp(date: Date): string {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const notificationDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  
  // Check if it's today
  if (notificationDate.getTime() === today.getTime()) {
    return date.toLocaleTimeString('en-US', { 
      hour: '2-digit', 
      minute: '2-digit',
      hour12: true 
    });
  }
  
  // Check if it's yesterday
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  if (notificationDate.getTime() === yesterday.getTime()) {
    return `Yesterday ${date.toLocaleTimeString('en-US', { 
      hour: '2-digit', 
      minute: '2-digit',
      hour12: true 
    })}`;
  }
  
  // Otherwise show date and time
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });
}

/**
 * Format full timestamp with weekday and full date
 */
export function formatFullTimestamp(date: Date): string {
  return date.toLocaleString('en-US', { 
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });
}

