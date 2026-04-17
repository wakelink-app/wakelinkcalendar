/**
 * Combines compass heading with screen orientation so the heading cone
 * points correctly when the phone is held in any orientation (portrait,
 * landscape, diagonal).
 *
 * Device heading = direction the physical top of the device points (0=North).
 * We want the cone to show where the TOP OF THE SCREEN points, so users
 * see correct direction regardless of how they hold the phone.
 */
import { useState, useEffect } from 'react';
import * as Location from 'expo-location';
import * as ScreenOrientation from 'expo-screen-orientation';

// Orientation enum values from expo-screen-orientation
const Orientation = {
  UNKNOWN: 0,
  PORTRAIT_UP: 1,
  PORTRAIT_DOWN: 2,
  LANDSCAPE_LEFT: 3,
  LANDSCAPE_RIGHT: 4,
} as const;

/** Degrees to add to raw heading so cone shows where top-of-screen points */
const ORIENTATION_OFFSET: Record<number, number> = {
  [Orientation.PORTRAIT_UP]: 0,
  [Orientation.PORTRAIT_DOWN]: 180,
  [Orientation.LANDSCAPE_LEFT]: 90,
  [Orientation.LANDSCAPE_RIGHT]: -90,
  [Orientation.UNKNOWN]: 0,
};

function getOrientationOffset(orientation: number): number {
  return ORIENTATION_OFFSET[orientation] ?? 0;
}

export function useOrientationCorrectedHeading(): number | null {
  const [rawHeading, setRawHeading] = useState<number | null>(null);
  const [orientation, setOrientation] = useState<number>(Orientation.PORTRAIT_UP);

  // Watch compass heading
  useEffect(() => {
    let sub: Location.LocationSubscription | null = null;
    const start = async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== 'granted') return;
        sub = await Location.watchHeadingAsync((h) => {
          const trueH = h.trueHeading;
          const magH = h.magHeading;
          let deg: number | null = null;
          if (typeof trueH === 'number' && trueH >= 0) deg = trueH;
          else if (typeof magH === 'number' && magH >= 0) deg = magH;
          if (deg == null) return;
          setRawHeading(deg);
        });
      } catch (err) {
        console.warn('[Heading] watchHeadingAsync failed:', err);
      }
    };
    start();
    return () => sub?.remove();
  }, []);

  // Watch screen orientation (portrait, landscape, diagonal)
  useEffect(() => {
    let subscription: { remove: () => void } | null = null;
    const updateOrientation = async () => {
      try {
        const o = await ScreenOrientation.getOrientationAsync();
        setOrientation(o);
      } catch {
        // Ignore - use last known
      }
    };
    updateOrientation();
    subscription = ScreenOrientation.addOrientationChangeListener((e) => {
      const o = e.orientationInfo?.orientation;
      if (o != null) setOrientation(o);
    });
    return () => subscription?.remove();
  }, []);

  if (rawHeading == null) return null;
  const offset = getOrientationOffset(orientation);
  return (rawHeading + offset + 360) % 360;
}
