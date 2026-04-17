import { supabase } from './supabase';

/** Compare auth user ids to RPC/DB owner ids (handles string shape differences). */
export function sameSupabaseUserId(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  return a.replace(/-/g, '').toLowerCase() === b.replace(/-/g, '').toLowerCase();
}

/**
 * Get the current authenticated user's ID
 * Returns null if user is not authenticated
 */
export async function getCurrentUserId(): Promise<string | null> {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    return user?.id || null;
  } catch (error) {
    console.error('Error getting current user ID:', error);
    return null;
  }
}

/**
 * Get user-specific storage key by appending user ID
 * Returns the base key if user is not authenticated (for backward compatibility)
 * @param baseKey - The base storage key
 * @param userId - Optional user ID. If not provided, uses current logged-in user
 */
export async function getUserStorageKey(baseKey: string, userId?: string): Promise<string> {
  let targetUserId = userId;
  if (!targetUserId) {
    targetUserId = await getCurrentUserId();
  }
  if (!targetUserId) {
    return baseKey;
  }
  return `${baseKey}_${targetUserId}`;
}

