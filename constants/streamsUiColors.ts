import type { TextStyle, ViewStyle } from 'react-native';
import { Theme } from './Theme';

/**
 * Streams UI — matte black + **sapphire blues** (B > G).
 * `Theme.colors` ocean teals read cyan on pure black; these stay in the same family but pull hue toward true blue.
 */

const SX = {
  title: '#B0D8FF',
  body: '#4AA3F0',
  muted: '#6B9ECE',
  dim: '#5A7AA8',
  accent: '#2088E8',
} as const;

export const StreamsUiColors = {
  voidBg: '#000000',
  textTitle: SX.title,
  text: SX.body,
  textMuted: SX.muted,
  textDim: SX.dim,
  accent: SX.accent,
  accentFill: 'rgba(32, 136, 232, 0.22)',
  border: 'rgba(255, 255, 255, 0.12)',
  borderSoft: 'rgba(255, 255, 255, 0.08)',
  surface: 'rgba(255, 255, 255, 0.06)',
  surfaceRing: 'rgba(255, 255, 255, 0.08)',
  publishBg: SX.accent,
  publishFg: Theme.colors.white,
  chromeFallback: 'rgba(0, 0, 0, 0.88)',
};

export const STREAMS_BRAND_GLOW_HEX = SX.accent;

/** Headline — soft blue bloom */
export const streamsNeonTitleGlow: TextStyle = {
  textShadowColor: 'rgba(120, 185, 255, 0.28)',
  textShadowOffset: { width: 0, height: 0 },
  textShadowRadius: 9,
};

/** Body / hints — lighter */
export const streamsNeonBodyGlow: TextStyle = {
  textShadowColor: 'rgba(74, 163, 240, 0.2)',
  textShadowOffset: { width: 0, height: 0 },
  textShadowRadius: 6,
};

/** Labels / small caps */
export const streamsNeonLabelGlow: TextStyle = {
  textShadowColor: 'rgba(90, 122, 168, 0.24)',
  textShadowOffset: { width: 0, height: 0 },
  textShadowRadius: 5,
};

export const streamsNeonHalo: ViewStyle = {
  shadowColor: STREAMS_BRAND_GLOW_HEX,
  shadowOffset: { width: 0, height: 0 },
  shadowOpacity: 0.38,
  shadowRadius: 10,
  elevation: 8,
};

export const streamsNeonHaloStrong: ViewStyle = {
  shadowColor: STREAMS_BRAND_GLOW_HEX,
  shadowOffset: { width: 0, height: 0 },
  shadowOpacity: 0.48,
  shadowRadius: 12,
  elevation: 10,
};

export const STREAMS_SCREEN_GRADIENT: [string, string, string] = ['#000000', '#080808', '#000000'];

export const STREAMS_REEL_SCRIM = [
  'transparent',
  'rgba(0, 0, 0, 0.52)',
  'rgba(0, 0, 0, 0.94)',
] as const;
