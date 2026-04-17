import React, { createContext, useContext, useState, useCallback, useEffect } from 'react';
import { Modal } from 'react-native';
import { ThemedAlertBanner, type ThemedAlertButton } from '../components/ThemedAlertBanner';

export type AlertButton = ThemedAlertButton;

export interface AlertOptions {
  /** Rich body; when set (and provider is mounted), shown instead of plain `message`. */
  messageNode?: React.ReactNode | null;
  /** When set, modal closes automatically after this many ms (e.g. brief success toasts). */
  autoDismissAfterMs?: number;
}

interface AlertState {
  visible: boolean;
  title: string;
  message: string;
  messageNode: React.ReactNode | null;
  buttons: AlertButton[];
  autoDismissAfterMs: number | null;
}

interface AlertContextValue {
  alert: (title: string, message?: string, buttons?: AlertButton[], options?: AlertOptions) => void;
}

const AlertContext = createContext<AlertContextValue | null>(null);

export function AlertProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AlertState>({
    visible: false,
    title: '',
    message: '',
    messageNode: null,
    buttons: [{ text: 'OK' }],
    autoDismissAfterMs: null,
  });

  const alert = useCallback(
    (title: string, message?: string, buttons?: AlertButton[], options?: AlertOptions) => {
      const ms = options?.autoDismissAfterMs;
      setState({
        visible: true,
        title,
        message: message ?? '',
        messageNode: options?.messageNode ?? null,
        buttons: buttons ?? [{ text: 'OK' }],
        autoDismissAfterMs: typeof ms === 'number' && ms > 0 ? ms : null,
      });
    },
    []
  );

  useEffect(() => {
    globalAlert = alert;
    return () => {
      globalAlert = null;
    };
  }, [alert]);

  useEffect(() => {
    if (!state.visible || state.autoDismissAfterMs == null) {
      return;
    }
    const ms = state.autoDismissAfterMs;
    const id = setTimeout(() => {
      setState((s) => ({ ...s, visible: false, autoDismissAfterMs: null }));
    }, ms);
    return () => clearTimeout(id);
  }, [state.visible, state.autoDismissAfterMs, state.title]);

  /**
   * Never call `button.onPress()` before hiding the modal: async handlers run until their first
   * `await` synchronously, which would block the UI (e.g. `getSession()`, network) under the alert.
   */
  const handlePress = useCallback((button: AlertButton) => {
    setState((s) => ({ ...s, visible: false, autoDismissAfterMs: null }));
    queueMicrotask(() => {
      try {
        /** `Promise.resolve` catches async handlers even when callers use `void fn()` (returns undefined). */
        void Promise.resolve(button.onPress?.()).catch((err) => {
          console.error('[Alert] Button onPress error:', err);
        });
      } catch (err) {
        console.error('[Alert] Button onPress error:', err);
      }
    });
  }, []);

  const value: AlertContextValue = { alert };

  return (
    <AlertContext.Provider value={value}>
      {children}
      <Modal
        visible={state.visible}
        transparent
        animationType="fade"
        statusBarTranslucent
        presentationStyle="overFullScreen"
        onRequestClose={() => setState((s) => ({ ...s, visible: false, autoDismissAfterMs: null }))}
      >
        {state.visible ? (
          <ThemedAlertBanner
            variant="root"
            title={state.title}
            message={state.message}
            messageNode={state.messageNode}
            buttons={state.buttons}
            onButtonPress={handlePress}
          />
        ) : null}
      </Modal>
    </AlertContext.Provider>
  );
}

export function useAlert() {
  const ctx = useContext(AlertContext);
  return ctx?.alert ?? showAlert;
}

let globalAlert: ((title: string, message?: string, buttons?: AlertButton[], options?: AlertOptions) => void) | null =
  null;

export function showAlert(title: string, message?: string, buttons?: AlertButton[], options?: AlertOptions) {
  if (globalAlert) globalAlert(title, message, buttons, options);
  else {
    const { Alert } = require('react-native');
    Alert.alert(title, message, buttons?.map((b) => ({ text: b.text, onPress: b.onPress, style: b.style })));
  }
}
