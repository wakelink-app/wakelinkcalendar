/**
 * Pricing utility functions
 * Handles calculation of final price including special packages
 */

export interface SpecialPackage {
  hours: string | number;
  price: string | number;
}

export interface PricingResult {
  pricingType: 'special' | 'hourly';
  finalPrice: number;
  specialId?: string | null;
  specialLabel?: string | null;
  hourlyRate?: number;
  durationHours?: number;
}

/**
 * Calculate final price for a booking
 * @param durationHours - Requested duration in hours
 * @param hourlyRate - Base hourly rate
 * @param specialPackages - Array of special packages available
 * @returns PricingResult with final price and pricing type
 */
export function getFinalPrice(
  durationHours: number,
  hourlyRate: number,
  specialPackages: SpecialPackage[] = []
): PricingResult {
  // Convert duration to number for comparison
  const duration = typeof durationHours === 'string' ? parseFloat(durationHours.toString()) : durationHours;
  
  // Look for a special package matching the requested duration
  const matchingSpecial = specialPackages.find((pkg) => {
    const pkgHours = typeof pkg.hours === 'string' ? parseFloat(pkg.hours) : pkg.hours;
    // Allow small floating point differences (e.g., 2.0 === 2)
    return Math.abs(pkgHours - duration) < 0.01;
  });

  if (matchingSpecial) {
    const specialPrice = typeof matchingSpecial.price === 'string' 
      ? parseFloat(matchingSpecial.price) 
      : matchingSpecial.price;
    
    return {
      pricingType: 'special',
      finalPrice: specialPrice,
      specialId: `${matchingSpecial.hours}_${matchingSpecial.price}`,
      specialLabel: `${matchingSpecial.hours} ${matchingSpecial.hours === 1 || matchingSpecial.hours === '1' ? 'hr' : 'hrs'} for $${specialPrice}`,
      hourlyRate,
      durationHours: duration,
    };
  }

  // No matching special, use hourly rate
  const calculatedPrice = duration * hourlyRate;
  
  return {
    pricingType: 'hourly',
    finalPrice: calculatedPrice,
    specialId: null,
    specialLabel: null,
    hourlyRate,
    durationHours: duration,
  };
}

