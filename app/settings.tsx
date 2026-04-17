import React, { useEffect, useState, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Modal,
  ActivityIndicator,
  Animated,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { alert } from '../utils/alert';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { Theme } from '../constants/Theme';
import { WaveAnimation } from '../components/WaveAnimation';
import { useRouter, useNavigation } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { supabase } from '../utils/supabase';
import { getUserProfile, updateUserProfile } from '../services/profileService';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getUserStorageKey } from '../utils/auth';
import { setCachedOwnerStatus } from '../utils/ownerStatusCache';
import { useHapticPress } from '../hooks/useHapticPress';
import { preloadLicenses, clearLicensesCache } from '../utils/licensesCache';
import { clearProfileCache } from '../utils/profileCache';
import { AnimatedLoadingSpinner } from '../components/AnimatedLoadingSpinner';

const OWNER_STATUS_KEY = 'owner_online_status';

export default function SettingsScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const [isSigningOut, setIsSigningOut] = useState(false);
  const fadeAnim = useRef(new Animated.Value(1)).current;
  const mountedAt = useRef(Date.now());
  const userInitiatedBack = useRef(false);

  // Prevent accidental pop for 3 sec after mount (fixes "taken off settings immediately" bug)
  useEffect(() => {
    const unsubscribe = navigation.addListener('beforeRemove', (e) => {
      if (userInitiatedBack.current) return;
      const elapsed = Date.now() - mountedAt.current;
      if (elapsed < 3000) {
        e.preventDefault();
      }
    });
    return unsubscribe;
  }, [navigation]);

  // Preload licenses data when screen loads so it's ready when user navigates
  useEffect(() => {
    preloadLicenses();
  }, []);


  const handlePaymentMethods = useHapticPress(() => {
    router.push('/payments');
  });

  const handleLicences = useHapticPress(() => {
    router.push('/licenses');
  });

  const handleAffiliates = useHapticPress(() => {
    alert('Coming soon');
  });

  const handleEditProfile = useHapticPress(() => {
    router.push('/edit-profile');
  });

  const handleSupport = useHapticPress(() => {
    router.push('/support');
  });

  const handleOwnersHub = useHapticPress(() => {
    router.push('/owner-hub');
  });

  const handleBack = useHapticPress(() => {
    userInitiatedBack.current = true;
    router.back();
  });

  const handleSignOut = useHapticPress(async () => {
    try {
      setIsSigningOut(true);
      
      // Get user ID before signing out to clear owner status
      const { data: { user } } = await supabase.auth.getUser();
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
      const { deletePushToken } = await import('../services/pushNotificationService');
      try {
        await deletePushToken();
      } catch (error) {
        if (__DEV__) {
          console.error('Error deleting push token on logout:', error);
        }
      }
      
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      
      // Clear all caches on logout
      clearProfileCache();
      clearLicensesCache();
      
      // Set flag to trigger fade-in animation on home page
      await AsyncStorage.setItem('fromSignOut', 'true');
      
      // Navigate back to home screen (index tab) - use replace to reset navigation state
      router.replace('/(tabs)/');
    } catch (error: any) {
      setIsSigningOut(false);
      alert('Error', error.message || 'Failed to sign out');
    }
  });

  return (
    <View style={{ flex: 1 }}>
      <LinearGradient
        colors={Theme.gradients.miamiOcean as [string, string, string]}
        style={styles.container}
      >
        <SafeAreaView style={[styles.safeArea, { paddingTop: insets.top }]} edges={['left', 'right', 'bottom'] as const}>
        <WaveAnimation />
        
        {/* Header */}
        <View style={styles.header}>
          <TouchableOpacity
            style={styles.backButton}
            onPress={handleBack}
            activeOpacity={0.8}
          >
            <Ionicons name="arrow-back" size={24} color={Theme.colors.textPrimary} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Command</Text>
          <View style={styles.headerSpacer} />
        </View>
        
        <Animated.View style={{ flex: 1, opacity: fadeAnim }}>
          <View style={styles.contentContainer}>
            {/* Settings Options */}
            <View style={styles.settingsSection}>
            {/* Owner's Hub - Prominent Button */}
            <TouchableOpacity
              style={styles.ownersHubButton}
              onPress={handleOwnersHub}
              activeOpacity={0.8}
            >
              <View style={styles.settingsItemContent}>
                <Ionicons name="business" size={24} color="#FFFFFF" />
                <View style={styles.ownersHubTextContainer}>
                  <Text style={styles.ownersHubTitle}>Owner's Hub</Text>
                  <Text style={styles.ownersHubSubtitle}>Manage listings, bookings & payouts</Text>
                </View>
              </View>
            </TouchableOpacity>

            <View style={styles.divider} />
            <TouchableOpacity
              style={styles.settingsItem}
              onPress={handlePaymentMethods}
              activeOpacity={0.8}
            >
              <View style={styles.settingsItemContent}>
                <Ionicons name="card-outline" size={24} color="rgba(255, 255, 255, 0.7)" />
                <Text style={styles.settingsItemText}>Payment methods</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color="rgba(255, 255, 255, 0.5)" />
            </TouchableOpacity>

            <View style={styles.divider} />

            <TouchableOpacity
              style={styles.settingsItem}
              onPress={handleLicences}
              activeOpacity={0.8}
            >
              <View style={styles.settingsItemContent}>
                <Ionicons name="document-text-outline" size={24} color="rgba(255, 255, 255, 0.7)" />
                <Text style={styles.settingsItemText}>Licences</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color="rgba(255, 255, 255, 0.5)" />
            </TouchableOpacity>

            <View style={styles.divider} />

            <TouchableOpacity
              style={styles.settingsItem}
              onPress={handleAffiliates}
              activeOpacity={0.8}
            >
              <View style={styles.settingsItemContent}>
                <Ionicons name="ticket-outline" size={24} color="rgba(255, 255, 255, 0.7)" />
                <Text style={styles.settingsItemText}>Affiliates</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color="rgba(255, 255, 255, 0.5)" />
            </TouchableOpacity>

            <View style={styles.divider} />

            <TouchableOpacity
              style={styles.settingsItem}
              onPress={handleEditProfile}
              activeOpacity={0.8}
            >
              <View style={styles.settingsItemContent}>
                <Ionicons name="person-outline" size={24} color="rgba(255, 255, 255, 0.7)" />
                <Text style={styles.settingsItemText}>Edit Profile</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color="rgba(255, 255, 255, 0.5)" />
            </TouchableOpacity>

            <View style={styles.divider} />

            <TouchableOpacity
              style={styles.settingsItem}
              onPress={handleSupport}
              activeOpacity={0.8}
            >
              <View style={styles.settingsItemContent}>
                <Ionicons name="help-circle-outline" size={24} color="rgba(255, 255, 255, 0.7)" />
                <Text style={styles.settingsItemText}>Support</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color="rgba(255, 255, 255, 0.5)" />
            </TouchableOpacity>

            <View style={styles.divider} />

            <TouchableOpacity
              style={styles.settingsItem}
              onPress={handleSignOut}
              activeOpacity={0.8}
            >
              <View style={styles.settingsItemContent}>
                <Ionicons name="log-out-outline" size={24} color="rgba(255, 107, 107, 0.85)" />
                <Text style={[styles.settingsItemText, styles.signOutText]}>Sign Out</Text>
              </View>
            </TouchableOpacity>
          </View>
          </View>
        </Animated.View>

        {/* Sign Out Loading Modal */}
        <Modal
          visible={isSigningOut}
          transparent={true}
          animationType="fade"
        >
          <View style={styles.modalOverlay}>
            <View style={styles.modalContent}>
              <AnimatedLoadingSpinner size={64} color={Theme.colors.primaryBlue} />
              <Text style={styles.modalText}>Signing you out...</Text>
            </View>
          </View>
        </Modal>
      </SafeAreaView>
    </LinearGradient>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
  contentContainer: {
    flex: 1,
    paddingTop: Theme.spacing.xl,
    paddingBottom: Theme.spacing.md,
  },
  ownersHubButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: Theme.spacing.md + 3,
    paddingHorizontal: Theme.spacing.lg,
    width: '100%',
    backgroundColor: Theme.colors.glassWhite,
  },
  ownersHubTextContainer: {
    flex: 1,
    gap: 2,
  },
  ownersHubTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
  },
  ownersHubSubtitle: {
    fontSize: 12,
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    opacity: 0.25,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
    paddingBottom: Theme.spacing.sm,
  },
  backButton: {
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
  headerTitle: {
    fontSize: 36,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.5,
    textAlign: 'center',
    flex: 1,
  },
  headerSpacer: {
    width: 36,
  },
  settingsSection: {
    width: '100%',
    marginTop: Theme.spacing.md,
  },
  settingsItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: Theme.spacing.md,
    paddingHorizontal: Theme.spacing.lg,
    width: '100%',
  },
  settingsItemContent: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: Theme.spacing.md,
  },
  settingsItemText: {
    fontSize: 18,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
  },
  divider: {
    height: 1,
    backgroundColor: Theme.colors.glassBorder,
    marginHorizontal: Theme.spacing.lg,
  },
  signOutText: {
    color: '#FF6B6B',
  },
  modalOverlay: {
    ...Theme.modalOverlay,
  },
  modalContent: {
    ...Theme.modalContent,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 200,
  },
  modalText: {
    fontSize: 18,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    marginTop: Theme.spacing.md,
    textAlign: 'center',
  },
});

