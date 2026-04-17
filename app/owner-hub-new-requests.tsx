import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { Theme } from '../constants/Theme';
import { WaveAnimation } from '../components/WaveAnimation';
import { rentalRequestService } from '../services/rentalRequestService';
import { RentalRequest } from '../types/rentalRequest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { claimBookingRequest, getBookingRequest } from '../services/bookingService';
import { supabase } from '../utils/supabase';
import { getUserProfile } from '../services/profileService';

const OWNER_STATUS_KEY = 'owner_online_status';

export default function NewRequestsScreen() {
  const router = useRouter();
  const [requests, setRequests] = useState<RentalRequest[]>([]);
  const [isOnline, setIsOnline] = useState(false);

  useEffect(() => {
    loadOwnerStatus();
  }, []);

  useEffect(() => {
    loadRequests();
    
    // Set up interval to check and delete old requests every second
    const cleanupInterval = setInterval(() => {
      checkAndDeleteOldRequests();
    }, 1000);

    return () => {
      clearInterval(cleanupInterval);
    };
  }, [isOnline]);

  const loadOwnerStatus = async () => {
    try {
      const status = await AsyncStorage.getItem(OWNER_STATUS_KEY);
      setIsOnline(status === 'true');
    } catch (error) {
      console.error('Error loading owner status:', error);
    }
  };

  const loadRequests = async () => {
    try {
      // Only load requests if owner is online
      if (!isOnline) {
        setRequests([]);
        return;
      }

      const pendingRequests = await rentalRequestService.getPendingRequests();
      // Filter to only show requests from the past 30 seconds
      const now = Date.now();
      const thirtySecondsAgo = now - 30 * 1000;
      
      const recentRequests = pendingRequests.filter(request => {
        const createdAt = new Date(request.createdAt).getTime();
        return createdAt >= thirtySecondsAgo;
      });
      
      setRequests(recentRequests);
    } catch (error) {
      console.error('Error loading requests:', error);
    }
  };

  const checkAndDeleteOldRequests = async () => {
    try {
      // Only process requests if owner is online
      if (!isOnline) {
        setRequests([]);
        return;
      }

      const pendingRequests = await rentalRequestService.getPendingRequests();
      const now = Date.now();
      const thirtySecondsAgo = now - 30 * 1000;
      
      // Create a set of pending request IDs for quick lookup
      const pendingRequestIds = new Set(pendingRequests.map(r => r.id));
      
      // Check currently displayed requests - if they're not in pending list anymore,
      // they were taken by someone else (status changed) - delete them
      for (const request of requests) {
        if (!pendingRequestIds.has(request.id)) {
          // Request was taken by someone else - delete it from storage
          await rentalRequestService.deleteRequest(request.id);
        }
      }
      
      // Find requests older than 30 seconds and delete them
      const oldRequests = pendingRequests.filter(request => {
        const createdAt = new Date(request.createdAt).getTime();
        return createdAt < thirtySecondsAgo;
      });
      
      for (const request of oldRequests) {
        await rentalRequestService.deleteRequest(request.id);
      }
      
      // Update the displayed requests - only show requests that are:
      // 1. Still in pending_owner status (getPendingRequests already filters this)
      // 2. Within the past 30 seconds
      const recentRequests = pendingRequests.filter(request => {
        const createdAt = new Date(request.createdAt).getTime();
        return createdAt >= thirtySecondsAgo;
      });
      
      setRequests(recentRequests);
    } catch (error) {
      console.error('Error checking old requests:', error);
    }
  };

  const handleAccept = async (requestId: string) => {
    try {
      // Get current user ID from auth
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        alert('Error', 'You must be logged in to accept requests');
        return;
      }

      // Verify user is an owner
      const profile = await getUserProfile(user.id);
      if (profile && (profile as any).role !== 'owner') {
        alert('Error', 'Only owners can accept requests');
        return;
      }

      const ownerId = user.id;

      // Immediately claim and lock the request (holds it but doesn't fully book)
      const claimResult = await claimBookingRequest(requestId, ownerId);
      
      if (!claimResult.success) {
        alert(
          'Request Unavailable',
          claimResult.error || 'This request is no longer available. It may have been claimed by another owner.',
          [{ text: 'OK' }]
        );
        // Reload requests to update UI
        loadRequests();
        return;
      }

      // Request is now locked (OWNER_LOCKED status) - navigate to listing selection
      router.push({
        pathname: '/owner-select-listing-time',
        params: { requestId },
      });
    } catch (error: any) {
      console.error('Error accepting request:', error);
      alert('Error', error.message || 'Failed to accept request. Please try again.');
    }
  };

  const handleDecline = async (requestId: string) => {
    try {
      await rentalRequestService.updateStatus(requestId, 'declined');
      loadRequests(); // Reload the list
    } catch (error) {
      console.error('Error declining request:', error);
    }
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
            activeOpacity={0.7}
          >
            <Ionicons name="arrow-back" size={24} color="#FFFFFF" />
          </TouchableOpacity>
          <Text style={styles.title}>New Requests</Text>
          <View style={styles.placeholder} />
        </View>

        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {requests.length === 0 ? (
            <View style={styles.emptyContainer}>
              <Ionicons name="notifications-off-outline" size={64} color="rgba(255, 255, 255, 0.5)" />
              <Text style={styles.emptyText}>No new requests</Text>
              <Text style={styles.emptySubtext}>New rental requests will appear here</Text>
            </View>
          ) : (
            requests.map((request) => (
              <View key={request.id} style={styles.requestCard}>
                <View style={styles.requestHeader}>
                  <Text style={styles.renterName}>{request.renterName || 'Guest'}</Text>
                  <View style={styles.timeBadge}>
                    <Ionicons name="time-outline" size={14} color="#00B4DB" />
                    <Text style={styles.timeText}>{request.hours} hours</Text>
                  </View>
                </View>

                <View style={styles.requestDetails}>
                  <View style={styles.detailRow}>
                    <Ionicons name="calendar-outline" size={16} color="rgba(255, 255, 255, 0.7)" />
                    <Text style={styles.detailText}>
                      {new Date(request.createdAt).toLocaleDateString()} • {new Date(request.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </Text>
                  </View>
                  <View style={styles.detailRow}>
                    <Ionicons name="cash-outline" size={16} color="rgba(255, 255, 255, 0.7)" />
                    <Text style={styles.detailText}>
                      Payout: ${(request.hours * 120).toFixed(0)} to you
                    </Text>
                  </View>
                  <View style={styles.detailRow}>
                    <Ionicons name="location-outline" size={16} color="rgba(255, 255, 255, 0.7)" />
                    <Text style={styles.detailText}>Miami Beach, Haulover</Text>
                  </View>
                </View>

                <View style={styles.actionButtons}>
                  <TouchableOpacity
                    style={styles.declineButton}
                    onPress={() => handleDecline(request.id)}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.declineButtonText}>Decline</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.acceptButton}
                    onPress={() => handleAccept(request.id)}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.acceptButtonText}>Accept</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))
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
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
    paddingBottom: Theme.spacing.sm,
  },
  backButton: {
    padding: Theme.spacing.xs,
  },
  title: {
    fontSize: 28,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.5,
  },
  placeholder: {
    width: 40,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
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
    opacity: 0.8,
  },
  requestCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.lg,
    marginBottom: Theme.spacing.md,
    ...Theme.shadows.glass,
  },
  requestHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: Theme.spacing.md,
  },
  renterName: {
    fontSize: 20,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
  },
  timeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Theme.spacing.xs,
    backgroundColor: 'rgba(0, 180, 219, 0.3)',
    borderRadius: Theme.borderRadius.sm,
    paddingVertical: 4,
    paddingHorizontal: Theme.spacing.sm,
  },
  timeText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#00B4DB',
  },
  requestDetails: {
    gap: Theme.spacing.xs,
    marginBottom: Theme.spacing.md,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Theme.spacing.xs,
  },
  detailText: {
    fontSize: 14,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    opacity: 0.9,
  },
  actionButtons: {
    flexDirection: 'row',
    gap: Theme.spacing.sm,
    marginTop: Theme.spacing.sm,
  },
  declineButton: {
    flex: 1,
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.3)',
    borderRadius: Theme.borderRadius.md,
    paddingVertical: Theme.spacing.sm,
    alignItems: 'center',
  },
  declineButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
  },
  acceptButton: {
    flex: 1,
    backgroundColor: '#00B4DB',
    borderRadius: Theme.borderRadius.md,
    paddingVertical: Theme.spacing.sm,
    alignItems: 'center',
  },
  acceptButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#FFFFFF',
  },
});

