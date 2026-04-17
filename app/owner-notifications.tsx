import React, { useState, useCallback } from 'react';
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
import { useRouter, useFocusEffect } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Theme } from '../constants/Theme';
import { WaveAnimation } from '../components/WaveAnimation';
import { getUserStorageKey } from '../utils/auth';
import { supabase } from '../utils/supabase';
import { OwnerNotification, getNotificationsFromDB } from '../services/notificationService';
import { formatTimestamp } from '../utils/dateTime';

const OWNER_NOTIFICATIONS_STORAGE_KEY = 'owner_notifications_storage';
const DISMISSED_OWNER_NOTIFICATIONS_KEY = 'dismissed_owner_notifications';
const READ_OWNER_NOTIFICATIONS_KEY = 'read_owner_notifications';

export default function OwnerNotificationsScreen() {
  const router = useRouter();
  const [notifications, setNotifications] = useState<OwnerNotification[]>([]);
  const [selectedNotification, setSelectedNotification] = useState<OwnerNotification | null>(null);
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(new Set());
  const [readIds, setReadIds] = useState<Set<string>>(new Set());

  // Load all data when screen comes into focus
  useFocusEffect(
    useCallback(() => {
      loadAllData();
    }, [])
  );

  const loadAllData = async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        setNotifications([]);
        return;
      }

      // Load dismissed IDs, read IDs, and notifications in parallel
      const [dismissedKey, readKey, notificationsKey] = await Promise.all([
        getUserStorageKey(DISMISSED_OWNER_NOTIFICATIONS_KEY),
        getUserStorageKey(READ_OWNER_NOTIFICATIONS_KEY),
        getUserStorageKey(OWNER_NOTIFICATIONS_STORAGE_KEY),
      ]);

      const [dismissedData, readData, notificationsData, dbNotifications] = await Promise.all([
        AsyncStorage.getItem(dismissedKey),
        AsyncStorage.getItem(readKey),
        AsyncStorage.getItem(notificationsKey),
        getNotificationsFromDB(user.id, 100), // Load from DB as well
      ]);

      // Set dismissed IDs
      const dismissedSet = dismissedData ? new Set<string>(JSON.parse(dismissedData)) : new Set<string>();
      setDismissedIds(dismissedSet);

      // Set read IDs
      const readSet = readData ? new Set<string>(JSON.parse(readData)) : new Set<string>();
      setReadIds(readSet);

      // Combine notifications from AsyncStorage and DB
      const parseTimestamp = (timestamp: string | undefined): Date => {
        if (!timestamp) return new Date();
        const parsed = new Date(timestamp);
        return isNaN(parsed.getTime()) ? new Date() : parsed;
      };

      // Load from AsyncStorage (for backward compatibility)
      let notificationList: OwnerNotification[] = [];
      if (notificationsData) {
        notificationList = JSON.parse(notificationsData)
          .map((n: any) => ({
            ...n,
            timestamp: parseTimestamp(n.timestamp),
          }));
      }

      // Also load from DB and merge (DB is source of truth)
      const dbNotificationMap = new Map<string, OwnerNotification>();
      dbNotifications.forEach((n) => {
        // Map DB notification to OwnerNotification format
        const ownerNotif: OwnerNotification = {
          id: n.id,
          type: n.type === 'system' ? 'system' : n.type as any,
          title: n.title,
          message: n.body,
          timestamp: parseTimestamp(n.created_at),
          read: !!n.read_at,
          actionUrl: n.data?.actionUrl,
        };
        dbNotificationMap.set(n.id, ownerNotif);
      });

      // Merge: DB notifications take precedence, but keep AsyncStorage ones that aren't in DB
      const mergedNotifications = new Map<string, OwnerNotification>();
      
      // Add DB notifications first (source of truth)
      dbNotificationMap.forEach((notif, id) => {
        mergedNotifications.set(id, notif);
      });

      // Add AsyncStorage notifications that aren't in DB
      notificationList.forEach((notif) => {
        if (!mergedNotifications.has(notif.id)) {
          mergedNotifications.set(notif.id, notif);
        }
      });

      // Convert to array, filter dismissed, and sort
      const finalNotifications = Array.from(mergedNotifications.values())
        .filter((n: OwnerNotification) => !dismissedSet.has(n.id))
        .sort((a: OwnerNotification, b: OwnerNotification) => 
          b.timestamp.getTime() - a.timestamp.getTime()
        );

      setNotifications(finalNotifications);
    } catch (error) {
      console.error('Error loading notifications:', error);
      setNotifications([]);
    }
  };

  const saveReadNotification = async (notificationId: string) => {
    try {
      const newReadIds = new Set(readIds);
      newReadIds.add(notificationId);
      setReadIds(newReadIds);
      
      const readKey = await getUserStorageKey(READ_OWNER_NOTIFICATIONS_KEY);
      await AsyncStorage.setItem(readKey, JSON.stringify(Array.from(newReadIds)));
    } catch (error) {
      console.error('Error saving read notification:', error);
    }
  };

  const dismissNotification = async (notificationId: string) => {
    try {
      // Add to dismissed set
      const newDismissedIds = new Set(dismissedIds);
      newDismissedIds.add(notificationId);
      setDismissedIds(newDismissedIds);

      const dismissedKey = await getUserStorageKey(DISMISSED_OWNER_NOTIFICATIONS_KEY);
      await AsyncStorage.setItem(dismissedKey, JSON.stringify(Array.from(newDismissedIds)));

      // Remove from stored notifications
      const notificationsKey = await getUserStorageKey(OWNER_NOTIFICATIONS_STORAGE_KEY);
      const stored = await AsyncStorage.getItem(notificationsKey);
      if (stored) {
        const notifications = JSON.parse(stored);
        const filtered = notifications.filter((n: any) => n.id !== notificationId);
        await AsyncStorage.setItem(notificationsKey, JSON.stringify(filtered));
      }

      // Update local state
      setNotifications(prev => prev.filter(n => n.id !== notificationId));
      setSelectedNotification(null);
    } catch (error) {
      console.error('Error dismissing notification:', error);
    }
  };

  const handleNotificationPress = async (notification: OwnerNotification) => {
    // Mark as read when viewed
    if (!readIds.has(notification.id)) {
      await saveReadNotification(notification.id);
    }
    setSelectedNotification(notification);
  };


  return (
    <LinearGradient
      colors={Theme.gradients.miamiOcean as [string, string, string]}
      style={styles.container}
    >
      <SafeAreaView style={styles.safeArea}>
        <WaveAnimation />

        <View style={styles.header}>
          <TouchableOpacity 
            onPress={() => router.back()} 
            style={styles.backButton}
          >
            <Ionicons name="arrow-back" size={24} color="#FFFFFF" />
          </TouchableOpacity>
          <View style={styles.titleContainer}>
            <Text style={styles.title}>Owner Notifications</Text>
          </View>
          <View style={styles.spacer} />
        </View>

        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {notifications.length === 0 ? (
            <View style={styles.emptyContainer}>
              <Ionicons name="notifications-off-outline" size={64} color="rgba(255, 255, 255, 0.4)" />
              <Text style={styles.emptyText}>No notifications</Text>
              <Text style={styles.emptySubtext}>You're all caught up</Text>
            </View>
          ) : (
            notifications.map((notification) => {
              return (
                <TouchableOpacity
                  key={notification.id}
                  style={styles.notificationCard}
                  onPress={() => handleNotificationPress(notification)}
                  activeOpacity={0.7}
                >
                  <View style={styles.textContainer}>
                    <Text style={styles.notificationTitle}>
                      {notification.title}
                    </Text>
                    <Text style={styles.notificationMessage}>{notification.message}</Text>
                    <Text style={styles.notificationTime}>
                      {formatTimestamp(notification.timestamp)}
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            })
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
            <SafeAreaView style={styles.modalSafeArea}>
              <WaveAnimation />
              
              <View style={styles.modalHeader}>
                <TouchableOpacity
                  onPress={() => setSelectedNotification(null)}
                  style={styles.closeButton}
                  activeOpacity={0.7}
                >
                  <Ionicons name="close" size={28} color="#FFFFFF" />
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
                  onPress={() => dismissNotification(selectedNotification.id)}
                  activeOpacity={0.8}
                >
                  <Ionicons name="trash-outline" size={20} color="#FFFFFF" />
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
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
    paddingBottom: Theme.spacing.md,
  },
  backButton: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleContainer: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Theme.spacing.sm,
    justifyContent: 'center',
  },
  title: {
    fontSize: 36,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.5,
  },
  spacer: {
    width: 40,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.sm,
    paddingBottom: 120,
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: Theme.spacing.xl * 2,
  },
  emptyText: {
    fontSize: 18,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    marginTop: Theme.spacing.md,
    textAlign: 'center',
  },
  emptySubtext: {
    fontSize: 14,
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    marginTop: Theme.spacing.xs,
    textAlign: 'center',
    opacity: 0.7,
  },
  notificationCard: {
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderRadius: Theme.borderRadius.sm,
    padding: Theme.spacing.md,
    marginBottom: Theme.spacing.sm,
  },
  textContainer: {
    gap: 6,
  },
  notificationTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
  },
  notificationMessage: {
    fontSize: 15,
    fontWeight: '400',
    color: Theme.colors.textPrimary,
    lineHeight: 22,
  },
  notificationTime: {
    fontSize: 13,
    fontWeight: '400',
    color: Theme.colors.textTertiary,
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
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
    paddingBottom: Theme.spacing.sm,
  },
  closeButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.2)',
  },
  modalHeaderSpacer: {
    width: 44,
  },
  modalContent: {
    flex: 1,
  },
  modalScrollContent: {
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.xl,
    paddingBottom: Theme.spacing.xl,
  },
  modalTitle: {
    fontSize: 32,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    textAlign: 'center',
    marginBottom: Theme.spacing.md,
    letterSpacing: -0.5,
  },
  modalMessage: {
    fontSize: 18,
    fontWeight: '500',
    color: Theme.colors.textPrimary,
    textAlign: 'center',
    lineHeight: 28,
    marginBottom: Theme.spacing.lg,
    opacity: 0.95,
  },
  modalTimestamp: {
    fontSize: 14,
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    textAlign: 'center',
    marginBottom: Theme.spacing.xl,
    opacity: 0.8,
  },
  modalFooter: {
    paddingHorizontal: Theme.spacing.lg,
    paddingBottom: Theme.spacing.xl,
  },
  deleteButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    borderRadius: Theme.borderRadius.md,
    paddingVertical: Theme.spacing.md,
    paddingHorizontal: Theme.spacing.lg,
    gap: Theme.spacing.sm,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.2)',
  },
  deleteButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
  },
});

