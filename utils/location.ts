/**
 * Calculate the distance between two coordinates using the Haversine formula
 * Returns distance in miles
 */
export function calculateDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 3959; // Earth's radius in miles
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function toRad(degrees: number): number {
  return degrees * (Math.PI / 180);
}

/**
 * Dummy owner data for testing
 * In production, this would come from a database/API
 */
export interface Owner {
  id: string;
  name: string;
  location: {
    latitude: number;
    longitude: number;
  };
  jetSkiCount: number;
  rating: number;
  pricePerHour: number;
  distance?: number; // Will be calculated
  jetSkiPhotos?: string[]; // URLs or local image paths
}

// Dummy owners data (Miami area coordinates)
// Expanded to ensure owners are always found within 15 miles
export const DUMMY_OWNERS: Owner[] = [
  {
    id: '1',
    name: 'Miami Beach Rentals',
    location: { latitude: 25.7907, longitude: -80.1300 },
    jetSkiCount: 3,
    rating: 4.8,
    pricePerHour: 75,
    jetSkiPhotos: [
      'https://images.unsplash.com/photo-1544551763-46a013bb70d5?w=800',
      'https://images.unsplash.com/photo-1559827260-dc66d52bef19?w=800',
      'https://images.unsplash.com/photo-1571019613454-1cb2f99b2d8b?w=800',
    ],
  },
  {
    id: '2',
    name: 'South Beach Water Sports',
    location: { latitude: 25.7617, longitude: -80.1918 },
    jetSkiCount: 2,
    rating: 4.9,
    pricePerHour: 85,
  },
  {
    id: '3',
    name: 'Key Biscayne Adventures',
    location: { latitude: 25.6931, longitude: -80.1623 },
    jetSkiCount: 4,
    rating: 4.7,
    pricePerHour: 70,
  },
  {
    id: '4',
    name: 'Brickell Marina Rentals',
    location: { latitude: 25.7667, longitude: -80.1917 },
    jetSkiCount: 1,
    rating: 4.6,
    pricePerHour: 90,
  },
  {
    id: '5',
    name: 'Coconut Grove Watersports',
    location: { latitude: 25.7284, longitude: -80.2374 },
    jetSkiCount: 2,
    rating: 4.5,
    pricePerHour: 80,
  },
  {
    id: '6',
    name: 'Sunset Harbor Rentals',
    location: { latitude: 25.7750, longitude: -80.1500 },
    jetSkiCount: 3,
    rating: 4.8,
    pricePerHour: 78,
  },
  {
    id: '7',
    name: 'Ocean Drive Adventures',
    location: { latitude: 25.7850, longitude: -80.1300 },
    jetSkiCount: 2,
    rating: 4.7,
    pricePerHour: 82,
  },
  {
    id: '8',
    name: 'Bayfront Park Rentals',
    location: { latitude: 25.7750, longitude: -80.1900 },
    jetSkiCount: 5,
    rating: 4.9,
    pricePerHour: 88,
  },
];

/**
 * Search for owners within a specified radius (in miles) from a given location
 * For testing: If no owners found within radius, returns closest 3 owners anyway
 */
export function searchOwnersNearby(
  userLat: number,
  userLon: number,
  radiusMiles: number = 15
): Owner[] {
  const ownersWithDistance = DUMMY_OWNERS.map((owner) => {
    const distance = calculateDistance(
      userLat,
      userLon,
      owner.location.latitude,
      owner.location.longitude
    );
    return {
      ...owner,
      distance: Math.round(distance * 10) / 10, // Round to 1 decimal place
    };
  })
    .sort((a, b) => (a.distance || 0) - (b.distance || 0)); // Sort by distance

  // Filter by radius, but if none found, return closest 1 for testing
  const nearbyOwners = ownersWithDistance.filter(
    (owner) => owner.distance! <= radiusMiles
  );

  // If no owners within radius, return closest 1 for testing purposes
  if (nearbyOwners.length === 0) {
    return ownersWithDistance.slice(0, 1);
  }

  // Return only the first (closest) owner
  return nearbyOwners.slice(0, 1);
}

/**
 * Calculate distance in meters between two coordinates using Haversine formula
 */
export function calculateDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371000; // Earth's radius in meters
  const toRad = (v: number) => (v * Math.PI) / 180;
  
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  
  return 2 * R * Math.asin(Math.sqrt(a));
}

/**
 * Check if owner is eligible for notification based on pickup locations
 * Uses owner's saved pickup locations (NOT device GPS) to determine eligibility
 * 
 * @param bookingPickup - The renter's selected pickup location { lat, lng }
 * @param ownerPickups - Array of owner's active pickup locations [{ lat, lng, name?: string }, ...]
 * @param radiusMeters - Radius in meters to check against
 * @returns Object with eligibility status, closest distance, and which pickup passed (with name if available)
 */
export function isOwnerEligibleByPickupLocation(
  bookingPickup: { lat: number; lng: number } | null,
  ownerPickups: Array<{ lat: number; lng: number; name?: string | null }>,
  radiusMeters: number
): {
  eligible: boolean;
  closestDistanceMeters: number | null;
  passedPickupLocation: { lat: number; lng: number; name?: string | null } | null;
} {
  // Fail-closed: if booking pickup is missing, owner is not eligible
  if (!bookingPickup || typeof bookingPickup.lat !== 'number' || typeof bookingPickup.lng !== 'number') {
    return {
      eligible: false,
      closestDistanceMeters: null,
      passedPickupLocation: null,
    };
  }

  const bookingLat = Number(bookingPickup.lat);
  const bookingLng = Number(bookingPickup.lng);

  // Validate booking coordinates
  if (isNaN(bookingLat) || isNaN(bookingLng)) {
    return {
      eligible: false,
      closestDistanceMeters: null,
      passedPickupLocation: null,
    };
  }

  // Fail-closed: if no owner pickups provided, owner is not eligible
  if (!ownerPickups || ownerPickups.length === 0) {
    return {
      eligible: false,
      closestDistanceMeters: null,
      passedPickupLocation: null,
    };
  }

  let closestDistanceMeters = Infinity;
  let closestPickupLocation: { lat: number; lng: number; name?: string | null } | null = null;

  // Find the CLOSEST pickup location to the booking pickup location (center of radius)
  // Only check if that closest location is within radius
  for (const ownerPickup of ownerPickups) {
    const ownerLat = Number(ownerPickup.lat);
    const ownerLng = Number(ownerPickup.lng);

    // Skip invalid coordinates
    if (isNaN(ownerLat) || isNaN(ownerLng)) {
      continue;
    }

    // Calculate distance
    const distanceMeters = calculateDistanceMeters(
      bookingLat,
      bookingLng,
      ownerLat,
      ownerLng
    );

    // Track closest pickup location (regardless of radius)
    if (distanceMeters < closestDistanceMeters) {
      closestDistanceMeters = distanceMeters;
      closestPickupLocation = { 
        lat: ownerLat, 
        lng: ownerLng,
        name: ownerPickup.name || null
      };
    }
  }

  // Only check if the CLOSEST pickup location is within radius
  const isEligible = closestDistanceMeters !== Infinity && closestDistanceMeters <= radiusMeters;
  const passedPickupLocation = isEligible ? closestPickupLocation : null;

  return {
    eligible: isEligible,
    closestDistanceMeters: closestDistanceMeters === Infinity ? null : closestDistanceMeters,
    passedPickupLocation,
  };
}

