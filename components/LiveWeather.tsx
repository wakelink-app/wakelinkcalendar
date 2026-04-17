/**
 * Live weather widget - shows current conditions at user's location.
 * Tap to expand banner with next 4 hours + UV. Uses Google Weather API.
 */

import React, { useCallback, useEffect, useState, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  AppState,
  AppStateStatus,
  TextStyle,
  Platform,
} from 'react-native';
import Animated, { useSharedValue, useAnimatedStyle, withTiming, Easing } from 'react-native-reanimated';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import SunCalc from 'suncalc';
import { useFocusEffect } from 'expo-router';
import { getCachedLocation, getCurrentLocation } from '../utils/locationCache';
import { getCachedWeather, setCachedWeather, getCachedBanner, setCachedBanner, preloadBannerData } from '../utils/weatherCache';
import { getCurrentWeather, getHourlyForecast, getTodayHighLow, getPrecipitationTransition, WeatherCondition, HourlyForecast } from '../services/weatherService';
import { getSeaConditions, SeaConditions } from '../services/marineService';
import { Theme } from '../constants/Theme';
import { s, ms } from '../utils/scale';
import { triggerLightPress } from '../utils/haptics';

/** Night = between sunset and sunrise at user's location. Fallback to 7pm–6am if no coords. */
function isNightAt(lat: number, lng: number, when: Date): boolean {
  try {
    const times = SunCalc.getTimes(when, lat, lng);
    const t = when.getTime();
    return t < times.sunrise.getTime() || t > times.sunset.getTime();
  } catch {
    const hour = when.getHours();
    return hour >= 19 || hour < 6;
  }
}

function isNightTime(lat: number, lng: number): boolean {
  return isNightAt(lat, lng, new Date());
}

type WeatherIcon = { set: 'ionicons'; name: keyof typeof Ionicons.glyphMap } | { set: 'material'; name: string };

function getWeatherIcon(description: string, isNight?: boolean): WeatherIcon {
  const d = description.toLowerCase();
  const night = isNight ?? false;
  if (night) {
    if (d.includes('sunny') || d.includes('clear')) return { set: 'ionicons', name: 'moon-outline' };
    if (d.includes('cloud') && !d.includes('rain') && !d.includes('thunder')) return { set: 'ionicons', name: 'cloudy-night-outline' };
    if (d.includes('rain') || d.includes('shower')) return { set: 'material', name: 'weather-rainy' };
    if (d.includes('snow')) return { set: 'material', name: 'weather-snowy' };
    if (d.includes('thunder') || d.includes('storm')) return { set: 'material', name: 'weather-lightning-rainy' };
    if (d.includes('fog') || d.includes('mist')) return { set: 'material', name: 'weather-fog' };
    return { set: 'ionicons', name: 'cloudy-night-outline' };
  }
  if (d.includes('sunny') || d.includes('clear')) return { set: 'ionicons', name: 'sunny-outline' };
  if (d.includes('cloud') && !d.includes('rain')) return { set: 'ionicons', name: 'cloudy-outline' };
  if (d.includes('rain') || d.includes('shower')) return { set: 'ionicons', name: 'rainy-outline' };
  if (d.includes('snow')) return { set: 'material', name: 'weather-snowy' };
  if (d.includes('thunder')) return { set: 'ionicons', name: 'thunderstorm-outline' };
  if (d.includes('fog') || d.includes('mist')) return { set: 'material', name: 'weather-fog' };
  return { set: 'ionicons', name: 'partly-sunny-outline' };
}

function WeatherIconView({
  icon,
  size,
  color,
  compactGlow,
}: {
  icon: WeatherIcon;
  size: number;
  color: string;
  /** Smaller banner hourly row: tighter, subtler sun/moon halo */
  compactGlow?: boolean;
}) {
  if (icon.set === 'ionicons') {
    const isMoon = icon.name === 'moon-outline';
    const isSun = icon.name === 'sunny-outline';
    let glowStyle: TextStyle | undefined;
    if (isMoon) glowStyle = compactGlow ? MOON_HOURLY_ICON_GLOW_STYLE : MOON_ICON_GLOW_STYLE;
    else if (isSun) glowStyle = compactGlow ? SUN_HOURLY_ICON_GLOW_STYLE : SUN_ICON_GLOW_STYLE;
    const opticalNudge =
      compactGlow && (isSun || isMoon) ? HOURLY_SUN_MOON_OPTICAL_NUDGE : undefined;
    return (
      <Ionicons
        name={icon.name}
        size={size}
        color={glowStyle ? undefined : color}
        style={[glowStyle, opticalNudge]}
      />
    );
  }
  return <MaterialCommunityIcons name={icon.name as any} size={size} color={color} />;
}

/** Format Date as "6:35 AM" */
function formatSunTime(d: Date): string {
  const h = d.getHours();
  const m = d.getMinutes();
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  return m > 0 ? `${h12}:${String(m).padStart(2, '0')} ${ampm}` : `${h12} ${ampm}`;
}

// Wind direction: degrees to cardinal (N, S, E, W, NE, NW, SE, SW)
function getWindCardinal(degrees: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const i = Math.round(((degrees % 360) + 360) % 360 / 45) % 8;
  return dirs[i];
}

/** Clear night: neon cool grey + glow on glyph (see MOON_ICON_GLOW_STYLE) */
const WEATHER_MOON_NEON = '#D0D8E2';

const MOON_ICON_GLOW_STYLE: TextStyle = {
  color: WEATHER_MOON_NEON,
  textShadowColor: 'rgba(188, 204, 222, 0.42)',
  textShadowOffset: { width: 0, height: 0 },
  textShadowRadius: 9,
};

const SUN_ICON_GLOW_STYLE: TextStyle = {
  color: Theme.colors.lightGold,
  textShadowColor: 'rgba(255, 214, 120, 0.45)',
  textShadowOffset: { width: 0, height: 0 },
  textShadowRadius: 9,
};

const MOON_HOURLY_ICON_GLOW_STYLE: TextStyle = {
  color: WEATHER_MOON_NEON,
  textShadowColor: 'rgba(188, 204, 222, 0.28)',
  textShadowOffset: { width: 0, height: 0 },
  textShadowRadius: 7,
};

const SUN_HOURLY_ICON_GLOW_STYLE: TextStyle = {
  color: Theme.colors.lightGold,
  textShadowColor: 'rgba(255, 214, 120, 0.3)',
  textShadowOffset: { width: 0, height: 0 },
  textShadowRadius: 7,
};

/** Ionicons sun/moon sit slightly right & low in the font box vs centered digits */
const HOURLY_SUN_MOON_OPTICAL_NUDGE: TextStyle = {
  transform: [{ translateX: -s(3) }, { translateY: -s(2) }],
};

const MOON_NUMBER_GLOW_STYLE: TextStyle = {
  color: WEATHER_MOON_NEON,
  textShadowColor: 'rgba(188, 204, 222, 0.22)',
  textShadowOffset: { width: 0, height: 0 },
  textShadowRadius: 6,
};

const SUN_NUMBER_GLOW_STYLE: TextStyle = {
  color: Theme.colors.lightGold,
  textShadowColor: 'rgba(255, 214, 120, 0.24)',
  textShadowOffset: { width: 0, height: 0 },
  textShadowRadius: 6,
};

// Colors from Theme - cohesive with Miami ocean palette
function getWeatherColor(description: string, isNight?: boolean): string {
  const d = description.toLowerCase();
  if (d.includes('sunny') || d.includes('clear')) return isNight ? WEATHER_MOON_NEON : Theme.colors.lightGold;
  if (d.includes('cloud') && !d.includes('rain')) return Theme.colors.neonBlue; // cloudy
  if (d.includes('rain') || d.includes('shower')) return Theme.colors.neonBlue; // rain
  if (d.includes('thunder') || d.includes('storm')) return Theme.colors.lightBlue; // storm
  if (d.includes('snow')) return Theme.colors.white;
  if (d.includes('fog') || d.includes('mist')) return Theme.colors.textSecondary;
  return Theme.colors.textPrimary;
}

function isClearNightDescription(description: string, isNight: boolean): boolean {
  if (!isNight) return false;
  const d = description.toLowerCase();
  return d.includes('sunny') || d.includes('clear');
}

function isClearDayDescription(description: string, isNight: boolean): boolean {
  if (isNight) return false;
  const d = description.toLowerCase();
  return d.includes('sunny') || d.includes('clear');
}

export function LiveWeather() {
  const [weather, setWeather] = useState<WeatherCondition | null>(null);
  const [hourly, setHourly] = useState<HourlyForecast[] | null>(null);
  const [todayHighLow, setTodayHighLow] = useState<{ maxTemp?: number; minTemp?: number } | null>(null);
  const [seaConditions, setSeaConditions] = useState<SeaConditions | null>(null);
  const [loading, setLoading] = useState(true);
  const [bannerVisible, setBannerVisible] = useState(false);
  const [bannerLoading, setBannerLoading] = useState(false);
  const [location, setLocation] = useState<{ latitude: number; longitude: number } | null>(null);
  const fadeOpacity = useSharedValue(1);
  const prevWeatherKey = useRef<string>('');

  const fadeStyle = useAnimatedStyle(() => ({ opacity: fadeOpacity.value }));

  // Fade-in when weather changes (temp or conditions)
  const weatherKey = weather ? `${weather.temp}-${weather.description}` : '';
  useEffect(() => {
    if (!weather) return;
    const key = `${weather.temp}-${weather.description}`;
    if (prevWeatherKey.current && prevWeatherKey.current !== key) {
      fadeOpacity.value = 0.6;
      fadeOpacity.value = withTiming(1, { duration: 400, easing: Easing.out(Easing.cubic) });
    }
    prevWeatherKey.current = key;
  }, [weatherKey]);

  // Show cached weather instantly, then refresh. Hourly used only for "… stopping in…" when current text says it's raining.
  useEffect(() => {
    let mounted = true;
    const cached = getCachedWeather();
    const cachedBanner = getCachedBanner();
    const coords = getCachedLocation();
    setLocation(coords);
    if (cached) {
      setWeather(cached);
      setLoading(false);
    }
    if (cachedBanner?.hourly) {
      setHourly(cachedBanner.hourly);
    }
    const loadWeather = async (lat: number, lng: number) => {
      const data = await getCurrentWeather(lat, lng);
      if (mounted) {
        setWeather(data ?? null);
        if (data) setCachedWeather(data);
      }
    };
    const loadHourly = async (lat: number, lng: number) => {
      const data = await getHourlyForecast(lat, lng, 12);
      if (mounted && data) setHourly(data);
    };
    loadWeather(coords.latitude, coords.longitude).finally(() => {
      if (mounted) setLoading(false);
    });
    loadHourly(coords.latitude, coords.longitude);
    // Background: get real GPS, refetch if location changed (ensures accuracy after travel)
    getCurrentLocation().then((real) => {
      if (!mounted) return;
      const moved = Math.abs(real.latitude - coords.latitude) > 0.01 || Math.abs(real.longitude - coords.longitude) > 0.01;
      if (moved) {
        setLocation(real);
        loadWeather(real.latitude, real.longitude);
        loadHourly(real.latitude, real.longitude);
      }
    });
    return () => { mounted = false; };
  }, []);

  // Refresh when app comes to foreground (real-time accuracy when reopening)
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState === 'active') {
        const c = getCachedLocation();
        Promise.all([
          getCurrentWeather(c.latitude, c.longitude),
          getHourlyForecast(c.latitude, c.longitude, 12),
        ]).then(([w, h]) => {
          if (w) { setWeather(w); setCachedWeather(w); }
          if (h) setHourly(h);
        });
      }
    });
    return () => sub.remove();
  }, []);

  const refreshBannerData = useCallback(() => {
    const coords = location ?? getCachedLocation();
    Promise.all([
      getCurrentWeather(coords.latitude, coords.longitude),
      getHourlyForecast(coords.latitude, coords.longitude, 12),
      getTodayHighLow(coords.latitude, coords.longitude),
      getSeaConditions(coords.latitude, coords.longitude),
    ]).then(([w, h, hl, s]) => {
      if (w) { setWeather(w); setCachedWeather(w); }
      if (h) { setHourly(h); setTodayHighLow(hl ?? null); setSeaConditions(s ?? null); setCachedBanner(h, hl ?? null, s ?? null); }
    });
  }, [location?.latitude, location?.longitude]);

  // When banner is open, poll every 30s so weather switches update in real time
  useEffect(() => {
    if (!bannerVisible) return;
    const interval = setInterval(refreshBannerData, 30 * 1000);
    return () => clearInterval(interval);
  }, [bannerVisible, refreshBannerData]);

  // Refresh when home tab focused. Poll every 60s so temp/conditions and transition stay accurate.
  useFocusEffect(
    useCallback(() => {
      const coords = location ?? getCachedLocation();
      const refresh = () => {
        const c = getCachedLocation();
        Promise.all([
          getCurrentWeather(c.latitude, c.longitude),
          getHourlyForecast(c.latitude, c.longitude, 12),
        ]).then(([weatherData, hourlyData]) => {
          if (weatherData) {
            setWeather(weatherData);
            setCachedWeather(weatherData);
          }
          if (hourlyData) setHourly(hourlyData);
        });
      };
      refresh();
      preloadBannerData();
      const interval = setInterval(refresh, 60 * 1000);
      getCurrentLocation().then((real) => {
        const moved = Math.abs(real.latitude - coords.latitude) > 0.01 || Math.abs(real.longitude - coords.longitude) > 0.01;
        if (moved) {
          setLocation(real);
          getCurrentWeather(real.latitude, real.longitude).then((d) => {
            if (d) { setWeather(d); setCachedWeather(d); }
          });
          preloadBannerData();
        }
      });
      return () => clearInterval(interval);
    }, [location?.latitude, location?.longitude])
  );

  const handlePress = async () => {
    triggerLightPress();
    if (!weather) return;

    if (bannerVisible) {
      setBannerVisible(false);
      refreshBannerData();
      return;
    }
    setBannerVisible(true);

    // Use cached location immediately — never block on GPS
    const coords = location ?? getCachedLocation();
    if (coords) setLocation(coords);

    // Show cached banner instantly if available
    const cachedBanner = getCachedBanner();
    if (cachedBanner) {
      setHourly(cachedBanner.hourly);
      setTodayHighLow(cachedBanner.highLow);
      setSeaConditions(cachedBanner.sea);
      setBannerLoading(false);
    } else {
      setBannerLoading(true);
    }

    // Fetch fresh data (updates UI when ready). Also refresh with real GPS if user moved.
    const [freshWeather, hourlyData, highLow, sea] = await Promise.all([
      getCurrentWeather(coords.latitude, coords.longitude),
      getHourlyForecast(coords.latitude, coords.longitude, 12),
      getTodayHighLow(coords.latitude, coords.longitude),
      getSeaConditions(coords.latitude, coords.longitude),
    ]);

    if (freshWeather) {
      setWeather(freshWeather);
      setCachedWeather(freshWeather);
    }
    setHourly(hourlyData ?? null);
    setTodayHighLow(highLow ?? null);
    setSeaConditions(sea ?? null);
    if (hourlyData) setCachedBanner(hourlyData, highLow ?? null, sea ?? null);
    setBannerLoading(false);

    getCurrentLocation().then((real) => {
      const moved = Math.abs(real.latitude - coords.latitude) > 0.01 || Math.abs(real.longitude - coords.longitude) > 0.01;
      if (moved) {
        setLocation(real);
        Promise.all([
          getCurrentWeather(real.latitude, real.longitude),
          getHourlyForecast(real.latitude, real.longitude, 12),
          getTodayHighLow(real.latitude, real.longitude),
          getSeaConditions(real.latitude, real.longitude),
        ]).then(([w, h, hl, s]) => {
          if (w) { setWeather(w); setCachedWeather(w); }
          if (h) { setHourly(h); setTodayHighLow(hl); setSeaConditions(s); setCachedBanner(h, hl, s); }
        });
      }
    });
  };

  const coords = location ?? getCachedLocation();
  const night = isNightTime(coords.latitude, coords.longitude);

  if (loading) {
    const loadIcon = night ? 'moon-outline' : 'sunny-outline';
    const loadIconGlow = loadIcon === 'moon-outline' ? MOON_ICON_GLOW_STYLE : SUN_ICON_GLOW_STYLE;
    const loadNumberGlow = loadIcon === 'moon-outline' ? MOON_NUMBER_GLOW_STYLE : SUN_NUMBER_GLOW_STYLE;
    return (
      <View style={styles.container}>
        <Ionicons name={loadIcon} size={s(28)} color={undefined} style={loadIconGlow} />
        <Text style={[styles.temp, loadNumberGlow]}>—</Text>
      </View>
    );
  }

  if (!weather) return null;

  const icon = getWeatherIcon(weather.description, night);
  const color = getWeatherColor(weather.description, night);
  const clearNightMain = isClearNightDescription(weather.description, night);
  const clearDayMain = isClearDayDescription(weather.description, night);
  const unit = weather.unit === 'FAHRENHEIT' ? '°' : '°';
  const transition = getPrecipitationTransition(hourly, weather.description);
  const conditions = weather.description && weather.description !== '—' ? weather.description : null;

  return (
    <View>
      <TouchableOpacity style={styles.container} onPress={handlePress} activeOpacity={0.7}>
        <Animated.View style={[styles.weatherContent, fadeStyle]}>
          <WeatherIconView icon={icon} size={s(28)} color={color} />
          <View style={styles.tempRow}>
            <Text
              style={[
                styles.temp,
                clearNightMain ? MOON_NUMBER_GLOW_STYLE : clearDayMain ? SUN_NUMBER_GLOW_STYLE : { color },
              ]}
              numberOfLines={1}
            >
              {weather.temp}{unit}
            </Text>
          </View>
        </Animated.View>
      </TouchableOpacity>

      {bannerVisible && (
        <View style={styles.banner}>
          {bannerLoading ? (
            <Text style={styles.bannerLoadingText}>Loading weather</Text>
          ) : (
            <ScrollView
              style={styles.bannerScroll}
              contentContainerStyle={styles.bannerScrollContent}
              showsVerticalScrollIndicator={true}
              bounces={false}
            >
              <View style={styles.bannerHeader}>
                <Text style={styles.sectionLabel}>Next 6 hrs</Text>
                <View style={styles.bannerHeaderRight}>
                  {((todayHighLow?.maxTemp != null || todayHighLow?.minTemp != null) || (weather.maxTemp != null || weather.minTemp != null)) && (
                    <Text style={styles.highLowText}>
                      H: {todayHighLow?.maxTemp ?? weather.maxTemp ?? '—'}° L: {todayHighLow?.minTemp ?? weather.minTemp ?? '—'}°
                    </Text>
                  )}
                  {(transition ?? conditions) && (
                    <Text style={styles.bannerTransitionText} numberOfLines={1}>
                      {transition ?? conditions}
                    </Text>
                  )}
                </View>
              </View>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.hourlyScroll}
                contentContainerStyle={styles.hourlyScrollContent}
              >
                {(() => {
                  const hours = (hourly ?? []).slice(0, 6);
                  const items: { type: 'hour' | 'sunrise' | 'sunset'; sortKey: number; hour?: HourlyForecast; time?: Date }[] = [];
                  hours.forEach((h, i) => {
                    let t = h.dateTime?.getTime();
                    if (t == null) {
                      const fallback = new Date();
                      fallback.setHours(fallback.getHours() + i, 0, 0, 0);
                      t = fallback.getTime();
                    }
                    items.push({ type: 'hour', sortKey: t, hour: h });
                  });
                  try {
                    const now = new Date();
                    const times = SunCalc.getTimes(now, coords.latitude, coords.longitude);
                    const sunrise = times.sunrise.getTime();
                    const sunset = times.sunset.getTime();
                    const first = items.length > 0 ? Math.min(...items.map((x) => x.sortKey)) : now.getTime();
                    const endWindow = items.length > 0 ? Math.max(...items.map((x) => x.sortKey)) + 60 * 60 * 1000 : now.getTime() + 6 * 60 * 60 * 1000;
                    if (first != null && sunrise >= first && sunrise <= endWindow) {
                      items.push({ type: 'sunrise', sortKey: sunrise, time: times.sunrise });
                    }
                    if (first != null && sunset >= first && sunset <= endWindow) {
                      items.push({ type: 'sunset', sortKey: sunset, time: times.sunset });
                    }
                  } catch (_) {}
                  items.sort((a, b) => a.sortKey - b.sortKey);
                  return items.map((item, i) => {
                    if (item.type === 'hour' && item.hour) {
                      const slotNight = item.hour.dateTime
                        ? isNightAt(coords.latitude, coords.longitude, item.hour.dateTime)
                        : night;
                      const slotClearNight = isClearNightDescription(item.hour.description, slotNight);
                      const slotClearDay = isClearDayDescription(item.hour.description, slotNight);
                      const slotNumberGlow =
                        slotClearNight ? MOON_NUMBER_GLOW_STYLE : slotClearDay ? SUN_NUMBER_GLOW_STYLE : null;
                      return (
                        <View key={`h-${i}`} style={styles.hourCard}>
                          <Text style={styles.hourTime} numberOfLines={1}>
                            {item.hour.time}
                          </Text>
                          <View style={styles.hourIconSlot}>
                            <WeatherIconView
                              icon={getWeatherIcon(item.hour.description, slotNight)}
                              size={s(22)}
                              color={getWeatherColor(item.hour.description, slotNight)}
                              compactGlow
                            />
                          </View>
                          <Text
                            style={[
                              styles.hourTemp,
                              slotNumberGlow,
                              Platform.OS === 'android' ? styles.hourTempAndroid : null,
                            ]}
                            numberOfLines={1}
                          >
                            {item.hour.temp}°
                          </Text>
                        </View>
                      );
                    }
                    if (item.type === 'sunrise' && item.time) {
                      return (
                        <View key={`sr-${i}`} style={styles.sunCard}>
                          <View style={styles.sunCardTimeSpacer} />
                          <View style={styles.hourIconSlot}>
                            <MaterialCommunityIcons name="weather-sunset-up" size={s(22)} color={Theme.colors.lightGold} />
                          </View>
                          <Text style={styles.sunTime}>{formatSunTime(item.time)}</Text>
                          <Text style={styles.sunLabel}>Sunrise</Text>
                        </View>
                      );
                    }
                    if (item.type === 'sunset' && item.time) {
                      return (
                        <View key={`ss-${i}`} style={styles.sunCard}>
                          <View style={styles.sunCardTimeSpacer} />
                          <View style={styles.hourIconSlot}>
                            <MaterialCommunityIcons name="weather-sunset-down" size={s(22)} color={Theme.colors.lightGold} />
                          </View>
                          <Text style={styles.sunTime}>{formatSunTime(item.time)}</Text>
                          <Text style={styles.sunLabel}>Sunset</Text>
                        </View>
                      );
                    }
                    return null;
                  });
                })()}
              </ScrollView>
              <View style={styles.divider} />
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.statsScroll}>
                <View style={styles.statsGrid}>
                {seaConditions && (
                  <View style={styles.statItem}>
                    <Text style={styles.statLabel}>Seas</Text>
                    <Text style={[
                      styles.statValue,
                      { color: seaConditions.level === 'dangerous' ? '#FF3B30' : seaConditions.level === 'moderate' ? '#FF9500' : Theme.colors.textPrimary },
                    ]}>
                      {seaConditions.waveHeightFt} ft
                    </Text>
                  </View>
                )}
                <View style={styles.statItem}>
                  <Text style={styles.statLabel}>UV</Text>
                  <Text style={styles.statValue}>{weather.uvIndex ?? '—'}</Text>
                </View>
                <View style={styles.statItem}>
                  <Text style={styles.statLabel}>Feels</Text>
                  <Text style={styles.statValue}>{weather.feelsLike}°</Text>
                </View>
                <View style={styles.statItem}>
                  <Text style={styles.statLabel}>Humidity</Text>
                  <Text style={styles.statValue}>{weather.humidity != null ? `${weather.humidity}%` : '—'}</Text>
                </View>
                <View style={styles.statItem}>
                  <Text style={styles.statLabel}>Wind</Text>
                  <View style={styles.windValue}>
                    {weather.windDirectionDegrees != null && (
                      <View style={[styles.windArrow, { transform: [{ rotate: `${weather.windDirectionDegrees}deg` }] }]}>
                        <Ionicons name="arrow-up" size={s(12)} color={Theme.colors.textPrimary} />
                      </View>
                    )}
                    <Text style={styles.statValue} numberOfLines={1}>
                      {weather.windSpeed != null
                        ? `${weather.windSpeed} mph${weather.windDirectionDegrees != null ? ` ${getWindCardinal(weather.windDirectionDegrees)}` : ''}`
                        : '—'}
                    </Text>
                  </View>
                </View>
              </View>
              </ScrollView>
            </ScrollView>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(6),
  },
  weatherContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(6),
  },
  tempRow: {
    flexDirection: 'column',
    alignItems: 'flex-end',
  },
  temp: {
    fontSize: ms(22),
    fontWeight: '700',
  },
  banner: {
    position: 'absolute',
    top: s(44),
    right: 0,
    zIndex: 1000,
    minWidth: s(300),
    width: s(320),
    maxHeight: s(400),
    backgroundColor: 'rgba(0, 50, 70, 0.82)',
    borderRadius: Theme.borderRadius.md,
    padding: s(16),
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
  },
  bannerScroll: {
    maxHeight: s(368),
  },
  bannerScrollContent: {
    paddingBottom: s(8),
  },
  bannerHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: s(8),
  },
  bannerHeaderRight: {
    alignItems: 'flex-end',
    flexShrink: 1,
  },
  bannerTransitionText: {
    fontSize: ms(11),
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    marginTop: s(2),
  },
  sectionLabel: {
    fontSize: ms(11),
    fontWeight: '600',
    color: Theme.colors.textTertiary,
    letterSpacing: 0.5,
  },
  highLowText: {
    fontSize: ms(12),
    fontWeight: '600',
    color: Theme.colors.textSecondary,
  },
  divider: {
    height: 1,
    backgroundColor: Theme.colors.glassBorder,
    marginVertical: s(12),
  },
  statsScroll: {
    marginHorizontal: -s(4),
  },
  statsGrid: {
    flexDirection: 'row',
    justifyContent: 'flex-start',
    gap: s(16),
    paddingHorizontal: s(4),
  },
  statItem: {
    minWidth: s(64),
    alignItems: 'center',
  },
  statLabel: {
    fontSize: ms(11),
    color: Theme.colors.textTertiary,
    marginBottom: s(4),
  },
  statValue: {
    fontSize: ms(15),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
  },
  windValue: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: s(4),
    flexWrap: 'nowrap',
    flexShrink: 0,
  },
  windArrow: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  bannerText: {
    fontSize: ms(14),
    color: Theme.colors.textSecondary,
  },
  bannerLoadingText: {
    fontSize: ms(14),
    fontWeight: '600',
    color: Theme.colors.textTertiary,
  },
  hourlyScroll: {
    marginHorizontal: -s(4),
  },
  hourlyScrollContent: {
    paddingVertical: s(4),
    paddingHorizontal: s(6),
    alignItems: 'flex-start',
  },
  hourCard: {
    width: s(76),
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingVertical: s(6),
    paddingHorizontal: s(4),
  },
  hourIconSlot: {
    width: s(44),
    height: s(30),
    marginTop: s(2),
    marginBottom: s(8),
    alignItems: 'center',
    justifyContent: 'center',
  },
  sunCard: {
    alignItems: 'center',
    justifyContent: 'flex-start',
    width: s(76),
    paddingHorizontal: s(4),
    paddingVertical: s(6),
  },
  sunCardTimeSpacer: {
    height: s(22),
    width: '100%',
  },
  sunTime: {
    fontSize: ms(12),
    fontWeight: '700',
    color: Theme.colors.lightGold,
    textAlign: 'center',
    width: '100%',
    marginBottom: s(2),
  },
  sunLabel: {
    fontSize: ms(10),
    fontWeight: '600',
    color: Theme.colors.textTertiary,
    textAlign: 'center',
    width: '100%',
  },
  hourTime: {
    fontSize: ms(12),
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    textAlign: 'center',
    width: '100%',
    marginBottom: s(4),
  },
  hourTemp: {
    fontSize: ms(17),
    fontWeight: '700',
    lineHeight: ms(22),
    textAlign: 'center',
    width: '100%',
    color: Theme.colors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  hourTempAndroid: {
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
});
