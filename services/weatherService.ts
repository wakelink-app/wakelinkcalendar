/**
 * Google Weather API service - fetches current conditions for a location.
 * Uses Google Maps Platform Weather API (same API key as Maps).
 * Enable "Weather API" in Google Cloud Console for this key.
 */

const GOOGLE_API_KEY =
  typeof process !== 'undefined' && process.env?.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY?.trim?.() || '';

export interface WeatherCondition {
  temp: number;
  feelsLike: number;
  description: string;
  iconUri: string;
  humidity?: number;
  windSpeed?: number;
  windDirectionDegrees?: number; // 0=N, 90=E, 180=S, 270=W (wind from)
  uvIndex?: number;
  maxTemp?: number;
  minTemp?: number;
  unit: 'FAHRENHEIT' | 'CELSIUS';
}

/** Precipitation types from Google Weather API */
export type PrecipitationType = 'NONE' | 'RAIN' | 'LIGHT_RAIN' | 'HEAVY_RAIN' | 'SNOW' | 'RAIN_AND_SNOW' | 'SLEET' | 'FREEZING_RAIN' | 'PRECIPITATION_TYPE_UNSPECIFIED';

export interface HourlyForecast {
  time: string; // e.g. "3 PM"
  temp: number;
  description: string;
  uvIndex?: number;
  dateTime?: Date; // For sunrise/sunset positioning
  /** Precipitation probability 0–100. Used for "rain stopping in..." transitions. */
  precipitationProb?: number;
  /** Precipitation type. NONE = dry. */
  precipitationType?: PrecipitationType;
  /** Start of this forecast hour (for computing minutes until transition). */
  intervalStartTime?: Date;
}

export async function getCurrentWeather(
  latitude: number,
  longitude: number
): Promise<WeatherCondition | null> {
  if (!GOOGLE_API_KEY) {
    if (__DEV__) {
      console.warn('[Weather] EXPO_PUBLIC_GOOGLE_MAPS_API_KEY not set. Enable Weather API in Google Cloud.');
    }
    return null;
  }

  try {
    const params = new URLSearchParams({
      key: GOOGLE_API_KEY,
      'location.latitude': String(latitude),
      'location.longitude': String(longitude),
      unitsSystem: 'IMPERIAL', // Fahrenheit for US
    });

    const url = `https://weather.googleapis.com/v1/currentConditions:lookup?${params.toString()}`;
    const res = await fetch(url);

    if (!res.ok) {
      const text = await res.text();
      if (__DEV__) {
        console.warn('[Weather] API error:', res.status, text?.slice(0, 200));
      }
      return null;
    }

    const data = await res.json();

    const temp = data?.temperature?.degrees ?? 0;
    const feelsLike = data?.feelsLikeTemperature?.degrees ?? temp;
    const desc = data?.weatherCondition?.description?.text ?? '—';
    const iconUri = data?.weatherCondition?.iconBaseUri ?? '';
    const humidity = data?.relativeHumidity;
    const windSpeed = data?.wind?.speed?.value;
    const windDirectionDegrees = data?.wind?.direction?.degrees;
    const uvIndex = data?.uvIndex;
    const unit = data?.temperature?.unit ?? 'FAHRENHEIT';
    const maxTemp = data?.currentConditionsHistory?.maxTemperature?.degrees;
    const minTemp = data?.currentConditionsHistory?.minTemperature?.degrees;

    return {
      temp: Math.round(temp),
      feelsLike: Math.round(feelsLike),
      description: desc,
      iconUri,
      humidity,
      windSpeed,
      windDirectionDegrees,
      uvIndex,
      maxTemp: maxTemp != null ? Math.round(maxTemp) : undefined,
      minTemp: minTemp != null ? Math.round(minTemp) : undefined,
      unit,
    };
  } catch (err) {
    if (__DEV__) {
      console.warn('[Weather] Fetch error:', err);
    }
    return null;
  }
}

export async function getTodayHighLow(
  latitude: number,
  longitude: number
): Promise<{ maxTemp?: number; minTemp?: number } | null> {
  if (!GOOGLE_API_KEY) return null;

  try {
    const params = new URLSearchParams({
      key: GOOGLE_API_KEY,
      'location.latitude': String(latitude),
      'location.longitude': String(longitude),
      days: '1',
      unitsSystem: 'IMPERIAL',
    });

    const url = `https://weather.googleapis.com/v1/forecast/days:lookup?${params.toString()}`;
    const res = await fetch(url);

    if (!res.ok) return null;

    const data = await res.json();
    const day = data?.forecastDays?.[0];
    const maxTemp = day?.maxTemperature?.degrees;
    const minTemp = day?.minTemperature?.degrees;

    return {
      maxTemp: maxTemp != null ? Math.round(maxTemp) : undefined,
      minTemp: minTemp != null ? Math.round(minTemp) : undefined,
    };
  } catch (err) {
    if (__DEV__) console.warn('[Weather] Daily fetch error:', err);
    return null;
  }
}

export async function getHourlyForecast(
  latitude: number,
  longitude: number,
  hours: number = 4
): Promise<HourlyForecast[] | null> {
  if (!GOOGLE_API_KEY) return null;

  try {
    const params = new URLSearchParams({
      key: GOOGLE_API_KEY,
      'location.latitude': String(latitude),
      'location.longitude': String(longitude),
      hours: String(hours),
      unitsSystem: 'IMPERIAL',
    });

    const url = `https://weather.googleapis.com/v1/forecast/hours:lookup?${params.toString()}`;
    const res = await fetch(url);

    if (!res.ok) return null;

    const data = await res.json();
    const forecastHours = data?.forecastHours ?? [];

    return forecastHours.map((h: any) => {
      const dt = h?.displayDateTime;
      const hour = dt?.hours ?? 0;
      const min = dt?.minutes ?? 0;
      const ampm = hour >= 12 ? 'PM' : 'AM';
      const h12 = hour % 12 || 12;
      const timeStr = `${h12} ${ampm}`;

      const temp = h?.temperature?.degrees ?? 0;
      const desc = h?.weatherCondition?.description?.text ?? '—';
      const uvIndex = h?.uvIndex;

      const precipProb = h?.precipitation?.probability?.percent;
      const precipType = (h?.precipitation?.probability?.type ?? 'NONE') as PrecipitationType;

      const intervalStart = h?.interval?.startTime ? new Date(h.interval.startTime) : undefined;
      const dateTime = dt?.year && dt?.month && dt?.day != null
        ? new Date(dt.year, dt.month - 1, dt.day, hour, min, 0)
        : intervalStart;

      return {
        time: timeStr,
        temp: Math.round(temp),
        description: desc,
        uvIndex,
        dateTime,
        precipitationProb: precipProb != null ? Number(precipProb) : undefined,
        precipitationType: precipType,
        intervalStartTime: intervalStart,
      };
    });
  } catch (err) {
    if (__DEV__) console.warn('[Weather] Hourly fetch error:', err);
    return null;
  }
}

/**
 * Whether *current conditions* text describes precip happening **now** (not a later chance).
 * Hourly POP/type must not drive this — and vague phrases like "scattered showers" / "chance of rain"
 * must not, or we show "Rain stopping" while it's dry.
 */
function currentConditionsIndicatePrecipitation(desc: string): boolean {
  const d = (desc ?? '').toLowerCase();
  if (!d || d === '—') return false;

  if (
    d.includes('chance of') ||
    d.includes('slight chance') ||
    d.includes('chance for') ||
    d.includes('small chance') ||
    d.includes('rain possible') ||
    d.includes('showers possible')
  ) {
    return false;
  }

  const looksClear =
    (d.includes('sunny') ||
      d.includes('clear') ||
      d.includes('fair') ||
      d.includes('mostly sunny') ||
      d.includes('mainly sunny') ||
      d.includes('mostly clear') ||
      d.includes('mainly clear') ||
      d.includes('partly sunny')) &&
    !d.includes('rain') &&
    !d.includes('shower') &&
    !d.includes('drizzle') &&
    !d.includes('snow') &&
    !d.includes('thunder');
  if (looksClear) return false;

  // Scattered/isolated showers = may be nearby, not "raining on you now"
  if (/\b(scattered|isolated)\b/.test(d) && /\b(shower|showers)\b/.test(d)) {
    if (!/\b(light|moderate|heavy)\s+rain\b/.test(d) && !d.includes('drizzle')) return false;
  }

  if (d.includes('drizzle') || d.includes('hail') || d.includes('sleet')) return true;
  if (d.includes('freezing rain')) return true;
  if (d.includes('thunderstorm') || (d.includes('thunder') && d.includes('storm'))) return true;
  if (/\b(light|moderate|heavy)\s+(rain|snow)\b/.test(d)) return true;
  if (/\b(rain|snow)\s+(shower|showers)\b/.test(d)) return true;
  if (/\bwintry\s+mix\b/.test(d)) return true;

  if (/\brain\b/.test(d) && !d.includes('chance')) return true;
  if (/\bsnow\b/.test(d) && !d.includes('chance')) return true;
  if (/\b(shower|showers)\b/.test(d) && !d.includes('chance') && !d.includes('possible')) return true;

  return false;
}

function isDry(precipProb?: number, precipType?: PrecipitationType): boolean {
  if (precipType === 'NONE' || precipType === 'PRECIPITATION_TYPE_UNSPECIFIED') return true;
  if (precipProb != null && precipProb < 20) return true;
  return false;
}

function formatDuration(minutes: number): string {
  if (minutes <= 0) return 'now';
  if (minutes < 60) {
    return `${minutes} min`;
  }
  if (minutes < 120) return '1 hr';
  const hrs = Math.floor(minutes / 60);
  const remainingMins = minutes % 60;
  if (remainingMins === 0) {
    return `${hrs} hrs`;
  }
  return `${hrs} hr ${remainingMins} min`;
}

function getPrecipLabel(precipType?: PrecipitationType, desc?: string): string {
  const d = (desc ?? '').toLowerCase();
  if (d.includes('snow')) return 'Snow';
  if (d.includes('rain') || d.includes('shower') || d.includes('drizzle')) return 'Rain';
  if (precipType === 'SNOW') return 'Snow';
  if (precipType === 'RAIN' || precipType === 'LIGHT_RAIN' || precipType === 'HEAVY_RAIN') return 'Rain';
  return 'Rain';
}

/**
 * When it's actively raining/snowing now (per current conditions text), estimates when the hourly
 * forecast goes dry — e.g. "Rain stopping in 32 min". No "rain starting" line (too often wrong when dry).
 */
export function getPrecipitationTransition(
  hourly: HourlyForecast[] | null,
  currentDescription: string
): string | null {
  if (!hourly || hourly.length < 2) return null;

  if (!currentConditionsIndicatePrecipitation(currentDescription)) return null;

  const now = Date.now();

  for (let i = 1; i < hourly.length; i++) {
    const h = hourly[i];
    if (isDry(h.precipitationProb, h.precipitationType)) {
      const startTime = h.intervalStartTime ?? h.dateTime;
      if (!startTime) continue;
      const msUntil = startTime.getTime() - now;
      const minutes = Math.round(msUntil / 60000);
      if (minutes <= 0 || minutes > 60) continue;
      const label = getPrecipLabel(hourly[0]?.precipitationType, hourly[0]?.description);
      return `${label} stopping in ${formatDuration(minutes)}`;
    }
  }

  return null;
}
