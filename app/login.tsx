/**
 * LOGIN SCREEN - NEW VERSION
 * 
 * This is the ONLY login screen. It uses:
 * - Social login buttons (Email, Google)
 * - EmailLoginBottomSheet component for email/password input
 * 
 * DO NOT add inline email/password inputs here.
 * All email login goes through the bottom sheet.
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
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { Theme } from '../constants/Theme';
import { alert } from '../utils/alert';
import { WaveAnimation } from '../components/WaveAnimation';
import { EmailLoginBottomSheet } from '../components/EmailLoginBottomSheet';
import { useRouter } from 'expo-router';
import { supabase } from '../utils/supabase';
import { isValidEmail } from '../utils/validation';
import { updateUserProfile } from '../services/profileService';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getUserStorageKey } from '../utils/auth';
import { setCachedOwnerStatus } from '../utils/ownerStatusCache';
import { s, ms, hit } from '../utils/scale';
import * as WebBrowser from 'expo-web-browser';
import {
  getGoogleSupabaseOAuthRedirectUri,
  warnIfGoogleSignInOAuthEnvLooksWrong,
} from '../constants/googleSignIn';
import { triggerLightPress } from '../utils/haptics';
import { generateUniqueUsername } from '../utils/usernameGenerator';

// Complete any pending auth sessions
WebBrowser.maybeCompleteAuthSession();

const OWNER_STATUS_KEY = 'owner_online_status';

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

export default function LoginScreen() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [socialLoading, setSocialLoading] = useState<string | null>(null);
  const [showEmailForm, setShowEmailForm] = useState(false);

  // Debug: Log loading states on render
  useEffect(() => {
    console.log('[Login] Loading states:', { loading, socialLoading, showEmailForm });
  }, [loading, socialLoading, showEmailForm]);

  // Track if email login is in progress to avoid duplicate post-login calls
  const emailLoginInProgressRef = useRef(false);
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

  // Check for existing session on mount and listen for auth state changes
  useEffect(() => {
    // Check if user is already logged in on mount
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) {
        console.log('[Login] Already has session, navigating to app');
        router.replace('/(tabs)');
      }
    });

    // Listen for auth state changes (OAuth completion, sign in, etc.)
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event, session) => {
      console.log('[Auth] State change event:', event);
      console.log('[Auth] Session exists:', !!session);
      console.log('[Auth] User ID:', session?.user?.id ?? 'null');
      console.log('[Auth] User email:', session?.user?.email ?? 'null');
      
      // Handle SIGNED_IN event (OAuth or email/password login)
      if (event === 'SIGNED_IN' && session && session.user) {
        const userId = session.user.id;
        const user = session.user;
        
        // Only run post-login for OAuth (email login handles itself)
        if (!emailLoginInProgressRef.current) {
          // Check if OAuth navigation was already handled (to prevent duplicate navigation)
          if (oauthNavigationHandledRef.current) {
            console.log('[Login] OAuth navigation already handled, skipping duplicate');
            return;
          }
          
          console.log('[Login] ✅ OAuth sign-in detected in auth listener');
          
          // Mark as handled to prevent duplicate navigation
          oauthNavigationHandledRef.current = true;
          
          // Clear any social loading state since OAuth completed successfully
          setSocialLoading(null);
          
          // Navigate immediately - don't wait for anything
          console.log('[Login] ✅ Navigating to /(tabs)/profile immediately');
          try {
            router.replace('/(tabs)/profile');
            console.log('[Login] ✅ router.replace executed');
          } catch (error) {
            console.error('[Login] router.replace error:', JSON.stringify(error, null, 2));
            // Fallback
            try {
              router.push('/(tabs)/profile');
              console.log('[Login] ✅ router.push executed as fallback');
            } catch (pushError) {
              console.error('[Login] router.push also failed:', JSON.stringify(pushError, null, 2));
            }
          }
          
          // Handle OAuth profile in background (non-blocking)
          console.log('[Login] Handling OAuth profile in background...');
          handleOAuthProfile(user).catch((error) => {
            console.error('[Login] Error handling OAuth profile:', error);
            // Continue anyway - don't block navigation
          });
          
          // Run post-login logic in background (non-blocking)
          handlePostLogin(userId).catch((error) => {
            console.error('[Login] Error in post-login from auth listener:', error);
          });
        } else {
          // Email login is handling post-login itself, just reset the flag
          console.log('[Login] Email login detected, skipping post-login (already handled)');
          emailLoginInProgressRef.current = false;
        }
      } else if (event === 'SIGNED_OUT') {
        // User signed out, clear loading states and reset flags
        console.log('[Login] User signed out');
        setSocialLoading(null);
        emailLoginInProgressRef.current = false;
        oauthNavigationHandledRef.current = false;
      } else if (event === 'TOKEN_REFRESHED' && session && session.user) {
        // Token refreshed, but this is not a new sign-in
        console.log('[Login] Token refreshed');
      } else if (event === 'INITIAL_SESSION') {
        // Initial session check - this is normal on app start
        console.log('[Login] Initial session check:', session ? 'has session' : 'no session');
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [router]);

  const handleSignIn = async () => {
    if (!email.trim()) {
      alert('Error', 'Please enter your email');
      return;
    }

    if (!isValidEmail(email.trim())) {
      alert('Invalid Email', 'Please enter a valid email address');
      return;
    }

    if (!password.trim()) {
      alert('Error', 'Please enter your password');
      return;
    }

    try {
      setLoading(true);
      emailLoginInProgressRef.current = true; // Mark email login as in progress
      
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password: password.trim(),
      });

      if (error) throw error;

      if (data.session) {
        const userId = data.session.user.id;
        
        // Navigate immediately, then run post-login setup
        router.replace('/(tabs)/profile');
        handlePostLogin(userId).catch((error) => {
          console.error('[Login] Error in post-login:', error);
        });
      }
    } catch (error: any) {
      emailLoginInProgressRef.current = false; // Reset on error
      alert('Error', error.message || 'Failed to sign in');
    } finally {
      setLoading(false);
    }
  };

  // Shared post-login logic for OAuth and email/password
  const handlePostLogin = async (userId: string) => {
    // Set owner status to offline on login (user must manually turn it on)
    try {
      setCachedOwnerStatus(false);
      const statusKey = await getUserStorageKey(OWNER_STATUS_KEY);
      await AsyncStorage.removeItem(statusKey);
      await updateUserProfile({ online_status: false });
    } catch (error) {
      if (__DEV__) {
        console.error('Error setting offline status on login:', error);
      }
      setCachedOwnerStatus(false);
    }
    
    // Bootstrap user data
    const { bootstrapUserData } = await import('../services/bootstrapService');
    bootstrapUserData(userId).catch((error) => {
      if (__DEV__) {
        console.error('Error bootstrapping user data after login:', error);
      }
    });
    
    // Set sign-in flag
    await AsyncStorage.setItem('fromSignIn', 'true');
    
    // Note: Navigation is handled immediately after session creation in OAuth flow
    // This function just handles post-login setup (bootstrap, owner status, etc.)
    console.log('[Login] Post-login setup completed');
  };


  const handleSocialSignIn = async (provider: 'google') => {
    setSocialLoading(provider);
    let oauthTimeoutId: NodeJS.Timeout | null = null;
    
    try {
      warnIfGoogleSignInOAuthEnvLooksWrong();

      // Must match Google Cloud + Supabase redirect allowlists exactly (see constants/googleSignIn.ts).
      const redirectUrl = getGoogleSupabaseOAuthRedirectUri();

      console.log(`[OAuth] ${provider} - Using redirect URL:`, redirectUrl);
      console.log(`[OAuth] ${provider} - Redirect URL must match exactly in:`);
      console.log(`  - Google Cloud Console → Authorized redirect URIs`);
      console.log(`  - Supabase Dashboard → Auth → URL Configuration`);
      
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
        console.error(`[OAuth] ${provider} - Error details:`, JSON.stringify(error, null, 2));
        
        // Check if it's a redirect URI error
        if (error.message?.includes('redirect') || error.message?.includes('redirect_uri')) {
          console.error(`[OAuth] ${provider} - Redirect URI error detected!`);
          console.error(`[OAuth] ${provider} - Make sure '${redirectUrl}' is configured in:`);
          console.error(`  1. Google Cloud Console → Credentials → OAuth 2.0 Client → Authorized redirect URIs`);
          console.error(`  2. Supabase Dashboard → Authentication → URL Configuration → Redirect URLs`);
        }
        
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
        console.log(`[OAuth] ${provider} - Login cancelled by user`);
        setSocialLoading(null);
        return;
      }
      
      // Check if the result is a redirect result with URL (type === 'success' means redirect happened)
      if (result.type === 'success' && 'url' in result) {
        const redirectUrl = result.url;
        console.log(`[OAuth] ${provider} - Redirect result contains URL:`, redirectUrl);
        
        // Check for OAuth params in fragment (#access_token=...) or query (?code=...)
        const hasFragmentParams = redirectUrl.includes('#access_token=') || redirectUrl.includes('#code=');
        const hasQueryParams = redirectUrl.includes('?code=') || redirectUrl.includes('?access_token=');
        const hasError = redirectUrl.includes('error=');
        
        if (hasError) {
          // Extract error from fragment or query
          const errorMatch = redirectUrl.match(/[?#]error=([^&?#]+)/);
          if (errorMatch) {
            const error = decodeURIComponent(errorMatch[1]);
            console.error(`[OAuth] ${provider} - OAuth error in redirect:`, error);
            setSocialLoading(null);
            alert('Login Failed', `OAuth error: ${error}`);
            return;
          }
        }
        
        // Handle fragment-based OAuth (access_token and refresh_token in # fragment)
        if (hasFragmentParams) {
          console.log(`[OAuth] ${provider} - Processing OAuth callback from fragment params...`);
          const params = parseFragmentParams(redirectUrl);
          console.log(`[OAuth] ${provider} - Parsed fragment params:`, Object.keys(params));
          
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
                alert('Login Failed', sessionError.message || 'Failed to complete login');
                return;
              }
              
              if (sessionData.session) {
                console.log(`[OAuth] ${provider} - ✅ Session set successfully from fragment params`);
                console.log(`[OAuth] ${provider} - User ID:`, sessionData.session.user.id);
                
                // Clear loading state immediately
                setSocialLoading(null);
                
                // Mark OAuth navigation as handled to prevent duplicate from auth listener
                oauthNavigationHandledRef.current = true;
                
                // Verify session is actually set before navigating
                const { data: { session: verifySession } } = await supabase.auth.getSession();
                if (!verifySession) {
                  console.error(`[OAuth] ${provider} - Session verification failed, retrying...`);
                  // Retry after a brief delay
                  setTimeout(() => {
                    router.replace('/(tabs)/profile');
                  }, 200);
                } else {
                  console.log(`[OAuth] ${provider} - Session verified, navigating to profile page...`);
                  // Navigate immediately using requestAnimationFrame to ensure React has processed
                  requestAnimationFrame(() => {
                    router.replace('/(tabs)/profile');
                  });
                }
                
                // Run post-login setup in background (non-blocking)
                const userId = sessionData.session.user.id;
                handlePostLogin(userId).catch((error) => {
                  console.error(`[OAuth] ${provider} - Error in post-login:`, error);
                });
                return;
              } else {
                console.error(`[OAuth] ${provider} - setSession returned no session`);
                setSocialLoading(null);
                alert('Login Failed', 'Failed to create session');
                return;
              }
            } catch (err: any) {
              console.error(`[OAuth] ${provider} - Exception setting session:`, err);
              setSocialLoading(null);
              alert('Login Failed', err.message || 'Failed to complete login');
              return;
            }
          } else if (params.code) {
            // Fallback: if there's a code in fragment, exchange it
            console.log(`[OAuth] ${provider} - Found code in fragment, exchanging...`);
            try {
              const { data: sessionData, error: exchangeError } = await supabase.auth.exchangeCodeForSession(params.code);
              if (exchangeError) {
                console.error(`[OAuth] ${provider} - Error exchanging code:`, exchangeError);
                setSocialLoading(null);
                alert('Login Failed', exchangeError.message || 'Failed to complete login');
                return;
              }
              if (sessionData.session) {
                console.log(`[OAuth] ${provider} - ✅ Session created from code exchange`);
                
                // Clear loading state immediately
                setSocialLoading(null);
                
                // Verify session is actually set before navigating
                const { data: { session: verifySession } } = await supabase.auth.getSession();
                if (!verifySession) {
                  console.error(`[OAuth] ${provider} - Session verification failed, retrying...`);
                  setTimeout(() => {
                    router.replace('/(tabs)/profile');
                  }, 200);
                } else {
                  console.log(`[OAuth] ${provider} - Session verified, navigating to profile page...`);
                  requestAnimationFrame(() => {
                    router.replace('/(tabs)/profile');
                  });
                }
                
                // Run post-login setup in background (non-blocking)
                const userId = sessionData.session.user.id;
                handlePostLogin(userId).catch((error) => {
                  console.error(`[OAuth] ${provider} - Error in post-login:`, error);
                });
                return;
              }
            } catch (err: any) {
              console.error(`[OAuth] ${provider} - Exception exchanging code:`, err);
              setSocialLoading(null);
              alert('Login Failed', err.message || 'Failed to complete login');
              return;
            }
          } else {
            console.error(`[OAuth] ${provider} - Fragment params missing access_token/refresh_token or code`);
            console.error(`[OAuth] ${provider} - Available params:`, Object.keys(params));
            setSocialLoading(null);
            alert('Login Failed', 'OAuth response missing required tokens');
            return;
          }
        }
        // Handle query-based OAuth (?code=...)
        else if (hasQueryParams) {
          console.log(`[OAuth] ${provider} - Processing OAuth callback from query params...`);
          const codeMatch = redirectUrl.match(/[?&]code=([^&?#]+)/);
          
          if (codeMatch) {
            const code = decodeURIComponent(codeMatch[1]);
            console.log(`[OAuth] ${provider} - Extracted code, exchanging for session...`);
            try {
              const { data: sessionData, error: exchangeError } = await supabase.auth.exchangeCodeForSession(code);
              if (exchangeError) {
                console.error(`[OAuth] ${provider} - Error exchanging code:`, exchangeError);
                setSocialLoading(null);
                alert('Login Failed', exchangeError.message || 'Failed to complete login');
                return;
              }
              if (sessionData.session) {
                console.log(`[OAuth] ${provider} - ✅ Session created successfully from code exchange`);
                
                // Clear loading state immediately
                setSocialLoading(null);
                
                // Verify session is actually set before navigating
                const { data: { session: verifySession } } = await supabase.auth.getSession();
                if (!verifySession) {
                  console.error(`[OAuth] ${provider} - Session verification failed, retrying...`);
                  setTimeout(() => {
                    router.replace('/(tabs)/profile');
                  }, 200);
                } else {
                  console.log(`[OAuth] ${provider} - Session verified, navigating to profile page...`);
                  requestAnimationFrame(() => {
                    router.replace('/(tabs)/profile');
                  });
                }
                
                // Run post-login setup in background (non-blocking)
                const userId = sessionData.session.user.id;
                handlePostLogin(userId).catch((error) => {
                  console.error(`[OAuth] ${provider} - Error in post-login:`, error);
                });
                return;
              }
            } catch (err: any) {
              console.error(`[OAuth] ${provider} - Exception exchanging code:`, err);
              setSocialLoading(null);
              alert('Login Failed', err.message || 'Failed to complete login');
              return;
            }
          }
        } else {
          console.log(`[OAuth] ${provider} - Redirect URL does not contain OAuth params (checked both # and ?):`, redirectUrl);
          console.log(`[OAuth] ${provider} - Waiting for deep link event...`);
        }
      } else {
        console.log(`[OAuth] ${provider} - Result type: ${result.type}, no URL in result`);
        console.log(`[OAuth] ${provider} - Waiting for deep link event from Linking API...`);
      }
      
      // For 'dismiss' or 'success', wait a moment for deep link to be processed
      // Then check if we have a session
      setTimeout(async () => {
        const { data: { session } } = await supabase.auth.getSession();
        if (session && session.user) {
          console.log(`[OAuth] ${provider} - Session found after browser close, clearing loading`);
          setSocialLoading(null);
        } else {
          console.log(`[OAuth] ${provider} - No session yet, waiting for deep link...`);
          // Set a longer timeout to wait for deep link processing
          oauthTimeoutId = setTimeout(async () => {
            // Only clear if still loading (auth state listener would have cleared it on success)
            if (socialLoading === provider) {
              const { data: { session: finalSession } } = await supabase.auth.getSession();
              if (!finalSession) {
                // No session after timeout - OAuth didn't complete
                console.error(`[OAuth] ${provider} - Login did not complete after timeout`);
                setSocialLoading(null);
                alert(
                  'Login Timeout',
                  'The login process did not complete. Please check your console logs and try again.',
                );
              } else {
                // Session exists but loading wasn't cleared - clear it now
                console.log(`[OAuth] ${provider} - Session found after timeout, clearing loading`);
                setSocialLoading(null);
              }
            }
          }, 8000); // 8 second safety timeout after initial check
        }
      }, 1000); // Wait 1 second for deep link to process
      
    } catch (error: any) {
      console.error(`[OAuth] ${provider} - Error:`, error);
      if (oauthTimeoutId) {
        clearTimeout(oauthTimeoutId);
      }
      setSocialLoading(null);
      alert('Login failed', String(error?.message ?? error));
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
            <Text style={styles.headerTitle}>Log In</Text>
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
                    console.log('Pressed Google');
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

              <View style={styles.signupPrompt}>
                <Text style={styles.signupPromptText}>Don't have an account? </Text>
                <TouchableOpacity
                  onPress={() => router.push('/signup')}
                  activeOpacity={0.7}
                >
                  <Text style={styles.signupLink}>Sign Up</Text>
                </TouchableOpacity>
              </View>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>

        <EmailLoginBottomSheet
          visible={showEmailForm}
          onClose={() => setShowEmailForm(false)}
          email={email}
          password={password}
          showPassword={showPassword}
          loading={loading}
          onEmailChange={setEmail}
          onPasswordChange={setPassword}
          onTogglePasswordVisibility={() => setShowPassword(!showPassword)}
          onForgotPassword={() => {
            setShowEmailForm(false);
            router.push('/forgot-password');
          }}
          onLogin={handleSignIn}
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
  signupPrompt: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: s(40),
  },
  signupPromptText: {
    fontSize: ms(14),
    color: Theme.colors.textSecondary,
    opacity: 0.9,
    lineHeight: ms(14) * 1.4,
  },
  signupLink: {
    fontSize: ms(14),
    fontWeight: '600',
    color: Theme.colors.primaryBlue,
    lineHeight: ms(14) * 1.3,
  },
});
