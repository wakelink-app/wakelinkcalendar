import React, { useState, useEffect, useRef, useMemo, useCallback, useLayoutEffect } from 'react';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  withSpring,
  Easing,
  runOnJS,
  cancelAnimation,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  Switch,
  KeyboardAvoidingView,
  Platform,
  Modal,
  Dimensions,
} from 'react-native';
import { alert } from '../utils/alert';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useNavigation } from '@react-navigation/native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Theme } from '../constants/Theme';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WaveAnimation } from '../components/WaveAnimation';
import { AnimatedLoadingSpinner } from '../components/AnimatedLoadingSpinner';
import {
  getDeviceTimezone,
  isValidTimeFormat,
  normalizeScheduleBlockedDates,
  normalizeScheduleDayBlackouts,
  normalizeDayBlackoutsWithOnlineWindow,
  formatDateInTimeZone,
  parseTimeToMinutes,
  scheduleBlackoutSegmentsOverlap,
  scheduleBlackoutSegmentsInsideOnlineWindow,
  scheduleDayBlackoutMapInsideOnlineWindow,
  scheduleBlockedDatesKey,
  scheduleDayBlackoutsKey,
  buildFullDayPickerDisplaySlots,
  buildOnlineWindowPickerDisplaySlots,
  parseDisplayAmPmToMinutes,
  displayAmPmToHHmm,
  minutesToDisplayAmPm,
  type ScheduleDayBlackoutMap,
} from '../utils/scheduleUtils';
import { useHapticPress } from '../hooks/useHapticPress';
import { supabase } from '../utils/supabase';
import { getUserProfile, updateUserProfile } from '../services/profileService';
import { getUserStorageKey } from '../utils/auth';
import type { ScheduleConfig } from '../utils/scheduleUtils';
import { getCachedScheduleConfig, setCachedScheduleConfig } from '../utils/scheduleCache';
import { shouldBeOnlineNow } from '../utils/scheduleUtils';
import { getCachedOwnerStatus, setCachedOwnerStatus } from '../utils/ownerStatusCache';
import { getCachedActivePickupLocationsCount, isPickupLocationsCacheInitialized } from '../utils/pickupLocationsCache';
import { triggerLightPress } from '../utils/haptics';

const SCHEDULE_STORAGE_KEY = 'owner_schedule_config';
const OWNER_STATUS_KEY = 'owner_online_status';

const FULL_DAY_PICKER_SLOTS = buildFullDayPickerDisplaySlots(15);

/** Match `components/SkiDetailSheet.tsx` (Quick Picks listing sheet). */
const { height: QP_SCREEN_HEIGHT } = Dimensions.get('window');
const QP_SHEET_SPRING = { damping: 25, stiffness: 200, mass: 1.2 } as const;
const QP_SHEET_CLOSE_MS = 250;
const QP_OVERLAY_FADE_MS = 200;
const QP_SWIPE_THRESHOLD = 100;
const QP_SWIPE_VELOCITY = 500;
const QP_PAN_SPRING_BACK = { damping: 20, stiffness: 300 } as const;

const qpSheetOffscreenY = () => QP_SCREEN_HEIGHT;

const pad2 = (n: number) => String(n).padStart(2, '0');

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const formatTimeForDisplay = (time24: string): string =>
  isValidTimeFormat(time24) ? minutesToDisplayAmPm(parseTimeToMinutes(time24)) : time24;

function cleanBlackoutSegmentRows(rows: [string, string][]): [string, string][] {
  const cleaned: [string, string][] = [];
  for (const [a, b] of rows) {
    if (!isValidTimeFormat(a) || !isValidTimeFormat(b)) continue;
    if (parseTimeToMinutes(a) >= parseTimeToMinutes(b)) continue;
    cleaned.push([a, b]);
  }
  return cleaned;
}

function formatBlackoutCellDisplay(hhmm: string): string {
  const t = typeof hhmm === 'string' ? hhmm.trim() : '';
  if (!isValidTimeFormat(t)) return '0';
  return formatTimeForDisplay(t);
}

function isBlackoutCellPlaceholder(hhmm: string): boolean {
  const t = typeof hhmm === 'string' ? hhmm.trim() : '';
  return !isValidTimeFormat(t);
}

type ScheduleScreenSnapshot = {
  enabled: boolean;
  onTime: string;
  offTime: string;
  blockedDates: string[];
  dayBlackouts: ScheduleDayBlackoutMap;
};

function cloneDayBlackoutsMap(m: ScheduleDayBlackoutMap): ScheduleDayBlackoutMap {
  return normalizeScheduleDayBlackouts(JSON.parse(JSON.stringify(m ?? {})));
}

function writeScheduleSnapshot(ref: React.MutableRefObject<ScheduleScreenSnapshot | null>, s: ScheduleScreenSnapshot) {
  ref.current = {
    enabled: s.enabled,
    onTime: s.onTime,
    offTime: s.offTime,
    blockedDates: normalizeScheduleBlockedDates(s.blockedDates),
    dayBlackouts: cloneDayBlackoutsMap(s.dayBlackouts),
  };
}

function isScheduleDirtySnapshot(snap: ScheduleScreenSnapshot, cur: ScheduleScreenSnapshot): boolean {
  return (
    snap.enabled !== cur.enabled ||
    snap.onTime !== cur.onTime ||
    snap.offTime !== cur.offTime ||
    scheduleBlockedDatesKey(snap.blockedDates) !== scheduleBlockedDatesKey(cur.blockedDates) ||
    scheduleDayBlackoutsKey(snap.dayBlackouts) !== scheduleDayBlackoutsKey(cur.dayBlackouts)
  );
}

export default function OwnerScheduleScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();

  // Initialize state from cache immediately for instant display
  const getInitialConfig = () => {
    try {
      const cached = getCachedScheduleConfig();
      if (cached) {
        return {
          enabled: cached.enabled || false,
          onTime: cached.onTime || '09:00',
          offTime: cached.offTime || '17:00',
          blockedDates: normalizeScheduleBlockedDates(cached.blockedDates),
          dayBlackouts: normalizeScheduleDayBlackouts(cached.dayBlackouts),
        };
      }
    } catch {
      // Ignore errors
    }
    return {
      enabled: false,
      onTime: '09:00',
      offTime: '17:00',
      blockedDates: [] as string[],
      dayBlackouts: {} as ScheduleDayBlackoutMap,
    };
  };

  const initialConfig = getInitialConfig();
  const [enabled, setEnabled] = useState(initialConfig.enabled);
  const [onTime, setOnTime] = useState(initialConfig.onTime);
  const [offTime, setOffTime] = useState(initialConfig.offTime);
  const [blockedDates, setBlockedDates] = useState<string[]>(initialConfig.blockedDates);
  const [dayBlackouts, setDayBlackouts] = useState<ScheduleDayBlackoutMap>(initialConfig.dayBlackouts);
  const [viewMonth, setViewMonth] = useState(() => {
    const n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), 1);
  });
  const [isSaving, setIsSaving] = useState(false);
  const [isLoading, setIsLoading] = useState(() => !getCachedScheduleConfig());
  const [showUsualHoursModal, setShowUsualHoursModal] = useState(false);
  const [daySheetDate, setDaySheetDate] = useState<string | null>(null);
  const [daySheetFullDay, setDaySheetFullDay] = useState(false);
  const [daySheetSegments, setDaySheetSegments] = useState<[string, string][]>([]);
  const [activeTimePick, setActiveTimePick] = useState<
    | { type: 'dailyOn' | 'dailyOff' }
    | { type: 'segment'; segIndex: number; field: 'start' | 'end' }
    | null
  >(null);
  const hasLoadedRef = useRef(false);
  const scheduleSnapshotRef = useRef<ScheduleScreenSnapshot | null>(null);
  const scheduleStateRef = useRef<ScheduleScreenSnapshot>({
    enabled: initialConfig.enabled,
    onTime: initialConfig.onTime,
    offTime: initialConfig.offTime,
    blockedDates: normalizeScheduleBlockedDates(initialConfig.blockedDates),
    dayBlackouts: normalizeScheduleDayBlackouts(initialConfig.dayBlackouts),
  });
  const isSavingRef = useRef(false);

  if (scheduleSnapshotRef.current === null) {
    writeScheduleSnapshot(scheduleSnapshotRef, {
      enabled: initialConfig.enabled,
      onTime: initialConfig.onTime,
      offTime: initialConfig.offTime,
      blockedDates: normalizeScheduleBlockedDates(initialConfig.blockedDates),
      dayBlackouts: normalizeScheduleDayBlackouts(initialConfig.dayBlackouts),
    });
  }

  const timeSheetY = useSharedValue(qpSheetOffscreenY());
  const timeSheetScale = useSharedValue(0.95);
  const timeSheetOverlay = useSharedValue(0);
  const daySheetY = useSharedValue(qpSheetOffscreenY());
  const daySheetScale = useSharedValue(0.95);
  const daySheetOverlay = useSharedValue(0);

  const timeSheetDismissBusyRef = useRef(false);
  const daySheetDismissBusyRef = useRef(false);
  const prevActiveTimePickRef = useRef<string | null>(null);
  const prevDaySheetDateRef = useRef<string | null>(null);
  const dayDismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const timeDismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearDayDismissTimer = useCallback(() => {
    if (dayDismissTimerRef.current) {
      clearTimeout(dayDismissTimerRef.current);
      dayDismissTimerRef.current = null;
    }
  }, []);

  const clearTimeDismissTimer = useCallback(() => {
    if (timeDismissTimerRef.current) {
      clearTimeout(timeDismissTimerRef.current);
      timeDismissTimerRef.current = null;
    }
  }, []);

  const commitTimeSheetClosed = useCallback(() => {
    setActiveTimePick(null);
    timeSheetDismissBusyRef.current = false;
  }, []);

  const commitDaySheetClosed = useCallback(() => {
    setDaySheetDate(null);
    daySheetDismissBusyRef.current = false;
  }, []);

  const runTimeSheetOpen = useCallback(() => {
    const off = qpSheetOffscreenY();
    cancelAnimation(timeSheetY);
    cancelAnimation(timeSheetScale);
    cancelAnimation(timeSheetOverlay);
    timeSheetY.value = off;
    timeSheetScale.value = 0.95;
    timeSheetOverlay.value = 0;
    timeSheetY.value = withSpring(0, QP_SHEET_SPRING);
    timeSheetScale.value = withSpring(1, QP_SHEET_SPRING);
    timeSheetOverlay.value = withTiming(1, { duration: 500 });
  }, [timeSheetY, timeSheetScale, timeSheetOverlay]);

  const runDaySheetOpen = useCallback(() => {
    const off = qpSheetOffscreenY();
    cancelAnimation(daySheetY);
    cancelAnimation(daySheetScale);
    cancelAnimation(daySheetOverlay);
    daySheetY.value = off;
    daySheetScale.value = 0.95;
    daySheetOverlay.value = 0;
    daySheetY.value = withSpring(0, QP_SHEET_SPRING);
    daySheetScale.value = withSpring(1, QP_SHEET_SPRING);
    daySheetOverlay.value = withTiming(1, { duration: 500 });
  }, [daySheetY, daySheetScale, daySheetOverlay]);

  /**
   * Close sheet — same timing as `SkiDetailSheet` `handleClose` (setTimeout commit),
   * so state always clears even if Reanimated cancels the `withTiming` completion callback.
   */
  const playTimeSheetDismiss = useCallback(() => {
    if (timeSheetDismissBusyRef.current) return;
    timeSheetDismissBusyRef.current = true;
    clearTimeDismissTimer();
    const off = qpSheetOffscreenY();
    cancelAnimation(timeSheetY);
    cancelAnimation(timeSheetScale);
    cancelAnimation(timeSheetOverlay);
    timeSheetOverlay.value = withTiming(0, { duration: QP_OVERLAY_FADE_MS });
    timeSheetScale.value = withTiming(0.95, { duration: QP_SHEET_CLOSE_MS });
    timeSheetY.value = withTiming(off, { duration: QP_SHEET_CLOSE_MS });
    timeDismissTimerRef.current = setTimeout(() => {
      timeDismissTimerRef.current = null;
      commitTimeSheetClosed();
    }, QP_SHEET_CLOSE_MS);
  }, [
    clearTimeDismissTimer,
    timeSheetY,
    timeSheetScale,
    timeSheetOverlay,
    commitTimeSheetClosed,
  ]);

  const playDaySheetDismiss = useCallback(() => {
    if (daySheetDismissBusyRef.current) return;
    daySheetDismissBusyRef.current = true;
    clearDayDismissTimer();
    const off = qpSheetOffscreenY();
    cancelAnimation(daySheetY);
    cancelAnimation(daySheetScale);
    cancelAnimation(daySheetOverlay);
    daySheetOverlay.value = withTiming(0, { duration: QP_OVERLAY_FADE_MS });
    daySheetScale.value = withTiming(0.95, { duration: QP_SHEET_CLOSE_MS });
    daySheetY.value = withTiming(off, { duration: QP_SHEET_CLOSE_MS });
    dayDismissTimerRef.current = setTimeout(() => {
      dayDismissTimerRef.current = null;
      commitDaySheetClosed();
    }, QP_SHEET_CLOSE_MS);
  }, [
    clearDayDismissTimer,
    daySheetY,
    daySheetScale,
    daySheetOverlay,
    commitDaySheetClosed,
  ]);

  const onPanDismissTime = useCallback(() => {
    triggerLightPress();
    playTimeSheetDismiss();
  }, [playTimeSheetDismiss]);

  const onPanDismissDay = useCallback(() => {
    triggerLightPress();
    playDaySheetDismiss();
  }, [playDaySheetDismiss]);

  const onDayModalRequestClose = useCallback(() => {
    if (activeTimePick) {
      playTimeSheetDismiss();
    } else {
      playDaySheetDismiss();
    }
  }, [activeTimePick, playTimeSheetDismiss, playDaySheetDismiss]);

  useLayoutEffect(() => {
    const off = qpSheetOffscreenY();
    const prevKey = prevActiveTimePickRef.current;
    const curKey =
      activeTimePick == null
        ? null
        : activeTimePick.type === 'segment'
          ? `seg-${activeTimePick.segIndex}-${activeTimePick.field}`
          : activeTimePick.type;

    if (curKey && (prevKey === null || prevKey !== curKey)) {
      clearTimeDismissTimer();
      timeSheetDismissBusyRef.current = false;
      runTimeSheetOpen();
    }
    prevActiveTimePickRef.current = curKey;

    if (!activeTimePick) {
      cancelAnimation(timeSheetY);
      cancelAnimation(timeSheetScale);
      cancelAnimation(timeSheetOverlay);
      timeSheetY.value = off;
      timeSheetScale.value = 0.95;
      timeSheetOverlay.value = 0;
    }
  }, [
    activeTimePick,
    clearTimeDismissTimer,
    runTimeSheetOpen,
    timeSheetY,
    timeSheetScale,
    timeSheetOverlay,
  ]);

  useLayoutEffect(() => {
    const off = qpSheetOffscreenY();
    const prev = prevDaySheetDateRef.current;
    const cur = daySheetDate;

    if (cur && (prev === null || prev !== cur)) {
      clearDayDismissTimer();
      daySheetDismissBusyRef.current = false;
      runDaySheetOpen();
    }
    prevDaySheetDateRef.current = cur;

    if (!cur) {
      cancelAnimation(daySheetY);
      cancelAnimation(daySheetScale);
      cancelAnimation(daySheetOverlay);
      daySheetY.value = off;
      daySheetScale.value = 0.95;
      daySheetOverlay.value = 0;
    }
  }, [
    daySheetDate,
    clearDayDismissTimer,
    runDaySheetOpen,
    daySheetY,
    daySheetScale,
    daySheetOverlay,
  ]);

  useEffect(() => {
    return () => {
      clearDayDismissTimer();
      clearTimeDismissTimer();
    };
  }, [clearDayDismissTimer, clearTimeDismissTimer]);

  const timePanGesture = useMemo(
    () =>
      Gesture.Pan()
        .onUpdate((event) => {
          if (event.translationY > 0) {
            timeSheetY.value = event.translationY;
          }
        })
        .onEnd((event) => {
          if (event.translationY > QP_SWIPE_THRESHOLD || event.velocityY > QP_SWIPE_VELOCITY) {
            runOnJS(onPanDismissTime)();
          } else {
            timeSheetY.value = withSpring(0, QP_PAN_SPRING_BACK);
          }
        }),
    [onPanDismissTime, timeSheetY]
  );

  const dayPanGesture = useMemo(
    () =>
      Gesture.Pan()
        .onUpdate((event) => {
          if (event.translationY > 0) {
            daySheetY.value = event.translationY;
          }
        })
        .onEnd((event) => {
          if (event.translationY > QP_SWIPE_THRESHOLD || event.velocityY > QP_SWIPE_VELOCITY) {
            runOnJS(onPanDismissDay)();
          } else {
            daySheetY.value = withSpring(0, QP_PAN_SPRING_BACK);
          }
        }),
    [onPanDismissDay, daySheetY]
  );

  const timeSheetOverlayStyle = useAnimatedStyle(() => ({
    opacity: timeSheetOverlay.value,
  }));

  const timeSheetMotionStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: timeSheetY.value }, { scale: timeSheetScale.value }],
  }));

  const daySheetOverlayStyle = useAnimatedStyle(() => ({
    opacity: daySheetOverlay.value,
  }));

  const daySheetMotionStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: daySheetY.value }, { scale: daySheetScale.value }],
  }));

  // Fade-in animation for content
  const contentOpacity = useSharedValue(0);
  
  useEffect(() => {
    // Fade in when schedule config loads
    if (!isLoading) {
      contentOpacity.value = withTiming(1, {
        duration: 400,
        easing: Easing.out(Easing.ease),
      });
    } else {
      // Reset opacity when loading starts
      contentOpacity.value = 0;
    }
  }, [isLoading]);
  
  const contentAnimatedStyle = useAnimatedStyle(() => ({
    opacity: contentOpacity.value,
  }));

  // Save to AsyncStorage and memory cache for instant persistence
  const saveToLocalStorage = async (config: {
    enabled: boolean;
    onTime: string;
    offTime: string;
    blockedDates: string[];
    dayBlackouts: ScheduleDayBlackoutMap;
  }) => {
    try {
      const storageKey = await getUserStorageKey(SCHEDULE_STORAGE_KEY);
      const normBlocked = normalizeScheduleBlockedDates(config.blockedDates);
      const normBlackouts = normalizeScheduleDayBlackouts(config.dayBlackouts);
      await AsyncStorage.setItem(
        storageKey,
        JSON.stringify({ ...config, blockedDates: normBlocked, dayBlackouts: normBlackouts })
      );
      
      // Also update memory cache for instant access
      setCachedScheduleConfig({
        enabled: config.enabled,
        onTime: config.onTime,
        offTime: config.offTime,
        timezone: getDeviceTimezone(),
        blockedDates: normBlocked,
        dayBlackouts: normBlackouts,
      });
    } catch (error) {
      if (__DEV__) {
        console.error('[Owner Schedule] Error saving to local storage:', error);
      }
    }
  };

  const loadScheduleConfig = async () => {
    if (hasLoadedRef.current) {
      setIsLoading(false);
      return;
    }
    hasLoadedRef.current = true;

    try {
      // Try memory cache first (instant)
      const cachedConfig = getCachedScheduleConfig();
      if (cachedConfig) {
        const en = cachedConfig.enabled || false;
        const on = cachedConfig.onTime || '09:00';
        const off = cachedConfig.offTime || '17:00';
        const blk = normalizeScheduleBlockedDates(cachedConfig.blockedDates);
        setEnabled(en);
        setOnTime(on);
        setOffTime(off);
        setBlockedDates(blk);
        const bo = normalizeDayBlackoutsWithOnlineWindow(
          normalizeScheduleDayBlackouts(cachedConfig.dayBlackouts),
          en,
          on,
          off
        );
        setDayBlackouts(bo);
        writeScheduleSnapshot(scheduleSnapshotRef, {
          enabled: en,
          onTime: on,
          offTime: off,
          blockedDates: blk,
          dayBlackouts: bo,
        });
        setIsLoading(false);
        return;
      }

      // Try AsyncStorage (fast)
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        router.back();
        setIsLoading(false);
        return;
      }

      const storageKey = await getUserStorageKey(SCHEDULE_STORAGE_KEY);
      const cached = await AsyncStorage.getItem(storageKey);
      
      if (cached) {
        try {
          const cachedConfig = JSON.parse(cached);
          const en = cachedConfig.enabled || false;
          const on = cachedConfig.onTime || '09:00';
          const off = cachedConfig.offTime || '17:00';
          const blk = normalizeScheduleBlockedDates(cachedConfig.blockedDates);
          setEnabled(en);
          setOnTime(on);
          setOffTime(off);
          setBlockedDates(blk);
          const bo = normalizeDayBlackoutsWithOnlineWindow(
            normalizeScheduleDayBlackouts(cachedConfig.dayBlackouts),
            en,
            on,
            off
          );
          setDayBlackouts(bo);
          writeScheduleSnapshot(scheduleSnapshotRef, {
            enabled: en,
            onTime: on,
            offTime: off,
            blockedDates: blk,
            dayBlackouts: bo,
          });
          setIsLoading(false);
          return;
        } catch (e) {
          // Invalid cache, continue
        }
      }

      // Load from Supabase (source of truth)
      const profile = await getUserProfile(user.id);
      if (!profile) {
        router.back();
        setIsLoading(false);
        return;
      }

      const dbConfig = {
        enabled: profile.schedule_enabled || false,
        onTime: profile.schedule_on_time || '09:00',
        offTime: profile.schedule_off_time || '17:00',
        blockedDates: normalizeScheduleBlockedDates(profile.schedule_blocked_dates),
        dayBlackouts: normalizeScheduleDayBlackouts(profile.schedule_day_blackouts),
      };

      const prunedBlackouts = normalizeDayBlackoutsWithOnlineWindow(
        dbConfig.dayBlackouts,
        dbConfig.enabled,
        dbConfig.onTime || '09:00',
        dbConfig.offTime || '17:00'
      );

      const onDb = dbConfig.onTime || '09:00';
      const offDb = dbConfig.offTime || '17:00';
      setEnabled(dbConfig.enabled);
      setOnTime(onDb);
      setOffTime(offDb);
      setBlockedDates(dbConfig.blockedDates);
      setDayBlackouts(prunedBlackouts);
      writeScheduleSnapshot(scheduleSnapshotRef, {
        enabled: dbConfig.enabled,
        onTime: onDb,
        offTime: offDb,
        blockedDates: dbConfig.blockedDates,
        dayBlackouts: prunedBlackouts,
      });
      await saveToLocalStorage({ ...dbConfig, dayBlackouts: prunedBlackouts });
      setIsLoading(false);
    } catch (error) {
      if (__DEV__) {
        console.error('[Owner Schedule] Error loading schedule config:', error);
      }
      hasLoadedRef.current = false;
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadScheduleConfig();
  }, []);

  useEffect(() => {
    scheduleStateRef.current = {
      enabled,
      onTime,
      offTime,
      blockedDates,
      dayBlackouts,
    };
  }, [enabled, onTime, offTime, blockedDates, dayBlackouts]);

  const getHasUnsavedScheduleEdits = useCallback(() => {
    if (isSavingRef.current) return false;
    const snap = scheduleSnapshotRef.current;
    const cur = scheduleStateRef.current;
    return !!(snap && isScheduleDirtySnapshot(snap, cur));
  }, []);

  const showUnsavedScheduleAlert = useCallback(() => {
    alert(
      'Save your changes',
      'You have unsaved schedule changes. Use the Save button at the bottom before you leave.',
      [{ text: 'OK', style: 'default' }]
    );
  }, []);

  useEffect(() => {
    return navigation.addListener('beforeRemove', (e) => {
      if (!getHasUnsavedScheduleEdits()) return;
      e.preventDefault();
      showUnsavedScheduleAlert();
    });
  }, [navigation, getHasUnsavedScheduleEdits, showUnsavedScheduleAlert]);

  /** While the day editor is open, remove blackout rows that no longer fit the default window (in memory until Save). */
  useEffect(() => {
    if (!daySheetDate) return;
    if (!enabled) return;
    if (!isValidTimeFormat(onTime) || !isValidTimeFormat(offTime)) return;
    if (parseTimeToMinutes(onTime) === parseTimeToMinutes(offTime)) return;

    setDaySheetSegments((prev) => {
      const kept = prev.filter(([a, b]) => {
        const ta = typeof a === 'string' ? a.trim() : '';
        const tb = typeof b === 'string' ? b.trim() : '';
        if (!isValidTimeFormat(ta) || !isValidTimeFormat(tb)) return true;
        if (parseTimeToMinutes(ta) >= parseTimeToMinutes(tb)) return true;
        return scheduleBlackoutSegmentsInsideOnlineWindow([[ta, tb]], onTime, offTime);
      });
      const unchanged =
        kept.length === prev.length &&
        kept.every((row, i) => row[0] === prev[i]?.[0] && row[1] === prev[i]?.[1]);
      return unchanged ? prev : kept;
    });
  }, [onTime, offTime, enabled, daySheetDate]);

  const validateTimes = (): boolean => {
    if (!enabled) return true;
    if (!isValidTimeFormat(onTime) || !isValidTimeFormat(offTime)) {
      return false;
    }
    // Prevent saving if online and offline times are exactly the same
    if (onTime === offTime) {
      return false;
    }
    return true;
  };

  const handleEnableToggle = (value: boolean) => {
    setEnabled(value);
  };

  const openDaySheet = (dateStr: string) => {
    if (!enabled) return;
    if (dateStr < formatDateInTimeZone(new Date(), getDeviceTimezone())) return;
    triggerLightPress();
    clearDayDismissTimer();
    daySheetDismissBusyRef.current = false;
    const full = blockedDates.includes(dateStr);
    setDaySheetDate(dateStr);
    setDaySheetFullDay(full);
    setDaySheetSegments(
      full ? [] : (dayBlackouts[dateStr] ?? []).map((p) => [p[0], p[1]] as [string, string])
    );
  };

  const applyDaySheet = () => {
    if (!daySheetDate) return;
    const dateStr = daySheetDate;
    const readOnly = dateStr < formatDateInTimeZone(new Date(), getDeviceTimezone());
    if (readOnly) {
      playDaySheetDismiss();
      return;
    }

    let nextBlocked = [...blockedDates];
    const nextBlackouts: ScheduleDayBlackoutMap = { ...dayBlackouts };

    if (daySheetFullDay) {
      if (!nextBlocked.includes(dateStr)) nextBlocked.push(dateStr);
      nextBlocked = normalizeScheduleBlockedDates(nextBlocked);
      delete nextBlackouts[dateStr];
    } else {
      nextBlocked = normalizeScheduleBlockedDates(nextBlocked.filter((d) => d !== dateStr));
      if (daySheetBlackoutIncomplete) {
        triggerLightPress();
        return;
      }
      const cleaned = cleanBlackoutSegmentRows(daySheetSegments);
      if (scheduleBlackoutSegmentsOverlap(cleaned)) {
        triggerLightPress();
        return;
      }
      if (
        enabled &&
        isValidTimeFormat(onTime) &&
        isValidTimeFormat(offTime) &&
        !scheduleBlackoutSegmentsInsideOnlineWindow(cleaned, onTime, offTime)
      ) {
        triggerLightPress();
        return;
      }
      if (cleaned.length > 0) {
        nextBlackouts[dateStr] = cleaned.sort((x, y) => x[0].localeCompare(y[0]));
      } else {
        delete nextBlackouts[dateStr];
      }
    }

    const normB = normalizeScheduleBlockedDates(nextBlocked);
    const normBo = normalizeScheduleDayBlackouts(nextBlackouts);
    setBlockedDates(normB);
    setDayBlackouts(normBo);
    playDaySheetDismiss();
  };

  const handleSave = useHapticPress(async () => {
    if (!validateTimes() || isSaving) {
      // Show error if times are the same
      if (enabled && onTime === offTime) {
        alert(
          'Invalid Schedule',
          'Online and offline times cannot be the same. Please select different times.',
          [{ text: 'OK', style: 'default' }]
        );
      }
      return;
    }

    // Check if owner has at least 1 active pickup location before enabling schedule
    if (enabled) {
      // Use cached value for instant check
      const cachedCount = getCachedActivePickupLocationsCount();
      const currentCount = isPickupLocationsCacheInitialized() && cachedCount !== null ? cachedCount : 0;
      
      if (currentCount === 0) {
        alert(
          'Active Pickup Location Required',
          'You need to have at least one active pickup location before you can enable the schedule.',
          [
            {
              text: 'Manage Locations',
              onPress: () => router.push('/owner-pickup-locations'),
            },
            { text: 'Cancel', style: 'cancel' },
          ]
        );
        return;
      }
    }

    const blackoutsForSave = normalizeScheduleDayBlackouts(dayBlackouts);
    if (
      enabled &&
      isValidTimeFormat(onTime) &&
      isValidTimeFormat(offTime) &&
      !scheduleDayBlackoutMapInsideOnlineWindow(blackoutsForSave, onTime, offTime)
    ) {
      alert(
        'Outside default hours',
        'Every calendar blackout must fall inside your default hours. Adjust or remove ranges that are outside that window, then save again.',
        [{ text: 'OK', style: 'default' }]
      );
      return;
    }

    setIsSaving(true);
    isSavingRef.current = true;
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        isSavingRef.current = false;
        setIsSaving(false);
        return;
      }

      const blockedNorm = normalizeScheduleBlockedDates(blockedDates);
      const blackoutsNorm = normalizeDayBlackoutsWithOnlineWindow(
        normalizeScheduleDayBlackouts(dayBlackouts),
        enabled,
        onTime,
        offTime
      );
      await saveToLocalStorage({
        enabled,
        onTime,
        offTime,
        blockedDates: blockedNorm,
        dayBlackouts: blackoutsNorm,
      });
      
      const scheduleData = {
        schedule_enabled: enabled,
        schedule_on_time: onTime,
        schedule_off_time: offTime,
        schedule_timezone: getDeviceTimezone(),
        schedule_blocked_dates: blockedNorm,
        schedule_day_blackouts: blackoutsNorm,
      };
      
      await updateUserProfile(scheduleData);
      
      // Update cache with the saved config to ensure persistence
      const savedConfig: ScheduleConfig = {
        enabled: enabled,
        onTime: onTime,
        offTime: offTime,
        timezone: getDeviceTimezone(),
        blockedDates: blockedNorm,
        dayBlackouts: blackoutsNorm,
      };
      setCachedScheduleConfig(savedConfig);
      
      if (__DEV__) {
        console.log('[Owner Schedule] Saved:', { enabled, onTime, offTime });
      }

      // Enforce schedule immediately after saving (whether enabling or disabling)
      try {
        const currentStatus = getCachedOwnerStatus();
        if (currentStatus !== null) {
          if (enabled) {
            // Schedule enabled - enforce according to schedule
            const scheduleConfig: ScheduleConfig = {
              enabled: true,
              onTime: onTime,
              offTime: offTime,
              timezone: getDeviceTimezone(),
              blockedDates: blockedNorm,
              dayBlackouts: blackoutsNorm,
            };
            
            const shouldBeOnline = shouldBeOnlineNow(scheduleConfig, currentStatus);
            
            if (shouldBeOnline !== currentStatus) {
              if (__DEV__) {
                console.log('[Owner Schedule] Enforcing schedule after save (enabled):', {
                  current: currentStatus,
                  shouldBe: shouldBeOnline,
                });
              }
              
              // Update cache immediately
              setCachedOwnerStatus(shouldBeOnline);
              
              // Update AsyncStorage
              const statusKey = await getUserStorageKey(OWNER_STATUS_KEY);
              await AsyncStorage.setItem(statusKey, shouldBeOnline ? 'true' : 'false');
              
              // Update Supabase
              await updateUserProfile({ online_status: shouldBeOnline });
              
              // Reduced delay - better synchronization prevents need for long waits
              await new Promise(resolve => setTimeout(resolve, 1000));
            } else {
              // Status already correct, but still wait to ensure database is updated
              await new Promise(resolve => setTimeout(resolve, 1000));
            }
          } else {
            // Schedule disabled - status remains as is (manual control)
            // No enforcement needed, just log that schedule is now disabled
            if (__DEV__) {
              console.log('[Owner Schedule] Schedule disabled after save - manual control enabled');
            }
            // Reduced delay - better synchronization prevents need for long waits
            await new Promise(resolve => setTimeout(resolve, 1000));
          }
        } else {
          // No current status, wait to ensure database save is complete
          await new Promise(resolve => setTimeout(resolve, 1000));
        }
      } catch (error) {
        if (__DEV__) {
          console.error('[Owner Schedule] Error enforcing schedule:', error);
        }
        // Still wait to ensure save is committed even on error
        await new Promise(resolve => setTimeout(resolve, 1000));
      }

      const savedSnap: ScheduleScreenSnapshot = {
        enabled,
        onTime,
        offTime,
        blockedDates: blockedNorm,
        dayBlackouts: blackoutsNorm,
      };
      scheduleStateRef.current = savedSnap;
      writeScheduleSnapshot(scheduleSnapshotRef, savedSnap);
      isSavingRef.current = false;
      setIsSaving(false);
      router.back();
    } catch (error) {
      if (__DEV__) {
        console.error('[Owner Schedule] Error saving:', error);
      }
      isSavingRef.current = false;
      setIsSaving(false);
    }
  });

  const handleBackPress = useHapticPress(() => {
    if (getHasUnsavedScheduleEdits()) {
      showUnsavedScheduleAlert();
      return;
    }
    router.back();
  });

  const scheduleTz = getDeviceTimezone();
  const todayStr = formatDateInTimeZone(new Date(), scheduleTz);

  const { calendarCells, calendarTitle } = useMemo(() => {
    const y = viewMonth.getFullYear();
    const m0 = viewMonth.getMonth();
    const firstDow = new Date(y, m0, 1).getDay();
    const dim = new Date(y, m0 + 1, 0).getDate();
    const title = new Date(y, m0, 1).toLocaleString('en-US', { month: 'long', year: 'numeric' });
    type Cell = { key: string; dayLabel: string | null; dateStr: string | null };
    const cells: Cell[] = [];
    for (let i = 0; i < firstDow; i++) {
      cells.push({ key: `lead-${y}-${m0}-${i}`, dayLabel: null, dateStr: null });
    }
    for (let day = 1; day <= dim; day++) {
      const dateStr = `${y}-${pad2(m0 + 1)}-${pad2(day)}`;
      cells.push({
        key: dateStr,
        dayLabel: String(day),
        dateStr,
      });
    }
    while (cells.length % 7 !== 0) {
      cells.push({ key: `trail-${cells.length}`, dayLabel: null, dateStr: null });
    }
    return { calendarCells: cells, calendarTitle: title };
  }, [viewMonth, todayStr, dayBlackouts]);

  const blockedSet = useMemo(() => new Set(blockedDates), [blockedDates]);

  const daySheetCleanedSegments = useMemo(
    () => cleanBlackoutSegmentRows(daySheetSegments),
    [daySheetSegments]
  );

  const daySheetBlackoutOverlap = useMemo(
    () => scheduleBlackoutSegmentsOverlap(daySheetCleanedSegments),
    [daySheetCleanedSegments]
  );

  const daySheetBlackoutOutsideWindow = useMemo(() => {
    if (daySheetFullDay || !enabled) return false;
    if (!isValidTimeFormat(onTime) || !isValidTimeFormat(offTime)) return false;
    if (daySheetCleanedSegments.length === 0) return false;
    return !scheduleBlackoutSegmentsInsideOnlineWindow(daySheetCleanedSegments, onTime, offTime);
  }, [daySheetFullDay, enabled, daySheetCleanedSegments, onTime, offTime]);

  const daySheetBlackoutIncomplete = useMemo(() => {
    if (daySheetFullDay) return false;
    return daySheetSegments.some(([a, b]) => {
      const ta = typeof a === 'string' ? a.trim() : '';
      const tb = typeof b === 'string' ? b.trim() : '';
      if (!isValidTimeFormat(ta) || !isValidTimeFormat(tb)) return true;
      return parseTimeToMinutes(ta) >= parseTimeToMinutes(tb);
    });
  }, [daySheetFullDay, daySheetSegments]);

  const blackoutPickerSlots = useMemo(
    () => buildOnlineWindowPickerDisplaySlots(onTime, offTime, 15),
    [onTime, offTime]
  );

  const timeSlotsForPicker = useMemo(() => {
    if (!activeTimePick) return FULL_DAY_PICKER_SLOTS;
    if (activeTimePick.type === 'dailyOn' || activeTimePick.type === 'dailyOff') {
      return FULL_DAY_PICKER_SLOTS;
    }
    if (activeTimePick.type !== 'segment') {
      return FULL_DAY_PICKER_SLOTS;
    }
    const segPick = activeTimePick;
    /** Blackout rows: only times inside default hours (never fall back to full-day list). */
    let slots = blackoutPickerSlots;
    if (isValidTimeFormat(onTime) && isValidTimeFormat(offTime)) {
      const onM = parseTimeToMinutes(onTime);
      const offM = parseTimeToMinutes(offTime);
      if (onM < offM && segPick.field === 'start') {
        slots = slots.filter((d) => parseDisplayAmPmToMinutes(d) < offM);
      }
    }
    const row = daySheetSegments[segPick.segIndex];
    if (segPick.field === 'end' && row && isValidTimeFormat(row[0])) {
      const sm = parseTimeToMinutes(row[0]);
      slots = slots.filter((d) => parseDisplayAmPmToMinutes(d) > sm);
    }
    if (segPick.field === 'start' && row && isValidTimeFormat(row[1])) {
      const em = parseTimeToMinutes(row[1]);
      slots = slots.filter((d) => parseDisplayAmPmToMinutes(d) < em);
    }
    return slots;
  }, [activeTimePick, blackoutPickerSlots, daySheetSegments, onTime, offTime]);

  const prevDaySheetBlackoutOverlapRef = useRef(false);
  useEffect(() => {
    if (!daySheetDate) {
      prevDaySheetBlackoutOverlapRef.current = false;
      return;
    }
    if (daySheetFullDay) {
      prevDaySheetBlackoutOverlapRef.current = false;
      return;
    }
    const now = daySheetBlackoutOverlap;
    const prev = prevDaySheetBlackoutOverlapRef.current;
    if (now && !prev) {
      alert(
        'Overlapping hours',
        'Two blackout ranges can’t cover the same time. Change the times or remove a row before you tap Done.',
        [{ text: 'OK', style: 'default' }],
        { autoDismissAfterMs: 5200 }
      );
    }
    prevDaySheetBlackoutOverlapRef.current = now;
  }, [daySheetBlackoutOverlap, daySheetDate, daySheetFullDay]);

  const prevDaySheetOutsideWindowRef = useRef(false);
  useEffect(() => {
    if (!daySheetDate) {
      prevDaySheetOutsideWindowRef.current = false;
      return;
    }
    if (daySheetFullDay) {
      prevDaySheetOutsideWindowRef.current = false;
      return;
    }
    const now = daySheetBlackoutOutsideWindow;
    const prev = prevDaySheetOutsideWindowRef.current;
    if (now && !prev) {
      alert(
        'Outside default hours',
        `Blackout times must stay between ${formatTimeForDisplay(onTime)} and ${formatTimeForDisplay(offTime)} (your default hours).`,
        [{ text: 'OK', style: 'default' }],
        { autoDismissAfterMs: 5600 }
      );
    }
    prevDaySheetOutsideWindowRef.current = now;
  }, [daySheetBlackoutOutsideWindow, daySheetDate, daySheetFullDay, onTime, offTime]);

  const handleActiveTimeSelect = (displayTime: string) => {
    const pick = activeTimePick;
    if (!pick) return;
    clearTimeDismissTimer();
    timeSheetDismissBusyRef.current = false;
    const time24 = displayAmPmToHHmm(displayTime);
    if (pick.type === 'dailyOn') {
      const nextOn = time24;
      setOnTime(nextOn);
      setDayBlackouts((prev) =>
        normalizeDayBlackoutsWithOnlineWindow(prev, enabled, nextOn, offTime)
      );
    } else if (pick.type === 'dailyOff') {
      const nextOff = time24;
      setOffTime(nextOff);
      setDayBlackouts((prev) =>
        normalizeDayBlackoutsWithOnlineWindow(prev, enabled, onTime, nextOff)
      );
    } else if (pick.type === 'segment') {
      const { segIndex, field } = pick;
      setDaySheetSegments((prev) => {
        if (segIndex < 0 || segIndex >= prev.length) return prev;
        const next = prev.map((row, i) => {
          if (i !== segIndex) return [...row] as [string, string];
          const copy: [string, string] = [row[0], row[1]];
          if (field === 'start') copy[0] = time24;
          else copy[1] = time24;
          return copy;
        });
        return next;
      });
    }
    /**
     * Close the picker synchronously after applying the time. A delayed dismiss + timer
     * (playTimeSheetDismiss) races with `clearTimeDismissTimer` when switching start/end
     * or reopening the sheet, which could cancel the commit and leave the picker broken.
     */
    setActiveTimePick(null);
  };

  return (
    <LinearGradient
      colors={Theme.gradients.miamiOcean as [string, string, string]}
      style={styles.container}
    >
      <SafeAreaView style={styles.safeArea}>
        <WaveAnimation />

        <View style={styles.header}>
          <TouchableOpacity
            onPress={handleBackPress}
            style={styles.backButton}
            activeOpacity={0.8}
          >
            <View style={styles.backButtonGlass}>
              <View style={styles.backButtonInner}>
                <Ionicons name="arrow-back" size={22} color={Theme.colors.textPrimary} />
              </View>
            </View>
          </TouchableOpacity>
          <Text style={styles.title}>Schedule</Text>
          <View style={styles.placeholder} />
        </View>

        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.keyboardView}
        >
          <ScrollView
            style={styles.scrollView}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            <Animated.View style={contentAnimatedStyle}>
              {/* Enable Schedule Switch */}
              <View style={styles.section}>
                <View style={styles.switchRow}>
                  <View style={styles.switchLabelContainer}>
                    <Ionicons name="time-outline" size={20} color={Theme.colors.textPrimary} />
                    <Text style={styles.switchLabel}>Enable Schedule</Text>
                  </View>
                      <Switch
                        value={enabled}
                        onValueChange={handleEnableToggle}
                        trackColor={{ false: 'rgba(255, 255, 255, 0.3)', true: '#4ADE80' }}
                        thumbColor="#FFFFFF"
                        ios_backgroundColor="rgba(255, 255, 255, 0.3)"
                      />
                </View>
              </View>

              {enabled && (
                <>
                  <View style={[styles.section, styles.calendarSectionWrap]}>
                    <View style={styles.calendarSectionHeading}>
                      <Ionicons name="calendar" size={24} color={Theme.colors.textPrimary} />
                      <View style={styles.calendarSectionHeadingText}>
                        <Text style={styles.calendarSectionTitle}>Calendar</Text>
                        <Text style={styles.calendarSectionSubtitle}>
                          Tap a day to block the whole day or specific hours ({scheduleTz}).
                        </Text>
                      </View>
                    </View>

                    <View style={styles.calendarSection}>
                      <View style={styles.calendarHeaderRow}>
                        <TouchableOpacity
                          onPress={() => {
                            const y = viewMonth.getFullYear();
                            const m = viewMonth.getMonth();
                            setViewMonth(new Date(y, m - 1, 1));
                          }}
                          style={styles.calendarNavBtn}
                          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                        >
                          <Ionicons name="chevron-back" size={24} color={Theme.colors.textPrimary} />
                        </TouchableOpacity>
                        <View style={styles.calendarTitleCenter}>
                          <Text style={styles.calendarTitle}>{calendarTitle}</Text>
                        </View>
                        <TouchableOpacity
                          onPress={() => {
                            const y = viewMonth.getFullYear();
                            const m = viewMonth.getMonth();
                            setViewMonth(new Date(y, m + 1, 1));
                          }}
                          style={styles.calendarNavBtn}
                          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                        >
                          <Ionicons name="chevron-forward" size={24} color={Theme.colors.textPrimary} />
                        </TouchableOpacity>
                      </View>
                      <View style={styles.weekdayRow}>
                        {WEEKDAY_LABELS.map((d) => (
                          <Text key={d} style={styles.weekdayLabel}>
                            {d}
                          </Text>
                        ))}
                      </View>
                      <View style={styles.calendarGrid}>
                        {calendarCells.map((cell) => {
                          if (!cell.dayLabel || !cell.dateStr) {
                            return <View key={cell.key} style={styles.calendarCellEmpty} />;
                          }
                          const isBlocked = blockedSet.has(cell.dateStr);
                          const hasPartial =
                            !isBlocked && (dayBlackouts[cell.dateStr]?.length ?? 0) > 0;
                          const isToday = cell.dateStr === todayStr;
                          const isPast = cell.dateStr < todayStr;
                          return (
                            <TouchableOpacity
                              key={cell.key}
                              style={[
                                styles.calendarCell,
                                isPast && styles.calendarCellMuted,
                                isBlocked && styles.calendarCellBlocked,
                                hasPartial && styles.calendarCellPartial,
                                isToday && styles.calendarCellToday,
                              ]}
                              onPress={() => openDaySheet(cell.dateStr!)}
                              disabled={isPast}
                              activeOpacity={isPast ? 1 : 0.75}
                              accessibilityState={{ disabled: isPast }}
                            >
                              <Text
                                style={[
                                  styles.calendarCellText,
                                  isPast && styles.calendarCellTextMuted,
                                  isBlocked && styles.calendarCellTextBlocked,
                                ]}
                              >
                                {cell.dayLabel}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    </View>
                  </View>

                  <View style={styles.section}>
                    <Text style={styles.label}>Default hours (most days)</Text>
                    <TouchableOpacity
                      style={styles.timePickerButton}
                      onPress={() => setShowUsualHoursModal(true)}
                      activeOpacity={0.8}
                    >
                      <Ionicons name="time-outline" size={20} color={Theme.colors.textSecondary} />
                      <Text style={styles.timePickerText}>
                        {formatTimeForDisplay(onTime)} – {formatTimeForDisplay(offTime)}
                      </Text>
                      <Ionicons name="chevron-forward" size={20} color={Theme.colors.textSecondary} />
                    </TouchableOpacity>
                  </View>
                </>
              )}
            </Animated.View>
          </ScrollView>

          {/* Save Button */}
          <View style={styles.footer}>
            <TouchableOpacity
              style={[styles.saveButton, isSaving && styles.saveButtonDisabled]}
              onPress={handleSave}
              disabled={isSaving}
              activeOpacity={0.8}
            >
              {isSaving ? (
                <AnimatedLoadingSpinner size={24} color={Theme.colors.textPrimary} />
              ) : (
                <Text style={styles.saveButtonText}>Save</Text>
              )}
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>

      {/* Default hours (global window) */}
      <Modal
        visible={showUsualHoursModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowUsualHoursModal(false)}
      >
        <TouchableOpacity
          style={styles.usualHoursOverlay}
          activeOpacity={1}
          onPress={() => setShowUsualHoursModal(false)}
        >
          <View style={styles.usualHoursCard} onStartShouldSetResponder={() => true}>
            <View style={styles.usualHoursCardHeader}>
              <Text style={styles.usualHoursCardTitle}>Default hours</Text>
              <TouchableOpacity
                onPress={() => setShowUsualHoursModal(false)}
                style={styles.usualHoursCloseHit}
                hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              >
                <Ionicons name="close" size={22} color={Theme.colors.textSecondary} />
              </TouchableOpacity>
            </View>
            <Text style={styles.usualHoursCardSubtitle}>
              Renters only see your listings for times inside this window. Calendar blackouts can only use hours in
              this range.
            </Text>
            <View style={styles.usualHoursPairWrap}>
              <TouchableOpacity
                style={styles.usualHoursRow}
                onPress={() => {
                  setShowUsualHoursModal(false);
                  setActiveTimePick({ type: 'dailyOn' });
                }}
                activeOpacity={0.75}
              >
                <Text style={styles.usualHoursRowLabel}>Starts</Text>
                <Text style={styles.usualHoursRowValue}>{formatTimeForDisplay(onTime)}</Text>
                <Ionicons name="chevron-forward" size={18} color="rgba(255,255,255,0.45)" />
              </TouchableOpacity>
              <View style={styles.usualHoursRowDivider} />
              <TouchableOpacity
                style={styles.usualHoursRow}
                onPress={() => {
                  setShowUsualHoursModal(false);
                  setActiveTimePick({ type: 'dailyOff' });
                }}
                activeOpacity={0.75}
              >
                <Text style={styles.usualHoursRowLabel}>Ends</Text>
                <Text style={styles.usualHoursRowValue}>{formatTimeForDisplay(offTime)}</Text>
                <Ionicons name="chevron-forward" size={18} color="rgba(255,255,255,0.45)" />
              </TouchableOpacity>
            </View>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* Day editor: full day + partial blackouts */}
      <Modal
        visible={!!daySheetDate}
        transparent
        animationType="none"
        presentationStyle="overFullScreen"
        statusBarTranslucent
        onRequestClose={onDayModalRequestClose}
      >
        <View style={styles.qpSheetModalContainer}>
          <Animated.View style={[styles.qpSheetDimOverlay, daySheetOverlayStyle]}>
            <TouchableOpacity
              style={StyleSheet.absoluteFillObject}
              activeOpacity={1}
              onPress={playDaySheetDismiss}
            />
          </Animated.View>
          <Animated.View
            style={[
              styles.daySheetPanelAbs,
              daySheetMotionStyle,
              { paddingBottom: Theme.spacing.lg + insets.bottom },
            ]}
            onStartShouldSetResponder={() => true}
          >
            {daySheetDate ? (
              <>
                <GestureDetector gesture={dayPanGesture}>
                  <View style={styles.sheetPanCap}>
                    <View style={styles.daySheetHandle} />
                    <View style={styles.daySheetHeader}>
                      <Text style={styles.daySheetTitle}>
                        {new Date(`${daySheetDate}T12:00:00`).toLocaleDateString('en-US', {
                          weekday: 'long',
                          month: 'long',
                          day: 'numeric',
                          year: 'numeric',
                        })}
                      </Text>
                    </View>
                  </View>
                </GestureDetector>
                <ScrollView
                  style={styles.daySheetScroll}
                  contentContainerStyle={styles.daySheetScrollContent}
                  keyboardShouldPersistTaps="handled"
                >
                  {(() => {
                    const sheetReadOnly =
                      daySheetDate < formatDateInTimeZone(new Date(), scheduleTz);
                    return (
                      <>
                        <View style={styles.daySheetSwitchRow}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.daySheetSwitchLabel}>Block entire day</Text>
                            <Text style={styles.daySheetSwitchHint}>
                              No bookings; you stay offline this day.
                            </Text>
                          </View>
                          <Switch
                            value={daySheetFullDay}
                            onValueChange={(v) => {
                              setDaySheetFullDay(v);
                              if (v) setDaySheetSegments([]);
                            }}
                            disabled={sheetReadOnly}
                            trackColor={{ false: 'rgba(255, 255, 255, 0.3)', true: '#4ADE80' }}
                            thumbColor="#FFFFFF"
                            ios_backgroundColor="rgba(255, 255, 255, 0.3)"
                          />
                        </View>

                        {!daySheetFullDay && (
                          <View style={styles.blackoutSection}>
                            <Text style={styles.blackoutSectionTitle}>Black out hours</Text>
                            <Text style={styles.blackoutSectionHint}>
                              Tap a range to edit. Blackouts must stay inside your default hours ({formatTimeForDisplay(
                                onTime
                              )}–{formatTimeForDisplay(offTime)}); those times are unavailable for bookings.
                            </Text>
                            {daySheetSegments.map((seg, idx) => (
                              <View key={`seg-${idx}`} style={styles.blackoutRow}>
                                <TouchableOpacity
                                  style={styles.blackoutTimeBtn}
                                  disabled={sheetReadOnly}
                                  onPress={() => setActiveTimePick({ type: 'segment', segIndex: idx, field: 'start' })}
                                >
                                  <Text
                                    style={[
                                      styles.blackoutTimeText,
                                      isBlackoutCellPlaceholder(seg[0]) && styles.blackoutTimeTextPlaceholder,
                                    ]}
                                  >
                                    {formatBlackoutCellDisplay(seg[0])}
                                  </Text>
                                </TouchableOpacity>
                                <Text style={styles.blackoutDash}>–</Text>
                                <TouchableOpacity
                                  style={styles.blackoutTimeBtn}
                                  disabled={sheetReadOnly}
                                  onPress={() => setActiveTimePick({ type: 'segment', segIndex: idx, field: 'end' })}
                                >
                                  <Text
                                    style={[
                                      styles.blackoutTimeText,
                                      isBlackoutCellPlaceholder(seg[1]) && styles.blackoutTimeTextPlaceholder,
                                    ]}
                                  >
                                    {formatBlackoutCellDisplay(seg[1])}
                                  </Text>
                                </TouchableOpacity>
                                {!sheetReadOnly && (
                                  <TouchableOpacity
                                    onPress={() =>
                                      setDaySheetSegments((prev) => prev.filter((_, j) => j !== idx))
                                    }
                                    style={styles.blackoutRemove}
                                  >
                                    <Ionicons name="trash-outline" size={20} color="#f87171" />
                                  </TouchableOpacity>
                                )}
                              </View>
                            ))}
                            {!sheetReadOnly && (
                              <TouchableOpacity
                                style={styles.addBlackoutBtn}
                                onPress={() =>
                                  setDaySheetSegments((prev) => [...prev, ['', ''] as [string, string]])
                                }
                              >
                                <Ionicons name="add-circle-outline" size={22} color={Theme.colors.primaryBlue} />
                                <Text style={styles.addBlackoutText}>Add hours</Text>
                              </TouchableOpacity>
                            )}
                          </View>
                        )}

                        {sheetReadOnly && (
                          <Text style={styles.daySheetReadOnly}>Past days are view-only.</Text>
                        )}
                      </>
                    );
                  })()}
                </ScrollView>
                <View style={styles.daySheetFooter}>
                  <TouchableOpacity style={styles.daySheetBtnSecondary} onPress={playDaySheetDismiss}>
                    <Text style={styles.daySheetBtnSecondaryText}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[
                      styles.daySheetBtnPrimary,
                      !daySheetFullDay &&
                        (daySheetBlackoutOverlap ||
                          daySheetBlackoutOutsideWindow ||
                          daySheetBlackoutIncomplete) &&
                        styles.daySheetBtnPrimaryDisabled,
                    ]}
                    onPress={applyDaySheet}
                    disabled={
                      !daySheetFullDay &&
                      (daySheetBlackoutOverlap ||
                        daySheetBlackoutOutsideWindow ||
                        daySheetBlackoutIncomplete)
                    }
                  >
                    <Text style={styles.daySheetBtnPrimaryText}>Done</Text>
                  </TouchableOpacity>
                </View>
              </>
            ) : null}
          </Animated.View>
          {activeTimePick ? (
            <View style={styles.scheduleTimePickerHost} pointerEvents="box-none">
              <Animated.View style={[styles.qpSheetDimOverlay, timeSheetOverlayStyle]}>
                <TouchableOpacity
                  style={StyleSheet.absoluteFillObject}
                  activeOpacity={1}
                  onPress={playTimeSheetDismiss}
                />
              </Animated.View>
              <Animated.View
                style={[
                  styles.timeSheetPanelAbs,
                  timeSheetMotionStyle,
                  { paddingBottom: Theme.spacing.md + insets.bottom },
                ]}
                onStartShouldSetResponder={() => true}
              >
                <GestureDetector gesture={timePanGesture}>
                  <View style={styles.sheetPanCap}>
                    <View style={styles.timeSheetHandle} />
                    <View style={styles.timeSheetHeader}>
                      <Text style={styles.timeSheetTitle}>
                        {!activeTimePick
                          ? ''
                          : activeTimePick.type === 'dailyOn'
                            ? 'Start time'
                            : activeTimePick.type === 'dailyOff'
                              ? 'End time'
                              : activeTimePick.type === 'segment' && activeTimePick.field === 'start'
                                ? 'Blackout start'
                                : activeTimePick.type === 'segment'
                                  ? 'Blackout end'
                                  : ''}
                      </Text>
                    </View>
                  </View>
                </GestureDetector>
                <ScrollView
                  style={styles.timeSheetScroll}
                  contentContainerStyle={styles.timeSheetScrollContent}
                  showsVerticalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                >
                  {timeSlotsForPicker.length === 0 ? (
                    <Text style={styles.timeSheetEmptyHint}>
                      {activeTimePick?.type === 'segment'
                        ? `No times in your default window (${formatTimeForDisplay(onTime)}–${formatTimeForDisplay(
                            offTime
                          )}). Use different start and end default hours if this stays empty.`
                        : 'No times available.'}
                    </Text>
                  ) : (
                    timeSlotsForPicker.map((time) => {
                      const time24 = displayAmPmToHHmm(time);
                      let selected24 = '';
                      if (activeTimePick?.type === 'dailyOn') selected24 = onTime;
                      else if (activeTimePick?.type === 'dailyOff') selected24 = offTime;
                      else if (activeTimePick?.type === 'segment') {
                        const row = daySheetSegments[activeTimePick.segIndex];
                        if (row) {
                          selected24 = activeTimePick.field === 'start' ? row[0] : row[1];
                        }
                      }
                      const isSelected = time24 === selected24;
                      return (
                        <TouchableOpacity
                          key={time}
                          style={[styles.timeSheetRow, isSelected && styles.timeSheetRowSelected]}
                          onPress={() => handleActiveTimeSelect(time)}
                          activeOpacity={0.7}
                        >
                          <Text style={[styles.timeSheetRowText, isSelected && styles.timeSheetRowTextSelected]}>
                            {time}
                          </Text>
                          {isSelected && (
                            <Ionicons name="checkmark-circle" size={22} color={Theme.colors.primaryBlue} />
                          )}
                        </TouchableOpacity>
                      );
                    })
                  )}
                </ScrollView>
              </Animated.View>
            </View>
          ) : null}
        </View>
      </Modal>

      {/* Time picker: own modal only when day sheet is closed (two RN Modals stack badly for touches). */}
      <Modal
        visible={!!activeTimePick && !daySheetDate}
        transparent
        animationType="none"
        presentationStyle="overFullScreen"
        statusBarTranslucent
        onRequestClose={playTimeSheetDismiss}
      >
        <View style={styles.qpSheetModalContainer}>
          <Animated.View style={[styles.qpSheetDimOverlay, timeSheetOverlayStyle]}>
            <TouchableOpacity
              style={StyleSheet.absoluteFillObject}
              activeOpacity={1}
              onPress={playTimeSheetDismiss}
            />
          </Animated.View>
          <Animated.View
            style={[
              styles.timeSheetPanelAbs,
              timeSheetMotionStyle,
              { paddingBottom: Theme.spacing.md + insets.bottom },
            ]}
            onStartShouldSetResponder={() => true}
          >
            <GestureDetector gesture={timePanGesture}>
              <View style={styles.sheetPanCap}>
                <View style={styles.timeSheetHandle} />
                <View style={styles.timeSheetHeader}>
                  <Text style={styles.timeSheetTitle}>
                    {!activeTimePick
                      ? ''
                      : activeTimePick.type === 'dailyOn'
                        ? 'Start time'
                        : activeTimePick.type === 'dailyOff'
                          ? 'End time'
                          : activeTimePick.type === 'segment' && activeTimePick.field === 'start'
                            ? 'Blackout start'
                            : activeTimePick.type === 'segment'
                              ? 'Blackout end'
                              : ''}
                  </Text>
                </View>
              </View>
            </GestureDetector>
            <ScrollView
              style={styles.timeSheetScroll}
              contentContainerStyle={styles.timeSheetScrollContent}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {timeSlotsForPicker.length === 0 ? (
                <Text style={styles.timeSheetEmptyHint}>
                  {activeTimePick?.type === 'segment'
                    ? `No times in your default window (${formatTimeForDisplay(onTime)}–${formatTimeForDisplay(
                        offTime
                      )}). Use different start and end default hours if this stays empty.`
                    : 'No times available.'}
                </Text>
              ) : (
                timeSlotsForPicker.map((time) => {
                  const time24 = displayAmPmToHHmm(time);
                  let selected24 = '';
                  if (activeTimePick?.type === 'dailyOn') selected24 = onTime;
                  else if (activeTimePick?.type === 'dailyOff') selected24 = offTime;
                  else if (activeTimePick?.type === 'segment') {
                    const row = daySheetSegments[activeTimePick.segIndex];
                    if (row) {
                      selected24 = activeTimePick.field === 'start' ? row[0] : row[1];
                    }
                  }
                  const isSelected = time24 === selected24;
                  return (
                    <TouchableOpacity
                      key={time}
                      style={[styles.timeSheetRow, isSelected && styles.timeSheetRowSelected]}
                      onPress={() => handleActiveTimeSelect(time)}
                      activeOpacity={0.7}
                    >
                      <Text style={[styles.timeSheetRowText, isSelected && styles.timeSheetRowTextSelected]}>
                        {time}
                      </Text>
                      {isSelected && (
                        <Ionicons name="checkmark-circle" size={22} color={Theme.colors.primaryBlue} />
                      )}
                    </TouchableOpacity>
                  );
                })
              )}
            </ScrollView>
          </Animated.View>
        </View>
      </Modal>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
  keyboardView: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
    paddingBottom: Theme.spacing.sm,
  },
  backButton: {
    alignSelf: 'flex-start',
  },
  backButtonGlass: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: 24,
    borderWidth: 1.5,
    borderColor: Theme.colors.glassBorder,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 12,
    elevation: 6,
    width: 48,
    height: 48,
  },
  backButtonInner: {
    backgroundColor: Theme.colors.glassOverlay,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    height: '100%',
  },
  title: {
    fontSize: 36,
    fontWeight: '900',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.5,
  },
  placeholder: {
    width: 48,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
    paddingBottom: 120,
  },
  section: {
    marginBottom: Theme.spacing.lg,
  },
  switchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.md + 2,
  },
  switchLabelContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Theme.spacing.sm,
  },
  switchLabel: {
    fontSize: 16,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    marginBottom: Theme.spacing.sm,
    opacity: 0.9,
  },
  timePickerButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    paddingHorizontal: Theme.spacing.md + 2,
    paddingVertical: Theme.spacing.md + 4,
    gap: Theme.spacing.sm,
  },
  timePickerText: {
    flex: 1,
    fontSize: 18,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
  },
  qpSheetModalContainer: {
    flex: 1,
    position: 'relative',
  },
  /** Renders above day sheet so time rows receive taps (avoid nested Modal). */
  scheduleTimePickerHost: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 50,
    elevation: 50,
  },
  qpSheetDimOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
  },
  timeSheetPanelAbs: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    maxHeight: '52%',
    backgroundColor: 'rgba(8, 18, 32, 0.98)',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    overflow: 'hidden',
    ...Theme.shadows.glass,
  },
  sheetPanCap: {
    paddingBottom: 2,
  },
  timeSheetHandle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.4)',
    marginTop: 8,
    marginBottom: 6,
  },
  timeSheetHeader: {
    paddingHorizontal: Theme.spacing.lg,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255, 255, 255, 0.12)',
  },
  timeSheetTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.2,
    textAlign: 'center',
  },
  timeSheetScroll: {
    flexGrow: 0,
  },
  timeSheetScrollContent: {
    paddingBottom: Theme.spacing.sm,
  },
  timeSheetEmptyHint: {
    paddingHorizontal: Theme.spacing.lg,
    paddingVertical: Theme.spacing.lg,
    fontSize: 14,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
  },
  timeSheetRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: Theme.spacing.lg,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255, 255, 255, 0.08)',
  },
  timeSheetRowSelected: {
    backgroundColor: 'rgba(0, 180, 219, 0.12)',
  },
  timeSheetRowText: {
    fontSize: 17,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
  },
  timeSheetRowTextSelected: {
    fontWeight: '800',
  },
  notesGroup: {
    gap: Theme.spacing.sm,
    marginTop: Theme.spacing.xs,
  },
  noteContainer: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Theme.spacing.sm,
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.md,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.md,
    opacity: 0.9,
  },
  noteText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    opacity: 0.8,
    lineHeight: 18,
  },
  calendarSectionWrap: {
    marginTop: Theme.spacing.xs,
  },
  calendarSectionHeading: {
    flexDirection: 'column',
    alignItems: 'center',
    gap: Theme.spacing.sm,
    marginBottom: Theme.spacing.md,
    alignSelf: 'stretch',
  },
  calendarSectionHeadingText: {
    alignItems: 'center',
    alignSelf: 'stretch',
    paddingTop: 0,
    paddingHorizontal: Theme.spacing.sm,
  },
  calendarSectionTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.3,
    textAlign: 'center',
  },
  calendarSectionSubtitle: {
    marginTop: 4,
    fontSize: 13,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    lineHeight: 18,
    opacity: 0.92,
    textAlign: 'center',
  },
  calendarSection: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.lg,
    paddingBottom: Theme.spacing.md + 4,
  },
  calendarHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: Theme.spacing.md,
  },
  calendarNavBtn: {
    padding: Theme.spacing.sm,
    minWidth: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  calendarTitleCenter: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Theme.spacing.xs,
  },
  calendarTitle: {
    fontSize: 19,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    textAlign: 'center',
  },
  weekdayRow: {
    flexDirection: 'row',
    marginBottom: Theme.spacing.sm,
    paddingHorizontal: 2,
  },
  weekdayLabel: {
    flex: 1,
    textAlign: 'center',
    fontSize: 12,
    fontWeight: '700',
    color: Theme.colors.textSecondary,
    opacity: 0.9,
  },
  calendarGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
  },
  calendarCell: {
    width: '14.28%',
    aspectRatio: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
    borderRadius: 12,
  },
  calendarCellEmpty: {
    width: '14.28%',
    aspectRatio: 1,
    marginBottom: 8,
  },
  calendarCellMuted: {
    opacity: 0.35,
  },
  calendarCellBlocked: {
    backgroundColor: 'rgba(248, 113, 113, 0.35)',
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.65)',
  },
  calendarCellPartial: {
    borderWidth: 2,
    borderColor: 'rgba(251, 191, 36, 0.95)',
    backgroundColor: 'rgba(251, 191, 36, 0.12)',
  },
  calendarCellToday: {
    borderWidth: 1.5,
    borderColor: Theme.colors.primaryBlue,
  },
  calendarCellText: {
    fontSize: 17,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    textAlign: 'center',
    width: '100%',
  },
  calendarCellTextMuted: {
    color: Theme.colors.textSecondary,
  },
  calendarCellTextBlocked: {
    fontWeight: '800',
  },
  footer: {
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
    paddingBottom: Theme.spacing.lg,
    backgroundColor: 'transparent',
  },
  saveButton: {
    backgroundColor: Theme.colors.primaryBlue,
    borderRadius: Theme.borderRadius.lg,
    paddingVertical: Theme.spacing.md + 2,
    paddingHorizontal: Theme.spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 56,
    ...Theme.shadows.button,
  },
  saveButtonDisabled: {
    opacity: 0.7,
  },
  saveButtonText: {
    fontSize: 17,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    letterSpacing: 0.3,
  },
  usualHoursOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: Theme.spacing.lg,
  },
  usualHoursCard: {
    width: '100%',
    maxWidth: 340,
    borderRadius: 20,
    backgroundColor: 'rgba(8, 18, 32, 0.97)',
    borderWidth: 1,
    borderColor: 'rgba(0, 180, 219, 0.35)',
    paddingBottom: 6,
    overflow: 'hidden',
  },
  usualHoursCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 6,
  },
  usualHoursCardTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.3,
  },
  usualHoursCloseHit: {
    padding: 4,
  },
  usualHoursCardSubtitle: {
    fontSize: 12,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    lineHeight: 16,
    paddingHorizontal: 18,
    paddingBottom: 14,
    opacity: 0.92,
  },
  usualHoursPairWrap: {
    marginHorizontal: 12,
    borderRadius: 14,
    backgroundColor: 'rgba(0, 0, 0, 0.4)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    overflow: 'hidden',
  },
  usualHoursRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 14,
    gap: 10,
  },
  usualHoursRowDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    marginLeft: 14,
  },
  usualHoursRowLabel: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    letterSpacing: 0.2,
  },
  usualHoursRowValue: {
    fontSize: 16,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    letterSpacing: 0.2,
  },
  daySheetPanelAbs: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    maxHeight: '88%',
    backgroundColor: 'rgba(8, 18, 32, 0.97)',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    overflow: 'hidden',
    ...Theme.shadows.glass,
  },
  daySheetHandle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.45)',
    marginTop: Theme.spacing.sm,
    marginBottom: Theme.spacing.sm,
  },
  daySheetHeader: {
    paddingHorizontal: Theme.spacing.lg,
    paddingBottom: Theme.spacing.sm,
  },
  daySheetTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    lineHeight: 24,
  },
  daySheetScroll: {
    maxHeight: 420,
  },
  daySheetScrollContent: {
    paddingHorizontal: Theme.spacing.lg,
    paddingBottom: Theme.spacing.md,
  },
  daySheetSwitchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Theme.spacing.md,
    marginBottom: Theme.spacing.lg,
    paddingVertical: Theme.spacing.sm,
  },
  daySheetSwitchLabel: {
    fontSize: 16,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
  },
  daySheetSwitchHint: {
    marginTop: 4,
    fontSize: 12,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    lineHeight: 16,
  },
  blackoutSection: {
    marginTop: Theme.spacing.xs,
  },
  blackoutSectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    marginBottom: 4,
  },
  blackoutSectionHint: {
    fontSize: 12,
    color: Theme.colors.textSecondary,
    marginBottom: Theme.spacing.md,
    lineHeight: 16,
  },
  blackoutRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: Theme.spacing.sm,
    gap: Theme.spacing.sm,
  },
  blackoutTimeBtn: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    borderRadius: Theme.borderRadius.md,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    paddingVertical: Theme.spacing.md,
    alignItems: 'center',
  },
  blackoutTimeText: {
    fontSize: 16,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
  },
  blackoutTimeTextPlaceholder: {
    opacity: 0.42,
    fontWeight: '800',
  },
  blackoutDash: {
    fontSize: 18,
    fontWeight: '700',
    color: Theme.colors.textSecondary,
  },
  blackoutRemove: {
    padding: Theme.spacing.sm,
  },
  addBlackoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Theme.spacing.sm,
    marginTop: Theme.spacing.sm,
    paddingVertical: Theme.spacing.sm,
  },
  addBlackoutText: {
    fontSize: 15,
    fontWeight: '700',
    color: Theme.colors.primaryBlue,
  },
  daySheetReadOnly: {
    fontSize: 13,
    color: Theme.colors.textSecondary,
    fontStyle: 'italic',
    marginTop: Theme.spacing.md,
  },
  daySheetFooter: {
    flexDirection: 'row',
    gap: Theme.spacing.md,
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.14)',
    backgroundColor: 'rgba(0, 0, 0, 0.25)',
  },
  daySheetBtnSecondary: {
    flex: 1,
    paddingVertical: Theme.spacing.md,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    alignItems: 'center',
  },
  daySheetBtnSecondaryText: {
    fontSize: 16,
    fontWeight: '700',
    color: Theme.colors.textSecondary,
  },
  daySheetBtnPrimary: {
    flex: 1,
    paddingVertical: Theme.spacing.md,
    borderRadius: Theme.borderRadius.lg,
    backgroundColor: Theme.colors.primaryBlue,
    alignItems: 'center',
    ...Theme.shadows.button,
  },
  daySheetBtnPrimaryDisabled: {
    opacity: 0.5,
  },
  daySheetBtnPrimaryText: {
    fontSize: 16,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
  },
});

