/**
 * Tier Classification Utility
 * 
 * Automatically determines listing tier based on attributes.
 * Owners cannot manually select tier - it's calculated automatically.
 */

export type Tier = 'standard' | 'lux' | 'grande';
export type TierStatus = 'none' | 'pending' | 'approved' | 'rejected';
export type DamageLevel = 'none' | 'minor' | 'major';

// Grande tier models (size-based)
export const GRANDE_MODEL_LIST = [
  'Yamaha FX Cruiser',
  'Yamaha FX Limited',
  'Yamaha FX SVHO',
  'Sea-Doo GTX Limited',
  'Sea-Doo GTX 300',
  'Sea-Doo RXT-X',
  'Kawasaki Ultra 310',
  'Kawasaki Ultra 310LX',
  'Yamaha VX Deluxe',
  'Yamaha VX Limited',
  'Sea-Doo Wake Pro',
  'Sea-Doo Wake 230',
];

// Lux tier models (sport/premium quality)
export const LUX_MODEL_LIST = [
  'Yamaha GP1800R',
  'Yamaha GP1800R SVHO',
  'Yamaha GP1800R HO',
  'Yamaha FX SVHO',
  'Yamaha FX Cruiser SVHO',
  'Yamaha FX Limited SVHO',
  'Yamaha VXR',
  'Yamaha VX Cruiser HO',
  'Yamaha VX Limited',
  'Yamaha VX Deluxe',
  'Yamaha SuperJet',
  'Sea-Doo RXP-X',
  'Sea-Doo RXP-X 300',
  'Sea-Doo RXT-X',
  'Sea-Doo RXT-X 300',
  'Sea-Doo GTX Limited 300',
  'Sea-Doo GTX 300',
  'Sea-Doo GTX 230',
  'Sea-Doo Spark Trixx',
  'Sea-Doo Spark 3UP',
  'Sea-Doo GTR 230',
  'Sea-Doo GTI SE 170',
  'Kawasaki Ultra 310R',
  'Kawasaki Ultra 310LX',
  'Kawasaki Ultra 310X',
  'Kawasaki SX-R',
  'Kawasaki Jet Ski SX-R 1500',
  'Kawasaki Ultra 250X',
  'Kawasaki Ultra 300X',
];

export interface TierClassificationInput {
  seats?: number | null;
  lengthFt?: number | null;
  model?: string | null;
  hin?: string | null;
  registrationUrl?: string | null;
  photosCount: number;
  damageLevel?: DamageLevel | null;
  year?: number | null;
  conditionRating?: number | null;
}

export interface TierClassificationResult {
  tier: Tier;
  tierStatus: TierStatus;
}

/**
 * Classify listing tier based on attributes
 * 
 * Priority:
 * 1. Grande (size-based) - checked first
 * 2. Lux (quality-based) - checked if not grande
 * 3. Standard - default
 */
export function classifyTier(input: TierClassificationInput): TierClassificationResult {
  // GRANDE TIER (size-based) - Check first
  const isGrande = 
    (input.seats !== null && input.seats !== undefined && input.seats >= 4) ||
    (input.lengthFt !== null && input.lengthFt !== undefined && input.lengthFt >= 11) ||
    (input.model && GRANDE_MODEL_LIST.includes(input.model));

  if (isGrande) {
    return {
      tier: 'grande',
      tierStatus: 'none', // No review needed
    };
  }

  // LUX TIER (quality-based) - Check if not grande
  // Require ALL of these:
  const hasNoMajorDamage = input.damageLevel !== 'major';
  
  // Year must be 2020 or newer for Lux tier
  const hasValidYear = input.year !== null && input.year !== undefined && input.year >= 2020;

  const meetsAllRequirements = hasNoMajorDamage && hasValidYear;

  // AND ANY of these:
  const isRecentYear = input.year !== null && input.year !== undefined && input.year >= 2021;
  const isLuxModel = input.model && LUX_MODEL_LIST.includes(input.model);
  const hasHighCondition = input.conditionRating !== null && input.conditionRating !== undefined && input.conditionRating >= 4;

  const meetsAnyQuality = isRecentYear || isLuxModel || hasHighCondition;

  if (meetsAllRequirements && meetsAnyQuality) {
    return {
      tier: 'lux',
      tierStatus: 'none', // No review needed
    };
  }

  // STANDARD TIER - default
  return {
    tier: 'standard',
    tierStatus: 'none',
  };
}

