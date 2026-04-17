import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  Modal,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Theme } from '../constants/Theme';
import { WaveAnimation } from '../components/WaveAnimation';
import { BookingFlow } from '../utils/bookingFlow';
import { getUserStorageKey } from '../utils/auth';
import { supabase } from '../utils/supabase';
import { saveRenterNotification } from '../services/notificationService';
import { s, ms, hit } from '../utils/scale';
import { getCachedNotifications } from '../services/cacheService';
import { formatTimestamp } from '../utils/dateTime';

interface Notification {
  id: string;
  type: 'booking_confirmed' | 'booking_finished' | 'booking_cancelled' | 'system';
  title: string;
  message: string;
  timestamp: Date;
  read: boolean;
  actionUrl?: string;
}

const NOTIFICATIONS_KEY = 'notifications';
const DISMISSED_NOTIFICATIONS_KEY = 'dismissed_notifications';
const READ_NOTIFICATIONS_KEY = 'read_notifications';

export default function NotificationsScreen() {
  const router = useRouter();
  // Initialize with cached data immediately for instant display
  const [notifications, setNotifications] = useState<Notification[]>(() => {
    // Try to load from cache first (instant)
    const cached = getCachedNotifications();
    if (cached && cached.length > 0) {
      return cached.map(n => ({
        id: n.id,
        type: n.type as Notification['type'],
        title: n.title,
        message: n.body,
        timestamp: new Date(n.created_at),
        read: !!n.read_at,
        actionUrl: n.data?.actionUrl,
      }));
    }
    return [];
  });
  const [selectedNotification, setSelectedNotification] = useState<Notification | null>(null);
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(new Set());
  const [readIds, setReadIds] = useState<Set<string>>(new Set());
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  const loadingRef = useRef(false);
  const insets = useSafeAreaInsets();

  // Check authentication status immediately on mount
  useEffect(() => {
    checkAuthStatus();
  }, []);

  // Load everything in background (non-blocking - screen shows immediately with cached data)
  useEffect(() => {
    // All loading happens asynchronously - screen renders immediately
    const loadData = async () => {
      // Check auth in background (non-blocking)
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        // User not logged in - they can still see cached notifications if any
        setIsLoggedIn(false);
        return;
      }
      
      setIsLoggedIn(true);

      // Load dismissed and read IDs in parallel (non-blocking)
      await Promise.all([
        loadDismissedNotifications(),
        loadReadNotifications(),
      ]);
      
      // Then load notifications from storage (which will use the IDs we just loaded)
      await loadNotificationsFromStorage();
      
      // Sync in background (non-blocking)
      syncNotificationsInBackground();
    };
    
    // Start loading immediately but don't block render
    loadData();
  }, []);

  // Reload notifications when dismissed/read IDs change
  useEffect(() => {
    if (dismissedIds.size >= 0 && readIds.size >= 0) {
      // Reload to apply filters
      loadNotificationsFromStorage();
    }
  }, [dismissedIds, readIds]);

  const loadDismissedNotifications = async () => {
    try {
      const dismissedKey = await getUserStorageKey(DISMISSED_NOTIFICATIONS_KEY);
      const dismissed = await AsyncStorage.getItem(dismissedKey);
      if (dismissed) {
        setDismissedIds(new Set(JSON.parse(dismissed)));
      }
    } catch (error) {
      console.error('Error loading dismissed notifications:', error);
    }
  };

  const loadReadNotifications = async () => {
    try {
      const readKey = await getUserStorageKey(READ_NOTIFICATIONS_KEY);
      const read = await AsyncStorage.getItem(readKey);
      if (read) {
        setReadIds(new Set(JSON.parse(read)));
      }
    } catch (error) {
      console.error('Error loading read notifications:', error);
    }
  };

  const saveReadNotification = async (notificationId: string) => {
    try {
      const newReadIds = new Set(readIds);
      newReadIds.add(notificationId);
      setReadIds(newReadIds);
      
      const readKey = await getUserStorageKey(READ_NOTIFICATIONS_KEY);
      await AsyncStorage.setItem(readKey, JSON.stringify(Array.from(newReadIds)));
    } catch (error) {
      console.error('Error saving read notification:', error);
    }
  };

  const saveDismissedNotification = async (notificationId: string) => {
    try {
      const newDismissedIds = new Set(dismissedIds);
      newDismissedIds.add(notificationId);
      setDismissedIds(newDismissedIds);
      
      const dismissedKey = await getUserStorageKey(DISMISSED_NOTIFICATIONS_KEY);
      await AsyncStorage.setItem(dismissedKey, JSON.stringify(Array.from(newDismissedIds)));
    } catch (error) {
      console.error('Error saving dismissed notification:', error);
    }
  };


  const syncNotificationsFromBookings = async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      // Load current dismissed and read IDs
      const dismissedKey = await getUserStorageKey(DISMISSED_NOTIFICATIONS_KEY);
      const dismissedData = await AsyncStorage.getItem(dismissedKey);
      const currentDismissedIds = dismissedData ? new Set(JSON.parse(dismissedData)) : new Set();
      
      const readKey = await getUserStorageKey(READ_NOTIFICATIONS_KEY);
      const readData = await AsyncStorage.getItem(readKey);
      const currentReadIds = readData ? new Set(JSON.parse(readData)) : new Set();

      const bookings = BookingFlow.getUserBookings(user.id, 'renter');
      const notificationsKey = await getUserStorageKey(NOTIFICATIONS_KEY);
      const existing = await AsyncStorage.getItem(notificationsKey);
      const storedNotifications = existing ? JSON.parse(existing) : [];
      const storedIds = new Set(storedNotifications.map((n: any) => n.id));

      // Create/update notifications for bookings
      for (const booking of bookings) {
        const notificationId = `booking_${booking.requestId}`;
        const finishedNotificationId = `booking_finished_${booking.requestId}`;
        
        // Create confirmed notification if it doesn't exist
        if (!storedIds.has(notificationId) && !currentDismissedIds.has(notificationId)) {
          const timestamp = booking.createdAt ? new Date(booking.createdAt) : new Date();
          
          await saveRenterNotification({
            id: notificationId,
            type: 'booking_confirmed',
            title: 'Booking Confirmed',
            message: `Your ride is confirmed`,
            timestamp,
            read: currentReadIds.has(notificationId),
            actionUrl: '/(tabs)/bookings',
          });
        }
        
        // Create finished notification if booking is completed and notification doesn't exist
        if (booking.status === 'completed' && !storedIds.has(finishedNotificationId) && !currentDismissedIds.has(finishedNotificationId)) {
          await saveRenterNotification({
            id: finishedNotificationId,
            type: 'booking_finished',
            title: 'Ride Completed',
            message: `Your ride has been completed`,
            timestamp: new Date(),
            read: currentReadIds.has(finishedNotificationId),
            actionUrl: '/(tabs)/bookings',
          });
        }
      }

      // Add welcome notification if no notifications exist
      if (storedNotifications.length === 0 && !currentDismissedIds.has('welcome_1') && !currentReadIds.has('welcome_1')) {
        await saveRenterNotification({
          id: 'welcome_1',
          type: 'system',
          title: 'Welcome to Wakelink',
          message: 'Start your first adventure by searching for available jet skis near you',
          timestamp: new Date(Date.now() - 86400000),
          read: false,
        });
      }
    } catch (error) {
      console.error('Error syncing notifications from bookings:', error);
    }
  };

  // Load from AsyncStorage immediately (instant display)
  const loadNotificationsFromStorage = async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        setNotifications([]);
        return;
      }

      // Load stored notifications from AsyncStorage (fast)
      const notificationsKey = await getUserStorageKey(NOTIFICATIONS_KEY);
      const stored = await AsyncStorage.getItem(notificationsKey);
      
      if (!stored) {
        setNotifications([]);
        return;
      }

      const notificationList: Notification[] = JSON.parse(stored).map((n: any) => {
        let timestamp: Date;
        if (n.timestamp) {
          timestamp = new Date(n.timestamp);
          if (isNaN(timestamp.getTime())) {
            timestamp = new Date();
          }
        } else {
          timestamp = new Date();
        }
        
        return {
          ...n,
          timestamp,
          read: readIds.has(n.id),
        };
      });

      // Filter out dismissed and sort by timestamp
      const filtered = notificationList
        .filter(n => !dismissedIds.has(n.id))
        .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
      
      // Always update to ensure UI reflects current state
      setNotifications(filtered);
    } catch (error) {
      console.error('Error loading notifications from storage:', error);
      setNotifications([]);
    }
  };

  // Sync notifications in background (non-blocking)
  const syncNotificationsInBackground = async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;

    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        return;
      }

      // Sync notifications from current bookings (background)
      await syncNotificationsFromBookings();

      // Reload from storage after sync
      await loadNotificationsFromStorage();
    } catch (error) {
      console.error('Error syncing notifications:', error);
    } finally {
      loadingRef.current = false;
    }
  };

  const checkAuthStatus = async () => {
    try {
      const { data: { user }, error } = await supabase.auth.getUser();
      setIsLoggedIn(!!user && !error);
      setAuthChecked(true);
    } catch (error) {
      setIsLoggedIn(false);
      setAuthChecked(true);
    }
  };

  const handleNotificationPress = async (notification: Notification) => {
    // Check auth before allowing interaction
    if (!isLoggedIn || !authChecked) {
      alert(
        'Login Required',
        'Please log in to view notification details.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Log In', onPress: () => router.push('/login') },
        ]
      );
      return;
    }

    // Double-check auth before proceeding
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      setIsLoggedIn(false);
      alert(
        'Login Required',
        'Please log in to view notification details.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Log In', onPress: () => router.push('/login') },
        ]
      );
      return;
    }

    if (!notification.read) {
      await saveReadNotification(notification.id);
      setNotifications(prev =>
        prev.map(n => n.id === notification.id ? { ...n, read: true } : n)
      );
    }
    setSelectedNotification(notification);
  };

  const handleDismissNotification = async () => {
    if (!selectedNotification) return;

    // Check auth before allowing dismissal
    if (!isLoggedIn || !authChecked) {
      alert(
        'Login Required',
        'Please log in to dismiss notifications.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Log In', onPress: () => router.push('/login') },
        ]
      );
      return;
    }

    // Double-check auth before proceeding
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      setIsLoggedIn(false);
      alert(
        'Login Required',
        'Please log in to dismiss notifications.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Log In', onPress: () => router.push('/login') },
        ]
      );
      return;
    }

    await saveDismissedNotification(selectedNotification.id);
    
    // Remove from stored notifications
    try {
      const notificationsKey = await getUserStorageKey(NOTIFICATIONS_KEY);
      const stored = await AsyncStorage.getItem(notificationsKey);
      if (stored) {
        const notifications = JSON.parse(stored);
        const filtered = notifications.filter((n: any) => n.id !== selectedNotification.id);
        await AsyncStorage.setItem(notificationsKey, JSON.stringify(filtered));
      }
    } catch (error) {
      console.error('Error removing notification from storage:', error);
    }
    
    setNotifications(prev =>
      prev.filter(n => n.id !== selectedNotification.id)
    );
    setSelectedNotification(null);
  };


  const unreadCount = notifications.filter(n => n.read === false).length;

  return (
    <LinearGradient
      colors={Theme.gradients.miamiOcean as [string, string, string]}
      style={styles.container}
    >
      <SafeAreaView style={[styles.safeArea, { paddingTop: insets.top }]}>
        <WaveAnimation />

        <View style={[styles.header, { paddingHorizontal: s(Theme.spacing.lg), paddingTop: s(Theme.spacing.md), paddingBottom: s(Theme.spacing.md) }]}>
          <TouchableOpacity 
            onPress={() => {
              if (router.canGoBack()) {
                router.back();
              } else {
                router.replace('/(tabs)');
              }
            }} 
            style={[styles.backButton, { width: s(40), height: s(40) }]}
          >
            <Ionicons name="arrow-back" size={s(24)} color="#FFFFFF" />
          </TouchableOpacity>
          <View style={[styles.titleContainer, { gap: s(Theme.spacing.sm) }]}>
            <Text style={[styles.title, { fontSize: s(36) }]}>Notifications</Text>
            {unreadCount > 0 && (
              <View style={[styles.unreadBadge, { minWidth: s(24), height: s(24), borderRadius: s(12), paddingHorizontal: s(8) }]}>
                <Text style={[styles.unreadText, { fontSize: s(12) }]}>{unreadCount}</Text>
              </View>
            )}
          </View>
          <View style={[styles.spacer, { width: s(40) }]} />
        </View>

        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={[styles.scrollContent, { paddingHorizontal: s(Theme.spacing.lg), paddingTop: s(Theme.spacing.sm), paddingBottom: s(120) }]}
          showsVerticalScrollIndicator={false}
        >
          {notifications.length === 0 ? (
            <View style={[styles.emptyContainer, { paddingVertical: s(Theme.spacing.xl * 2) }]}>
              <Ionicons name="notifications-off-outline" size={s(64)} color="rgba(255, 255, 255, 0.4)" />
              <Text style={[styles.emptyText, { fontSize: s(18), marginTop: s(Theme.spacing.md) }]}>No notifications</Text>
              <Text style={[styles.emptySubtext, { fontSize: s(14), marginTop: s(Theme.spacing.xs) }]}>You're all caught up</Text>
            </View>
          ) : (
            notifications.map((notification) => (
              <TouchableOpacity
                key={notification.id}
                style={[
                  styles.notificationCard,
                  { padding: s(Theme.spacing.md), marginBottom: s(Theme.spacing.sm), borderRadius: s(Theme.borderRadius.sm), borderWidth: s(2) },
                  !notification.read && styles.unreadCard,
                  (!isLoggedIn || !authChecked) && styles.notificationCardDisabled
                ]}
                onPress={() => handleNotificationPress(notification)}
                disabled={!isLoggedIn || !authChecked}
                activeOpacity={0.7}
              >
                <View style={[styles.textContainer, { gap: s(6) }]}>
                  <Text style={[
                    styles.notificationTitle,
                    { fontSize: s(16) },
                    !notification.read && styles.unreadTitle
                  ]}>
                    {notification.title}
                  </Text>
                  <Text style={[styles.notificationMessage, { fontSize: s(15), lineHeight: s(22) }]}>{notification.message}</Text>
                  <Text style={[styles.notificationTime, { fontSize: s(13) }]}>
                    {formatTimestamp(notification.timestamp)}
                  </Text>
                </View>
              </TouchableOpacity>
            ))
          )}
        </ScrollView>
      </SafeAreaView>

      {/* Notification Detail Modal */}
      {selectedNotification && (
        <Modal
          visible={selectedNotification !== null}
          animationType="slide"
          transparent={false}
          onRequestClose={() => setSelectedNotification(null)}
        >
          <LinearGradient
            colors={Theme.gradients.miamiOcean as [string, string, string]}
            style={styles.modalContainer}
          >
            <SafeAreaView style={[styles.modalSafeArea, { paddingTop: insets.top }]}>
              <WaveAnimation />
              
              <View style={styles.modalHeader}>
                <TouchableOpacity
                  onPress={() => setSelectedNotification(null)}
                  style={styles.closeButton}
                  activeOpacity={0.7}
                >
                  <Ionicons name="close" size={s(28)} color="#FFFFFF" />
                </TouchableOpacity>
                <View style={styles.modalHeaderSpacer} />
              </View>

              <ScrollView
                style={styles.modalContent}
                contentContainerStyle={styles.modalScrollContent}
                showsVerticalScrollIndicator={false}
              >
                <Text style={styles.modalTitle}>{selectedNotification.title}</Text>
                <Text style={styles.modalMessage}>{selectedNotification.message}</Text>
                <Text style={styles.modalTimestamp}>
                  {selectedNotification.timestamp.toLocaleString('en-US', {
                    weekday: 'long',
                    year: 'numeric',
                    month: 'long',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                    hour12: true
                  })}
                </Text>
              </ScrollView>

              <View style={styles.modalFooter}>
                <TouchableOpacity
                  style={styles.deleteButton}
                  onPress={handleDismissNotification}
                  activeOpacity={0.8}
                >
                  <Ionicons name="trash-outline" size={s(20)} color="#FFFFFF" />
                  <Text style={styles.deleteButtonText}>Dismiss</Text>
                </TouchableOpacity>
              </View>
            </SafeAreaView>
          </LinearGradient>
        </Modal>
      )}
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
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: s(32),
    paddingTop: s(24),
    paddingBottom: s(24),
  },
  backButton: {
    width: s(40),
    height: s(40),
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleContainer: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: s(16),
  },
  title: {
    fontSize: ms(36),
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.5,
    lineHeight: ms(36) * 1.1,
  },
  spacer: {
    width: s(40),
  },
  unreadBadge: {
    minWidth: s(24),
    height: s(24),
    borderRadius: s(12),
    paddingHorizontal: s(8),
    backgroundColor: Theme.colors.lightGold,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreadText: {
    fontSize: ms(12),
    fontWeight: '700',
    color: '#005C7A',
    lineHeight: ms(12) * 1.2,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: s(32),
    paddingTop: s(16),
    paddingBottom: s(120),
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: s(80),
  },
  emptyText: {
    fontSize: ms(18),
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    textAlign: 'center',
    marginTop: s(24),
    lineHeight: ms(18) * 1.3,
  },
  emptySubtext: {
    fontSize: ms(14),
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    textAlign: 'center',
    opacity: 0.7,
    maxWidth: '100%',
    flexWrap: 'wrap',
    marginTop: s(8),
    lineHeight: ms(14) * 1.4,
  },
  notificationCard: {
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderColor: 'transparent',
    padding: s(24),
    marginBottom: s(16),
    borderRadius: s(12),
    borderWidth: s(2),
  },
  notificationCardDisabled: {
    opacity: 0.5,
  },
  unreadCard: {
    borderColor: Theme.colors.lightGold,
  },
  textContainer: {
    gap: s(6),
  },
  notificationTitle: {
    fontSize: ms(16),
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    lineHeight: ms(16) * 1.4,
  },
  unreadTitle: {
    fontWeight: '600',
    color: Theme.colors.textPrimary,
  },
  notificationMessage: {
    fontSize: ms(15),
    fontWeight: '400',
    color: Theme.colors.textPrimary,
    maxWidth: '100%',
    flexWrap: 'wrap',
    lineHeight: ms(15) * 1.47,
  },
  notificationTime: {
    fontSize: ms(13),
    fontWeight: '400',
    color: Theme.colors.textTertiary,
    lineHeight: ms(13) * 1.3,
  },
  modalContainer: {
    flex: 1,
  },
  modalSafeArea: {
    flex: 1,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: s(32),
    paddingTop: s(24),
    paddingBottom: s(16),
  },
  closeButton: {
    width: s(44),
    height: s(44),
    borderRadius: s(22),
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: s(1),
    borderColor: 'rgba(255, 255, 255, 0.2)',
  },
  modalHeaderSpacer: {
    width: s(44),
  },
  modalContent: {
    flex: 1,
  },
  modalScrollContent: {
    paddingHorizontal: s(32),
    paddingTop: s(40),
    paddingBottom: s(40),
  },
  modalTitle: {
    fontSize: ms(32),
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    textAlign: 'center',
    letterSpacing: -0.5,
    marginBottom: s(24),
    lineHeight: ms(32) * 1.25,
  },
  modalMessage: {
    fontSize: ms(18),
    fontWeight: '500',
    color: Theme.colors.textPrimary,
    textAlign: 'center',
    opacity: 0.95,
    maxWidth: '100%',
    flexWrap: 'wrap',
    marginBottom: s(32),
    lineHeight: ms(18) * 1.56,
  },
  modalTimestamp: {
    fontSize: ms(14),
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    textAlign: 'center',
    opacity: 0.8,
    marginBottom: s(40),
    lineHeight: ms(14) * 1.4,
  },
  modalFooter: {
    paddingHorizontal: s(32),
    paddingBottom: s(40),
  },
  deleteButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    borderWidth: s(1),
    borderColor: 'rgba(255, 255, 255, 0.2)',
    paddingVertical: s(24),
    paddingHorizontal: s(32),
    borderRadius: s(16),
    gap: s(16),
    minHeight: hit(44),
  },
  deleteButtonText: {
    fontSize: ms(16),
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    lineHeight: ms(16) * 1.3,
  },
});

