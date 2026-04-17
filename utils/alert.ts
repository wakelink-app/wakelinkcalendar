/**
 * Styled alert - drop-in replacement for Alert.alert
 * Uses custom banner styling (dark bg, cyan border) when AlertProvider is mounted
 */
import { showAlert } from '../contexts/AlertContext';
import type { AlertButton, AlertOptions } from '../contexts/AlertContext';

export type { AlertOptions };

export const alert = (
  title: string,
  message?: string,
  buttons?: AlertButton[],
  options?: AlertOptions
) => {
  showAlert(title, message, buttons, options);
};

/** Append when the current user received / will receive the refund. */
export const REFUND_SETTLEMENT_NOTE =
  '\n\nIt may take a few business days for the refund to reach your account.';

/** Append when refund went to someone else (e.g. owner refunded the renter). */
export const REFUND_SETTLEMENT_NOTE_FOR_PAYEE =
  "\n\nIt may take a few business days for the refund to show on the renter's bank or card.";
