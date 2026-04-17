import React, { useEffect, useState, useCallback, useRef } from 'react';
import { View, Text, StyleSheet, AppState, AppStateStatus } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { AnimatedLoadingSpinner } from './AnimatedLoadingSpinner';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withRepeat,
  withTiming,
  Easing,
} from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { getDrivingTimeFromCurrentLocation, getCachedDriveTimeForDestination } from '../services/drivingTimeService';
import { getCachedLocationAsLatLng, getCurrentLocation, updateCachedLocation } from '../utils/locationCache';
import { Theme } from '../constants/Theme';
import { s, ms } from '../utils/scale';
import { formatDriveTimeDuration } from '../utils/dateTime';

const LOCATION_DEBOUNCE_MS = 25000;

interface DrivingTimeBoxProps {
  destination: { lat: number; lng: number };
  userLocation?: { lat: number; lng: number } | null;
  style?: object;
  /** When true, show labelWhenAtCurrentLocation immediately (no API call). Use when user hasn't selected a point yet. */
  isAtCurrentLocation?: boolean;
  /** When at current location, show this instead of "0 min drive" */
  labelWhenAtCurrentLocation?: string;
  /** Optional faint subtitle when at current location (e.g. "Tap drop pin to calculate") */
  subtitleWhenAtCurrentLocation?: string;
  /** When true, only fetch drive time once per destination (no periodic refresh). */
  fetchOnce?: boolean;
  /** When true, refetch fresh drive time every time screen gains focus. Use for view pickup location. */
  refetchOnFocus?: boolean;
}

export function DrivingTimeBox({ destination, userLocation: userLocProp, style, isAtCurrentLocation, labelWhenAtCurrentLocation, subtitleWhenAtCurrentLocation, fetchOnce, refetchOnFocus }: DrivingTimeBoxProps) {
  const [userLoc, setUserLoc] = useState<{ lat: number; lng: number }>(() => getCachedLocationAsLatLng());
  const [result, setResult] = useState<{ durationMinutes: number; distanceMiles: number } | null | 'loading'>('loading');
  const [, setTick] = useState(0);
  const fetchIdRef = useRef(0);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shimmerOpacity = useSharedValue(0.85);

  const userLocation = userLocProp ?? userLoc;

  useEffect(() => {
    shimmerOpacity.value = withRepeat(
      withTiming(1, { duration: 1500, easing: Easing.inOut(Easing.ease) }),
      -1,
      true
    );
  }, [shimmerOpacity]);

  const fetchTime = useCallback(() => {
    if (isAtCurrentLocation && labelWhenAtCurrentLocation) {
      setResult({ durationMinutes: 0, distanceMiles: 0 });
      return;
    }
    const id = ++fetchIdRef.current;
    // Show cached result instantly if available (sub-2s load)
    const cached = getCachedDriveTimeForDestination(destination);
    if (cached) setResult(cached);
    else setResult('loading');
    getDrivingTimeFromCurrentLocation(destination)
      .then((r) => {
        if (id === fetchIdRef.current) setResult(r ?? null);
      })
      .catch(() => {
        if (id === fetchIdRef.current) setResult(null);
      });
  }, [destination.lat, destination.lng, isAtCurrentLocation, labelWhenAtCurrentLocation]);

  useEffect(() => {
    if (!userLocProp) {
      let sub: Location.LocationSubscription | null = null;
      let mounted = true;
      const refreshLocation = () => {
        getCurrentLocation().then(({ latitude, longitude }) => {
          if (mounted) {
            setUserLoc({ lat: latitude, lng: longitude });
            updateCachedLocation(latitude, longitude);
          }
        });
      };
      refreshLocation();
      const appStateSub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
        if (nextState === 'active' && mounted) refreshLocation();
      });
      Location.requestForegroundPermissionsAsync().then(({ status }) => {
        if (status === 'granted') {
          Location.watchPositionAsync(
            { accuracy: Location.Accuracy.Balanced, distanceInterval: 50 },
            (loc) => {
              const lat = loc.coords.latitude;
              const lng = loc.coords.longitude;
              if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
              debounceTimerRef.current = setTimeout(() => {
                debounceTimerRef.current = null;
                if (mounted) {
                  setUserLoc({ lat, lng });
                  updateCachedLocation(lat, lng);
                }
              }, LOCATION_DEBOUNCE_MS);
            }
          ).then((s) => { sub = s; });
        }
      });
      return () => {
        mounted = false;
        appStateSub?.remove();
        if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
        sub?.remove();
      };
    }
    return undefined;
  }, [!!userLocProp]);

  // Fetch drive time: once per destination when fetchOnce, else every clock minute
  const hasFetchedOnceRef = useRef(false);
  const lastFetchedDestRef = useRef<string | null>(null);

  // Refetch when screen gains focus (e.g. view pickup location – always get most accurate time on open)
  useFocusEffect(
    useCallback(() => {
      if (refetchOnFocus && !isAtCurrentLocation && destination?.lat != null && destination?.lng != null) {
        hasFetchedOnceRef.current = false;
        fetchTime();
      }
      return () => {};
    }, [refetchOnFocus, isAtCurrentLocation, destination?.lat, destination?.lng, fetchTime])
  );
  useEffect(() => {
    if (refetchOnFocus) return; // useFocusEffect handles fetch when refetchOnFocus
    const destKey = `${destination.lat},${destination.lng}`;
    const destChanged = lastFetchedDestRef.current !== destKey;
    if (destChanged) hasFetchedOnceRef.current = false;
    if (fetchOnce && hasFetchedOnceRef.current && !destChanged) return;
    lastFetchedDestRef.current = destKey;
    fetchTime();
    if (fetchOnce) {
      hasFetchedOnceRef.current = true;
      return;
    }
    hasFetchedOnceRef.current = false;
    let intervalId: ReturnType<typeof setInterval> | null = null;
    const msUntilNextMinute = 60000 - (Date.now() % 60000);
    const timeoutId = setTimeout(() => {
      fetchTime();
      intervalId = setInterval(fetchTime, 60000);
    }, msUntilNextMinute);
    return () => {
      clearTimeout(timeoutId);
      if (intervalId) clearInterval(intervalId);
    };
  }, [fetchTime, fetchOnce, refetchOnFocus]);

  // Re-render "Arrive by" every clock minute (skip if fetchOnce - no refresh)
  useEffect(() => {
    if (fetchOnce || result === null || result === 'loading') return;
    let intervalId: ReturnType<typeof setInterval> | null = null;
    const msUntilNextMinute = 60000 - (Date.now() % 60000);
    const timeoutId = setTimeout(() => {
      setTick((x) => x + 1);
      intervalId = setInterval(() => setTick((x) => x + 1), 60000);
    }, msUntilNextMinute);
    return () => {
      clearTimeout(timeoutId);
      if (intervalId) clearInterval(intervalId);
    };
  }, [result, fetchOnce]);

  const shimmerStyle = useAnimatedStyle(() => ({
    opacity: shimmerOpacity.value,
  }));

  if (isAtCurrentLocation && labelWhenAtCurrentLocation) {
    return (
      <View style={[styles.box, style]}>
        <Ionicons name="car-outline" size={s(18)} color={Theme.colors.neonBlue} style={styles.icon} />
        <View style={styles.labelContainer}>
          <Animated.Text style={[styles.text, styles.neonText, shimmerStyle]}>
            {labelWhenAtCurrentLocation}
          </Animated.Text>
          {subtitleWhenAtCurrentLocation ? (
            <Text style={styles.subtitleText}>{subtitleWhenAtCurrentLocation}</Text>
          ) : null}
        </View>
      </View>
    );
  }

  if (result === 'loading') {
    return (
      <View style={[styles.box, style]}>
        {fetchOnce ? (
          <AnimatedLoadingSpinner size={s(20)} color={Theme.colors.neonBlue} />
        ) : (
          <>
            <Ionicons name="car-outline" size={s(18)} color={Theme.colors.neonBlue} style={styles.icon} />
            <View style={styles.textBlock}>
              <Animated.Text style={[styles.text, styles.neonText, shimmerStyle]} numberOfLines={2}>
                Drive time loading
              </Animated.Text>
            </View>
          </>
        )}
      </View>
    );
  }
  if (result === null) return null;

  const isSameLocationFromResult = result.durationMinutes === 0 && result.distanceMiles < 0.1;
  if ((isAtCurrentLocation || isSameLocationFromResult) && labelWhenAtCurrentLocation) {
    return (
      <View style={[styles.box, style]}>
        <Ionicons name="car-outline" size={s(18)} color={Theme.colors.neonBlue} style={styles.icon} />
        <View style={styles.labelContainer}>
          <Animated.Text style={[styles.text, styles.neonText, shimmerStyle]}>
            {labelWhenAtCurrentLocation}
          </Animated.Text>
          {subtitleWhenAtCurrentLocation ? (
            <Text style={styles.subtitleText}>{subtitleWhenAtCurrentLocation}</Text>
          ) : null}
        </View>
      </View>
    );
  }

  const arriveStr = new Date(Date.now() + result.durationMinutes * 60 * 1000).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  const distanceStr = result.distanceMiles.toFixed(1);

  const driveLine = `${formatDriveTimeDuration(result.durationMinutes)} drive • ${distanceStr} miles • Arrive by ${arriveStr}`;

  return (
    <View style={[styles.box, style]}>
      <Ionicons name="car-outline" size={s(18)} color={Theme.colors.neonBlue} style={styles.icon} />
      <View style={styles.textBlock}>
        <Animated.Text style={[styles.text, styles.neonText, shimmerStyle]} numberOfLines={3}>
          {driveLine}
        </Animated.Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: s(8),
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: s(12),
    paddingVertical: s(12),
    paddingHorizontal: s(16),
    marginTop: s(12),
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.15)',
    minHeight: s(64),
  },
  icon: {
    flexShrink: 0,
    marginTop: s(2),
  },
  /** Lets long drive + miles + arrive text wrap inside the row instead of overflowing the box. */
  textBlock: {
    flex: 1,
    minWidth: 0,
  },
  labelContainer: {
    flex: 1,
    minWidth: 0,
  },
  text: {
    fontSize: ms(16),
    fontWeight: '700',
  },
  neonText: {
    color: Theme.colors.neonBlue,
  },
  subtitleText: {
    fontSize: ms(13),
    fontWeight: '500',
    color: 'rgba(255, 255, 255, 0.5)',
    marginTop: s(4),
  },
});
