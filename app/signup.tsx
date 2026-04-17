/**
 * SIGNUP SCREEN - NEW VERSION
 * 
 * This is the ONLY signup screen. It uses:
 * - Social login buttons (Email, Google)
 * - EmailSignupBottomSheet component for email/username/phone/password input
 * 
 * DO NOT add inline email/password inputs here.
 * All email signup goes through the bottom sheet.
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  InteractionManager,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { Theme } from '../constants/Theme';
import { alert } from '../utils/alert';
import { WaveAnimation } from '../components/WaveAnimation';
import { EmailSignupBottomSheet } from '../components/EmailSignupBottomSheet';
import { useRouter } from 'expo-router';
import { generateVerificationCode, storeVerificationCode } from '../utils/verification';
import { sendVerificationEmail } from '../services/emailService';
import { isValidEmail, isValidPhoneNumber, formatPhoneNumber } from '../utils/validation';
import { checkUsernameAvailability, checkEmailAvailability, updateUserProfile } from '../services/profileService';
import { s, ms, hit } from '../utils/scale';
import { triggerLightPress } from '../utils/haptics';
import { supabase } from '../utils/supabase';
import * as WebBrowser from 'expo-web-browser';
import {
  getGoogleSupabaseOAuthRedirectUri,
  warnIfGoogleSignInOAuthEnvLooksWrong,
} from '../constants/googleSignIn';
import { generateUniqueUsername } from '../utils/usernameGenerator';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getUserStorageKey } from '../utils/auth';
import { setCachedOwnerStatus } from '../utils/ownerStatusCache';

const OWNER_STATUS_KEY = 'owner_online_status';

// Complete any pending auth sessions
WebBrowser.maybeCompleteAuthSession();

// Helper to parse OAuth params from URL fragment (#access_token=...&refresh_token=...)
const parseFragmentParams = (url: string): Record<string, string> => {
  const hashIndex = url.indexOf("#");
  if (hashIndex === -1) return {};

  const fragment = url.slice(hashIndex + 1); // after #
  const pairs = fragment.split("&");
  const params: Record<string, string> = {};

  for (const pair of pairs) {
    const [k, v] = pair.split("=");
    if (!k) continue;
    params[decodeURIComponent(k)] = decodeURIComponent(v ?? "");
  }

  return params;
};

export default function SignupScreen() {
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [socialLoading, setSocialLoading] = useState<string | null>(null);
  const [showEmailForm, setShowEmailForm] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [isCheckingEmail, setIsCheckingEmail] = useState(false);
  const emailCheckTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Check email availability in real-time with debounce
  useEffect(() => {
    // Clear previous timeout
    if (emailCheckTimeoutRef.current) {
      clearTimeout(emailCheckTimeoutRef.current);
    }

    // Reset error when email is empty
    if (!email.trim()) {
      setEmailError(null);
      setIsCheckingEmail(false);
      return;
    }

    // Only check if email format is valid
    if (!isValidEmail(email.trim())) {
      setEmailError(null);
      setIsCheckingEmail(false);
      return;
    }

    // Debounce the email check (wait 500ms after user stops typing)
    setIsCheckingEmail(true);
    emailCheckTimeoutRef.current = setTimeout(async () => {
      try {
        const emailCheck = await checkEmailAvailability(email.trim());
        if (!emailCheck.available) {
          setEmailError('already in use');
        } else {
          setEmailError(null);
        }
      } catch (error) {
        console.error('Error checking email:', error);
        setEmailError(null); // Don't show error on check failure
      } finally {
        setIsCheckingEmail(false);
      }
    }, 500);

    // Cleanup timeout on unmount
    return () => {
      if (emailCheckTimeoutRef.current) {
        clearTimeout(emailCheckTimeoutRef.current);
      }
    };
  }, [email]);

  // Track if OAuth navigation has been handled to prevent duplicate navigation
  const oauthNavigationHandledRef = useRef(false);

  // Helper function to directly upsert profile (no trigger dependency)
  const handleOAuthProfile = async (user: any) => {
    const userId = user.id;
    const email = user.email || user.user_metadata?.email || '';
    console.log('[OAuth] Starting profile handling');
    console.log('[OAuth] User ID:', userId);
    console.log('[OAuth] Email:', email);
    
    // Check if profile exists first
    const { data: existingProfile, error: selectError } = await supabase
      .from('user_profiles')
      .select('username, email, full_name')
      .eq('id', userId)
      .maybeSingle();
    
    if (selectError && selectError.code !== 'PGRST116') {
      console.error('[OAuth] Select error:', JSON.stringify(selectError, null, 2));
    }
    
    console.log('[OAuth] Existing profile:', existingProfile ? 'found' : 'not found');
    
    // If profile exists with username and email, ensure full_name is set
    if (existingProfile && existingProfile.username && existingProfile.email) {
      console.log('[OAuth] Existing user detected');
      if (!existingProfile.full_name) {
        const fullName = user.user_metadata?.full_name || user.user_metadata?.name || 'User';
        const { error: updateError } = await supabase
          .from('user_profiles')
          .update({ full_name: fullName })
          .eq('id', userId);
        
        if (updateError) {
          console.error('[OAuth] Update full_name error:', JSON.stringify(updateError, null, 2));
        } else {
          console.log('[OAuth] Updated existing profile with full_name');
        }
      }
      return; // Existing user, profile is ready
    }
    
    // New user or incomplete profile - generate username and upsert directly
    console.log('[OAuth] New user or incomplete profile, creating/updating...');
    try {
      const randomUsername = await generateUniqueUsername();
      console.log('[OAuth] Generated username:', randomUsername);
      
      const fullName = user.user_metadata?.full_name || user.user_metadata?.name || 'User';
      const phoneNumber = user.user_metadata?.phone_number || null;
      const photoUrl = user.user_metadata?.avatar_url || user.user_metadata?.picture || null;
      
      const profileData: any = {
        id: userId,
        email: email,
        username: randomUsername,
        full_name: fullName,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      
      if (phoneNumber) profileData.phone_number = phoneNumber;
      if (photoUrl) profileData.photo_url = photoUrl;
      
      console.log('[OAuth] Upserting profile with:', { email, username: randomUsername, full_name: fullName });
      
      // Direct upsert - no trigger dependency
      const { data: upsertedProfile, error: upsertError } = await supabase
        .from('user_profiles')
        .upsert(profileData, { onConflict: 'id' })
        .select()
        .single();
      
      if (upsertError) {
        console.error('[OAuth] Upsert error:', JSON.stringify(upsertError, null, 2));
        throw upsertError;
      }
      
      console.log('[OAuth] Profile upserted successfully:', upsertedProfile?.id);
      
      // Verify profile exists with retry logic
      let verified = false;
      for (let i = 0; i < 3; i++) {
        const { data: verifyData, error: verifyError } = await supabase
          .from('user_profiles')
          .select('*')
          .eq('id', userId)
          .single();
        
        if (verifyError) {
          if (verifyError.code === 'PGRST116') {
            // No rows found, retry
            console.log(`[OAuth] Profile verification attempt ${i + 1}/3: not found, retrying...`);
            if (i < 2) {
              await new Promise(resolve => setTimeout(resolve, 300));
              continue;
            }
          } else {
            console.error('[OAuth] Verify select error:', JSON.stringify(verifyError, null, 2));
          }
        } else if (verifyData) {
          verified = true;
          console.log('[OAuth] Profile verified successfully');
          break;
        }
      }
      
      if (!verified) {
        console.warn('[OAuth] Profile verification failed, but continuing...');
      }
    } catch (error) {
      console.error('[OAuth] Error in profile handling:', JSON.stringify(error, null, 2));
      // Don't throw - continue with navigation anyway
    }
  };

  // Shared post-login logic for OAuth signup (same as login page)
  const handlePostLogin = async (userId: string) => {
    // Set owner status to offline on signup (user must manually turn it on)
    try {
      setCachedOwnerStatus(false);
      const statusKey = await getUserStorageKey(OWNER_STATUS_KEY);
      await AsyncStorage.removeItem(statusKey);
      await updateUserProfile({ online_status: false });
    } catch (error) {
      if (__DEV__) {
        console.error('Error setting offline status on signup:', error);
      }
      setCachedOwnerStatus(false);
    }
    
    // Bootstrap user data
    const { bootstrapUserData } = await import('../services/bootstrapService');
    bootstrapUserData(userId).catch((error) => {
      if (__DEV__) {
        console.error('Error bootstrapping user data after signup:', error);
      }
    });
    
    // Set sign-in flag
    await AsyncStorage.setItem('fromSignIn', 'true');
    
    console.log('[Signup] Post-login setup completed');
  };

  // Listen for auth state changes (OAuth completion, sign in, etc.)
  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      console.log('[Signup] Auth state change event:', event);
      console.log('[Signup] Session exists:', !!session);
      
      // Handle SIGNED_IN event (OAuth signup/login)
      if (event === 'SIGNED_IN' && session && session.user) {
        const userId = session.user.id;
        const user = session.user;
        
        // Check if OAuth navigation was already handled (to prevent duplicate navigation)
        if (oauthNavigationHandledRef.current) {
          console.log('[Signup] OAuth navigation already handled, skipping duplicate');
          return;
        }
        
        console.log('[Signup] ✅ OAuth sign-in detected in auth listener');
        
        // Mark as handled to prevent duplicate navigation
        oauthNavigationHandledRef.current = true;
        
        // Clear any social loading state since OAuth completed successfully
        setSocialLoading(null);
        
        // Navigate immediately - don't wait for anything
        console.log('[Signup] ✅ Navigating to /(tabs)/profile immediately');
        try {
          router.replace('/(tabs)/profile');
          console.log('[Signup] ✅ router.replace executed');
        } catch (error) {
          console.error('[Signup] router.replace error:', JSON.stringify(error, null, 2));
          // Fallback
          try {
            router.push('/(tabs)/profile');
            console.log('[Signup] ✅ router.push executed as fallback');
          } catch (pushError) {
            console.error('[Signup] router.push also failed:', JSON.stringify(pushError, null, 2));
          }
        }
        
        // Handle OAuth profile in background (non-blocking)
        console.log('[Signup] Handling OAuth profile in background...');
        handleOAuthProfile(user).catch((error) => {
          console.error('[Signup] Error handling OAuth profile:', error);
          // Continue anyway - don't block navigation
        });
        
        // Run post-login logic in background (non-blocking)
        handlePostLogin(userId).catch((error) => {
          console.error('[Signup] Error in post-login from auth listener:', error);
        });
      } else if (event === 'SIGNED_OUT') {
        // User signed out, clear loading states and reset flags
        console.log('[Signup] User signed out');
        setSocialLoading(null);
        oauthNavigationHandledRef.current = false;
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [router]);

  const handleSocialSignIn = async (provider: 'google') => {
    setSocialLoading(provider);
    let oauthTimeoutId: NodeJS.Timeout | null = null;
    
    try {
      warnIfGoogleSignInOAuthEnvLooksWrong();

      const redirectUrl = getGoogleSupabaseOAuthRedirectUri();

      console.log(`[OAuth] ${provider} - Using redirect URL:`, redirectUrl);
      
      const providerConfig: Record<string, any> = {
        google: {
          provider: 'google',
          options: {
            redirectTo: redirectUrl,
            skipBrowserRedirect: false,
          },
        },
      };

      const config = providerConfig[provider];
      
      console.log(`[OAuth] ${provider} - Initiating OAuth sign-in...`);
      const { data, error } = await supabase.auth.signInWithOAuth(config);

      if (error) {
        console.error(`[OAuth] ${provider} - Supabase error:`, error);
        throw error;
      }

      if (!data?.url) {
        console.error(`[OAuth] ${provider} - No URL returned from Supabase`);
        throw new Error('No OAuth URL received from Supabase');
      }

      console.log(`[OAuth] ${provider} - Opening browser with URL...`);
      
      // Complete any pending auth sessions before starting new one
      WebBrowser.maybeCompleteAuthSession();
      
      // Open the OAuth browser session
      const result = await WebBrowser.openAuthSessionAsync(data.url, redirectUrl);
      
      // Complete the auth session after browser closes
      WebBrowser.maybeCompleteAuthSession();
      
      console.log(`[OAuth] ${provider} - Browser session result:`, JSON.stringify(result, null, 2));
      
      // Check result - if user cancelled, clear loading immediately
      if (result.type === 'cancel') {
        console.log(`[OAuth] ${provider} - Signup cancelled by user`);
        setSocialLoading(null);
        return;
      }
      
      // Check if the result is a redirect result with URL
      if (result.type === 'success' && 'url' in result) {
        const redirectUrl = result.url;
        console.log(`[OAuth] ${provider} - Redirect result contains URL:`, redirectUrl);
        
        // Check for OAuth params in fragment (#access_token=...) or query (?code=...)
        const hasFragmentParams = redirectUrl.includes('#access_token=') || redirectUrl.includes('#code=');
        const hasQueryParams = redirectUrl.includes('?code=') || redirectUrl.includes('?access_token=');
        const hasError = redirectUrl.includes('error=');
        
        if (hasError) {
          const errorMatch = redirectUrl.match(/[?#]error=([^&?#]+)/);
          if (errorMatch) {
            const error = decodeURIComponent(errorMatch[1]);
            console.error(`[OAuth] ${provider} - OAuth error in redirect:`, error);
            setSocialLoading(null);
            alert('Signup Failed', `OAuth error: ${error}`);
            return;
          }
        }
        
        // Handle fragment-based OAuth
        if (hasFragmentParams) {
          console.log(`[OAuth] ${provider} - Processing OAuth callback from fragment params...`);
          const params = parseFragmentParams(redirectUrl);
          
          if (params.access_token && params.refresh_token) {
            console.log(`[OAuth] ${provider} - Setting session with access_token and refresh_token...`);
            try {
              const { data: sessionData, error: sessionError } = await supabase.auth.setSession({
                access_token: params.access_token,
                refresh_token: params.refresh_token,
              });
              
              if (sessionError) {
                console.error(`[OAuth] ${provider} - Error setting session:`, sessionError);
                setSocialLoading(null);
                alert('Signup Failed', sessionError.message || 'Failed to complete signup');
                return;
              }
              
              if (sessionData.session) {
                console.log(`[OAuth] ${provider} - ✅ Session set successfully from fragment params`);
                
                setSocialLoading(null);
                oauthNavigationHandledRef.current = true;
                
                // Navigate immediately
                console.log(`[OAuth] ${provider} - ✅ Navigating to /(tabs)/profile immediately`);
                try {
                  router.replace('/(tabs)/profile');
                  console.log(`[OAuth] ${provider} - ✅ router.replace executed`);
                } catch (error) {
                  console.error(`[OAuth] ${provider} - router.replace error:`, JSON.stringify(error, null, 2));
                  try {
                    router.push('/(tabs)/profile');
                    console.log(`[OAuth] ${provider} - ✅ router.push executed`);
                  } catch (pushError) {
                    console.error(`[OAuth] ${provider} - router.push error:`, JSON.stringify(pushError, null, 2));
                  }
                }
                
                // Handle OAuth profile in background (non-blocking)
                const user = sessionData.session.user;
                handleOAuthProfile(user).catch((error) => {
                  console.error(`[OAuth] ${provider} - Error handling profile:`, error);
                  // Continue anyway
                });
                
                // Run post-login setup in background (non-blocking)
                handlePostLogin(user.id).catch((error) => {
                  console.error(`[OAuth] ${provider} - Error in post-login:`, error);
                });
                return;
              }
            } catch (err: any) {
              console.error(`[OAuth] ${provider} - Exception setting session:`, err);
              setSocialLoading(null);
              alert('Signup Failed', err.message || 'Failed to complete signup');
              return;
            }
          } else if (params.code) {
            try {
              const { data: sessionData, error: exchangeError } = await supabase.auth.exchangeCodeForSession(params.code);
              if (exchangeError) {
                console.error(`[OAuth] ${provider} - Error exchanging code:`, exchangeError);
                setSocialLoading(null);
                alert('Signup Failed', exchangeError.message || 'Failed to complete signup');
                return;
              }
              if (sessionData.session) {
                console.log(`[OAuth] ${provider} - ✅ Session created from code exchange`);
                setSocialLoading(null);
                oauthNavigationHandledRef.current = true;
                
                // Navigate immediately
                console.log(`[OAuth] ${provider} - ✅ Navigating to /(tabs)/profile immediately`);
                try {
                  router.replace('/(tabs)/profile');
                  console.log(`[OAuth] ${provider} - ✅ router.replace executed`);
                } catch (error) {
                  console.error(`[OAuth] ${provider} - router.replace error:`, JSON.stringify(error, null, 2));
                  try {
                    router.push('/(tabs)/profile');
                    console.log(`[OAuth] ${provider} - ✅ router.push executed`);
                  } catch (pushError) {
                    console.error(`[OAuth] ${provider} - router.push error:`, JSON.stringify(pushError, null, 2));
                  }
                }
                
                // Handle OAuth profile in background (non-blocking)
                const user = sessionData.session.user;
                handleOAuthProfile(user).catch((error) => {
                  console.error(`[OAuth] ${provider} - Error handling profile:`, error);
                  // Continue anyway
                });
                
                // Run post-login setup in background (non-blocking)
                handlePostLogin(user.id).catch((error) => {
                  console.error(`[OAuth] ${provider} - Error in post-login:`, error);
                });
                return;
              }
            } catch (err: any) {
              console.error(`[OAuth] ${provider} - Exception exchanging code:`, err);
              setSocialLoading(null);
              alert('Signup Failed', err.message || 'Failed to complete signup');
              return;
            }
          }
        }
        // Handle query-based OAuth
        else if (hasQueryParams) {
          console.log(`[OAuth] ${provider} - Processing OAuth callback from query params...`);
          const codeMatch = redirectUrl.match(/[?&]code=([^&?#]+)/);
          
          if (codeMatch) {
            const code = decodeURIComponent(codeMatch[1]);
            try {
              const { data: sessionData, error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);
              if (exchangeError) {
                console.error(`[OAuth] ${provider} - Error exchanging code:`, exchangeError);
                setSocialLoading(null);
                alert('Signup Failed', exchangeError.message || 'Failed to complete signup');
                return;
              }
              if (sessionData.session) {
                console.log(`[OAuth] ${provider} - ✅ Session created successfully from code exchange`);
                setSocialLoading(null);
                oauthNavigationHandledRef.current = true;
                
                // Navigate immediately
                console.log(`[OAuth] ${provider} - ✅ Navigating to /(tabs)/profile immediately`);
                try {
                  router.replace('/(tabs)/profile');
                  console.log(`[OAuth] ${provider} - ✅ router.replace executed`);
                } catch (error) {
                  console.error(`[OAuth] ${provider} - router.replace error:`, JSON.stringify(error, null, 2));
                  try {
                    router.push('/(tabs)/profile');
                    console.log(`[OAuth] ${provider} - ✅ router.push executed`);
                  } catch (pushError) {
                    console.error(`[OAuth] ${provider} - router.push error:`, JSON.stringify(pushError, null, 2));
                  }
                }
                
                // Handle OAuth profile in background (non-blocking)
                const user = sessionData.session.user;
                handleOAuthProfile(user).catch((error) => {
                  console.error(`[OAuth] ${provider} - Error handling profile:`, error);
                  // Continue anyway
                });
                
                // Run post-login setup in background (non-blocking)
                handlePostLogin(user.id).catch((error) => {
                  console.error(`[OAuth] ${provider} - Error in post-login:`, error);
                });
                return;
              }
            } catch (err: any) {
              console.error(`[OAuth] ${provider} - Exception exchanging code:`, err);
              setSocialLoading(null);
              alert('Signup Failed', err.message || 'Failed to complete signup');
              return;
            }
          }
        }
      }
      
      // Wait for deep link to be processed
      setTimeout(async () => {
        const { data: { session } } = await supabase.auth.getSession();
        if (session && session.user) {
          console.log(`[OAuth] ${provider} - Session found after browser close, clearing loading`);
          setSocialLoading(null);
        } else {
          oauthTimeoutId = setTimeout(async () => {
            if (socialLoading === provider) {
              const { data: { session: finalSession } } = await supabase.auth.getSession();
              if (!finalSession) {
                console.error(`[OAuth] ${provider} - Signup did not complete after timeout`);
                setSocialLoading(null);
                alert(
                  'Signup Timeout',
                  'The signup process did not complete. Please check your console logs and try again.',
                );
              } else {
                console.log(`[OAuth] ${provider} - Session found after timeout, clearing loading`);
                setSocialLoading(null);
              }
            }
          }, 8000);
        }
      }, 1000);
      
    } catch (error: any) {
      console.error(`[OAuth] ${provider} - Error:`, error);
      if (oauthTimeoutId) {
        clearTimeout(oauthTimeoutId);
      }
      setSocialLoading(null);
      alert('Signup failed', String(error?.message ?? error));
    }
  };

  const handleSignUp = async () => {
    if (!username.trim()) {
      alert('Error', 'Please enter a username');
      return;
    }

    if (!email.trim()) {
      alert('Error', 'Please enter your email');
      return;
    }

    if (!isValidEmail(email.trim())) {
      alert('Invalid Email', 'Please enter a valid email address');
      return;
    }

    if (!phoneNumber.trim()) {
      alert('Error', 'Please enter your phone number');
      return;
    }

    if (!isValidPhoneNumber(phoneNumber.trim())) {
      alert('Invalid Phone Number', 'Please enter a valid phone number (e.g., +1234567890 or (123) 456-7890)');
      return;
    }

    if (!password.trim()) {
      alert('Error', 'Please enter a password');
      return;
    }

    if (password.length < 6) {
      alert('Error', 'Password must be at least 6 characters');
      return;
    }

    // Don't proceed if email is already in use
    if (emailError === 'already in use') {
      return;
    }

    try {
      setLoading(true);

      // Final email check before proceeding (in case validation hasn't completed yet)
      const emailCheck = await checkEmailAvailability(email.trim());
      if (!emailCheck.available) {
        setEmailError('already in use');
        setLoading(false);
        return;
      }

      // Check username availability before proceeding
      const usernameCheck = await checkUsernameAvailability(username.trim());
      if (!usernameCheck.available) {
        alert('Username Taken', usernameCheck.error || 'This username is already taken. Please choose a different one.');
        setLoading(false);
        return;
      }
      
      // Generate verification code
      const verificationCode = generateVerificationCode();
      
      // Store verification code with expiration
      await storeVerificationCode(email.trim(), verificationCode);
      
      // Log code to console for debugging (only in dev mode)
      if (__DEV__) {
        console.log(
          '\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n' +
          `📧 VERIFICATION CODE FOR ${email.trim().toUpperCase()}:\n` +
          `   ${verificationCode}\n` +
          '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n'
        );
      }
      
      // Try to send email
      let emailSent = false;
      let emailError: string | null = null;
      try {
        emailSent = await sendVerificationEmail({
          email: email.trim(),
          code: verificationCode,
          username: username.trim().toLowerCase(),
        });
      } catch (error: any) {
        console.error('Email send error:', error);
        emailError = error.message || 'Unknown error';
      }

      // Only show alert if email failed to send
      if (!emailSent) {
        const errorMessage = emailError 
          ? `Error: ${emailError}\n\nYour verification code is:\n\n${verificationCode}\n\nCheck console logs for details.`
          : `We couldn't send the email. Your verification code is:\n\n${verificationCode}\n\nCheck console logs for email service configuration.`;
        
        alert(
          'Email Not Sent',
          errorMessage,
          [{ text: 'OK' }]
        );
      }
      // If email sent successfully, no alert - user should check their inbox

      // Close bottom sheet and navigate to verification page
      setShowEmailForm(false);
      router.push({
        pathname: '/verify-email',
        params: {
          email: email.trim(),
          username: username.trim(),
          phoneNumber: phoneNumber.trim(),
          password: password.trim(),
        },
      });
    } catch (error: any) {
      console.error('Error in signup:', error);
      alert('Error', error.message || 'Failed to send verification code');
      setLoading(false);
    }
  };

  return (
    <LinearGradient
      colors={Theme.gradients.miamiOcean as [string, string, string]}
      style={styles.container}
    >
      <SafeAreaView style={styles.safeArea}>
        <WaveAnimation />
        
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.keyboardView}
        >
          <View style={styles.header}>
            <TouchableOpacity
              style={styles.backButton}
              onPress={() => router.back()}
              activeOpacity={0.7}
            >
              <Ionicons name="arrow-back" size={s(24)} color={Theme.colors.textPrimary} />
            </TouchableOpacity>
            <Text style={styles.headerTitle}>Create Account</Text>
            <View style={styles.headerSpacer} />
          </View>

          <ScrollView
            style={styles.scrollView}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.formContainer}>
              <View style={styles.socialButtonsContainer}>
                <TouchableOpacity
                  style={[styles.socialButton, styles.emailButton, showEmailForm && styles.emailButtonActive]}
                  onPress={() => {
                    triggerLightPress();
                    setShowEmailForm(true);
                  }}
                  activeOpacity={0.8}
                  disabled={!!socialLoading}
                >
                  <Ionicons name="mail-outline" size={s(20)} color="#FFFFFF" />
                  <Text style={styles.socialButtonText}>Continue with Email</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.socialButton, socialLoading === 'google' && styles.socialButtonLoading]}
                  onPress={() => {
                    triggerLightPress();
                    handleSocialSignIn('google');
                  }}
                  activeOpacity={0.8}
                  disabled={!!socialLoading}
                >
                  {socialLoading === 'google' ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <Ionicons name="logo-google" size={s(20)} color="#FFFFFF" />
                      <Text style={styles.socialButtonText}>Continue with Google</Text>
                    </>
                  )}
                </TouchableOpacity>
              </View>

              <View style={styles.loginPrompt}>
                <Text style={styles.loginPromptText}>Already have an account? </Text>
                <TouchableOpacity
                  onPress={() => router.push('/login')}
                  activeOpacity={0.7}
                >
                  <Text style={styles.loginLink}>Log In</Text>
                </TouchableOpacity>
              </View>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>

        <EmailSignupBottomSheet
          visible={showEmailForm}
          onClose={() => setShowEmailForm(false)}
          email={email}
          username={username}
          phoneNumber={phoneNumber}
          password={password}
          showPassword={showPassword}
          loading={loading}
          emailError={emailError}
          isCheckingEmail={isCheckingEmail}
          onEmailChange={(text) => {
            setEmail(text);
            // Clear error when user starts typing again
            if (emailError) {
              setEmailError(null);
            }
          }}
          onUsernameChange={setUsername}
          onPhoneNumberChange={setPhoneNumber}
          onPasswordChange={setPassword}
          onTogglePasswordVisibility={() => setShowPassword(!showPassword)}
          onSignup={handleSignUp}
        />
      </SafeAreaView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
  keyboardView: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: s(32),
    paddingTop: s(24),
    paddingBottom: s(16),
  },
  backButton: {
    width: s(36),
    height: s(36),
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: ms(32),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.3,
    textAlign: 'center',
    flex: 1,
    lineHeight: ms(32) * 1.2,
  },
  headerSpacer: {
    width: s(36),
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: s(32),
    paddingTop: s(120),
    paddingBottom: s(120),
  },
  formContainer: {
    width: '100%',
  },
  socialButtonsContainer: {
    width: '100%',
    marginTop: s(40),
    marginBottom: s(32),
  },
  socialButton: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(16),
    borderWidth: s(1),
    borderColor: Theme.colors.glassBorder,
    paddingVertical: s(18),
    paddingHorizontal: s(24),
    marginBottom: s(12),
    minHeight: hit(56),
    gap: s(12),
  },
  socialButtonLoading: {
    opacity: 0.7,
  },
  emailButton: {
    backgroundColor: Theme.colors.primaryBlue,
    borderColor: Theme.colors.primaryBlue,
  },
  emailButtonActive: {
    backgroundColor: Theme.colors.secondaryBlue,
    borderColor: Theme.colors.secondaryBlue,
  },
  socialButtonText: {
    fontSize: ms(16),
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    letterSpacing: 0.2,
    lineHeight: ms(16) * 1.2,
  },
  loginPrompt: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: s(40),
  },
  loginPromptText: {
    fontSize: ms(14),
    color: Theme.colors.textSecondary,
    opacity: 0.9,
    lineHeight: ms(14) * 1.4,
  },
  loginLink: {
    fontSize: ms(14),
    fontWeight: '600',
    color: Theme.colors.primaryBlue,
    lineHeight: ms(14) * 1.3,
  },
});

