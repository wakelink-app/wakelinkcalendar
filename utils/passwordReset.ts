import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from './supabase';

const PASSWORD_RESET_CODE_KEY = 'password_reset_code';
const PASSWORD_RESET_EXPIRY_KEY = 'password_reset_expiry';
const PASSWORD_RESET_EMAIL_KEY = 'password_reset_email';

export interface PasswordResetData {
  code: string;
  email: string;
  expiresAt: number;
}

/**
 * Generate a 5-digit verification code for password reset
 */
export function generatePasswordResetCode(): string {
  return Math.floor(10000 + Math.random() * 90000).toString();
}

/**
 * Store password reset code with expiration (10 minutes)
 * Saves to both Supabase and AsyncStorage (for backward compatibility)
 */
export async function storePasswordResetCode(email: string, code: string): Promise<void> {
  const expiresAt = Date.now() + 600000; // 10 minutes from now
  const expiresAtTimestamp = new Date(expiresAt).toISOString();
  
  // Save to Supabase
  try {
    const { error } = await supabase
      .from('password_reset_codes')
      .insert({
        email: email.toLowerCase().trim(),
        code: code,
        expires_at: expiresAtTimestamp,
        used: false,
      });

    if (error) {
      console.error('Error saving password reset code to Supabase:', error);
      // Continue to save to AsyncStorage as fallback
    } else {
      console.log('✅ Password reset code saved to Supabase');
    }
  } catch (error) {
    console.error('Error saving to Supabase:', error);
    // Continue to save to AsyncStorage as fallback
  }
  
  // Also save to AsyncStorage for backward compatibility and offline support
  await AsyncStorage.setItem(PASSWORD_RESET_CODE_KEY, code);
  await AsyncStorage.setItem(PASSWORD_RESET_EXPIRY_KEY, expiresAt.toString());
  await AsyncStorage.setItem(PASSWORD_RESET_EMAIL_KEY, email);
}

/**
 * Verify the password reset code
 * Checks Supabase first, then falls back to AsyncStorage
 * @param inputCode - The code to verify
 * @param email - Optional email to verify against (for additional security)
 */
export async function verifyPasswordResetCode(inputCode: string, email?: string): Promise<{ valid: boolean; expired: boolean }> {
  try {
    // First, try to verify from Supabase
    let query = supabase
      .from('password_reset_codes')
      .select('*')
      .eq('code', inputCode)
      .eq('used', false)
      .gt('expires_at', new Date().toISOString());
    
    // If email is provided, also check it matches
    if (email) {
      query = query.eq('email', email.toLowerCase().trim());
    }
    
    const { data: resetCode, error } = await query
      .order('created_at', { ascending: false })
      .limit(1)
      .single();

    if (!error && resetCode) {
      // Mark code as used in Supabase
      await supabase
        .from('password_reset_codes')
        .update({ used: true })
        .eq('id', resetCode.id);
      
      return { valid: true, expired: false };
    }

    // Fallback to AsyncStorage verification
    const storedCode = await AsyncStorage.getItem(PASSWORD_RESET_CODE_KEY);
    const expiryStr = await AsyncStorage.getItem(PASSWORD_RESET_EXPIRY_KEY);
    
    if (!storedCode || !expiryStr) {
      return { valid: false, expired: true };
    }
    
    const expiresAt = parseInt(expiryStr, 10);
    const now = Date.now();
    
    if (now > expiresAt) {
      return { valid: false, expired: true };
    }
    
    const isValid = storedCode === inputCode;
    return { valid: isValid, expired: false };
  } catch (error) {
    console.error('Error verifying password reset code:', error);
    
    // Fallback to AsyncStorage on error
    try {
      const storedCode = await AsyncStorage.getItem(PASSWORD_RESET_CODE_KEY);
      const expiryStr = await AsyncStorage.getItem(PASSWORD_RESET_EXPIRY_KEY);
      
      if (!storedCode || !expiryStr) {
        return { valid: false, expired: true };
      }
      
      const expiresAt = parseInt(expiryStr, 10);
      const now = Date.now();
      
      if (now > expiresAt) {
        return { valid: false, expired: true };
      }
      
      const isValid = storedCode === inputCode;
      return { valid: isValid, expired: false };
    } catch (fallbackError) {
      console.error('Error in fallback verification:', fallbackError);
      return { valid: false, expired: true };
    }
  }
}

/**
 * Get the email associated with the password reset code
 * Checks Supabase first, then falls back to AsyncStorage
 */
export async function getPasswordResetEmail(): Promise<string | null> {
  try {
    // Try to get from Supabase (most recent unused code)
    const { data: resetCode } = await supabase
      .from('password_reset_codes')
      .select('email')
      .eq('used', false)
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(1)
      .single();

    if (resetCode?.email) {
      return resetCode.email;
    }

    // Fallback to AsyncStorage
    return await AsyncStorage.getItem(PASSWORD_RESET_EMAIL_KEY);
  } catch (error) {
    console.error('Error getting password reset email:', error);
    // Fallback to AsyncStorage
    try {
      return await AsyncStorage.getItem(PASSWORD_RESET_EMAIL_KEY);
    } catch (fallbackError) {
      return null;
    }
  }
}

/**
 * Clear password reset data
 * Marks codes as used in Supabase and clears AsyncStorage
 */
export async function clearPasswordResetData(): Promise<void> {
  try {
    // Get email from AsyncStorage to mark codes as used in Supabase
    const email = await AsyncStorage.getItem(PASSWORD_RESET_EMAIL_KEY);
    
    if (email) {
      // Mark all unused codes for this email as used
      await supabase
        .from('password_reset_codes')
        .update({ used: true })
        .eq('email', email.toLowerCase().trim())
        .eq('used', false);
    }
  } catch (error) {
    console.error('Error clearing password reset data from Supabase:', error);
  }
  
  // Clear AsyncStorage
  await AsyncStorage.multiRemove([
    PASSWORD_RESET_CODE_KEY,
    PASSWORD_RESET_EXPIRY_KEY,
    PASSWORD_RESET_EMAIL_KEY,
  ]);
}

/**
 * Get remaining time in seconds
 */
export async function getPasswordResetRemainingTime(): Promise<number> {
  try {
    const expiryStr = await AsyncStorage.getItem(PASSWORD_RESET_EXPIRY_KEY);
    if (!expiryStr) return 0;
    
    const expiresAt = parseInt(expiryStr, 10);
    const remaining = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
    return remaining;
  } catch (error) {
    return 0;
  }
}

