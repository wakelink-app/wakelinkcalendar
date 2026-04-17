import { createClient } from '@supabase/supabase-js';
import AsyncStorage from '@react-native-async-storage/async-storage';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

// TODO: Replace with your actual Supabase URL and anon key
// These should come from environment variables in production
const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL || 'https://your-project.supabase.co';
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || 'your-anon-key';

// Debug: Log what we're getting (only in development)
if (__DEV__) {
  console.log('🔍 Supabase Config Check:');
  console.log('  URL from env:', process.env.EXPO_PUBLIC_SUPABASE_URL ? '✅ Set' : '❌ Not set');
  console.log('  Key from env:', process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ? '✅ Set' : '❌ Not set');
  console.log('  Using URL:', SUPABASE_URL.substring(0, 30) + '...');
  console.log('  Using Key:', SUPABASE_ANON_KEY.substring(0, 20) + '...');
}

// Validate configuration
const isConfigured = 
  SUPABASE_URL !== 'https://your-project.supabase.co' && 
  SUPABASE_URL !== 'https://your-project-id.supabase.co' &&
  SUPABASE_ANON_KEY !== 'your-anon-key' &&
  SUPABASE_URL.startsWith('https://') &&
  SUPABASE_ANON_KEY.length > 20;

if (!isConfigured) {
  console.warn(
    '⚠️ Supabase is not configured. Please set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in your .env file.\n' +
    'See SETUP.md or BACKEND_SETUP.md for instructions.'
  );
}

// Create Supabase client with AsyncStorage for session persistence
// This ensures users stay logged in across app restarts
export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    storage: AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

// Helper to check if Supabase is configured
export function isSupabaseConfigured(): boolean {
  return isConfigured;
}

