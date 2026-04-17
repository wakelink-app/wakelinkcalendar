import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Pressable,
  StyleProp,
  ViewStyle,
} from 'react-native';
import { Theme } from '../constants/Theme';

export interface ThemedAlertButton {
  text: string;
  onPress?: () => void | Promise<void>;
  style?: 'default' | 'cancel' | 'destructive';
}

type Variant = 'root' | 'embedded';

interface ThemedAlertBannerProps {
  variant: Variant;
  title: string;
  message?: string;
  messageNode?: React.ReactNode | null;
  buttons: ThemedAlertButton[];
  /** Invoked when a button is pressed; may return a Promise (never awaited here — avoids UI stalls). */
  onButtonPress: (button: ThemedAlertButton) => void | Promise<void>;
  /** Embedded: tap dimmed area outside the card. */
  onBackdropPress?: () => void;
}

/**
 * WakeLink cyan-border alert card + dim overlay.
 * - `variant="root"`: use inside a full-screen Modal (AlertProvider).
 * - `variant="embedded"`: use inside another Modal (absoluteFill + zIndex) so it appears above that modal's content.
 */
export function ThemedAlertBanner({
  variant,
  title,
  message,
  messageNode,
  buttons,
  onButtonPress,
  onBackdropPress,
}: ThemedAlertBannerProps) {
  const outerStyle: StyleProp<ViewStyle> =
    variant === 'embedded'
      ? [styles.dimBase, StyleSheet.absoluteFillObject, styles.embeddedLayer]
      : [styles.dimBase, styles.rootFlex];

  const handlePress = (btn: ThemedAlertButton) => {
    void Promise.resolve(onButtonPress(btn)).catch((err) => {
      console.error('[ThemedAlertBanner] Button handler error:', err);
    });
  };

  return (
    <View style={outerStyle} pointerEvents="box-none">
      {onBackdropPress ? (
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onBackdropPress}
          accessibilityRole="button"
          accessibilityLabel="Dismiss"
        />
      ) : null}
      <View style={styles.innerCenter} pointerEvents="box-none">
        <View style={styles.content}>
          <Text style={styles.title}>{title}</Text>
          {messageNode != null ? (
            <View style={styles.messageNodeWrap}>{messageNode}</View>
          ) : message ? (
            <Text style={styles.message}>{message}</Text>
          ) : null}
          {buttons.length > 0 ? (
            <View style={styles.buttonRow}>
              {buttons.map((btn, i) => (
                <TouchableOpacity
                  key={`${btn.text}-${i}`}
                  style={[
                    styles.button,
                    btn.style === 'cancel' && styles.cancelButton,
                    btn.style === 'destructive' && styles.destructiveButton,
                  ]}
                  onPress={() => handlePress(btn)}
                  activeOpacity={0.8}
                >
                  <Text
                    style={[
                      styles.buttonText,
                      btn.style === 'cancel' && styles.cancelButtonText,
                      btn.style === 'destructive' && styles.destructiveButtonText,
                    ]}
                  >
                    {btn.text}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  /** Backdrop — same opacity as `Theme.modalOverlay` / `Theme.alertBackdrop`. */
  dimBase: {
    backgroundColor: Theme.alertBackdrop,
  },
  rootFlex: {
    flex: 1,
  },
  embeddedLayer: {
    zIndex: 2000,
    elevation: 24,
  },
  innerCenter: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: Theme.spacing.lg,
  },
  content: {
    ...Theme.modalContent,
    width: '100%',
    maxWidth: 340,
    alignItems: 'center',
  },
  title: {
    ...Theme.modalTitle,
    width: '100%',
    fontSize: 26,
    lineHeight: 34,
    textAlign: 'center',
    marginBottom: Theme.spacing.md,
  },
  message: {
    ...Theme.bannerText,
    width: '100%',
    fontSize: 19,
    lineHeight: 28,
    textAlign: 'center',
    marginBottom: Theme.spacing.lg,
  },
  messageNodeWrap: {
    width: '100%',
    alignItems: 'center',
    marginBottom: Theme.spacing.lg,
  },
  buttonRow: {
    flexDirection: 'column',
    gap: Theme.spacing.sm,
    width: '100%',
    alignItems: 'stretch',
  },
  button: {
    backgroundColor: 'rgba(0, 180, 219, 0.82)',
    borderRadius: Theme.borderRadius.md,
    paddingVertical: Theme.spacing.md,
    alignItems: 'center',
  },
  cancelButton: {
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(0, 180, 219, 0.5)',
  },
  destructiveButton: {
    backgroundColor: 'rgba(255, 107, 107, 0.22)',
    borderWidth: 1,
    borderColor: 'rgba(255, 107, 107, 0.6)',
  },
  buttonText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  cancelButtonText: {
    color: '#FFFFFF',
  },
  destructiveButtonText: {
    color: '#FF6B6B',
  },
});
