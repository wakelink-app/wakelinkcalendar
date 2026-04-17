/**
 * Marine/sea conditions - wave height from Open-Meteo Marine API.
 * Free, no API key. Used for sea analyser in weather card.
 */

export interface SeaConditions {
  waveHeightFt: number;
  /** 'calm' | 'moderate' | 'dangerous' */
  level: 'calm' | 'moderate' | 'dangerous';
}

/** Calm < 2 ft, Moderate 2–5 ft (orange), Dangerous > 5 ft (red) */
function getSeaLevel(waveHeightFt: number): SeaConditions['level'] {
  if (waveHeightFt < 2) return 'calm';
  if (waveHeightFt <= 5) return 'moderate';
  return 'dangerous';
}

export async function getSeaConditions(
  latitude: number,
  longitude: number
): Promise<SeaConditions | null> {
  try {
    const params = new URLSearchParams({
      latitude: String(latitude),
      longitude: String(longitude),
      current: 'wave_height',
      length_unit: 'imperial',
    });
    const url = `https://marine-api.open-meteo.com/v1/marine?${params.toString()}`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    const waveM = data?.current?.wave_height;
    if (waveM == null) return null;
    const waveHeightFt = Math.round(waveM * 3.28084 * 10) / 10;
    return {
      waveHeightFt,
      level: getSeaLevel(waveHeightFt),
    };
  } catch (err) {
    if (__DEV__) console.warn('[Marine] Fetch error:', err);
    return null;
  }
}
