/**
 * Utility functions for generating random usernames
 */

import { checkUsernameAvailability } from '../services/profileService';

/**
 * Generate a random username with format: user_XXXXXX
 * Where XXXXXX is a random 6-digit alphanumeric string
 */
export function generateRandomUsername(): string {
  const randomPart = Math.random().toString(36).substring(2, 8).toLowerCase();
  return `user_${randomPart}`;
}

/**
 * Generate a unique random username by checking availability
 * Retries up to 10 times if username is taken
 */
export async function generateUniqueUsername(): Promise<string> {
  let attempts = 0;
  const maxAttempts = 10;
  
  while (attempts < maxAttempts) {
    const username = generateRandomUsername();
    const availability = await checkUsernameAvailability(username);
    
    if (availability.available) {
      return username;
    }
    
    attempts++;
  }
  
  // If all attempts failed, use timestamp-based username
  const timestamp = Date.now().toString(36).toLowerCase();
  return `user_${timestamp}`;
}

