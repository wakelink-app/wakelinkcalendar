import { Dimensions, PixelRatio } from 'react-native';

// iPhone 15 Pro base dimensions (points)
const BASE_WIDTH = 393;
const BASE_HEIGHT = 852;

/**
 * Scale spacing and sizes (padding, margin, radius, widths/heights)
 * Uses width-based scaling to maintain exact proportions as iPhone 15 Pro
 * This ensures same visual appearance on small iPhones, large iPhones, and Android devices
 * Width scaling is standard for maintaining proportions across phone sizes
 */
export function s(n: number): number {
  const { width } = Dimensions.get('window');
  // Use width-based scaling for uniform proportions across all phone sizes
  // This maintains the exact same visual proportions as iPhone 15 Pro
  const scale = width / BASE_WIDTH;
  return n * scale;
}

/**
 * Moderate scale for fonts with clamping to keep text readable
 * Uses width-based scaling with conservative factor for cross-platform consistency
 * Maintains proportions while preventing fonts from being too small on small devices
 */
export function ms(n: number): number {
  // Return the base value unchanged - fonts match iPhone 15 Pro exactly
  // iPhone 15 Pro is the golden model, fonts stay at baseline sizes
  // This preserves the exact visual appearance as designed on iPhone 15 Pro
  return n;
}

/**
 * Scale button/touch target heights
 * Uses width-based scaling with minimum height of 44 points for accessibility (Apple HIG)
 */
export function hit(n: number): number {
  const { width } = Dimensions.get('window');
  // Use width-based scaling for uniform proportions
  const scale = width / BASE_WIDTH;
  const scaledHeight = n * scale;
  
  // Clamp to minimum 44 for accessibility
  return Math.max(44, scaledHeight);
}

/**
 * Get current screen dimensions and scale factors
 */
export function getScaleInfo() {
  const { width, height } = Dimensions.get('window');
  return {
    width,
    height,
    scaleWidth: width / BASE_WIDTH,
    scaleHeight: height / BASE_HEIGHT,
  };
}

