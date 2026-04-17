import React, { useState, useCallback, useRef, useEffect } from 'react';
import Animated, { useSharedValue, useAnimatedStyle, withTiming, Easing } from 'react-native-reanimated';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  Switch,
  Animated as RNAnimated,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useFocusEffect } from 'expo-router';
import { Theme } from '../constants/Theme';
import { alert } from '../utils/alert';
import { WaveAnimation } from '../components/WaveAnimation';
import { AnimatedLoadingSpinner } from '../components/AnimatedLoadingSpinner';
import { useHapticPress } from '../hooks/useHapticPress';
import { HapticTouchableOpacity } from '../components/HapticTouchableOpacity';
import { supabase } from '../utils/supabase';
import { getCachedUserId } from '../utils/profileCache';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getUserStorageKey } from '../utils/auth';
import { updateUserProfile } from '../services/profileService';
import { getCachedOwnerStatus, setCachedOwnerStatus } from '../utils/ownerStatusCache';
import { getCachedScheduleConfig, setCachedScheduleConfig } from '../utils/scheduleCache';
import { setCachedActivePickupLocationsCount, getCachedActivePickupLocationsCount, getCachedPickupLocations, setCachedPickupLocations, isPickupLocationsCacheInitialized } from '../utils/pickupLocationsCache';
import { openAppleMaps, openGoogleMaps } from '../utils/linkingUtils';

interface PickupLocation {
  id: string;
  owner_id: string;
  name: string | null;
  address: string | null;
  lat: number;
  lng: number;
  radius_m: number;
  is_active: boolean;
  created_at: string;
}

export default function OwnerPickupLocationsScreen() {
  const router = useRouter();
  
  // Initialize state from cache immediately for instant display
  const getInitialLocations = (): PickupLocation[] => {
    try {
      const cached = getCachedPickupLocations();
      if (cached) {
        return cached; // Return cached data even if empty (means it's a real empty state)
      }
    } catch {
      // Ignore errors
    }
    return [];
  };

  // Check if cache is initialized (preloaded from profile page)
  const cacheInitialized = isPickupLocationsCacheInitialized();
  const initialLocations = getInitialLocations();
  
  const [pickupLocations, setPickupLocations] = useState<PickupLocation[]>(initialLocations);
  // Only show loading if cache is not initialized (preload hasn't run yet)
  const [isLoading, setIsLoading] = useState(() => !cacheInitialized);
  const [isToggling, setIsToggling] = useState<string | null>(null);
  const skipReloadRef = useRef(false);
  const hasLoadedRef = useRef(false);
  const cachedUserIdRef = useRef<string | null>(null);
  const isAddingRef = useRef(false);
  const previousLocationCountRef = useRef(0);
  const bounceAnim = useRef(new RNAnimated.Value(1)).current;
  const pulseAnim = useRef(new RNAnimated.Value(1)).current;
  
  // Fade-in animation for content
  const contentOpacity = useSharedValue(0);
  
  useEffect(() => {
    // Fade in when locations load (either empty state or with locations)
    // If cache is initialized, fade in immediately
    if (!isLoading || cacheInitialized) {
      contentOpacity.value = withTiming(1, {
        duration: 400,
        easing: Easing.out(Easing.ease),
      });
    } else {
      // Reset opacity when loading starts (only if cache not initialized)
      contentOpacity.value = 0;
    }
  }, [isLoading, cacheInitialized]);
  
  const contentAnimatedStyle = useAnimatedStyle(() => ({
    opacity: contentOpacity.value,
  }));

  // Pulse animation for loading icon
  useEffect(() => {
    if (isLoading) {
      const pulse = RNAnimated.loop(
        RNAnimated.sequence([
          RNAnimated.timing(pulseAnim, {
            toValue: 1.15,
            duration: 1000,
            useNativeDriver: true,
          }),
          RNAnimated.timing(pulseAnim, {
            toValue: 1,
            duration: 1000,
            useNativeDriver: true,
          }),
        ])
      );
      pulse.start();
      return () => pulse.stop();
    }
  }, [isLoading, pulseAnim]);

  // Bounce animation for empty state icon
  useEffect(() => {
    if (pickupLocations.length === 0) {
      const bounce = RNAnimated.loop(
        RNAnimated.sequence([
          RNAnimated.timing(bounceAnim, {
            toValue: 1.2,
            duration: 1000,
            useNativeDriver: true,
          }),
          RNAnimated.timing(bounceAnim, {
            toValue: 1,
            duration: 1000,
            useNativeDriver: true,
          }),
        ])
      );
      bounce.start();
      return () => bounce.stop();
    }
  }, [pickupLocations.length, bounceAnim]);

  // Load only once on initial mount, not every time we navigate back
  useEffect(() => {
    // Get cached user ID immediately for faster loading
    cachedUserIdRef.current = getCachedUserId();
    
    // Only load once - use ref to ensure this only runs once ever
    if (!hasLoadedRef.current) {
      hasLoadedRef.current = true;
      // If cache is already initialized (preloaded), we can skip loading state
      // Just refresh data in background
      if (cacheInitialized) {
        // Cache is initialized - data should already be in state from initialLocations
        // Just refresh in background
        loadPickupLocations(true, true).catch(() => {
          // Silent fail - data already shown from cache
        });
      } else {
        // Cache not initialized, show loading and load data
        setIsLoading(true);
        loadPickupLocations(true);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // Empty deps - only run once on mount, never again

  // Reload when coming back from editor after adding
  useFocusEffect(
    useCallback(() => {
      // Get cached user ID immediately (non-blocking)
      cachedUserIdRef.current = getCachedUserId();
      
      // Only reload if we're coming back from adding a location
      if (!hasLoadedRef.current || !isAddingRef.current) {
        return;
      }
      
      // The editor already updated the cache, so use it immediately for instant display
      const loadCachedData = async () => {
        try {
          // Try in-memory cache first
          let cachedLocations = getCachedPickupLocations();
          if (cachedLocations === null) {
            // Try AsyncStorage cache
            const cacheKey = await getUserStorageKey('cached_pickup_locations');
            const cachedData = await AsyncStorage.getItem(cacheKey);
            if (cachedData) {
              const parsed = JSON.parse(cachedData);
              if (parsed && Array.isArray(parsed)) {
                cachedLocations = parsed;
                setCachedPickupLocations(parsed);
              }
            }
          }
          
          if (cachedLocations !== null) {
            // Cache exists - use it immediately (no loading state)
            setPickupLocations(cachedLocations);
            setIsLoading(false);
            // Update previous count
            previousLocationCountRef.current = cachedLocations.length;
          }
        } catch (error) {
          if (__DEV__) {
            console.error('Error loading cached data in useFocusEffect:', error);
          }
        }
      };
      
      loadCachedData();
      
      // Then refresh from server in background to ensure we have the latest
      loadPickupLocations(false, true).then(() => {
        // Reset adding flag after refresh completes
        isAddingRef.current = false;
      }).catch(() => {
        // On error, still reset the flag
        isAddingRef.current = false;
      });
      
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []) // Empty deps - only run on focus
  );

  // Bounce animation for empty state icon
  useEffect(() => {
    if (pickupLocations.length === 0) {
      const bounce = RNAnimated.loop(
        RNAnimated.sequence([
          RNAnimated.timing(bounceAnim, {
            toValue: 1.2,
            duration: 600,
            useNativeDriver: true,
          }),
          RNAnimated.timing(bounceAnim, {
            toValue: 1,
            duration: 600,
            useNativeDriver: true,
          }),
        ])
      );
      bounce.start();
      return () => bounce.stop();
    }
  }, [pickupLocations.length, bounceAnim]);

  const loadPickupLocations = async (showCachedFirst = true, backgroundRefresh = false) => {
    try {
      // Use cached user ID first for instant access (avoids slow getUser() call)
      let userId = cachedUserIdRef.current || getCachedUserId();
      
      // If no cached ID, get it from auth (slower but necessary)
      if (!userId) {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) {
          router.replace('/login');
          return;
        }
        userId = user.id;
        cachedUserIdRef.current = userId;
      }

      // When adding a location, always load fresh data (don't use cache)
      const shouldUseCache = showCachedFirst && !isAddingRef.current;

      // Load from cache first if available (instant display) - but not when adding
      // Skip loading state if this is a background refresh
      if (shouldUseCache && !backgroundRefresh) {
        try {
          // Try in-memory cache first
          const cachedLocations = getCachedPickupLocations();
          if (cachedLocations !== null) {
            // Cache exists (even if empty array) - use it immediately
            setPickupLocations(cachedLocations);
            setIsLoading(false);
          } else {
            // Try AsyncStorage cache
            const cacheKey = await getUserStorageKey('cached_pickup_locations');
            const cachedData = await AsyncStorage.getItem(cacheKey);
            if (cachedData) {
              const cached = JSON.parse(cachedData);
              setPickupLocations(cached);
              setCachedPickupLocations(cached);
              setIsLoading(false);
            } else {
              // No cache at all - show loading
              setIsLoading(true);
            }
          }
        } catch (cacheError) {
          if (__DEV__) {
            console.error('Error loading cached pickup locations:', cacheError);
          }
          setIsLoading(true);
        }
      } else if (!backgroundRefresh) {
        // Always show loading when adding or when not using cache (but not for background refresh)
        setIsLoading(true);
      }

      // Fetch fresh data
      const { data, error } = await supabase
        .from('owner_pickup_locations')
        .select('id, owner_id, name, address, lat, lng, radius_m, is_active, created_at')
        .eq('owner_id', userId)
        .order('created_at', { ascending: false });

      if (error) {
        console.error('Error loading pickup locations:', error);
        if (!backgroundRefresh) {
          setIsLoading(false);
        }
        // Don't clear existing locations on error - preserve what we have
        if (!shouldUseCache || pickupLocations.length === 0) {
          alert('Error', 'Failed to load pickup locations');
        }
        // Reset adding state on error
        isAddingRef.current = false;
        return;
      }

      const locations = data || [];
      const previousCount = previousLocationCountRef.current;
      
      // Update cache with fresh data FIRST
      setCachedPickupLocations(locations);
      
      // Save to AsyncStorage for future instant loading (don't await to avoid blocking)
      const cacheKey = await getUserStorageKey('cached_pickup_locations');
      if (locations.length > 0) {
        AsyncStorage.setItem(cacheKey, JSON.stringify(locations)).catch(err => {
          if (__DEV__) {
            console.error('Error saving pickup locations cache:', err);
          }
        });
      } else {
        AsyncStorage.removeItem(cacheKey).catch(() => {});
      }
      
      // Update locations state immediately
      setPickupLocations(locations);
      
      // Set loading to false AFTER state is updated (but not for background refresh)
      if (!backgroundRefresh) {
        setIsLoading(false);
      }
      
      // Update previous count to current count
      previousLocationCountRef.current = locations.length;
      
      // Reset adding state after successful load (only if not a background refresh)
      // Background refresh resets are handled by the caller
      if (isAddingRef.current && !backgroundRefresh) {
        isAddingRef.current = false;
      }
    } catch (error) {
      console.error('Error loading pickup locations:', error);
      if (!backgroundRefresh) {
        setIsLoading(false);
      }
      if (pickupLocations.length === 0) {
        alert('Error', 'Failed to load pickup locations');
      }
      // Reset adding state on error
      isAddingRef.current = false;
    }
  };

  const handleToggleActive = useHapticPress(async (locationId: string, currentValue: boolean) => {
    if (!locationId) {
      console.error('Error toggling pickup location: locationId is undefined');
      alert('Error', 'Invalid pickup location');
      return;
    }

    try {
      setIsToggling(locationId);
      const { error } = await supabase
        .from('owner_pickup_locations')
        .update({ is_active: !currentValue })
        .eq('id', locationId);

      if (error) {
        console.error('Error toggling pickup location:', error);
        alert('Error', 'Failed to update pickup location');
        setIsToggling(null);
        return;
      }

      // Update local state
      const updatedLocations = pickupLocations.map(loc =>
        loc.id === locationId ? { ...loc, is_active: !currentValue } : loc
      );
      setPickupLocations(updatedLocations);

      // Update cache with updated locations
      setCachedPickupLocations(updatedLocations);
      
      // Update cache with new active count
      const activeCount = updatedLocations.filter(loc => loc.is_active).length;
      setCachedActivePickupLocationsCount(activeCount);
      
      // Save to AsyncStorage for persistence
      const cacheKey = await getUserStorageKey('cached_pickup_locations');
      AsyncStorage.setItem(cacheKey, JSON.stringify(updatedLocations)).catch(err => {
        if (__DEV__) {
          console.error('Error saving pickup locations cache:', err);
        }
      });

      // Check if all locations are now inactive
      if (activeCount === 0) {
        // All locations are inactive - turn off online status and schedule
        await turnOffOnlineAndScheduleIfNoLocations();
      }

      // Wait to ensure database update is fully committed before allowing navigation
      // This prevents owner-hub from loading stale data when returning
      await new Promise(resolve => setTimeout(resolve, 2000));
    } catch (error) {
      console.error('Error toggling pickup location:', error);
      alert('Error', 'Failed to update pickup location');
    } finally {
      setIsToggling(null);
    }
  });

  const handleEdit = useHapticPress((locationId: string) => {
    // Find the location object to preload data
    const location = pickupLocations.find(loc => loc.id === locationId);
    // Set skip reload so we don't reload when coming back from editor
    // The state will persist and show what was saved
    skipReloadRef.current = true;
    router.push({
      pathname: '/owner-pickup-location-editor',
      params: {
        id: locationId,
        // Preload location data for instant display
        ...(location ? {
          lat: location.lat.toString(),
          lng: location.lng.toString(),
          name: location.name || '',
          address: location.address || '',
        } : {}),
      },
    });
  });

  const handleDelete = useHapticPress((location: PickupLocation) => {
    alert(
      'Delete Pickup Location',
      `Are you sure you want to delete "${location.name || 'Pickup Location'}"? This will immediately stop this location from being used for notifications.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              const { error } = await supabase
                .from('owner_pickup_locations')
                .delete()
                .eq('id', location.id);

              if (error) {
                console.error('Error deleting pickup location:', error);
                alert('Error', 'Failed to delete pickup location');
                return;
              }

              // Update local state immediately
              const updatedLocations = pickupLocations.filter(loc => loc.id !== location.id);
              setPickupLocations(updatedLocations);
              
              // Update previous count ref to track the new count after delete
              previousLocationCountRef.current = updatedLocations.length;
              
              // Update cache
              setCachedPickupLocations(updatedLocations);
              
              // Save to AsyncStorage
              const cacheKey = await getUserStorageKey('cached_pickup_locations');
              if (updatedLocations.length > 0) {
                AsyncStorage.setItem(cacheKey, JSON.stringify(updatedLocations)).catch(() => {});
              } else {
                AsyncStorage.removeItem(cacheKey).catch(() => {});
              }
              
              // Check if all locations are deleted (both deleted)
              const activeCount = updatedLocations.filter(loc => loc.is_active).length;
              setCachedActivePickupLocationsCount(activeCount);
              
              // If all locations are deleted OR no active locations remain, turn off online status instantly
              if (updatedLocations.length === 0 || activeCount === 0) {
                // All locations deleted or no active locations - turn off online status and schedule instantly
                await turnOffOnlineAndScheduleIfNoLocations();
              }
              
              // Reload from server in background to ensure consistency (without triggering loading UI)
              loadPickupLocations(false, true).catch(() => {});
            } catch (error) {
              console.error('Error deleting pickup location:', error);
              alert('Error', 'Failed to delete pickup location');
            }
          },
        },
      ]
    );
  });

  // Turn off online status and schedule when no active pickup locations remain
  const turnOffOnlineAndScheduleIfNoLocations = async () => {
    try {
      const userId = cachedUserIdRef.current || getCachedUserId();
      if (!userId) return;

      const OWNER_STATUS_KEY = 'owner_online_status';
      const statusKey = await getUserStorageKey(OWNER_STATUS_KEY);
      const currentStatus = getCachedOwnerStatus();
      const scheduleConfig = getCachedScheduleConfig();

      // Turn off online status if currently online
      if (currentStatus === true) {
        if (__DEV__) {
          console.log('[Pickup Locations] No active locations remaining - turning off online status');
        }
        
        // Update cache
        setCachedOwnerStatus(false);
        
        // Update AsyncStorage
        await AsyncStorage.setItem(statusKey, 'false');
        
        // Update Supabase
        await updateUserProfile({ online_status: false });
      }

      // Turn off schedule if currently enabled
      if (scheduleConfig?.enabled) {
        if (__DEV__) {
          console.log('[Pickup Locations] No active locations remaining - turning off schedule');
        }
        
        const newConfig = {
          ...scheduleConfig,
          enabled: false,
        };
        
        // Update cache
        setCachedScheduleConfig(newConfig);
        
        // Update profile
        await updateUserProfile({
          schedule_enabled: false,
        });
      }
    } catch (error) {
      if (__DEV__) {
        console.error('[Pickup Locations] Error turning off online/schedule:', error);
      }
    }
  };

  const handleAdd = useHapticPress(() => {
    // Mark that we're adding a location
    isAddingRef.current = true;
    previousLocationCountRef.current = pickupLocations.length;
    // Don't skip reload - we want to reload when coming back to show skeleton
    skipReloadRef.current = false;
    router.push('/owner-pickup-location-editor');
  });

  const handleBack = useHapticPress(() => {
    router.back();
  });

  const openInAppleMaps = useHapticPress((location: PickupLocation) => {
    openAppleMaps(location.lat, location.lng);
  });

  const openInGoogleMaps = useHapticPress((location: PickupLocation) => {
    openGoogleMaps(location.lat, location.lng);
  });

  if (isLoading) {
    return (
      <LinearGradient
        colors={Theme.gradients.miamiOcean as [string, string, string]}
        style={styles.container}
      >
        <SafeAreaView style={styles.safeArea}>
          <WaveAnimation />

          <View style={styles.header}>
            <TouchableOpacity
              onPress={handleBack}
              style={styles.backButton}
              activeOpacity={0.7}
            >
              <Ionicons name="arrow-back" size={20} color={Theme.colors.textPrimary} />
            </TouchableOpacity>
            <Text style={styles.title}>Pickup Locations</Text>
          </View>

          <View style={styles.loadingContainer}>
            <RNAnimated.View 
              style={[
                styles.loadingIconContainer,
                { transform: [{ scale: pulseAnim }] }
              ]}
            >
              <Ionicons 
                name="location" 
                size={48} 
                color={Theme.colors.neonBlue} 
              />
            </RNAnimated.View>
          </View>
        </SafeAreaView>
      </LinearGradient>
    );
  }

  return (
    <LinearGradient
      colors={Theme.gradients.miamiOcean as [string, string, string]}
      style={styles.container}
    >
      <SafeAreaView style={styles.safeArea}>
        <WaveAnimation />

        <View style={styles.header}>
          <TouchableOpacity
            onPress={handleBack}
            style={styles.backButton}
            activeOpacity={0.7}
          >
            <Ionicons name="arrow-back" size={20} color={Theme.colors.textPrimary} />
          </TouchableOpacity>
          <Text style={styles.title}>Pickup Locations</Text>
        </View>

        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {pickupLocations.length === 0 ? (
            <Animated.View style={contentAnimatedStyle}>
              <View style={styles.emptyState}>
                <RNAnimated.View 
                  style={[
                    styles.emptyIconContainer,
                    { transform: [{ scale: bounceAnim }] }
                  ]}
                >
                  <Ionicons name="location-outline" size={48} color="rgba(255, 255, 255, 0.4)" />
                </RNAnimated.View>
                <Text style={styles.emptyTitle}>Pickup Locations</Text>
                <Text style={styles.emptyText} numberOfLines={2}>
                  Create pickup locations to set where you meet renters.
                </Text>
                <TouchableOpacity
                  style={styles.addLocationButton}
                  onPress={handleAdd}
                  activeOpacity={0.8}
                >
                  <Ionicons name="add" size={24} color="#FFFFFF" />
                  <Text style={styles.addButtonText}>Add Pickup Location</Text>
                </TouchableOpacity>
              </View>
            </Animated.View>
          ) : (
            <Animated.View style={contentAnimatedStyle}>
              {pickupLocations.map((location, index) => {
                return (
                  <View key={location.id}>
                      <TouchableOpacity
                        style={styles.locationCard}
                        onPress={() => {
                          // Set skip reload so we don't reload when coming back from editor
                          // The state will persist and show what was saved
                          skipReloadRef.current = true;
                          router.push({
                            pathname: '/owner-pickup-location-editor',
                            params: {
                              // View mode - no id, just lat/lng for viewing
                              lat: location.lat.toString(),
                              lng: location.lng.toString(),
                              name: location.name || '',
                              address: location.address || '',
                            },
                          });
                        }}
                        activeOpacity={0.7}
                      >
                  <View style={styles.locationHeader}>
                    <View style={styles.locationIconContainer}>
                      <View style={[
                        styles.locationIconGradient,
                        location.is_active && styles.locationIconActive
                      ]}>
                        <Ionicons 
                          name="location" 
                          size={20} 
                          color={location.is_active ? Theme.colors.neonBlue : "rgba(255, 255, 255, 0.4)"} 
                        />
                      </View>
                    </View>
                    <View style={styles.locationInfo}>
                      <View style={styles.locationNameRow}>
                        <Text style={styles.locationName}>
                          {location.name || 'Pickup Location'}
                        </Text>
                      </View>
                      {location.address ? (
                        <Text style={styles.locationAddress} numberOfLines={2}>
                          {location.address}
                        </Text>
                      ) : (
                        <Text style={styles.locationCoords}>
                          {location.lat.toFixed(4)}, {location.lng.toFixed(4)}
                        </Text>
                      )}
                    </View>
                    <View style={styles.switchContainer}>
                      <Switch
                        value={location.is_active}
                        onValueChange={() => handleToggleActive(location.id, location.is_active)}
                        disabled={isToggling === location.id}
                        trackColor={{ false: 'rgba(255, 255, 255, 0.3)', true: '#4ADE80' }}
                        thumbColor="#FFFFFF"
                        ios_backgroundColor="rgba(255, 255, 255, 0.3)"
                      />
                    </View>
                  </View>
                  <View style={styles.mapButtonsContainer}>
                    <HapticTouchableOpacity
                      style={styles.appleMapButton}
                      onPress={() => openInAppleMaps(location)}
                      activeOpacity={0.85}
                    >
                      <View style={styles.appleMapButtonGlass}>
                        <Ionicons name="map-outline" size={16} color="#FFFFFF" />
                        <Text style={styles.appleMapButtonText}>Apple</Text>
                      </View>
                    </HapticTouchableOpacity>
                    <HapticTouchableOpacity
                      style={styles.googleMapButton}
                      onPress={() => openInGoogleMaps(location)}
                      activeOpacity={0.85}
                    >
                      <View style={styles.googleMapButtonGlass}>
                        <Ionicons name="map-outline" size={16} color="#FFFFFF" />
                        <Text style={styles.googleMapButtonText}>Google</Text>
                      </View>
                    </HapticTouchableOpacity>
                  </View>
                  <TouchableOpacity
                    style={styles.deleteButton}
                    onPress={() => handleDelete(location)}
                    activeOpacity={0.7}
                  >
                    <Ionicons name="trash" size={18} color="#DC4B41" />
                    <Text style={styles.deleteButtonText}>Delete</Text>
                  </TouchableOpacity>
                      </TouchableOpacity>
                  </View>
                );
              })}
              <TouchableOpacity
                style={styles.addLocationButton}
                onPress={handleAdd}
                activeOpacity={0.8}
              >
                <Ionicons name="add" size={24} color="#FFFFFF" />
                <Text style={styles.addButtonText}>Add Pickup Location</Text>
              </TouchableOpacity>
            </Animated.View>
          )}
        </ScrollView>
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
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  loadingIconContainer: {
    width: 96,
    height: 96,
    borderRadius: 48,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 212, 255, 0.15)',
    borderWidth: 2,
    borderColor: Theme.colors.neonBlue,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
    paddingBottom: Theme.spacing.md,
    gap: Theme.spacing.md,
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backButtonGlass: {
    display: 'none',
  },
  backButtonInner: {
    display: 'none',
  },
  title: {
    fontSize: 32,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.5,
    flex: 1,
  },
  placeholder: {
    width: 0,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
    paddingBottom: 120,
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: Theme.spacing.xxl,
    paddingHorizontal: Theme.spacing.lg,
    marginTop: Theme.spacing.xl,
  },
  emptyIconContainer: {
    marginBottom: Theme.spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: {
    fontSize: 20,
    fontWeight: '600',
    color: 'rgba(255, 255, 255, 0.6)',
    marginBottom: Theme.spacing.md,
    textAlign: 'center',
    letterSpacing: 0.2,
  },
  emptyText: {
    fontSize: 15,
    color: 'rgba(255, 255, 255, 0.5)',
    textAlign: 'center',
    marginBottom: Theme.spacing.xl,
    lineHeight: 22,
    paddingHorizontal: Theme.spacing.lg,
  },
  locationCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.sm + 2,
    marginBottom: Theme.spacing.md,
    ...Theme.shadows.glass,
  },
  locationHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: Theme.spacing.sm,
  },
  locationIconContainer: {
    marginRight: Theme.spacing.sm,
  },
  locationIconGradient: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.2)',
  },
  locationIconActive: {
    backgroundColor: 'rgba(0, 212, 255, 0.15)',
    borderColor: Theme.colors.neonBlue,
    borderWidth: 1.5,
  },
  locationInfo: {
    flex: 1,
    marginRight: Theme.spacing.sm,
  },
  locationNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 2,
    flexWrap: 'wrap',
    gap: Theme.spacing.xs,
  },
  locationName: {
    fontSize: 18,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.3,
  },
  activeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(0, 212, 255, 0.15)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Theme.colors.neonBlue,
  },
  activeDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: Theme.colors.neonBlue,
  },
  activeText: {
    fontSize: 11,
    fontWeight: '600',
    color: Theme.colors.neonBlue,
    letterSpacing: 0.3,
  },
  locationAddress: {
    fontSize: 15,
    color: Theme.colors.textSecondary,
    opacity: 0.85,
    lineHeight: 20,
    marginTop: 2,
  },
  locationCoords: {
    fontSize: 11,
    color: Theme.colors.textTertiary,
    fontFamily: 'monospace',
    opacity: 0.7,
    marginTop: 2,
  },
  switchContainer: {
    transform: [{ scale: 0.9 }],
  },
  mapButtonsContainer: {
    flexDirection: 'row',
    gap: Theme.spacing.sm,
    marginTop: Theme.spacing.md,
  },
  appleMapButton: {
    flex: 1,
    borderRadius: Theme.borderRadius.md,
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: 2,
    borderColor: Theme.colors.neonBlue,
    overflow: 'hidden',
    minHeight: 44,
    ...Theme.shadows.glass,
    shadowColor: Theme.colors.neonBlue,
    shadowOpacity: 0.3,
  },
  appleMapButtonGlass: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Theme.spacing.xs,
    paddingVertical: Theme.spacing.sm,
    paddingHorizontal: Theme.spacing.md,
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
    minHeight: 44,
  },
  appleMapButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
    letterSpacing: 0.2,
  },
  googleMapButton: {
    flex: 1,
    borderRadius: Theme.borderRadius.md,
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: 2,
    borderColor: '#34C759',
    overflow: 'hidden',
    minHeight: 44,
    ...Theme.shadows.glass,
    shadowColor: '#34C759',
    shadowOpacity: 0.3,
  },
  googleMapButtonGlass: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Theme.spacing.xs,
    paddingVertical: Theme.spacing.sm,
    paddingHorizontal: Theme.spacing.md,
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
    minHeight: 44,
  },
  googleMapButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
    letterSpacing: 0.2,
  },
  deleteButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Theme.spacing.xs,
    marginTop: Theme.spacing.md,
    backgroundColor: 'rgba(220, 75, 65, 0.18)',
    borderRadius: Theme.borderRadius.sm,
    borderWidth: 2,
    borderColor: '#DC4B41',
    paddingVertical: Theme.spacing.sm,
    paddingHorizontal: Theme.spacing.md,
  },
  deleteButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#DC4B41',
    letterSpacing: 0.2,
  },
  addLocationButton: {
    backgroundColor: '#00B4DB',
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 2,
    borderColor: '#00B4DB',
    paddingVertical: Theme.spacing.md,
    paddingHorizontal: Theme.spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Theme.spacing.sm,
    marginTop: Theme.spacing.lg,
    minHeight: 48,
    shadowColor: '#00B4DB',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.4,
    shadowRadius: 8,
    elevation: 8,
  },
  addButtonText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: 0.3,
  },
  addButton: {
    marginTop: Theme.spacing.md,
  },
});

