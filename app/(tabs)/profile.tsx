import React, { useState, useEffect, useRef } from 'react';
import Animated, { useSharedValue, useAnimatedStyle, withTiming, Easing } from 'react-native-reanimated';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Modal,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import Svg, { Path, Circle } from 'react-native-svg';
import * as ImagePicker from 'expo-image-picker';
import { Theme } from '../../constants/Theme';
import { alert } from '../../utils/alert';
import { WaveAnimation } from '../../components/WaveAnimation';
import { OrbitingRing, RING_TIERS } from '../../components/OrbitingRing';
import { ProfileSkeleton } from '../../components/SkeletonLoader';
import { rentalRequestService } from '../../services/rentalRequestService';
import { useRouter, useFocusEffect } from 'expo-router';
import { supabase } from '../../utils/supabase';
import type { Session } from '@supabase/supabase-js';
import { getUserProfile, updateProfilePhoto, updateProfileName, updateUserProfile } from '../../services/profileService';
import { preloadUpcomingRides } from '../../utils/upcomingRidesCache';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { uploadImageToStorage } from '../../utils/imageUpload';
import { getUserStorageKey } from '../../utils/auth';
import { setCachedOwnerStatus, getCachedOwnerStatus } from '../../utils/ownerStatusCache';
import { preloadLicenses, getCachedBoatingLicense, getCachedIdDocument } from '../../utils/licensesCache';
import { preloadSchedule, getCachedScheduleConfig } from '../../utils/scheduleCache';
import { shouldBeOnlineNow } from '../../utils/scheduleUtils';
import type { ScheduleConfig } from '../../utils/scheduleUtils';
import { preloadOwnerBookings } from '../../utils/ownerBookingsCache';
import { preloadLocation } from '../../utils/locationCache';
import { preloadPickupLocations } from '../../utils/pickupLocationsCache';
import {
  preloadProfile,
  getCachedProfile,
  getCachedTotalBookings,
  setCachedProfile,
  setCachedTotalBookings,
  updateCachedProfilePhoto,
  updateCachedProfileName,
  clearProfileCache,
  isProfileComplete,
} from '../../utils/profileCache';
import { clearLicensesCache } from '../../utils/licensesCache';
import { preloadPaymentMethods } from '../../utils/paymentMethodCache';
import { formatPhoneNumberAsTyping } from '../../utils/validation';
import { useScrollToTop } from '../../contexts/ScrollToTopContext';
import { useHapticPress } from '../../hooks/useHapticPress';
import { triggerLightPress } from '../../utils/haptics';
import { s, ms, hit } from '../../utils/scale';
import { preloadListings, clearListingsCache } from '../../utils/listingsCache';
import { useTabFirstEnterFade } from '../../hooks/useTabFirstEnterFade';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

const TOTAL_BOOKINGS_STORAGE_KEY = 'user_total_bookings';
const OWNER_STATUS_KEY = 'owner_online_status';

interface UserProfile {
  name: string;
  username: string | null;
  email: string;
  phoneNumber: string | null;
  photoUri: string | null;
}


export default function ProfileScreen() {
  const router = useRouter();
  const [session, setSession] = useState<Session | null>(null);
  // Track if we've checked the session yet to prevent showing "not signed in" prematurely
  const [sessionChecked, setSessionChecked] = useState(false);
  // Start with loading false - we'll check auth state immediately
  const [loading, setLoading] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [showAuthForm, setShowAuthForm] = useState(false);
  const [authMode, setAuthMode] = useState<'signup' | 'signin' | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  // Initialize state from cache immediately for instant display
  const [profile, setProfile] = useState<UserProfile | null>(getCachedProfile());
  const [editName, setEditName] = useState('');
  const [showEditModal, setShowEditModal] = useState(false);
  const [showPhotoViewer, setShowPhotoViewer] = useState(false);
  const [totalBookings, setTotalBookings] = useState(getCachedTotalBookings());
  const [sandboxMode, setSandboxMode] = useState(false);
  const [sandboxBookingCount, setSandboxBookingCount] = useState(0);
  const [showRingDropdown, setShowRingDropdown] = useState(false);
  const sandboxTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollViewRef = useRef<ScrollView>(null);
  const { registerScrollRef, registerScrollPosition } = useScrollToTop();
  const { tabShellAnimatedStyle } = useTabFirstEnterFade();
  
  // Fade-in animation for content - must be declared before any conditional returns
  const contentOpacity = useSharedValue(1);
  
  const contentAnimatedStyle = useAnimatedStyle(() => ({
    opacity: contentOpacity.value,
  }));

  useEffect(() => {
    registerScrollRef('profile', scrollViewRef);
  }, [registerScrollRef]);

  // Sandbox mode: revert to actual ring after 10 seconds untouched
  useEffect(() => {
    if (!sandboxMode) return;
    if (sandboxTimerRef.current) clearTimeout(sandboxTimerRef.current);
    sandboxTimerRef.current = setTimeout(() => {
      setSandboxMode(false);
      sandboxTimerRef.current = null;
    }, 10000);
    return () => {
      if (sandboxTimerRef.current) clearTimeout(sandboxTimerRef.current);
    };
  }, [sandboxMode, sandboxBookingCount]);

  // Sandbox mode: revert when user leaves and comes back to profile
  useFocusEffect(
    React.useCallback(() => {
      return () => {
        // On blur (navigating away) - reset sandbox
        setSandboxMode(false);
        setShowRingDropdown(false);
        if (sandboxTimerRef.current) {
          clearTimeout(sandboxTimerRef.current);
          sandboxTimerRef.current = null;
        }
      };
    }, [])
  );
  
  // Check if coming from sign in and trigger fade-in animation
  useEffect(() => {
    const checkAndAnimate = async () => {
      const fromSignIn = await AsyncStorage.getItem('fromSignIn');
      if (fromSignIn === 'true') {
        // Clear the flag
        await AsyncStorage.removeItem('fromSignIn');
        
        // Set initial opacity to 0
        contentOpacity.value = 0;
        
        // Small delay to ensure initial value is set, then animate
        requestAnimationFrame(() => {
          contentOpacity.value = withTiming(1, {
            duration: 400,
            easing: Easing.out(Easing.ease),
          });
        });
      }
    };
    
    checkAndAnimate();
  }, []);

  // Preload upcoming rides in background when profile page loads
  useEffect(() => {
    // Only preload if user is logged in
    if (session && profile) {
      preloadUpcomingRides().catch(() => {
        // Silent fail - preloading is not critical
      });
    }
  }, [session, profile]);

  // Enforce schedule when profile page loads (so owner-hub has correct status)
  const enforceSchedule = async () => {
    try {
      const scheduleConfig = getCachedScheduleConfig();
      if (!scheduleConfig || !scheduleConfig.enabled) {
        return; // No schedule or schedule disabled
      }

      const currentStatus = getCachedOwnerStatus();
      if (currentStatus === null) {
        return; // Status not loaded yet
      }

      const shouldBeOnline = shouldBeOnlineNow(scheduleConfig, currentStatus);
      
      // If schedule says we should be different, update status
      if (shouldBeOnline !== currentStatus) {
        if (__DEV__) {
          console.log('[Profile] Enforcing schedule:', {
            current: currentStatus,
            shouldBe: shouldBeOnline,
            config: scheduleConfig,
          });
        }

        // Update cache immediately
        setCachedOwnerStatus(shouldBeOnline);

        // Update AsyncStorage
        try {
          const statusKey = await getUserStorageKey(OWNER_STATUS_KEY);
          await AsyncStorage.setItem(statusKey, shouldBeOnline ? 'true' : 'false');
        } catch (error) {
          if (__DEV__) {
            console.error('[Profile] Error saving status to storage:', error);
          }
        }

        // Update Supabase in background
        updateUserProfile({ online_status: shouldBeOnline }).catch((error) => {
          if (__DEV__) {
            console.error('[Profile] Error updating status in Supabase:', error);
          }
        });
      }
    } catch (error) {
      if (__DEV__) {
        console.error('[Profile] Error enforcing schedule:', error);
      }
    }
  };

  // Preload profile and licenses data when screen loads
  useEffect(() => {
    // Check auth state first to see if we have a session
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setSessionChecked(true); // Mark that we've checked the session
      
      // If we have cached data, show it immediately
      const cachedProfileData = getCachedProfile();
      const cachedBookings = getCachedTotalBookings();
      if (cachedProfileData) {
        setProfile(cachedProfileData);
        setEditName(cachedProfileData.name);
      }
      setTotalBookings(cachedBookings);
      
      // If we have a session, preload data and check auth
      if (session) {
        // Preload all in parallel in background (non-blocking)
        Promise.all([
          preloadProfile(),
          preloadLicenses(),
          preloadSchedule(),
          preloadPaymentMethods(), // Preload payment methods for instant payments page access
          preloadOwnerBookings(), // Preload owner bookings for instant upcoming rides page access
          preloadLocation(), // Preload GPS location for instant map loading
          preloadPickupLocations(), // Preload pickup locations for instant owner pickup locations page access
        ]).then(() => {
          // Update state from cache after preload
          const updatedCachedProfile = getCachedProfile();
          const updatedCachedBookings = getCachedTotalBookings();
          if (updatedCachedProfile) {
            setProfile(updatedCachedProfile);
            setEditName(updatedCachedProfile.name);
          }
          setTotalBookings(updatedCachedBookings);
          
          // Preload license images for instant display on licenses page
          const boatingLicense = getCachedBoatingLicense();
          const idDocument = getCachedIdDocument();
          
          if (boatingLicense?.uri) {
            Image.prefetch(boatingLicense.uri).catch(() => {
              // Silently fail - image will load when needed
            });
          }
          
          if (idDocument?.uri) {
            Image.prefetch(idDocument.uri).catch(() => {
              // Silently fail - image will load when needed
            });
          }
          
          // Enforce schedule after preload (so owner-hub has correct status)
          enforceSchedule();
          
          // Then check auth and refresh from Supabase
          checkAuth();
        });
      } else {
        // No session - clear profile state and show auth UI immediately
        setProfile(null);
        setTotalBookings(0);
        setLoading(false);
      }
    });
  }, []);

  // Check auth state when screen is focused
  // Preload upcoming rides when profile tab is focused
  useFocusEffect(
    React.useCallback(() => {
      // Preload in background when profile tab is focused
      if (session && profile) {
        preloadUpcomingRides().catch(() => {
          // Silent fail - preloading is not critical
        });
      }
    }, [session, profile])
  );

  useFocusEffect(
    React.useCallback(() => {
      // Check session first
      supabase.auth.getSession().then(({ data: { session } }) => {
        setSession(session);
        setSessionChecked(true); // Mark that we've checked the session
        
        if (session) {
          // Update from cache first for instant display
          const cachedProfileData = getCachedProfile();
          const cachedBookings = getCachedTotalBookings();
          if (cachedProfileData) {
            setProfile(cachedProfileData);
          }
          setTotalBookings(cachedBookings);
          
          // Preload listings, payment methods, and pickup locations in background so they're ready when user navigates
          Promise.all([
            preloadListings(),
            preloadPaymentMethods(), // Preload payment methods for instant payments page access
            preloadPickupLocations(), // Preload pickup locations for instant owner pickup locations page access
          ]).catch(() => {
            // Silent fail - preloading is non-critical
          });
          
          // Enforce schedule in background (so owner-hub has correct status)
          enforceSchedule();
          
          // Then refresh from Supabase
          checkAuth();
        } else {
          // No session - clear profile state and show auth UI immediately
          setProfile(null);
          setTotalBookings(0);
          setLoading(false);
        }
      });
    }, [])
  );

  const checkAuth = async () => {
    try {
      // Only show loading if we don't have cached data
      const hasCachedData = !!getCachedProfile();
      if (!hasCachedData) {
        setLoading(true);
      }
      const { data: { session } } = await supabase.auth.getSession();
      setSession(session);
      
      if (session) {
        // Get user ID once to avoid redundant calls
        const userId = session.user.id;
        
        // Load profile and booking count in parallel for faster loading
        await Promise.all([
          loadProfile(userId),
          loadBookingCount(userId),
        ]);
      } else {
        // No session - clear profile state immediately
        setProfile(null);
        setTotalBookings(0);
      }
    } catch (error) {
      if (__DEV__) {
        console.error('Error checking auth:', error);
      }
    } finally {
      setLoading(false);
    }
  };

  const loadBookingCount = async (userId: string) => {
    try {
      // Get actual count from completed bookings using user ID
      const count = await rentalRequestService.getCompletedBookingsCount(userId);
      setTotalBookings(count);
      setCachedTotalBookings(count); // Update cache
    } catch (error) {
      if (__DEV__) {
        console.error('Error loading booking count:', error);
      }
    }
  };

  const loadProfile = async (userId: string, retryCount = 0) => {
    try {
      // Add a minimal delay on retry (reduced from 500ms to 200ms)
      if (retryCount > 0) {
        await new Promise(resolve => setTimeout(resolve, 200));
      }

      // Pass userId to avoid redundant getUser() call
      const supabaseProfile = await getUserProfile(userId);
      
      if (!supabaseProfile) {
        // No profile found, redirect to setup (but retry once first)
        if (retryCount === 0) {
          return loadProfile(userId, 1);
        }
        router.replace('/setup-profile');
        return;
      }

      // Check if profile is complete (requires display_name, photo_url is optional)
      if (!supabaseProfile.full_name) {
        // Profile incomplete - missing display name, redirect to setup (but retry once first)
        if (retryCount === 0) {
          return loadProfile(userId, 1);
        }
        router.replace('/setup-profile');
        return;
      }

      // Profile is complete, load data
      const profileData: UserProfile = {
        name: supabaseProfile.full_name,
        username: supabaseProfile.username || null,
        email: supabaseProfile.email,
        phoneNumber: supabaseProfile.phone_number || null,
        photoUri: supabaseProfile.photo_url || null,
      };
      setProfile(profileData);
      setEditName(profileData.name);
      setCachedProfile(profileData); // Update cache
    } catch (error) {
      if (__DEV__) {
        console.error('Error loading profile:', error);
      }
      // On error, retry once before redirecting
      if (retryCount === 0) {
        return loadProfile(userId, 1);
      }
      router.replace('/setup-profile');
    }
  };

  const handleEditPhoto = useHapticPress(async () => {
    if (!profile) return;

    try {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') {
        alert('Permission needed', 'Please grant camera roll permissions to change your photo.');
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.6, // Lower quality for faster initial processing
      });

      if (!result.canceled && result.assets[0]) {
        const newPhotoUri = result.assets[0].uri;
        
        // Upload to Supabase Storage with compression and resizing for faster upload
        try {
          const uploadedUrl = await uploadImageToStorage(newPhotoUri, 'images', 'profiles', {
            compress: 0.7, // Compress to 70% for smaller file size
            maxWidth: 500, // Resize to max 500px width (profile pics don't need to be huge)
            maxHeight: 500, // Resize to max 500px height
          });
          
          // Optimistic update - update UI immediately with uploaded URL
          const updatedProfile = {
            ...profile,
            photoUri: uploadedUrl,
          };
          setProfile(updatedProfile);
          updateCachedProfilePhoto(uploadedUrl); // Update cache immediately

          // Save to Supabase database
          await updateProfilePhoto(uploadedUrl);
        } catch (error: any) {
          if (__DEV__) {
            console.error('Error saving photo:', error);
          }
          // Revert on error
          setProfile(profile);
          const errorMessage = error?.message?.includes('Storage bucket')
            ? error.message
            : error?.message?.includes('not authenticated')
            ? 'Please log in to upload photos. If you just logged in, try again.'
            : 'Failed to upload photo. Please try again.';
          alert('Error', errorMessage);
        }
      }
    } catch (error) {
      if (__DEV__) {
        console.error('Error picking image:', error);
      }
      alert('Error', 'Failed to pick image. Please try again.');
    }
  });

  const handleEditName = () => {
    if (profile) {
      setEditName(profile.name);
      setShowEditModal(true);
    }
  };

  // Helper function to check profile completeness before navigation
  const checkProfileBeforeNavigation = (): boolean => {
    // Only check profile completeness if user is logged in
    if (!session) {
      return true; // Allow navigation if not logged in
    }
    
    const profileCheck = isProfileComplete();
    if (!profileCheck.complete) {
      const missingFieldsText = profileCheck.missingFields.join(', ');
      alert(
        'Profile Incomplete',
        `Please complete your profile before navigating away. Missing fields: ${missingFieldsText}. Go to Edit Profile to fill in the required information.`,
        [
          {
            text: 'OK',
            style: 'default',
          },
        ]
      );
      return false;
    }
    return true;
  };

  const handleSettings = useHapticPress(() => {
    // Settings page has edit-profile option, so allow navigation even if incomplete
    // But we'll still check in case user tries to navigate elsewhere from settings
    router.push('/settings');
  });

  const handleCreateAccount = useHapticPress(() => {
    // Don't check profile for signup/login - user is not logged in
    router.push('/signup');
  });

  const handleLogin = useHapticPress(() => {
    // Don't check profile for signup/login - user is not logged in
    router.push('/login');
  });

  const handleSaveName = async () => {
    if (!editName.trim()) {
      alert('Error', 'Name cannot be empty');
      return;
    }

    if (!profile) return;

    const newName = editName.trim();
    
    // Optimistic update - update UI immediately
    const updatedProfile: UserProfile = {
      ...profile,
      name: newName,
    };
    setProfile(updatedProfile);
    updateCachedProfileName(newName); // Update cache immediately
    setShowEditModal(false);

    // Save to Supabase in background
    try {
      await updateProfileName(newName);
    } catch (error) {
      console.error('Error saving name:', error);
      // Revert on error
      setProfile(profile);
      setEditName(profile.name);
      alert('Error', 'Failed to save name. Please try again.');
    }
  };

  const handlePaymentMethods = () => {
    if (!checkProfileBeforeNavigation()) return;
    router.push('/payments');
  };

  const handleLicences = () => {
    if (!checkProfileBeforeNavigation()) return;
    router.push('/licenses');
  };

  const handleSignUp = async () => {
    if (!email.trim() || !password.trim()) {
      alert('Error', 'Please enter both email and password');
      return;
    }

    if (password.length < 6) {
      alert('Error', 'Password must be at least 6 characters');
      return;
    }

    try {
      setLoading(true);
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password: password.trim(),
        options: {
          data: {
            name: name.trim() || email.split('@')[0],
          },
        },
      });

      if (error) throw error;

      if (data.session) {
        setSession(data.session);
        const userId = data.session.user.id;
        // Load profile and booking count in parallel
        Promise.all([
          loadProfile(userId),
          loadBookingCount(userId),
        ]);
        // Stay on profile page after sign up
      } else {
        alert(
          'Check your email',
          'We sent you a confirmation email. Please verify your email address.'
        );
      }
    } catch (error: any) {
      alert('Error', error.message || 'Failed to create account');
    } finally {
      setLoading(false);
    }
  };

  const handleSignIn = async () => {
    if (!email.trim() || !password.trim()) {
      alert('Error', 'Please enter both email and password');
      return;
    }

    try {
      setLoading(true);
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password: password.trim(),
      });

      if (error) throw error;

      if (data.session) {
        setSession(data.session);
        const userId = data.session.user.id;
        
        // Set owner status to offline on login (user must manually turn it on)
        try {
          // Set in-memory cache first
          setCachedOwnerStatus(false);
          
          // Clear from AsyncStorage (to ensure fresh state)
          const statusKey = await getUserStorageKey(OWNER_STATUS_KEY);
          await AsyncStorage.removeItem(statusKey);
          
          // Set to offline in Supabase
          await updateUserProfile({ online_status: false });
        } catch (error) {
          if (__DEV__) {
            console.error('Error setting offline status on login:', error);
          }
          // Still set cache even if Supabase update fails
          setCachedOwnerStatus(false);
        }
        
        // Bootstrap user data (fetch profile, bookings, notifications, payment status)
        const { bootstrapUserData } = await import('../../services/bootstrapService');
        bootstrapUserData(userId).catch((error) => {
          if (__DEV__) {
            console.error('Error bootstrapping user data after login:', error);
          }
        });
        
        // Load profile and booking count in parallel (for immediate display)
        Promise.all([
          loadProfile(userId),
          loadBookingCount(userId),
        ]);
        // Stay on profile page after sign in
      }
    } catch (error: any) {
      alert('Error', error.message || 'Failed to sign in');
    } finally {
      setLoading(false);
    }
  };

  const handleSignOut = async () => {
    try {
      setLoading(true);
      setIsSigningOut(true);
      
      // Get user ID before signing out to clear owner status and local listing snapshot
      const { data: { user } } = await supabase.auth.getUser();
      const signOutUserId = user?.id ?? null;
      if (user) {
        // Clear owner online status in Supabase (so backend knows they're offline)
        try {
          await updateUserProfile({ online_status: false });
        } catch (error) {
          if (__DEV__) {
            console.error('Error clearing online status on logout:', error);
          }
        }
        
        // Also clear from AsyncStorage
        const statusKey = await getUserStorageKey(OWNER_STATUS_KEY);
        await AsyncStorage.removeItem(statusKey);
      }

      // CRITICAL: Delete push token for this device before signing out
      // This prevents notifications from being sent to logged-out devices
      const { deletePushToken } = await import('../../services/pushNotificationService');
      try {
        await deletePushToken();
      } catch (error) {
        if (__DEV__) {
          console.error('Error deleting push token on logout:', error);
        }
      }
      
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      
      // Clear all local state on logout (caches, queries, AsyncStorage)
      const { clearLocalState } = await import('../../services/bootstrapService');
      await clearLocalState();
      
      // Also clear in-memory caches
      clearProfileCache();
      clearLicensesCache();
      clearListingsCache();
      if (signOutUserId) {
        const { removeListingsDiskSnapshot } = await import('../../utils/listingsCache');
        await removeListingsDiskSnapshot(signOutUserId);
      }

      setSession(null);
      setEmail('');
      setPassword('');
      setName('');
      setProfile(null);
      setTotalBookings(0);
      
      // Set flag to trigger fade-in animation on home page
      await AsyncStorage.setItem('fromSignOut', 'true');
      
      // Navigate back to home screen (index tab) - use replace to reset navigation state
      router.replace('/(tabs)/');
    } catch (error: any) {
      setIsSigningOut(false);
      alert('Error', error.message || 'Failed to sign out');
    } finally {
      setLoading(false);
    }
  };

  const getInitials = (name: string) => {
    return name
      .split(' ')
      .map((n) => n[0])
      .join('')
      .toUpperCase()
      .substring(0, 2);
  };

  // Show skeleton UI while checking session or loading profile
  if (!sessionChecked || (loading && !session)) {
    return (
      <LinearGradient
        colors={Theme.gradients.miamiOcean as [string, string, string]}
        style={styles.container}
      >
        <SafeAreaView style={styles.safeArea}>
          <Animated.View style={[styles.tabShell, tabShellAnimatedStyle]} collapsable={false}>
          <WaveAnimation />
          <View style={styles.header}>
            <Text style={styles.profileHeaderTitle}>Profile</Text>
          </View>
          <ScrollView
            style={styles.scrollView}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            <ProfileSkeleton />
          </ScrollView>
          </Animated.View>
        </SafeAreaView>
      </LinearGradient>
    );
  }

  // Show auth UI if not authenticated (only after we've checked)
  if (!session) {
    return (
      <LinearGradient
        colors={Theme.gradients.miamiOcean as [string, string, string]}
        style={styles.container}
      >
        <SafeAreaView style={styles.safeArea}>
          <Animated.View style={[styles.tabShell, tabShellAnimatedStyle]} collapsable={false}>
          <WaveAnimation />
          
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={styles.keyboardView}
          >
            {!showAuthForm ? (
              <>
                <View style={styles.header}>
                  <Text style={styles.headerTitle}>Profiles</Text>
                </View>

                <ScrollView
                  style={styles.scrollView}
                  contentContainerStyle={styles.authScrollContent}
                  showsVerticalScrollIndicator={false}
                >
                  <View style={styles.authButtonsContainer}>
                    <View style={styles.profileIconContainer}>
                      <View style={styles.profileIconCircle}>
                        <Svg width={96} height={96} viewBox="0 0 24 24" fill="none">
                          <Path
                            d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"
                            stroke={Theme.colors.textPrimary}
                            strokeWidth={2.5}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                          <Circle
                            cx="12"
                            cy="7"
                            r="4"
                            stroke={Theme.colors.textPrimary}
                            strokeWidth={2.5}
                          />
                        </Svg>
                      </View>
                    </View>
                    
                    <View style={styles.buttonsWrapper}>
                      <TouchableOpacity
                        style={styles.authOptionButton}
                        onPress={handleCreateAccount}
                        activeOpacity={0.8}
                      >
                        <Text style={styles.authOptionButtonText}>Create Account</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={styles.authOptionButton}
                        onPress={handleLogin}
                        activeOpacity={0.8}
                      >
                        <Text style={styles.authOptionButtonText}>Log In</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                </ScrollView>
              </>
            ) : (
              <>
                <View style={styles.authHeader}>
                  <TouchableOpacity
                    style={styles.backButton}
                    onPress={() => {
                      setShowAuthForm(false);
                      setAuthMode(null);
                      setEmail('');
                      setPassword('');
                      setName('');
                      setShowPassword(false);
                    }}
                    activeOpacity={0.7}
                  >
                    <Ionicons name="arrow-back" size={24} color={Theme.colors.textPrimary} />
                  </TouchableOpacity>
                  <Text style={styles.authHeaderTitle}>
                    {authMode === 'signup' ? 'Create Account' : 'Log In'}
                  </Text>
                  <View style={styles.headerSpacer} />
                </View>

                <ScrollView
                  style={styles.scrollView}
                  contentContainerStyle={styles.authScrollContentForm}
                  showsVerticalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                >
                  <View style={styles.formContainer}>
                    {authMode === 'signup' && (
                      <View style={styles.inputContainer}>
                        <Text style={styles.inputLabel}>Name</Text>
                        <TextInput
                          style={styles.input}
                          keyboardAppearance="dark"
                          value={name}
                          onChangeText={setName}
                          placeholder="Enter your name"
                          placeholderTextColor="rgba(255, 255, 255, 0.5)"
                          autoCapitalize="words"
                        />
                      </View>
                    )}

                    <View style={styles.inputContainer}>
                      <Text style={styles.inputLabel}>Email</Text>
                      <TextInput
                        style={styles.input}
                        keyboardAppearance="dark"
                        value={email}
                        onChangeText={setEmail}
                        placeholder="Enter your email"
                        placeholderTextColor="rgba(255, 255, 255, 0.5)"
                        keyboardType="email-address"
                        autoCapitalize="none"
                        autoCorrect={false}
                      />
                    </View>

                    <View style={styles.inputContainer}>
                      <Text style={styles.inputLabel}>Password</Text>
                      <View style={styles.passwordInputWrapper}>
                        <TextInput
                          style={styles.passwordInput}
                          keyboardAppearance="dark"
                          value={password}
                          onChangeText={setPassword}
                          placeholder="Enter your password"
                          placeholderTextColor="rgba(255, 255, 255, 0.5)"
                          secureTextEntry={!showPassword}
                          autoCapitalize="none"
                        />
                        <TouchableOpacity
                          style={styles.eyeButton}
                          onPress={() => setShowPassword(!showPassword)}
                          activeOpacity={0.7}
                        >
                          <Ionicons
                            name={showPassword ? "eye-off-outline" : "eye-outline"}
                            size={22}
                            color="rgba(255, 255, 255, 0.7)"
                          />
                        </TouchableOpacity>
                      </View>
                    </View>

                    {authMode === 'signin' && (
                      <TouchableOpacity
                        style={styles.forgotPasswordButton}
                        onPress={() => router.push('/forgot-password')}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.forgotPasswordText}>Forgot Password?</Text>
                      </TouchableOpacity>
                    )}

                    <TouchableOpacity
                      style={styles.authButton}
                      onPress={authMode === 'signup' ? handleSignUp : handleSignIn}
                      activeOpacity={0.8}
                      disabled={loading}
                    >
                      {loading ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={styles.authButtonText}>
                          {authMode === 'signup' ? 'Create Account' : 'Log In'}
                        </Text>
                      )}
                    </TouchableOpacity>
                  </View>
                </ScrollView>
              </>
            )}
          </KeyboardAvoidingView>
          </Animated.View>
        </SafeAreaView>
      </LinearGradient>
    );
  }
  
  // Show skeleton if profile not loaded yet
  if (!profile) {
    return (
      <LinearGradient
        colors={Theme.gradients.miamiOcean as [string, string, string]}
        style={styles.container}
      >
        <SafeAreaView style={styles.safeArea}>
          <Animated.View style={[styles.tabShell, tabShellAnimatedStyle]} collapsable={false}>
          <WaveAnimation />
          <View style={styles.profileHeader}>
            <View style={styles.headerSpacer} />
            <Text style={styles.profileHeaderTitle}>Profile</Text>
            <View style={styles.headerSpacer} />
          </View>
          <ScrollView
            style={styles.scrollView}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            <ProfileSkeleton />
          </ScrollView>
          </Animated.View>
        </SafeAreaView>
      </LinearGradient>
    );
  }

  // Show profile UI if authenticated
  return (
    <LinearGradient
      colors={Theme.gradients.miamiOcean as [string, string, string]}
      style={styles.container}
    >
      <SafeAreaView style={styles.safeArea}>
        <Animated.View style={[styles.tabShell, tabShellAnimatedStyle]} collapsable={false}>
        <WaveAnimation />
        
        {/* Header: streams (left), title, settings */}
        <View style={styles.profileHeader}>
          <TouchableOpacity
            style={styles.settingsButton}
            onPress={() => {
              triggerLightPress();
              router.push('/streams');
            }}
            activeOpacity={0.8}
            accessibilityLabel="Streams"
          >
            <Ionicons name="water" size={22} color={Theme.colors.textPrimary} />
          </TouchableOpacity>
          <Text style={styles.profileHeaderTitle}>Profile</Text>
          <TouchableOpacity
            style={styles.settingsButton}
            onPress={handleSettings}
            activeOpacity={0.8}
            accessibilityLabel="Command"
          >
            <Ionicons name="options-outline" size={24} color={Theme.colors.textPrimary} />
          </TouchableOpacity>
        </View>
        
        <ScrollView
          ref={scrollViewRef}
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          onScroll={(event) => {
            registerScrollPosition('profile', event.nativeEvent.contentOffset.y);
          }}
          scrollEventThrottle={32}
          directionalLockEnabled
          nestedScrollEnabled
        >
          <Animated.View style={contentAnimatedStyle}>
            {/* Profile Photo Section */}
            <View style={styles.profilePhotoSection}>
              <View style={styles.photoContainer}>
              <OrbitingRing bookingCount={sandboxMode ? sandboxBookingCount : totalBookings} size={s(140)} />
              {profile.photoUri ? (
                <TouchableOpacity
                  onPress={() => setShowPhotoViewer(true)}
                  activeOpacity={0.9}
                >
                  <Image
                    source={{ uri: profile.photoUri }}
                    style={styles.profilePhoto}
                    contentFit="cover"
                  />
                </TouchableOpacity>
              ) : (
                <View style={styles.profilePhotoPlaceholder}>
                  <Ionicons name="person" size={s(60)} color="#FFFFFF" />
                </View>
              )}
              <TouchableOpacity
                style={styles.editPhotoButton}
                onPress={handleEditPhoto}
                activeOpacity={0.8}
              >
                <Ionicons name="camera" size={20} color="#FFFFFF" />
              </TouchableOpacity>
              </View>
              <View style={styles.bookingsRow}>
                <Text style={styles.bookingsCount}>Total Bookings: {totalBookings}</Text>
              </View>
              <Text style={styles.bookingsHint}>
                Complete more bookings to unlock different rings
              </Text>
              <TouchableOpacity
                style={styles.sandboxButton}
                onPress={() => setShowRingDropdown(!showRingDropdown)}
                activeOpacity={0.8}
              >
                <Ionicons name="flask" size={14} color="rgba(255, 255, 255, 0.8)" />
                <Text style={styles.sandboxButtonText}>
                  {sandboxMode ? `Sandbox: ${RING_TIERS.find(t => t.threshold === sandboxBookingCount)?.name ?? sandboxBookingCount} bookings` : 'Sandbox: Try rings'}
                </Text>
                <Ionicons name={showRingDropdown ? 'chevron-up' : 'chevron-down'} size={14} color="rgba(255, 255, 255, 0.8)" />
              </TouchableOpacity>
              {showRingDropdown && (
                <View style={styles.ringDropdown}>
                  <ScrollView style={styles.ringDropdownScroll} nestedScrollEnabled showsVerticalScrollIndicator={false}>
                  {RING_TIERS.map((tier) => (
                    <TouchableOpacity
                      key={tier.threshold}
                      style={[
                        styles.ringOption,
                        sandboxMode && sandboxBookingCount === tier.threshold && styles.ringOptionSelected,
                        (tier.name === 'Ultraviolet' || tier.name === 'Hurricane') && styles.ringOptionUltraviolet,
                      ]}
                      onPress={() => {
                        setSandboxMode(true);
                        setSandboxBookingCount(tier.threshold);
                        setShowRingDropdown(false);
                      }}
                      activeOpacity={0.7}
                    >
                      {(tier.name === 'Ultraviolet' || tier.name === 'Hurricane') ? (
                        <View style={styles.ringOptionTextWrap}>
                          <Text style={styles.ringOptionText}>{tier.name}</Text>
                        </View>
                      ) : (
                        <Text style={styles.ringOptionText}>{tier.name}</Text>
                      )}
                      <Text style={[styles.ringOptionThreshold, tier.threshold === 100 && styles.ringOptionThresholdRight]}>{tier.threshold} bookings</Text>
                    </TouchableOpacity>
                  ))}
                  <TouchableOpacity
                    style={[styles.ringOption, styles.ringOptionReset]}
                    onPress={() => {
                      setSandboxMode(false);
                      setShowRingDropdown(false);
                    }}
                    activeOpacity={0.7}
                  >
                    <Text style={styles.ringOptionText}>Reset to actual</Text>
                  </TouchableOpacity>
                  </ScrollView>
                </View>
              )}
            </View>

          {/* Name Section */}
          <View style={styles.nameSection}>
            <Text style={styles.userName}>{profile.name}</Text>
            {profile.username && (
              <Text style={styles.userUsername}>@{profile.username}</Text>
            )}
            {profile.phoneNumber && (
              <Text style={styles.userPhoneNumber}>
                {formatPhoneNumberAsTyping(profile.phoneNumber)}
              </Text>
            )}
            <Text style={styles.userEmail}>{profile.email}</Text>
          </View>
          </Animated.View>
        </ScrollView>
        </Animated.View>

        {/* Photo Viewer Modal */}
        <Modal
          visible={showPhotoViewer}
          transparent={true}
          animationType="fade"
          onRequestClose={() => setShowPhotoViewer(false)}
        >
          <View style={styles.photoViewerOverlay}>
            <TouchableOpacity
              style={styles.photoViewerCloseButton}
              onPress={() => setShowPhotoViewer(false)}
              activeOpacity={0.8}
            >
              <Ionicons name="close" size={32} color="#FFFFFF" />
            </TouchableOpacity>
            {profile?.photoUri && (
              <Image
                source={{ uri: profile.photoUri }}
                style={styles.fullScreenPhoto}
                contentFit="contain"
              />
            )}
          </View>
        </Modal>

        {/* Edit Name Modal */}
        <Modal
          visible={showEditModal}
          transparent={true}
          animationType="fade"
          onRequestClose={() => setShowEditModal(false)}
        >
          <View style={styles.modalOverlay}>
            <View style={styles.modalContent}>
              <Text style={styles.modalTitle}>Edit Name</Text>
              <TextInput
                style={styles.nameInput}
                keyboardAppearance="dark"
                value={editName}
                onChangeText={setEditName}
                placeholder="Enter your name"
                placeholderTextColor="rgba(255, 255, 255, 0.5)"
                autoFocus
              />
              <View style={styles.modalButtons}>
                <TouchableOpacity
                  style={[styles.modalButton, styles.cancelButton]}
                  onPress={() => {
                    if (profile) {
                      setEditName(profile.name);
                    }
                    setShowEditModal(false);
                  }}
                >
                  <Text style={styles.cancelButtonText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.modalButton, styles.saveButton]}
                  onPress={handleSaveName}
                >
                  <Text style={styles.saveButtonText}>Save</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>

        {/* Sign Out Loading Modal */}
        <Modal
          visible={isSigningOut}
          transparent={true}
          animationType="fade"
        >
          <View style={styles.modalOverlay}>
            <View style={[styles.modalContent, { alignItems: 'center' }]}>
              <ActivityIndicator size="large" color={Theme.colors.primaryBlue} />
              <Text style={styles.signOutModalText}>Signing you out...</Text>
            </View>
          </View>
        </Modal>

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
  tabShell: {
    flex: 1,
  },
  keyboardView: {
    flex: 1,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.xl,
    paddingBottom: 120,
  },
  authScrollContent: {
    flexGrow: 1,
    paddingBottom: 120,
  },
  profilePhotoSection: {
    alignItems: 'center',
    marginBottom: Theme.spacing.xl,
    marginTop: Theme.spacing.md,
  },
  photoContainer: {
    position: 'relative',
    width: s(140),
    height: s(140),
    marginBottom: Theme.spacing.md,
    overflow: 'visible',
  },
  bookingsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Theme.spacing.xs,
    width: '100%',
  },
  bookingsCount: {
    fontSize: 18,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    textAlign: 'center',
    flex: 0,
  },
  bookingsHint: {
    fontSize: 14,
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    textAlign: 'center',
    marginTop: Theme.spacing.xs,
    opacity: 0.8,
  },
  sandboxButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Theme.spacing.xs,
    marginTop: Theme.spacing.sm,
    paddingVertical: Theme.spacing.xs,
    paddingHorizontal: Theme.spacing.md,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: Theme.borderRadius.md,
    alignSelf: 'center',
  },
  sandboxButtonText: {
    fontSize: 13,
    fontWeight: '600',
    color: 'rgba(255, 255, 255, 0.9)',
  },
  ringDropdown: {
    marginTop: Theme.spacing.sm,
    backgroundColor: 'rgba(0, 0, 0, 0.3)',
    borderRadius: Theme.borderRadius.md,
    padding: Theme.spacing.xs,
    maxHeight: 220,
  },
  ringDropdownScroll: {
    maxHeight: 200,
  },
  ringOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: Theme.spacing.sm,
    paddingHorizontal: Theme.spacing.md,
    borderRadius: Theme.borderRadius.sm,
  },
  ringOptionSelected: {
    backgroundColor: 'rgba(0, 180, 219, 0.3)',
  },
  ringOptionReset: {
    justifyContent: 'center',
  },
  ringOptionText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  ringOptionUltraviolet: {},
  ringOptionTextWrap: {
    marginLeft: -12,
    alignSelf: 'flex-start',
  },
  ringOptionThreshold: {
    fontSize: 12,
    color: 'rgba(255, 255, 255, 0.7)',
  },
  ringOptionThresholdRight: {
    marginLeft: 8,
  },
  profilePhoto: {
    position: 'absolute',
    width: s(140),
    height: s(140),
    borderRadius: s(70),
    borderWidth: s(3),
    borderColor: Theme.colors.neonBlue,
    shadowColor: Theme.colors.neonBlue,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.6,
    shadowRadius: s(15),
    elevation: 12,
    top: 0,
    left: 0,
  },
  profilePhotoPlaceholder: {
    position: 'absolute',
    width: s(140),
    height: s(140),
    borderRadius: s(70),
    backgroundColor: Theme.colors.primaryBlue,
    borderWidth: s(3),
    borderColor: Theme.colors.neonBlue,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: Theme.colors.neonBlue,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.6,
    shadowRadius: s(15),
    elevation: 12,
    top: 0,
    left: 0,
  },
  profilePhotoText: {
    fontSize: ms(48),
    fontWeight: '900',
    color: Theme.colors.textPrimary,
    letterSpacing: 2,
    lineHeight: ms(48) * 1.1,
  },
  editPhotoButton: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: s(44),
    height: s(44),
    borderRadius: s(22),
    backgroundColor: '#00B4DB',
    borderWidth: s(3),
    borderColor: Theme.colors.glassWhite,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: s(2) },
    shadowOpacity: 0.3,
    shadowRadius: 4,
    elevation: 8,
  },
  nameSection: {
    alignItems: 'center',
    marginBottom: Theme.spacing.xl * 2,
    width: '100%',
  },
  nameTouchable: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Theme.spacing.xs,
    marginBottom: Theme.spacing.xs,
  },
  userName: {
    fontSize: 28,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.5,
  },
  editNameIcon: {
    marginLeft: Theme.spacing.xs,
  },
  userUsername: {
    fontSize: 16,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    opacity: 0.9,
    marginBottom: Theme.spacing.xs,
  },
  userPhoneNumber: {
    fontSize: 16,
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    opacity: 0.85,
    marginBottom: Theme.spacing.xs,
  },
  userEmail: {
    fontSize: 16,
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    opacity: 0.85,
  },
  actionsSection: {
    gap: Theme.spacing.md,
  },
  actionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.md,
    ...Theme.shadows.glass,
    shadowColor: '#00B4DB',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.4,
    shadowRadius: 8,
    elevation: 8,
  },
  actionButtonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: Theme.spacing.md,
  },
  actionButtonText: {
    fontSize: 18,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
  },
  modalOverlay: {
    ...Theme.modalOverlay,
  },
  modalContent: {
    ...Theme.modalContent,
  },
  modalTitle: {
    ...Theme.modalTitle,
    fontSize: 24,
    marginBottom: Theme.spacing.lg,
  },
  nameInput: {
    backgroundColor: 'rgba(0, 0, 0, 0.3)',
    borderRadius: Theme.borderRadius.md,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.md,
    fontSize: 18,
    color: Theme.colors.textPrimary,
    marginBottom: Theme.spacing.lg,
  },
  modalButtons: {
    flexDirection: 'row',
    gap: Theme.spacing.md,
  },
  modalButton: {
    flex: 1,
    paddingVertical: Theme.spacing.md,
    borderRadius: Theme.borderRadius.md,
    alignItems: 'center',
  },
  cancelButton: {
    backgroundColor: 'rgba(0, 0, 0, 0.3)',
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
  },
  cancelButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
  },
  saveButton: {
    backgroundColor: '#00B4DB',
    borderWidth: 2,
    borderColor: Theme.colors.neonBlue,
  },
  saveButtonText: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  signOutModalText: {
    fontSize: 18,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    marginTop: Theme.spacing.md,
    textAlign: 'center',
  },
  photoViewerOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.95)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  photoViewerCloseButton: {
    position: 'absolute',
    top: 50,
    right: Theme.spacing.lg,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
  },
  fullScreenPhoto: {
    width: '100%',
    height: '100%',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  header: {
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
    paddingBottom: Theme.spacing.sm,
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 36,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.5,
    textAlign: 'center',
  },
  authButtonsContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: Theme.spacing.lg,
    gap: Theme.spacing.xl,
  },
  profileIconContainer: {
    alignItems: 'center',
    marginBottom: Theme.spacing.md,
  },
  profileIconCircle: {
    width: 180,
    height: 180,
    borderRadius: 90,
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: 3,
    borderColor: Theme.colors.neonBlue,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: Theme.colors.neonBlue,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.6,
    shadowRadius: 20,
    elevation: 12,
    overflow: 'hidden',
  },
  buttonsWrapper: {
    width: '100%',
    gap: Theme.spacing.md,
  },
  authOptionButton: {
    width: '100%',
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 2,
    borderColor: Theme.colors.neonBlue,
    paddingVertical: Theme.spacing.md + 4,
    paddingHorizontal: Theme.spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: Theme.colors.neonBlue,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.5,
    shadowRadius: 16,
    elevation: 12,
    minHeight: 64,
  },
  authOptionButtonText: {
    fontSize: 18,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    letterSpacing: 0.5,
  },
  authContainer: {
    flex: 1,
    paddingTop: Theme.spacing.md,
  },
  authHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
    paddingBottom: Theme.spacing.sm,
  },
  backButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerSpacer: {
    width: 36,
  },
  authHeaderTitle: {
    fontSize: 32,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.3,
    textAlign: 'center',
    flex: 1,
  },
  authScrollContentForm: {
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.xl * 2,
    paddingBottom: 120,
  },
  formContainer: {
    width: '100%',
  },
  inputContainer: {
    marginBottom: Theme.spacing.md + 4,
  },
  inputLabel: {
    fontSize: 13,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    marginBottom: Theme.spacing.xs + 2,
    opacity: 0.9,
  },
  input: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.md,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    paddingVertical: Theme.spacing.md - 2,
    paddingHorizontal: Theme.spacing.md,
    fontSize: 16,
    color: Theme.colors.textPrimary,
  },
  passwordInputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.md,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
  },
  passwordInput: {
    flex: 1,
    paddingVertical: Theme.spacing.md - 2,
    paddingHorizontal: Theme.spacing.md,
    fontSize: 16,
    color: Theme.colors.textPrimary,
  },
  eyeButton: {
    padding: Theme.spacing.md - 2,
    paddingRight: Theme.spacing.md,
  },
  forgotPasswordButton: {
    alignSelf: 'flex-end',
    marginTop: Theme.spacing.xs,
    marginBottom: Theme.spacing.md,
  },
  forgotPasswordText: {
    fontSize: 14,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    opacity: 0.9,
  },
  authButton: {
    width: '100%',
    backgroundColor: Theme.colors.primaryBlue,
    borderRadius: Theme.borderRadius.md,
    paddingVertical: Theme.spacing.md + 2,
    paddingHorizontal: Theme.spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: Theme.spacing.xl,
    minHeight: 56,
  },
  authButtonText: {
    fontSize: 17,
    fontWeight: '700',
    color: Theme.colors.white,
    letterSpacing: 0.3,
  },
  switchAuthButton: {
    marginTop: Theme.spacing.lg,
    alignItems: 'center',
    paddingVertical: Theme.spacing.md,
  },
  switchAuthText: {
    fontSize: 14,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    opacity: 0.9,
  },
  signOutButton: {
    marginTop: Theme.spacing.md,
    borderColor: 'rgba(255, 107, 107, 0.3)',
  },
  signOutText: {
    color: '#FF6B6B',
  },
  profileHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
    paddingBottom: Theme.spacing.sm,
  },
  profileHeaderTitle: {
    fontSize: 36,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.5,
    textAlign: 'center',
    flex: 1,
  },
  settingsButton: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 20,
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    ...Theme.shadows.glass,
  },
});
