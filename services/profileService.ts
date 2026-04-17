import { supabase } from '../utils/supabase';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

export interface UserProfile {
  id: string;
  username: string | null;
  email: string;
  phone_number: string | null;
  full_name: string | null;
  photo_url: string | null;
  total_bookings: number;
  vibe_emoji?: string | null;
  about_you?: string | null;
  online_status?: boolean;
  role?: 'owner' | 'renter' | null;
  stripe_connect_account_id?: string | null;
  stripe_charges_enabled?: boolean;
  stripe_payouts_enabled?: boolean;
  stripe_requirements_due?: string[];
  stripe_status_last_checked_at?: string | null;
  owner_subscription_active?: boolean;
  owner_subscription_stripe_subscription_id?: string | null;
  owner_subscription_expires_at?: string | null;
  owner_subscription_status?: string | null;
  owner_trial_started_at?: string | null;
  schedule_enabled?: boolean;
  schedule_on_time?: string | null; // HH:mm format
  schedule_off_time?: string | null; // HH:mm format
  schedule_timezone?: string | null; // IANA timezone
  /** JSON array of YYYY-MM-DD (owner schedule timezone) */
  schedule_blocked_dates?: string[] | null;
  /** JSON object date -> [["HH:mm","HH:mm"], ...] partial blackouts */
  schedule_day_blackouts?: Record<string, unknown> | null;
  latitude?: number | null; // User location latitude
  longitude?: number | null; // User location longitude
  referrer_id?: string | null; // Affiliate who referred this owner
  referral_percent?: number | null; // Percent of platform fee paid to referrer (default 25)
  created_at: string;
  updated_at: string;
}

/**
 * Check if a string is a valid UUID format
 */
function isValidUUID(str: string): boolean {
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return uuidRegex.test(str);
}

/**
 * Get current user's profile from Supabase
 * @param userId Optional user ID to avoid redundant getUser() call for the query
 * @param retried Internal: true if this is a retry after session refresh (avoids infinite retry loop)
 */
export async function getUserProfile(userId?: string, retried = false): Promise<UserProfile | null> {
  try {
    let user: any = null;
    let targetUserId = userId;
    let currentUserId: string | null = null;
    
    // Get current user to determine if we're looking up current user's profile
    const { data: { user: authUser } } = await supabase.auth.getUser();
    if (authUser) {
      user = authUser;
      currentUserId = authUser.id;
    }
    
    // If userId provided, use it directly for the query (faster)
    // If not provided, use current user's ID
    if (!targetUserId) {
      if (!authUser) {
        return null;
      }
      targetUserId = authUser.id;
    }

    // Validate that targetUserId is a valid UUID before querying
    // This prevents errors when non-UUID values (like 'owner_1') are passed
    if (!isValidUUID(targetUserId)) {
      if (__DEV__) {
        console.warn('getUserProfile: Invalid UUID format:', targetUserId);
      }
      return null;
    }

    const { data, error } = await supabase
      .from('user_profiles')
      .select('*')
      .eq('id', targetUserId)
      .single();

    if (error) {
      // JWT expired (PGRST303) - refresh session and retry once
      if (error.code === 'PGRST303' && !retried) {
        const { data: { session }, error: refreshError } = await supabase.auth.refreshSession();
        if (!refreshError && session?.access_token) {
          return getUserProfile(userId, true);
        }
      }
      // If profile doesn't exist, only create it if it's the current user's profile
      // For other users' profiles, just return null (expected case)
      if (error.code === 'PGRST116' && currentUserId && targetUserId === currentUserId && user) {
        // Only create profile for current user, not for other users
        return await createProfileFromAuth(user);
      }
      // For "not found" errors when looking up other users, return null silently (expected)
      if (error.code === 'PGRST116') {
        return null;
      }
      // For other errors, throw to be caught by outer catch
      throw error;
    }

    return data;
  } catch (error: any) {
    // Only log unexpected errors, not expected "not found" cases
    // Skip logging for common expected errors (including JWT expired after failed retry)
    const isExpectedError = 
      error?.code === 'PGRST116' || // Not found
      error?.code === 'PGRST303' || // JWT expired (handled above, or refresh failed)
      error?.message?.includes('No rows') || // No rows returned
      error?.message?.includes('not found'); // Generic not found
    
    if (!isExpectedError && __DEV__) {
      console.error('Error getting user profile:', error);
    }
    return null;
  }
}

/**
 * Create profile from auth user data (fallback if trigger didn't work)
 */
async function createProfileFromAuth(user: any): Promise<UserProfile | null> {
  try {
    // First, check if profile already exists (race condition: trigger might have created it)
    const { data: existingProfile } = await supabase
      .from('user_profiles')
      .select('*')
      .eq('id', user.id)
      .maybeSingle();

    if (existingProfile) {
      // Profile already exists, return it
      return existingProfile;
    }

    const profileData = {
      id: user.id,
      username: user.user_metadata?.username || null,
      email: user.email || '',
      phone_number: user.user_metadata?.phone_number || null,
      full_name: user.user_metadata?.name || user.user_metadata?.username || null,
      photo_url: user.user_metadata?.photo_url || null,
      total_bookings: 0,
    };

    const { data, error } = await supabase
      .from('user_profiles')
      .insert(profileData)
      .select()
      .single();

    if (error) {
      // If duplicate key error, profile was created between check and insert (race condition)
      if (error.code === '23505') {
        // Fetch the existing profile
        const { data: raceProfile } = await supabase
          .from('user_profiles')
          .select('*')
          .eq('id', user.id)
          .single();
        
        if (raceProfile) {
          return raceProfile;
        }
      }
      throw error;
    }

    return data;
  } catch (error) {
    console.error('Error creating profile from auth:', error);
    return null;
  }
}

/**
 * Update user profile (upsert - creates if doesn't exist, updates if it does)
 */
export async function updateUserProfile(updates: Partial<UserProfile>, userId?: string): Promise<UserProfile | null> {
  try {
    let targetUserId = userId;
    
    // If userId not provided, try to get from current session
    if (!targetUserId) {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        throw new Error('User not authenticated');
      }
      targetUserId = user.id;
    }

    // First, try to get existing profile to see if it exists
    // The trigger should have created it, but it might take a moment
    let existingProfile = null;
    let retries = 5; // Increased retries
    
    while (retries > 0 && !existingProfile) {
      const { data, error } = await supabase
        .from('user_profiles')
        .select('*')
        .eq('id', targetUserId)
        .maybeSingle();
      
      if (data) {
        existingProfile = data;
        break;
      }
      
      // If profile doesn't exist and we have retries left, wait a bit
      // (the trigger might still be creating it)
      if (retries > 1) {
        await new Promise(resolve => setTimeout(resolve, 500));
      }
      retries--;
    }

    let result;
    
    if (existingProfile) {
      // Profile exists, update it
      const { data, error } = await supabase
        .from('user_profiles')
        .update(updates)
        .eq('id', targetUserId)
        .select()
        .maybeSingle();

      if (error) throw error;
      
      // If update returned no rows, the profile might have been deleted or RLS blocked it
      if (!data) {
        // Try to get the profile again to see if it still exists
        const { data: checkData } = await supabase
          .from('user_profiles')
          .select('*')
          .eq('id', targetUserId)
          .maybeSingle();
        
        if (!checkData) {
          throw new Error('Profile not found after update attempt. It may have been deleted or you may not have permission to update it.');
        }
        
        // Profile exists but update returned nothing - this shouldn't happen, but use existing profile
        result = existingProfile;
      } else {
        result = data;
      }
    } else {
      // Profile doesn't exist - need to create it
      // RLS requires auth.uid() = id, so we need a session
      const { data: { session } } = await supabase.auth.getSession();
      
      if (!session) {
        // No session - can't insert due to RLS. Try waiting for trigger with multiple retries
        console.log('No session available, waiting for trigger to create profile...');
        
        let triggerProfile = null;
        let triggerRetries = 5;
        
        while (triggerRetries > 0 && !triggerProfile) {
          await new Promise(resolve => setTimeout(resolve, 500));
          
          const { data } = await supabase
            .from('user_profiles')
            .select('*')
            .eq('id', targetUserId)
            .maybeSingle();
          
          if (data) {
            triggerProfile = data;
            break;
          }
          triggerRetries--;
        }
        
        if (triggerProfile) {
          // Trigger created it, now update it
          console.log('Trigger created profile, updating it...');
          const { data, error } = await supabase
            .from('user_profiles')
            .update(updates)
            .eq('id', targetUserId)
            .select()
            .maybeSingle();

          if (error) {
            console.error('Error updating trigger-created profile:', error);
            throw error;
          }
          
          if (!data) {
            // Update returned no rows - use trigger profile as fallback
            result = triggerProfile;
          } else {
            result = data;
          }
        } else {
          // Still no profile and no session - can't proceed
          // This shouldn't happen if we wait for session in setup-profile, but just in case
          throw new Error('Cannot create profile: authentication session required and trigger did not create profile. Please ensure you are logged in and try again.');
        }
      } else {
        // We have a session, can insert
        let userEmail = session.user.email || '';
        let username = session.user.user_metadata?.username || null;
        let phoneNumber = session.user.user_metadata?.phone_number || null;
        let defaultName = session.user.user_metadata?.name || session.user.user_metadata?.username || null;

        const profileData = {
          id: targetUserId,
          email: userEmail,
          username: username,
          phone_number: phoneNumber,
          full_name: updates.full_name || defaultName || null,
          photo_url: updates.photo_url || null,
          total_bookings: 0,
          ...updates, // Override with any provided updates (this ensures full_name and photo_url are set)
        };

        const { data, error } = await supabase
          .from('user_profiles')
          .insert(profileData)
          .select()
          .single();

        if (error) {
          console.error('Error inserting profile:', error);
          throw error;
        }
        result = data;
      }
    }

    console.log('Profile saved successfully:', { id: result.id, full_name: result.full_name, photo_url: result.photo_url });
    return result;
  } catch (error: any) {
    console.error('Error updating user profile:', error);
    console.error('Error details:', { message: error.message, code: error.code, details: error.details });
    throw error;
  }
}

/**
 * Update profile photo URL
 */
export async function updateProfilePhoto(photoUrl: string): Promise<void> {
  await updateUserProfile({ photo_url: photoUrl });
}

/**
 * Update profile name
 */
export async function updateProfileName(fullName: string): Promise<void> {
  await updateUserProfile({ full_name: fullName });
}

/**
 * Increment total bookings count for a user
 * Called when a booking is marked as COMPLETED
 */
export async function incrementTotalBookings(userId: string): Promise<void> {
  try {
    // Validate that userId is a valid UUID before attempting to update
    if (!isValidUUID(userId)) {
      if (__DEV__) {
        console.warn('incrementTotalBookings: Invalid UUID format, skipping:', userId);
      }
      return;
    }

    // Get current total_bookings
    const profile = await getUserProfile(userId);
    if (!profile) {
      if (__DEV__) {
        console.warn('Profile not found for user, skipping increment:', userId);
      }
      return;
    }

    const currentCount = profile.total_bookings || 0;
    const newCount = currentCount + 1;

    // Update total_bookings in Supabase
    await updateUserProfile({ total_bookings: newCount }, userId);
    
    console.log(`✅ Incremented total_bookings for user ${userId}: ${currentCount} -> ${newCount}`);
  } catch (error) {
    // Don't throw - this is a background operation and shouldn't fail booking completion
    if (__DEV__) {
      console.error('Error incrementing total bookings (non-fatal):', error);
    }
  }
}

/**
 * Check if email is already used by another account
 * Uses a database function that checks auth.users directly (bypasses RLS)
 */
export async function checkEmailAvailability(email: string): Promise<{ available: boolean; error?: string }> {
  try {
    if (!email || !email.trim()) {
      return { available: false, error: 'Email is required' };
    }

    const trimmedEmail = email.trim().toLowerCase();

    // Use database function to check auth.users (bypasses RLS)
    const { data, error } = await supabase.rpc('check_email_availability', {
      check_email: trimmedEmail
    });

    if (error) {
      console.error('Error checking email availability:', error);
      // Fallback: try checking user_profiles (might fail due to RLS but worth trying)
      const { data: fallbackData, error: fallbackError } = await supabase
        .from('user_profiles')
        .select('id')
        .ilike('email', trimmedEmail)
        .maybeSingle();
      
      if (fallbackError && fallbackError.code !== 'PGRST116') {
        throw fallbackError;
      }
      
      if (fallbackData) {
        return { 
          available: false, 
          error: 'This email is already being used for another account. Please use a different email address to create a new account.' 
        };
      }
      
      // If we can't check, assume available (better UX than blocking)
      return { available: true };
    }

    // Function returns true if available, false if taken
    if (data === false) {
      return { 
        available: false, 
        error: 'This email is already being used for another account. Please use a different email address to create a new account.' 
      };
    }

    return { available: true };
  } catch (error: any) {
    console.error('Error checking email availability:', error);
    return { available: false, error: 'Error checking email. Please try again.' };
  }
}

/**
 * Check if username is available
 */
export async function checkUsernameAvailability(username: string): Promise<{ available: boolean; error?: string }> {
  try {
    if (!username || !username.trim()) {
      return { available: false, error: 'Username is required' };
    }

    const trimmedUsername = username.trim().toLowerCase();

    // Basic validation
    if (trimmedUsername.length < 3) {
      return { available: false, error: 'Username must be at least 3 characters' };
    }

    if (trimmedUsername.length > 20) {
      return { available: false, error: 'Username must be less than 20 characters' };
    }

    // Check for valid characters (alphanumeric and underscore only)
    if (!/^[a-z0-9_]+$/.test(trimmedUsername)) {
      return { available: false, error: 'Username can only contain letters, numbers, and underscores' };
    }

    // Check if username exists in database (case-insensitive)
    const { data, error } = await supabase
      .from('user_profiles')
      .select('id')
      .ilike('username', trimmedUsername)
      .maybeSingle();

    if (error && error.code !== 'PGRST116') {
      // PGRST116 means no rows found, which is what we want
      throw error;
    }

    if (data) {
      return { available: false, error: 'Username is already taken' };
    }

    return { available: true };
  } catch (error: any) {
    console.error('Error checking username availability:', error);
    return { available: false, error: 'Error checking username. Please try again.' };
  }
}

