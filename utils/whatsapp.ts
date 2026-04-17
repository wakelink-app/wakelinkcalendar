import { formatTimeRange, formatTime } from './dateTime';

export type WhatsAppMessageVariant = 'owner_to_renter' | 'renter_to_owner';

/**
 * Formats a WhatsApp message for booking communication.
 * - owner_to_renter: Owner confirming booking to renter
 * - renter_to_owner: Renter notifying owner of new booking
 */
export function formatWhatsAppMessage(
  recipientName: string,
  startTime: string | undefined,
  endTime: string | undefined,
  variant: WhatsAppMessageVariant = 'owner_to_renter'
): string {
  const displayName = recipientName && recipientName !== 'Guest' && recipientName !== 'Owner'
    ? recipientName
    : 'there';

  let formattedDate = 'TBD';
  if (startTime) {
    try {
      const date = new Date(startTime);
      if (!isNaN(date.getTime())) {
        formattedDate = date.toLocaleDateString('en-US', {
          weekday: 'long',
          month: 'long',
          day: 'numeric',
        });
      }
    } catch {
      // Keep TBD if parsing fails
    }
  }

  let formattedTime = 'TBD';
  if (startTime && endTime) {
    formattedTime = formatTimeRange(startTime, endTime);
  } else if (startTime) {
    formattedTime = formatTime(startTime);
  }

  const bodyMessage = variant === 'owner_to_renter'
    ? 'Your booking is confirmed on Wakelink 🚤'
    : 'Just booked your ski on Wakelink 🚤';

  const closingMessage = variant === 'owner_to_renter'
    ? '\n\nSee you soon!'
    : '\n\nExcited for the ride!';

  return `Hey ${displayName}!
${bodyMessage}

📅 ${formattedDate}
⏰ ${formattedTime}
${closingMessage}`;
}
