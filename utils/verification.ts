import AsyncStorage from '@react-native-async-storage/async-storage';

const VERIFICATION_CODE_KEY = 'verification_code';
const VERIFICATION_EXPIRY_KEY = 'verification_expiry';
const VERIFICATION_EMAIL_KEY = 'verification_email';

export interface VerificationData {
  code: string;
  email: string;
  expiresAt: number;
}

/**
 * Generate a 5-digit verification code
 */
export function generateVerificationCode(): string {
  return Math.floor(10000 + Math.random() * 90000).toString();
}

/**
 * Store verification code with expiration (1 minute)
 */
export async function storeVerificationCode(email: string, code: string): Promise<void> {
  const expiresAt = Date.now() + 60000; // 1 minute from now
  
  await AsyncStorage.setItem(VERIFICATION_CODE_KEY, code);
  await AsyncStorage.setItem(VERIFICATION_EXPIRY_KEY, expiresAt.toString());
  await AsyncStorage.setItem(VERIFICATION_EMAIL_KEY, email);
}

/**
 * Verify the code
 */
export async function verifyCode(inputCode: string): Promise<{ valid: boolean; expired: boolean }> {
  try {
    const storedCode = await AsyncStorage.getItem(VERIFICATION_CODE_KEY);
    const expiryStr = await AsyncStorage.getItem(VERIFICATION_EXPIRY_KEY);
    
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
    console.error('Error verifying code:', error);
    return { valid: false, expired: true };
  }
}

/**
 * Clear verification data
 */
export async function clearVerificationData(): Promise<void> {
  await AsyncStorage.multiRemove([
    VERIFICATION_CODE_KEY,
    VERIFICATION_EXPIRY_KEY,
    VERIFICATION_EMAIL_KEY,
  ]);
}

/**
 * Get remaining time in seconds
 */
export async function getRemainingTime(): Promise<number> {
  try {
    const expiryStr = await AsyncStorage.getItem(VERIFICATION_EXPIRY_KEY);
    if (!expiryStr) return 0;
    
    const expiresAt = parseInt(expiryStr, 10);
    const remaining = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
    return remaining;
  } catch (error) {
    return 0;
  }
}

/**
 * Clear all account creation cache
 * This removes all verification codes and related account creation data
 */
export async function clearAccountCreationCache(): Promise<void> {
  try {
    await clearVerificationData();
    console.log('✅ Account creation cache cleared');
  } catch (error) {
    console.error('Error clearing account creation cache:', error);
    throw error;
  }
}

