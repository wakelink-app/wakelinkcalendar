import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  Animated,
  PanResponder,
  Dimensions,
  Easing,
  Pressable,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Theme } from '../constants/Theme';
import { s, ms } from '../utils/scale';
import { triggerLightPress } from '../utils/haptics';

const { height: SCREEN_HEIGHT, width: SCREEN_WIDTH } = Dimensions.get('window');
const DEFAULT_SHEET_BODY_RATIO = 0.52;
const DEFAULT_SHEET_BODY_MAX = 420;
const SHEET_SIDE_INSET = Math.max(s(20), Math.round(SCREEN_WIDTH * 0.06));
const SHEET_MAX_WIDTH = s(380);
const SWIPE_THRESHOLD = 80;

export type CheckoutHostBottomSheetChild =
  | React.ReactNode
  | ((close: () => void) => React.ReactNode);

interface CheckoutHostBottomSheetProps {
  visible: boolean;
  onClose: () => void;
  title: string;
  children: CheckoutHostBottomSheetChild;
  /** Renders above sheet content, still inside this Modal (e.g. full-screen photo without closing the sheet). */
  sheetPhotoLightbox?: React.ReactNode;
  /** When true, sheet height follows laid-out content (snug under last row). When false, use ratio + max. */
  intrinsicHeight?: boolean;
  /** Fraction of window height for sheet body (ignored if `intrinsicHeight`). */
  sheetBodyHeightRatio?: number;
  /** Upper cap (pt) on sheet body height (ignored if `intrinsicHeight`). */
  sheetBodyMaxHeight?: number;
  /**
   * When true, render as a full-screen `View` instead of `Modal` — required when another
   * `Modal` is already open (e.g. Quick Picks detail); nested RN Modals often fail to show.
   */
  embedInParent?: boolean;
}

/**
 * Bottom sheet with spring “pop” open, dimmed backdrop, and swipe-down to dismiss.
 * Matches the interaction model used in OwnerSubscriptionBottomSheet.
 */
export function CheckoutHostBottomSheet({
  visible,
  onClose,
  title,
  children,
  sheetPhotoLightbox,
  intrinsicHeight = false,
  sheetBodyHeightRatio = DEFAULT_SHEET_BODY_RATIO,
  sheetBodyMaxHeight = DEFAULT_SHEET_BODY_MAX,
  embedInParent = false,
}: CheckoutHostBottomSheetProps) {
  const insets = useSafeAreaInsets();
  const slideAnim = useRef(new Animated.Value(0)).current;
  const backdropOpacity = useRef(new Animated.Value(0)).current;
  const panY = useRef(new Animated.Value(0)).current;
  const lastPanY = useRef(0);
  /** Committed content height for intrinsic sheets — set once after layout stops growing (debounced). */
  const [intrinsicLayoutHeight, setIntrinsicLayoutHeight] = useState<number | null>(null);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const pendingIntrinsicMaxRef = useRef(0);
  const intrinsicCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const intrinsicCommittedRef = useRef(false);

  const maxUsableHeight = Math.max(
    SCREEN_HEIGHT * 0.42,
    SCREEN_HEIGHT - insets.top - s(40)
  );

  const fixedSheetBodyHeight = Math.min(
    SCREEN_HEIGHT * sheetBodyHeightRatio,
    sheetBodyMaxHeight,
    maxUsableHeight
  );

  /** Until `onLayout` runs, avoid opening at a huge ratio (then snapping smaller). */
  const fallbackIntrinsicShell = Math.min(SCREEN_HEIGHT * 0.38, s(380), maxUsableHeight);

  /** Outer shell height: measured sheet card + border (`s(4)`) + slack so flex never shrinks the card (`flexShrink` was clipping rows above the fold). */
  const intrinsicShellExtra = s(4) + s(8);
  const intrinsicContentForShell =
    intrinsicLayoutHeight !== null ? intrinsicLayoutHeight : fallbackIntrinsicShell;

  const shellHeight = intrinsicHeight
    ? Math.min(
        Math.max(intrinsicContentForShell + intrinsicShellExtra, s(220)),
        maxUsableHeight
      )
    : fixedSheetBodyHeight + insets.bottom;

  const sheetHeight = shellHeight;
  /** Intrinsic layout updates `shellHeight` after measure; if translate range shrinks with `slideAnim` mid-flight, a strip of transparent Modal shows above the sheet. */
  const slideMax = intrinsicHeight ? maxUsableHeight : shellHeight;
  const sheetWidth = Math.min(SCREEN_WIDTH - SHEET_SIDE_INSET * 2, SHEET_MAX_WIDTH);
  const sheetLeft = (SCREEN_WIDTH - sheetWidth) / 2;
  /** Negative final translateY lifts the sheet slightly when fully open so the bottom chrome / last row clears the home indicator. */
  const openRestLift = s(14) + Math.min(s(8), Math.round(insets.bottom * 0.35));

  useEffect(() => {
    if (!visible) {
      if (intrinsicCommitTimerRef.current) {
        clearTimeout(intrinsicCommitTimerRef.current);
        intrinsicCommitTimerRef.current = null;
      }
      intrinsicCommittedRef.current = false;
      pendingIntrinsicMaxRef.current = 0;
      setIntrinsicLayoutHeight(null);
    }
  }, [visible]);

  /** If onLayout never commits (edge case), open with a safe default height. */
  useEffect(() => {
    if (!visible || !intrinsicHeight || intrinsicCommittedRef.current) return undefined;
    const id = setTimeout(() => {
      if (!visibleRef.current || intrinsicCommittedRef.current) return;
      intrinsicCommittedRef.current = true;
      setIntrinsicLayoutHeight(Math.max(pendingIntrinsicMaxRef.current, s(280)));
    }, 360);
    return () => clearTimeout(id);
  }, [visible, intrinsicHeight]);

  const playDismiss = useCallback(() => {
    panY.stopAnimation();
    slideAnim.stopAnimation();
    backdropOpacity.stopAnimation();
    Animated.parallel([
      Animated.timing(backdropOpacity, {
        toValue: 0,
        duration: 270,
        useNativeDriver: true,
        easing: Easing.in(Easing.cubic),
      }),
      Animated.timing(slideAnim, {
        toValue: 0,
        duration: 290,
        useNativeDriver: true,
        easing: Easing.in(Easing.cubic),
      }),
    ]).start(({ finished }) => {
      if (!finished) return;
      panY.setValue(0);
      slideAnim.setValue(0);
      backdropOpacity.setValue(0);
      lastPanY.current = 0;
      onClose();
    });
  }, [onClose, panY, slideAnim, backdropOpacity]);

  const handleClose = useCallback(() => {
    triggerLightPress();
    playDismiss();
  }, [playDismiss]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 6,
        onPanResponderGrant: () => {
          panY.setOffset(lastPanY.current);
          panY.setValue(0);
        },
        onPanResponderMove: (_, g) => {
          if (g.dy > 0) panY.setValue(g.dy);
        },
        onPanResponderRelease: (_, g) => {
          panY.flattenOffset();
          if (g.dy > SWIPE_THRESHOLD || g.vy > 0.55) {
            triggerLightPress();
            playDismiss();
          } else {
            Animated.spring(panY, {
              toValue: 0,
              useNativeDriver: true,
              tension: 50,
              friction: 9,
            }).start();
            lastPanY.current = 0;
          }
        },
      }),
    [panY, playDismiss]
  );

  useLayoutEffect(() => {
    slideAnim.stopAnimation();
    panY.stopAnimation();
    backdropOpacity.stopAnimation();
    if (!visible) {
      panY.setValue(0);
      slideAnim.setValue(0);
      backdropOpacity.setValue(0);
      lastPanY.current = 0;
      return;
    }
    // Open immediately. Intrinsic sheets used to wait for debounced onLayout before animating,
    // which made Meet Host / similar sheets feel frozen for 200–500ms.
    panY.setValue(0);
    slideAnim.setValue(0);
    backdropOpacity.setValue(0);
    lastPanY.current = 0;
    Animated.parallel([
      Animated.timing(backdropOpacity, {
        toValue: 1,
        duration: 280,
        useNativeDriver: true,
        easing: Easing.out(Easing.cubic),
      }),
      Animated.spring(slideAnim, {
        toValue: 1,
        useNativeDriver: true,
        tension: 58,
        friction: 13,
        overshootClamping: true,
      }),
    ]).start();
  }, [visible, slideAnim, panY, backdropOpacity]);

  const translateY = useMemo(
    () =>
      slideAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [slideMax, -openRestLift],
      }),
    [slideAnim, slideMax, openRestLift]
  );

  const animatedSheet = {
    transform: [{ translateY: Animated.add(translateY, panY) }],
    height: sheetHeight,
  };

  const sheetContent = (
    <View style={styles.modalRoot}>
      <Animated.View
        style={[styles.scrimLayer, { opacity: backdropOpacity }]}
        pointerEvents="box-none"
      >
        <Pressable style={StyleSheet.absoluteFillObject} onPress={handleClose} accessibilityRole="button" />
      </Animated.View>

      <Animated.View
        style={[
          styles.sheetShell,
          animatedSheet,
          { width: sheetWidth, left: sheetLeft },
        ]}
      >
        {/* Inset surface: blue “border” is the shell padding (clean on rounded corners). */}
        <View style={[styles.sheetInner, intrinsicHeight && styles.sheetInnerIntrinsic]}>
          <View
            style={[
              styles.sheetCard,
              intrinsicHeight && styles.sheetCardIntrinsic,
              { paddingBottom: insets.bottom },
            ]}
            onLayout={
              intrinsicHeight
                ? (e) => {
                    if (intrinsicCommittedRef.current || !visibleRef.current) return;
                    const h = Math.ceil(e.nativeEvent.layout.height);
                    if (h <= 0) return;
                    pendingIntrinsicMaxRef.current = Math.max(pendingIntrinsicMaxRef.current, h);
                    if (intrinsicCommitTimerRef.current) {
                      clearTimeout(intrinsicCommitTimerRef.current);
                    }
                    intrinsicCommitTimerRef.current = setTimeout(() => {
                      intrinsicCommitTimerRef.current = null;
                      if (!visibleRef.current || intrinsicCommittedRef.current) return;
                      intrinsicCommittedRef.current = true;
                      setIntrinsicLayoutHeight(pendingIntrinsicMaxRef.current);
                    }, 48);
                  }
                : undefined
            }
          >
            <View {...panResponder.panHandlers} style={styles.sheetHandleArea}>
              <View style={styles.grabber} />
              <Text style={styles.title}>{title}</Text>
            </View>
            <View style={[styles.sheetBody, intrinsicHeight && styles.sheetBodyIntrinsic]}>
              {typeof children === 'function' ? children(handleClose) : children}
            </View>
          </View>
        </View>
      </Animated.View>

      {sheetPhotoLightbox}
    </View>
  );

  if (embedInParent) {
    if (!visible) return null;
    return <View style={styles.embedPortal}>{sheetContent}</View>;
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      onRequestClose={handleClose}
      statusBarTranslucent
      {...(Platform.OS === 'ios'
        ? { presentationStyle: 'overFullScreen' as const }
        : {})}
    >
      {sheetContent}
    </Modal>
  );
}

const styles = StyleSheet.create({
  embedPortal: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 50000,
    elevation: 50,
  },
  modalRoot: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'transparent',
  },
  scrimLayer: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.52)',
  },
  /** Same 2pt ring as checkout cards (`borderWidth`), so bottom/sides/top read identically (padding ring looked uneven at the bottom). */
  sheetShell: {
    position: 'absolute',
    bottom: 0,
    zIndex: 1,
    borderRadius: s(20),
    overflow: 'hidden',
    borderWidth: s(2),
    borderColor: Theme.colors.neonBlue,
    backgroundColor: '#0A101C',
    ...Theme.shadows.glass,
  },
  sheetInner: {
    flex: 1,
    minHeight: 0,
    borderRadius: s(18),
    overflow: 'hidden',
    backgroundColor: '#0A101C',
  },
  sheetInnerIntrinsic: {
    flex: 1,
    minHeight: 0,
    alignSelf: 'stretch',
  },
  sheetCard: {
    flex: 1,
    paddingHorizontal: s(16),
    paddingTop: s(4),
  },
  sheetCardIntrinsic: {
    flex: 0,
    flexGrow: 0,
    flexShrink: 0,
  },
  sheetHandleArea: {
    paddingBottom: s(2),
  },
  grabber: {
    width: s(40),
    height: s(4),
    borderRadius: s(2),
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
    alignSelf: 'center',
    marginBottom: s(10),
  },
  title: {
    fontSize: ms(16),
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    textAlign: 'center',
    letterSpacing: 0.2,
  },
  sheetBody: {
    flex: 1,
    minHeight: 0,
  },
  sheetBodyIntrinsic: {
    flex: 0,
    flexGrow: 0,
    flexShrink: 0,
  },
});
