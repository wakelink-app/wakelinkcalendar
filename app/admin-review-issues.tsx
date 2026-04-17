/**
 * Secret admin screen: review reported issues.
 * Accessed via tiny hidden button on Support page.
 * Unlock via one-time code emailed only to wakelinkllc@gmail.com (Request code → enter code → Verify).
 */
import React, { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  Modal,
  Dimensions,
  InteractionManager,
  FlatList,
} from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  withSpring,
  Easing,
  runOnJS,
  cancelAnimation,
} from 'react-native-reanimated';
import { Gesture, GestureDetector, TouchableOpacity as RNGHTouchableOpacity } from 'react-native-gesture-handler';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ImageView from 'react-native-image-viewing';
import { Theme } from '../constants/Theme';
import { alert } from '../utils/alert';
import { WaveAnimation } from '../components/WaveAnimation';
import { s, ms } from '../utils/scale';
import { triggerLightPress } from '../utils/haptics';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');
const ISSUE_SHEET_HEIGHT = SCREEN_HEIGHT * 0.85;
const PHOTO_SHEET_HEIGHT = SCREEN_HEIGHT * 0.88;
const SWIPE_THRESHOLD = 100;

const API_URL = process.env.EXPO_PUBLIC_API_URL || '';

// Try /api/admin/* first; if 404, try /admin/* (backend registers both for Vercel compatibility).
// Always request fresh response (no cache) so we never get 304 with empty body.
async function adminFetch(path: string, options: RequestInit): Promise<Response> {
  const opts = { ...options, cache: 'no-store' as RequestInit['cache'] };
  const withApi = `${API_URL}/api/admin${path}`;
  const res = await fetch(withApi, opts);
  if (res.status === 404) {
    return fetch(`${API_URL}/admin${path}`, opts);
  }
  return res;
}

export interface AdminIssue {
  id: string;
  booking_id: string;
  reporter_user_id: string;
  reporter_role: string;
  issue_type: string;
  description: string;
  notes: string | null;
  photo_urls: string[] | null;
  /** Snapshot from booking at report time; preferred over admin API pre-ride fetch */
  pre_ride_photo_urls?: string[] | null;
  charge_amount_cents: number | null;
  status: string;
  resolution: string | null;
  created_at: string;
  resolved_at: string | null;
}

function formatDate(iso: string) {
  try {
    return new Date(iso).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
  } catch {
    return iso;
  }
}

function toIntCents(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.round(v);
  if (typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v)) {
    const n = Number(v);
    return Number.isFinite(n) ? Math.round(n) : null;
  }
  return null;
}

/** Admin API may return snake_case (DB) or camelCase; normalize so UI/actions work. */
function normalizeAdminIssueFromApi(raw: unknown): AdminIssue {
  const r = raw as Record<string, unknown>;
  const photosRaw = r.photo_urls ?? r.photoUrls;
  const photo_urls = Array.isArray(photosRaw)
    ? (photosRaw as unknown[]).filter((u): u is string => typeof u === 'string' && u.length > 0)
    : null;
  const preRideRaw = r.pre_ride_photo_urls ?? r.preRidePhotoUrls;
  const preRideArr = Array.isArray(preRideRaw)
    ? (preRideRaw as unknown[]).filter((u): u is string => typeof u === 'string' && u.length > 0)
    : [];
  return {
    id: String(r.id ?? ''),
    booking_id: String(r.booking_id ?? r.bookingId ?? ''),
    reporter_user_id: String(r.reporter_user_id ?? r.reporterUserId ?? ''),
    reporter_role: String(r.reporter_role ?? r.reporterRole ?? ''),
    issue_type: String(r.issue_type ?? r.issueType ?? ''),
    description: String(r.description ?? ''),
    notes: typeof r.notes === 'string' ? r.notes : null,
    photo_urls,
    pre_ride_photo_urls: preRideArr.length > 0 ? preRideArr : undefined,
    charge_amount_cents:
      toIntCents(r.charge_amount_cents) ?? toIntCents(r.chargeAmountCents) ?? null,
    status: String(r.status ?? ''),
    resolution: typeof r.resolution === 'string' ? r.resolution : null,
    created_at: String(r.created_at ?? r.createdAt ?? ''),
    resolved_at:
      typeof r.resolved_at === 'string'
        ? r.resolved_at
        : typeof r.resolvedAt === 'string'
          ? r.resolvedAt
          : null,
  };
}

export default function AdminReviewIssuesScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ token?: string }>();
  const insets = useSafeAreaInsets();
  const opacity = useSharedValue(0);
  const scale = useSharedValue(0.94);
  const issueSheetTranslateY = useSharedValue(ISSUE_SHEET_HEIGHT);
  const issueSheetOpacity = useSharedValue(0);
  const photoSheetTranslateY = useSharedValue(PHOTO_SHEET_HEIGHT);
  const photoSheetOverlayOpacity = useSharedValue(0);

  useEffect(() => {
    opacity.value = withTiming(1, { duration: 320, easing: Easing.out(Easing.cubic) });
    scale.value = withTiming(1, { duration: 280, easing: Easing.out(Easing.cubic) });
  }, []);

  const fadeInStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ scale: scale.value }],
  }));

  const ZOOM_OUT_DURATION = 200;
  const goBack = () => router.back();
  const handleBack = () => {
    opacity.value = withTiming(0, { duration: ZOOM_OUT_DURATION, easing: Easing.in(Easing.cubic) });
    scale.value = withTiming(0.4, { duration: ZOOM_OUT_DURATION, easing: Easing.in(Easing.cubic) }, () => {
      'worklet';
      runOnJS(goBack)();
    });
  };

  const [adminToken, setAdminToken] = useState<string | null>(params.token || null);
  const [code, setCode] = useState('');
  const [requestSent, setRequestSent] = useState(false);
  const [unlocked, setUnlocked] = useState(!!params.token);
  const [issues, setIssues] = useState<AdminIssue[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [debugInfo, setDebugInfo] = useState<{ issuesCount: number | null; supabaseUrl: string | null; error?: string } | null>(null);
  const [selectedIssue, setSelectedIssue] = useState<AdminIssue | null>(null);
  const [showIssueDetail, setShowIssueDetail] = useState(false);
  const [sheetContentReady, setSheetContentReady] = useState(false);
  const [preRidePhotos, setPreRidePhotos] = useState<string[]>([]);
  const [showPhotoViewer, setShowPhotoViewer] = useState(false);
  const [photoViewerPhotos, setPhotoViewerPhotos] = useState<string[]>([]);
  const [photoViewerTitle, setPhotoViewerTitle] = useState('');
  const [photoViewerIndex, setPhotoViewerIndex] = useState(0);
  const [photoViewerMode, setPhotoViewerMode] = useState<'preRide' | 'claim' | 'compare'>('claim');
  const [zoomedPhotoUri, setZoomedPhotoUri] = useState<string | null>(null);
  const sheetMountRef = useRef(false);
  const issueSheetContentReadyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const issueCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const photoCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (issueCloseTimerRef.current) clearTimeout(issueCloseTimerRef.current);
      if (issueSheetContentReadyTimerRef.current) clearTimeout(issueSheetContentReadyTimerRef.current);
      if (photoCloseTimerRef.current) clearTimeout(photoCloseTimerRef.current);
    };
  }, []);

  const headers = () => ({
    'Content-Type': 'application/json',
    'x-admin-key': adminToken || '',
  });

  const fetchIssues = useCallback(async () => {
    if (!API_URL || API_URL === 'https://your-api.com') {
      setError('API URL not configured');
      return;
    }
    if (!adminToken) return;
    setLoading(true);
    setError(null);
    try {
      const res = await adminFetch('/issues', { method: 'GET', headers: headers() });
      if (res.status === 401) {
        setError('Session expired. Request a new code.');
        setUnlocked(false);
        setAdminToken(null);
        return;
      }
      if (!res.ok) {
        const body = await res.text();
        setError(body || `Error ${res.status}`);
        return;
      }
      const data = await res.json();
      setIssues((data.issues || []).map(normalizeAdminIssueFromApi));
      setUnlocked(true);
      setDebugInfo(null); // Clear debug when we have data
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Network error');
    } finally {
      setLoading(false);
    }
  }, [adminToken]);

  // When arriving with token from admin-hub, fetch issues immediately
  useEffect(() => {
    if (params.token && unlocked && adminToken) {
      fetchIssues();
    }
  }, [params.token, unlocked, adminToken, fetchIssues]);

  const handleRequestCode = async () => {
    if (!API_URL || API_URL === 'https://your-api.com') {
      setError('API URL not configured');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await adminFetch('/request-admin-code', { method: 'POST', headers: { 'Content-Type': 'application/json' } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data.error || `Error ${res.status}`;
        const extra = [data.details, data.hint].filter(Boolean).join(' ');
        setError(extra ? `${msg}. ${extra}` : msg);
        return;
      }
      setRequestSent(true);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Request failed');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyCode = async () => {
    if (!API_URL || API_URL === 'https://your-api.com') {
      setError('API URL not configured');
      return;
    }
    const trimmed = code.trim();
    if (!trimmed) {
      setError('Enter the code from the email');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await adminFetch('/verify-admin-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: trimmed }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Invalid or expired code');
        return;
      }
      if (data.token) {
        setAdminToken(data.token);
        setCode('');
        setRequestSent(false);
        setLoading(true);
        try {
          const listRes = await adminFetch('/issues', {
            method: 'GET',
            headers: { 'Content-Type': 'application/json', 'x-admin-key': data.token },
          });
          if (listRes.ok) {
            const listData = await listRes.json();
            setIssues((listData.issues || []).map(normalizeAdminIssueFromApi));
            setUnlocked(true);
          } else {
            setUnlocked(true);
          }
        } catch {
          setUnlocked(true);
        } finally {
          setLoading(false);
        }
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Verify failed');
    } finally {
      setLoading(false);
    }
  };

  // Show submitted and under_review issues (exclude resolved)
  const pending = issues.filter((i) => ['submitted', 'under_review'].includes(i.status || ''));

  const handleResolveNoAction = async (issue: AdminIssue) => {
    setActionLoading(issue.id);
    try {
      const res = await adminFetch('/resolve-no-action', {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify({ issueId: issue.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        alert('Error', data.error || `Resolve failed: ${res.status}`);
        return;
      }
      setIssues((prev) => prev.filter((i) => i.id !== issue.id));
      handleIssueDetailClose();
      alert('Done', 'Issue marked as resolved (no action).');
    } catch (e: unknown) {
      alert('Error', e instanceof Error ? e.message : 'Resolve failed');
    } finally {
      setActionLoading(null);
    }
  };

  const handleIssueDetailClose = useCallback(() => {
    if (issueCloseTimerRef.current) {
      clearTimeout(issueCloseTimerRef.current);
      issueCloseTimerRef.current = null;
    }
    if (issueSheetContentReadyTimerRef.current) {
      clearTimeout(issueSheetContentReadyTimerRef.current);
      issueSheetContentReadyTimerRef.current = null;
    }
    if (photoCloseTimerRef.current) {
      clearTimeout(photoCloseTimerRef.current);
      photoCloseTimerRef.current = null;
    }
    sheetMountRef.current = false;
    setSheetContentReady(false);
    setPreRidePhotos([]);
    setShowPhotoViewer(false);
    setZoomedPhotoUri(null);
    cancelAnimation(issueSheetTranslateY);
    cancelAnimation(issueSheetOpacity);
    issueSheetTranslateY.value = ISSUE_SHEET_HEIGHT;
    issueSheetOpacity.value = 0;
    cancelAnimation(photoSheetTranslateY);
    cancelAnimation(photoSheetOverlayOpacity);
    photoSheetTranslateY.value = PHOTO_SHEET_HEIGHT;
    photoSheetOverlayOpacity.value = 0;
    setShowIssueDetail(false);
    setSelectedIssue(null);
  }, [issueSheetTranslateY, issueSheetOpacity, photoSheetTranslateY, photoSheetOverlayOpacity]);

  const handleClosePhotoSheet = useCallback(() => {
    triggerLightPress();
    setZoomedPhotoUri(null);
    if (photoCloseTimerRef.current) {
      clearTimeout(photoCloseTimerRef.current);
      photoCloseTimerRef.current = null;
    }
    photoSheetTranslateY.value = withTiming(PHOTO_SHEET_HEIGHT, {
      duration: 260,
      easing: Easing.in(Easing.cubic),
    });
    photoSheetOverlayOpacity.value = withTiming(0, { duration: 200 });
    photoCloseTimerRef.current = setTimeout(() => {
      photoCloseTimerRef.current = null;
      setShowPhotoViewer(false);
    }, 280);
  }, [photoSheetTranslateY, photoSheetOverlayOpacity]);

  const handleCloseIssueSheet = useCallback(() => {
    triggerLightPress();
    sheetMountRef.current = false;
    setSheetContentReady(false);
    if (issueCloseTimerRef.current) {
      clearTimeout(issueCloseTimerRef.current);
      issueCloseTimerRef.current = null;
    }
    issueSheetTranslateY.value = withTiming(ISSUE_SHEET_HEIGHT, {
      duration: 280,
      easing: Easing.in(Easing.cubic),
    });
    issueSheetOpacity.value = withTiming(0, { duration: 220 });
    issueCloseTimerRef.current = setTimeout(() => {
      issueCloseTimerRef.current = null;
      handleIssueDetailClose();
    }, 300);
  }, [issueSheetTranslateY, issueSheetOpacity, handleIssueDetailClose]);

  // Pre-ride photos: use snapshot on issue row first; else admin API (legacy / booking-only backends)
  useEffect(() => {
    if (!showIssueDetail || !selectedIssue?.booking_id) return;
    const snap = selectedIssue.pre_ride_photo_urls;
    if (Array.isArray(snap) && snap.length > 0) {
      setPreRidePhotos(snap.filter((u): u is string => typeof u === 'string' && u.length > 0));
      return;
    }
    if (!adminToken) return;
    setPreRidePhotos([]);
    let cancelled = false;
    (async () => {
      try {
        const res = await adminFetch(`/booking/${selectedIssue.booking_id}/pre-ride-photos`, {
          method: 'GET',
          headers: headers(),
        });
        if (cancelled || !res.ok) return;
        const data = await res.json().catch(() => ({}));
        const rawList =
          (data as { pre_ride_photos?: unknown }).pre_ride_photos ??
          (data as { pre_ride_photo_urls?: unknown }).pre_ride_photo_urls ??
          (data as { preRidePhotos?: unknown }).preRidePhotos ??
          (data as { preRidePhotoUrls?: unknown }).preRidePhotoUrls;
        const photos = Array.isArray(rawList)
          ? rawList.filter((u: unknown): u is string => typeof u === 'string' && u.length > 0)
          : [];
        if (photos.length > 0 && !cancelled) {
          setPreRidePhotos(photos);
        }
      } catch {
        // ignore
      }
    })();
    return () => { cancelled = true; };
  }, [showIssueDetail, selectedIssue?.booking_id, selectedIssue?.pre_ride_photo_urls, adminToken]);

  // Open animation only — closing is handled by handleCloseIssueSheet / handleIssueDetailClose
  // (avoids animating shared values while Modal unmounts and prevents InteractionManager pile-up).
  useEffect(() => {
    if (!showIssueDetail || !selectedIssue?.id) return;
    setSheetContentReady(false);
    sheetMountRef.current = true;
    const task = InteractionManager.runAfterInteractions(() => {
      if (!sheetMountRef.current) return;
      triggerLightPress();
      issueSheetTranslateY.value = withTiming(0, {
        duration: 380,
        easing: Easing.out(Easing.cubic),
      });
      issueSheetOpacity.value = withTiming(1, {
        duration: 280,
        easing: Easing.out(Easing.cubic),
      });
    });
    if (issueSheetContentReadyTimerRef.current) {
      clearTimeout(issueSheetContentReadyTimerRef.current);
    }
    issueSheetContentReadyTimerRef.current = setTimeout(() => {
      issueSheetContentReadyTimerRef.current = null;
      if (sheetMountRef.current) setSheetContentReady(true);
    }, 80);
    return () => {
      task.cancel();
      if (issueSheetContentReadyTimerRef.current) {
        clearTimeout(issueSheetContentReadyTimerRef.current);
        issueSheetContentReadyTimerRef.current = null;
      }
    };
  }, [showIssueDetail, selectedIssue?.id]);

  useEffect(() => {
    if (showPhotoViewer) {
      const task = InteractionManager.runAfterInteractions(() => {
        photoSheetTranslateY.value = withTiming(0, {
          duration: 360,
          easing: Easing.out(Easing.cubic),
        });
        photoSheetOverlayOpacity.value = withTiming(1, {
          duration: 280,
          easing: Easing.out(Easing.cubic),
        });
      });
      return () => task.cancel();
    }
    cancelAnimation(photoSheetTranslateY);
    cancelAnimation(photoSheetOverlayOpacity);
    photoSheetTranslateY.value = PHOTO_SHEET_HEIGHT;
    photoSheetOverlayOpacity.value = 0;
    return undefined;
  }, [showPhotoViewer]);

  const closePhotoSheetState = useCallback(() => {
    setZoomedPhotoUri(null);
    setShowPhotoViewer(false);
  }, []);

  const openZoomedPhoto = useCallback((uri: string) => {
    triggerLightPress();
    setZoomedPhotoUri(uri);
  }, []);

  const closeZoomedPhoto = useCallback(() => {
    triggerLightPress();
    setZoomedPhotoUri(null);
  }, []);

  const photoSheetPanGesture = useMemo(
    () =>
      Gesture.Pan()
        .onUpdate((event) => {
          if (event.translationY > 0) {
            photoSheetTranslateY.value = event.translationY;
          }
        })
        .onEnd((event) => {
          if (event.translationY > SWIPE_THRESHOLD || event.velocityY > 500) {
            runOnJS(triggerLightPress)();
            photoSheetTranslateY.value = withTiming(
              PHOTO_SHEET_HEIGHT,
              {
                duration: 260,
                easing: Easing.in(Easing.cubic),
              },
              () => {
                runOnJS(closePhotoSheetState)();
              }
            );
            photoSheetOverlayOpacity.value = withTiming(0, { duration: 200 });
          } else {
            photoSheetTranslateY.value = withSpring(0, {
              damping: 28,
              stiffness: 260,
            });
          }
        }),
    [photoSheetTranslateY, photoSheetOverlayOpacity, closePhotoSheetState]
  );

  const issuePanGesture = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY(12)
        .onUpdate((event) => {
          if (event.translationY > 0) {
            issueSheetTranslateY.value = event.translationY;
          }
        })
        .onEnd((event) => {
          if (event.translationY > SWIPE_THRESHOLD || event.velocityY > 500) {
            runOnJS(triggerLightPress)();
            issueSheetTranslateY.value = withTiming(
              ISSUE_SHEET_HEIGHT,
              {
                duration: 280,
                easing: Easing.in(Easing.cubic),
              },
              () => {
                runOnJS(handleIssueDetailClose)();
              }
            );
            issueSheetOpacity.value = withTiming(0, { duration: 220 });
          } else {
            issueSheetTranslateY.value = withSpring(0, {
              damping: 28,
              stiffness: 260,
            });
          }
        }),
    [issueSheetTranslateY, issueSheetOpacity, handleIssueDetailClose]
  );

  const issueSheetOverlayStyle = useAnimatedStyle(() => ({ opacity: issueSheetOpacity.value }));
  const issueSheetAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: issueSheetTranslateY.value }],
  }));
  const photoSheetOverlayStyle = useAnimatedStyle(() => ({ opacity: photoSheetOverlayOpacity.value }));
  const photoSheetAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: photoSheetTranslateY.value }],
  }));

  return (
    <LinearGradient
      colors={Theme.gradients.miamiOcean as [string, string, string]}
      style={styles.container}
    >
      <Animated.View style={[styles.fadeWrap, fadeInStyle]}>
      <SafeAreaView style={styles.safeArea}>
        <WaveAnimation />
        <View style={styles.header}>
          <TouchableOpacity style={styles.backButton} onPress={handleBack} activeOpacity={0.7}>
            <Ionicons name="arrow-back" size={24} color={Theme.colors.textPrimary} />
          </TouchableOpacity>
          <View style={styles.headerCenter}>
            <Text style={styles.headerTitle}>Review Issues</Text>
            <Text style={styles.headerSubtitle}>Issue reports</Text>
          </View>
          <View style={styles.headerSpacer} />
        </View>

        <KeyboardAvoidingView
          style={styles.keyboard}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          keyboardVerticalOffset={80}
        >
          <ScrollView
            style={styles.scrollView}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="never"
            refreshControl={
              unlocked ? (
                <RefreshControl
                  refreshing={loading}
                  onRefresh={fetchIssues}
                  tintColor="#fff"
                  colors={['#fff']}
                />
              ) : undefined
            }
          >
            {!unlocked ? (
              <View style={styles.unlockCard}>
                <View style={styles.unlockIconWrap}>
                  <Ionicons name="lock-closed" size={28} color="rgba(255,255,255,0.9)" />
                </View>
                <Text style={styles.sectionTitle}>Admin access</Text>
                <Text style={styles.hintText}>
                  A one-time code is sent only to wakelinkllc@gmail.com. Request a code, then enter it below.
                </Text>
                {!requestSent ? (
                  <TouchableOpacity
                    style={[styles.primaryButton, loading && styles.buttonDisabled]}
                    onPress={handleRequestCode}
                    disabled={loading}
                    activeOpacity={0.8}
                  >
                    {loading ? (
                      <ActivityIndicator color="#fff" size="small" />
                    ) : (
                      <>
                        <Ionicons name="mail-outline" size={20} color="#fff" style={styles.btnIcon} />
                        <Text style={styles.primaryButtonText}>Request code</Text>
                      </>
                    )}
                  </TouchableOpacity>
                ) : (
                  <>
                    <Text style={[styles.hintText, { marginBottom: 8 }]}>
                      Code sent to wakelinkllc@gmail.com. Check spam/junk. If it didn’t arrive, open Vercel → your project → Logs, trigger “Request code” again, and look for the logged code.
                    </Text>
                    <TextInput
                      style={styles.input}
                      placeholder="Enter 6-digit code from email"
                      placeholderTextColor="rgba(255,255,255,0.4)"
                      value={code}
                      onChangeText={setCode}
                      keyboardType="number-pad"
                      maxLength={6}
                      autoCapitalize="none"
                      autoCorrect={false}
                    />
                    <TouchableOpacity
                      style={[styles.primaryButton, (loading || !code.trim()) && styles.buttonDisabled]}
                      onPress={handleVerifyCode}
                      disabled={loading || !code.trim()}
                      activeOpacity={0.8}
                    >
                      {loading ? (
                        <ActivityIndicator color="#fff" size="small" />
                      ) : (
                        <>
                          <Ionicons name="checkmark-circle-outline" size={20} color="#fff" style={styles.btnIcon} />
                          <Text style={styles.primaryButtonText}>Verify code</Text>
                        </>
                      )}
                    </TouchableOpacity>
                  </>
                )}
                {error ? <Text style={styles.errorText}>{error}</Text> : null}
              </View>
            ) : (
              <>
                <View style={styles.section}>
                  <View style={styles.sectionHeaderRow}>
                    <Text style={styles.sectionTitle}>Reported issues</Text>
                    <View style={styles.badge}>
                      <Text style={styles.badgeText}>{pending.length}</Text>
                    </View>
                  </View>
                </View>
                {pending.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Ionicons name="checkmark-done" size={48} color="rgba(255,255,255,0.5)" />
                    <Text style={styles.emptyTitle}>No open issues</Text>
                    <Text style={styles.emptyText}>
                      {debugInfo?.issuesCount != null && debugInfo.issuesCount > 0
                        ? `Backend sees ${debugInfo.issuesCount} total issue(s) in DB, but all are resolved.`
                        : debugInfo?.issuesCount === 0
                        ? 'Backend returned 0 issues. If you see data in Supabase, ensure Vercel env vars (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY) match that project.'
                        : 'No open issues to review.'}
                    </Text>
                    <TouchableOpacity
                      style={[styles.debugButton, loading && styles.buttonDisabled]}
                      onPress={async () => {
                        if (!adminToken) return;
                        try {
                          const res = await adminFetch('/debug', { method: 'GET', headers: headers() });
                          const data = await res.json().catch(() => ({}));
                          setDebugInfo({
                            issuesCount: data.issuesCount ?? null,
                            supabaseUrl: data.supabaseUrl ?? null,
                            error: data.error ?? undefined,
                          });
                        } catch {
                          setDebugInfo({ issuesCount: null, supabaseUrl: null, error: 'Request failed' });
                        }
                      }}
                      disabled={loading}
                    >
                      <Ionicons name="bug-outline" size={16} color="#fff" />
                      <Text style={styles.debugButtonText}>Check connection</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <View style={styles.issuesGrid}>
                    {pending.map((issue) => {
                      const photoCount = issue.photo_urls?.length ?? 0;
                      const firstPhoto = issue.photo_urls?.[0];
                      return (
                        <TouchableOpacity
                          key={issue.id}
                          style={styles.issueCard}
                          activeOpacity={0.9}
                          onPress={() => {
                            setSelectedIssue(issue);
                            setShowIssueDetail(true);
                          }}
                        >
                          {firstPhoto ? (
                            <View style={styles.issueCardImageContainer}>
                              <Image source={{ uri: firstPhoto }} style={styles.issueCardImage} contentFit="cover" />
                              {photoCount > 1 && (
                                <View style={styles.photoCountBadge}>
                                  <Ionicons name="images" size={s(12)} color="#FFFFFF" />
                                  <Text style={styles.photoCountText}>{photoCount}</Text>
                                </View>
                              )}
                            </View>
                          ) : (
                            <View style={styles.issueCardImagePlaceholder}>
                              <Ionicons name="warning-outline" size={s(32)} color="rgba(255, 255, 255, 0.5)" />
                            </View>
                          )}
                          <View style={styles.issueCardInfo}>
                            <Text style={styles.issueCardTitle} numberOfLines={1}>{issue.issue_type}</Text>
                            <View style={styles.issueCardBadges}>
                              <View style={[styles.roleBadge, issue.reporter_role === 'owner' && styles.roleBadgeOwner]}>
                                <Text style={styles.roleBadgeText}>{issue.reporter_role}</Text>
                              </View>
                              <View style={styles.statusBadge}>
                                <Text style={styles.statusBadgeText}>{issue.status || 'submitted'}</Text>
                              </View>
                            </View>
                            <Text style={styles.issueCardMeta}>{formatDate(issue.created_at)}</Text>
                          </View>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                )}
              </>
            )}
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
      </Animated.View>

      {/* Issue Detail Bottom Sheet - Same pattern as Quick Picks SkiDetailSheet */}
      <Modal
        visible={showIssueDetail}
        transparent
        animationType="none"
        onRequestClose={handleCloseIssueSheet}
        statusBarTranslucent
      >
        {selectedIssue && (
          <View style={styles.issueSheetModalContainer}>
            <Animated.View style={[styles.issueSheetOverlay, issueSheetOverlayStyle]}>
              <TouchableOpacity
                style={StyleSheet.absoluteFill}
                activeOpacity={1}
                onPress={handleCloseIssueSheet}
              />
            </Animated.View>

            <GestureDetector gesture={issuePanGesture}>
              <Animated.View
                style={[
                  styles.issueSheetContainer,
                  { height: ISSUE_SHEET_HEIGHT + insets.bottom },
                  issueSheetAnimatedStyle,
                ]}
              >
                <LinearGradient
                  colors={Theme.gradients.miamiOcean as [string, string, string]}
                  style={[styles.issueSheetInner, { paddingBottom: insets.bottom }]}
                >
                  {/* Handle Bar - always visible for smooth animation */}
                  <View style={styles.issueSheetHandleContainer}>
                    <View style={styles.issueSheetHandleBar} />
                  </View>

                  {/* Defer heavy content until after sheet has started animating */}
                  {sheetContentReady ? (
                  <>
                  {/* Content */}
                  <ScrollView
              style={styles.issueDetailContent}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.issueDetailScrollContent}
              keyboardShouldPersistTaps="handled"
              removeClippedSubviews={true}
            >
              <View style={styles.issueDetailHeaderSection}>
                <View style={styles.issueDetailTitleRow}>
                  <Text style={styles.issueDetailTitle}>{selectedIssue.issue_type}</Text>
                </View>
                <View style={styles.issueDetailBadgesRow}>
                  <View style={[styles.roleBadge, selectedIssue.reporter_role === 'owner' && styles.roleBadgeOwner]}>
                    <Text style={styles.roleBadgeText}>{selectedIssue.reporter_role}</Text>
                  </View>
                  <View style={styles.statusBadge}>
                    <Text style={styles.statusBadgeText}>{selectedIssue.status || 'submitted'}</Text>
                  </View>
                </View>
              </View>

              {/* Photo buttons: Pre-ride, Claim, Compare */}
              <View style={styles.issueDetailPhotoTabs}>
                <TouchableOpacity
                  style={styles.issueDetailPhotoTab}
                  onPress={() => {
                    triggerLightPress();
                    if (preRidePhotos.length > 0) {
                      setPhotoViewerMode('preRide');
                      setPhotoViewerPhotos(preRidePhotos);
                      setPhotoViewerTitle('Pre-ride photos');
                      setPhotoViewerIndex(0);
                      setShowPhotoViewer(true);
                    } else {
                      alert('No pre-ride photos', 'No pre-ride photos were uploaded for this booking.');
                    }
                  }}
                  activeOpacity={0.7}
                >
                  <Ionicons name="camera-outline" size={s(18)} color="rgba(255,255,255,0.9)" />
                  <Text style={styles.issueDetailPhotoTabText}>
                    Pre-ride {preRidePhotos.length > 0 ? `(${preRidePhotos.length})` : ''}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.issueDetailPhotoTab}
                  onPress={() => {
                    triggerLightPress();
                    const claimPhotos = selectedIssue.photo_urls ?? [];
                    if (claimPhotos.length > 0) {
                      setPhotoViewerMode('claim');
                      setPhotoViewerPhotos(claimPhotos);
                      setPhotoViewerTitle('Claim photos');
                      setPhotoViewerIndex(0);
                      setShowPhotoViewer(true);
                    } else {
                      alert('No claim photos', 'No photos were uploaded with this claim.');
                    }
                  }}
                  activeOpacity={0.7}
                >
                  <Ionicons name="document-attach-outline" size={s(18)} color="rgba(255,255,255,0.9)" />
                  <Text style={styles.issueDetailPhotoTabText}>
                    Claim {((selectedIssue?.photo_urls)?.length ?? 0) > 0 ? `(${selectedIssue.photo_urls!.length})` : ''}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.issueDetailPhotoTab}
                  onPress={() => {
                    triggerLightPress();
                    setPhotoViewerMode('compare');
                    setShowPhotoViewer(true);
                  }}
                  activeOpacity={0.7}
                >
                  <Ionicons name="git-compare-outline" size={s(18)} color="rgba(255,255,255,0.9)" />
                  <Text style={styles.issueDetailPhotoTabText}>Compare</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.issueDetailSection}>
                <Text style={styles.issueDetailSectionTitle}>Booking ID</Text>
                <Text style={styles.issueDetailMono}>{selectedIssue.booking_id}</Text>
              </View>

              <View style={styles.issueDetailSection}>
                <Text style={styles.issueDetailSectionTitle}>Description</Text>
                <Text style={styles.issueDetailDescription}>{selectedIssue.description}</Text>
              </View>

              {selectedIssue.notes ? (
                <View style={styles.issueDetailSection}>
                  <Text style={styles.issueDetailSectionTitle}>Notes</Text>
                  <Text style={styles.issueDetailDescription}>{selectedIssue.notes}</Text>
                </View>
              ) : null}

              <View style={styles.issueDetailSection}>
                <Text style={styles.issueDetailSectionTitle}>Details</Text>
                <View style={styles.issueDetailMetaRow}>
                  <Ionicons name="time-outline" size={16} color={Theme.colors.textSecondary} />
                  <Text style={styles.issueDetailMetaText}>{formatDate(selectedIssue.created_at)}</Text>
                </View>
                {(selectedIssue.photo_urls?.length ?? 0) > 0 && (
                  <View style={styles.issueDetailMetaRow}>
                    <Ionicons name="images-outline" size={16} color={Theme.colors.textSecondary} />
                    <Text style={styles.issueDetailMetaText}>
                      {selectedIssue.photo_urls!.length} photo{selectedIssue.photo_urls!.length !== 1 ? 's' : ''}
                    </Text>
                  </View>
                )}
              </View>

              {/* Actions - at bottom under Details */}
              <View style={styles.issueDetailActions}>
                <RNGHTouchableOpacity
                  style={[
                    styles.releaseButton,
                    styles.releaseButtonFirst,
                    actionLoading === selectedIssue.id && styles.buttonDisabled,
                  ]}
                  onPress={() => void handleResolveNoAction(selectedIssue)}
                  disabled={!!actionLoading}
                  activeOpacity={0.8}
                >
                  {actionLoading === selectedIssue.id ? (
                    <ActivityIndicator color="#fff" size="small" />
                  ) : (
                    <>
                      <Ionicons name="checkmark-done-outline" size={18} color="#fff" />
                      <Text style={styles.releaseButtonText}>Resolve (no action)</Text>
                    </>
                  )}
                </RNGHTouchableOpacity>
              </View>
            </ScrollView>
                  </>
                  ) : (
                    <View style={styles.issueSheetPlaceholder} />
                  )}

                </LinearGradient>
              </Animated.View>
            </GestureDetector>

            {/* Photo viewer bottom sheet - slides up above issue sheet */}
            {showPhotoViewer && (
              <>
                <Animated.View
                  style={[styles.photoSheetOverlay, photoSheetOverlayStyle]}
                >
                  <TouchableOpacity
                    style={StyleSheet.absoluteFill}
                    activeOpacity={1}
                    onPress={handleClosePhotoSheet}
                  />
                </Animated.View>
                <GestureDetector gesture={photoSheetPanGesture}>
                  <Animated.View
                    style={[
                      styles.photoSheetContainer,
                      { height: PHOTO_SHEET_HEIGHT + insets.bottom },
                      photoSheetAnimatedStyle,
                    ]}
                  >
                    <View style={[styles.photoSheetInner, { paddingBottom: insets.bottom }]}>
                      <View style={styles.photoSheetHandleContainer}>
                        <View style={styles.photoSheetHandleBar} />
                      </View>
                      <View style={[styles.photoViewerHeader, { paddingTop: s(16) }]}>
                        <Text style={styles.photoViewerTitle}>
                          {photoViewerMode === 'compare' ? 'Compare' : photoViewerTitle}
                        </Text>
                      </View>
                      {photoViewerMode === 'compare' ? (
                        <View style={styles.compareOuter}>
                          <Text style={styles.compareSectionLabel}>Pre-ride photos</Text>
                          {preRidePhotos.length > 0 ? (
                            <FlatList
                              horizontal
                              data={preRidePhotos}
                              keyExtractor={(_, i) => `pre-${i}`}
                              pagingEnabled
                              showsHorizontalScrollIndicator
                              style={styles.comparePhotoRow}
                              contentContainerStyle={styles.comparePhotoRowContent}
                              keyboardShouldPersistTaps="handled"
                              renderItem={({ item }) => (
                                <TouchableOpacity
                                  style={styles.comparePhotoContainer}
                                  onPress={() => openZoomedPhoto(item)}
                                  activeOpacity={1}
                                >
                                  <Image source={{ uri: item }} style={styles.comparePhoto} contentFit="contain" />
                                </TouchableOpacity>
                              )}
                            />
                          ) : (
                            <View style={styles.compareEmptyRow}>
                              <Text style={styles.compareEmptyText}>No pre-ride photos</Text>
                            </View>
                          )}
                          <Text style={[styles.compareSectionLabel, { marginTop: s(24) }]}>Claim photos</Text>
                          {(selectedIssue?.photo_urls?.length ?? 0) > 0 ? (
                            <FlatList
                              horizontal
                              data={selectedIssue?.photo_urls ?? []}
                              keyExtractor={(_, i) => `claim-${i}`}
                              pagingEnabled
                              showsHorizontalScrollIndicator
                              style={styles.comparePhotoRow}
                              contentContainerStyle={styles.comparePhotoRowContent}
                              keyboardShouldPersistTaps="handled"
                              renderItem={({ item }) => (
                                <TouchableOpacity
                                  style={styles.comparePhotoContainer}
                                  onPress={() => openZoomedPhoto(item)}
                                  activeOpacity={1}
                                >
                                  <Image source={{ uri: item }} style={styles.comparePhoto} contentFit="contain" />
                                </TouchableOpacity>
                              )}
                            />
                          ) : (
                            <View style={styles.compareEmptyRow}>
                              <Text style={styles.compareEmptyText}>No claim photos</Text>
                            </View>
                          )}
                        </View>
                      ) : (
                        <>
                          <ScrollView
                            horizontal
                            pagingEnabled
                            showsHorizontalScrollIndicator={true}
                            style={styles.photoViewerScroll}
                            contentContainerStyle={styles.photoViewerScrollContent}
                            removeClippedSubviews={true}
                            onMomentumScrollEnd={(e) => {
                              const index = Math.round(e.nativeEvent.contentOffset.x / SCREEN_WIDTH);
                              setPhotoViewerIndex(index);
                            }}
                          >
                            {photoViewerPhotos.map((photo, index) => (
                              <TouchableOpacity
                                key={index}
                                style={styles.photoViewerPhotoContainer}
                                onPress={() => openZoomedPhoto(photo)}
                                activeOpacity={1}
                              >
                                <Image source={{ uri: photo }} style={styles.photoViewerPhoto} contentFit="contain" />
                              </TouchableOpacity>
                            ))}
                          </ScrollView>
                          {photoViewerPhotos.length > 1 && (
                            <View style={styles.photoViewerIndicator}>
                              <Text style={styles.photoViewerCounter}>
                                {photoViewerIndex + 1} / {photoViewerPhotos.length}
                              </Text>
                            </View>
                          )}
                        </>
                      )}
                    </View>
                  </Animated.View>
                </GestureDetector>

                {/* Pinch-zoom image viewer - tap photo to open */}
                {zoomedPhotoUri && (
                  <ImageView
                    images={[{ uri: zoomedPhotoUri }]}
                    imageIndex={0}
                    visible={!!zoomedPhotoUri}
                    onRequestClose={closeZoomedPhoto}
                    swipeToCloseEnabled={true}
                    doubleTapToZoomEnabled={true}
                    presentationStyle="overFullScreen"
                    backgroundColor="#000000EE"
                    HeaderComponent={() => (
                      <View style={styles.zoomHeader}>
                        <TouchableOpacity
                          style={styles.zoomCloseButton}
                          onPress={closeZoomedPhoto}
                          activeOpacity={0.8}
                        >
                          <Ionicons name="close" size={s(28)} color="#FFFFFF" />
                        </TouchableOpacity>
                      </View>
                    )}
                  />
                )}
              </>
            )}
          </View>
        )}
      </Modal>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  fadeWrap: { flex: 1 },
  safeArea: { flex: 1 },
  keyboard: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: s(32),
    paddingTop: s(24),
    paddingBottom: s(16),
  },
  backButton: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerCenter: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  headerTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
  },
  headerSubtitle: {
    fontSize: 13,
    color: Theme.colors.textSecondary,
    marginTop: 2,
  },
  headerSpacer: { width: 36 },
  scrollView: { flex: 1 },
  scrollContent: { paddingHorizontal: s(32), paddingBottom: s(100) },
  unlockCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.lg,
    marginBottom: Theme.spacing.lg,
    ...Theme.shadows.glass,
  },
  unlockIconWrap: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Theme.spacing.md,
  },
  section: { marginBottom: Theme.spacing.lg },
  sectionHeaderRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: Theme.spacing.sm },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
  },
  badge: {
    backgroundColor: Theme.colors.neonBlue,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  badgeText: { color: '#fff', fontWeight: '700', fontSize: 14 },
  badgeSubtext: { fontSize: 12, color: Theme.colors.textSecondary, marginLeft: 4 },
  hintText: {
    fontSize: 14,
    color: Theme.colors.textSecondary,
    marginBottom: Theme.spacing.md,
    lineHeight: 20,
  },
  input: {
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: Theme.borderRadius.md,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.md,
    fontSize: 16,
    color: Theme.colors.textPrimary,
    marginBottom: Theme.spacing.sm,
  },
  errorText: { color: 'rgba(255,100,100,0.9)', fontSize: 14, marginBottom: Theme.spacing.xs },
  primaryButton: {
    flexDirection: 'row',
    backgroundColor: Theme.colors.neonBlue,
    paddingVertical: Theme.spacing.md,
    borderRadius: Theme.borderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: Theme.spacing.sm,
  },
  btnIcon: { marginRight: 0 },
  primaryButtonText: { color: '#fff', fontWeight: '600', fontSize: 16 },
  buttonDisabled: { opacity: 0.6 },
  emptyCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.xl,
    alignItems: 'center',
    marginBottom: Theme.spacing.md,
  },
  emptyTitle: { fontSize: 18, fontWeight: '600', color: Theme.colors.textPrimary, marginBottom: 4 },
  emptyText: { color: Theme.colors.textSecondary, fontSize: 14, textAlign: 'center', marginBottom: 12 },
  debugButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 12,
    backgroundColor: 'rgba(255,255,255,0.15)',
    borderRadius: Theme.borderRadius.sm,
    marginTop: 4,
  },
  debugButtonText: { color: '#fff', fontSize: 13 },
  issuesGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
  issueCard: {
    width: '48%',
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(24),
    borderWidth: s(1),
    borderColor: Theme.colors.glassBorder,
    overflow: 'hidden',
    marginBottom: s(24),
    ...Theme.shadows.glass,
  },
  issueCardImageContainer: {
    width: '100%',
    height: s(160),
    position: 'relative',
  },
  issueCardImage: { width: '100%', height: '100%' },
  issueCardImagePlaceholder: {
    width: '100%',
    height: s(160),
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoCountBadge: {
    position: 'absolute',
    top: s(8),
    right: s(8),
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(4),
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    paddingHorizontal: s(8),
    paddingVertical: s(4),
    borderRadius: s(12),
  },
  photoCountText: {
    fontSize: ms(12),
    fontWeight: '600',
    color: '#FFFFFF',
    lineHeight: ms(12) * 1.3,
  },
  issueCardInfo: {
    padding: s(24),
    gap: s(8),
  },
  issueCardTitle: {
    fontSize: ms(16),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    lineHeight: ms(16) * 1.4,
  },
  issueCardBadges: {
    flexDirection: 'row',
    gap: s(8),
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  roleBadge: {
    backgroundColor: 'rgba(0, 212, 255, 0.25)',
    paddingHorizontal: s(10),
    paddingVertical: s(4),
    borderRadius: s(8),
  },
  roleBadgeOwner: { backgroundColor: 'rgba(255, 200, 0, 0.25)' },
  roleBadgeText: { color: Theme.colors.textPrimary, fontWeight: '600', fontSize: ms(12), textTransform: 'capitalize' },
  statusBadge: {
    backgroundColor: 'rgba(57, 255, 20, 0.2)',
    paddingHorizontal: s(8),
    paddingVertical: s(2),
    borderRadius: s(6),
  },
  statusBadgeText: { color: 'rgba(57, 255, 20, 0.95)', fontWeight: '600', fontSize: ms(11), textTransform: 'capitalize' },
  issueCardMeta: {
    fontSize: ms(13),
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    opacity: 0.9,
    lineHeight: ms(13) * 1.38,
  },
  issueSheetModalContainer: {
    flex: 1,
  },
  issueSheetOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
  },
  issueSheetContainer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    borderTopLeftRadius: s(32),
    borderTopRightRadius: s(32),
    overflow: 'hidden',
    ...Theme.shadows.glass,
  },
  issueSheetInner: {
    flex: 1,
    borderTopLeftRadius: s(32),
    borderTopRightRadius: s(32),
  },
  issueSheetHandleContainer: {
    alignItems: 'center',
    paddingTop: s(12),
    paddingBottom: s(8),
    zIndex: 10,
  },
  issueSheetHandleBar: {
    width: s(40),
    height: s(4),
    borderRadius: s(2),
    backgroundColor: 'rgba(255, 255, 255, 0.4)',
  },
  issueSheetPlaceholder: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  photoSheetOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    zIndex: 100,
  },
  photoSheetContainer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    borderTopLeftRadius: s(32),
    borderTopRightRadius: s(32),
    overflow: 'hidden',
    backgroundColor: '#000000',
    zIndex: 101,
    ...Theme.shadows.glass,
  },
  photoSheetInner: {
    flex: 1,
    borderTopLeftRadius: s(32),
    borderTopRightRadius: s(32),
  },
  photoSheetHandleContainer: {
    alignItems: 'center',
    paddingTop: s(12),
    paddingBottom: s(8),
    zIndex: 10,
  },
  photoSheetHandleBar: {
    width: s(40),
    height: s(4),
    borderRadius: s(2),
    backgroundColor: 'rgba(255, 255, 255, 0.4)',
  },
  photoViewerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: s(24),
    paddingBottom: s(16),
  },
  photoViewerTitle: {
    fontSize: ms(18),
    fontWeight: '700',
    color: '#FFFFFF',
  },
  photoViewerScroll: { flex: 1 },
  photoViewerScrollContent: { flexGrow: 1 },
  photoViewerPhotoContainer: {
    width: SCREEN_WIDTH,
    height: PHOTO_SHEET_HEIGHT - s(140),
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoViewerPhoto: {
    width: '100%',
    height: '100%',
  },
  photoViewerIndicator: {
    paddingVertical: s(20),
    alignItems: 'center',
  },
  photoViewerCounter: {
    fontSize: ms(15),
    fontWeight: '600',
    color: 'rgba(255, 255, 255, 0.8)',
  },
  compareScrollView: { flex: 1 },
  compareScrollContent: { paddingBottom: s(24) },
  compareOuter: { flex: 1, paddingBottom: s(16) },
  compareSectionLabel: {
    fontSize: ms(16),
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: s(12),
    paddingHorizontal: s(24),
  },
  comparePhotoRow: { marginBottom: s(8) },
  comparePhotoRowContent: { paddingHorizontal: s(16) },
  comparePhotoContainer: {
    width: SCREEN_WIDTH - s(32),
    height: s(380),
    marginHorizontal: s(8),
    alignItems: 'center',
    justifyContent: 'center',
  },
  comparePhoto: { width: '100%', height: '100%' },
  compareEmptyRow: {
    height: s(120),
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.06)',
    marginHorizontal: s(24),
    borderRadius: s(12),
  },
  compareEmptyText: {
    fontSize: ms(14),
    color: 'rgba(255,255,255,0.5)',
  },
  zoomHeader: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingTop: Platform.select({ ios: s(56), android: s(48), default: s(56) }),
    paddingHorizontal: s(24),
    flexDirection: 'row',
    justifyContent: 'flex-end',
    zIndex: 10,
  },
  zoomCloseButton: {
    width: s(48),
    height: s(48),
    borderRadius: s(24),
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  issueDetailContent: { flex: 1 },
  issueDetailScrollContent: {
    padding: s(32),
    paddingBottom: s(80),
  },
  issueDetailHeaderSection: {
    marginBottom: s(32),
    paddingBottom: s(24),
    borderBottomWidth: s(1),
    borderBottomColor: 'rgba(255, 255, 255, 0.1)',
  },
  issueDetailTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: s(24),
  },
  issueDetailTitle: {
    fontSize: ms(28),
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: -0.5,
    flex: 1,
    lineHeight: ms(28) * 1.2,
  },
  issueDetailBadgesRow: {
    flexDirection: 'row',
    gap: s(12),
    marginTop: s(12),
    flexWrap: 'wrap',
  },
  issueDetailPhotoTabs: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: s(12),
    marginBottom: s(24),
  },
  issueDetailPhotoTab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(8),
    paddingVertical: s(12),
    paddingHorizontal: s(20),
    borderRadius: s(12),
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: s(1),
    borderColor: 'rgba(255, 255, 255, 0.2)',
  },
  issueDetailPhotoTabText: {
    fontSize: ms(15),
    fontWeight: '600',
    color: 'rgba(255, 255, 255, 0.7)',
  },
  issueDetailSection: {
    marginBottom: s(24),
  },
  issueDetailSectionTitle: {
    fontSize: ms(18),
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: s(12),
    lineHeight: ms(18) * 1.3,
  },
  issueDetailMono: {
    fontSize: ms(13),
    color: Theme.colors.textSecondary,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  issueDetailDescription: {
    fontSize: ms(16),
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    lineHeight: ms(16) * 1.5,
    opacity: 0.9,
  },
  issueDetailMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(8),
    marginBottom: s(8),
  },
  issueDetailMetaText: {
    fontSize: ms(15),
    color: Theme.colors.textSecondary,
    opacity: 0.9,
  },
  issueDetailActions: {
    marginTop: s(24),
    gap: s(12),
  },
  releaseButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'stretch',
    gap: 8,
    backgroundColor: '#00D4FF',
    paddingVertical: s(14),
    paddingHorizontal: s(24),
    borderRadius: s(14),
    borderWidth: s(1),
    borderColor: 'rgba(0, 212, 255, 0.6)',
  },
  releaseButtonFirst: {
    marginBottom: s(8),
  },
  releaseButtonText: { color: '#fff', fontWeight: '600', fontSize: 14 },
  issueDetailActionLabel: {
    fontSize: ms(14),
    fontWeight: '600',
    color: 'rgba(255,255,255,0.8)',
    marginBottom: s(8),
  },
  captureRow: { flexDirection: 'row', gap: 10, alignItems: 'center', marginBottom: s(12) },
  captureInput: {
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderRadius: Theme.borderRadius.sm,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: 12,
    fontSize: 14,
    color: Theme.colors.textPrimary,
  },
  captureInputDisabled: {
    opacity: 0.6,
  },
  releaseButtonDisabled: {
    opacity: 0.5,
  },
  captureButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: 'rgba(255, 100, 100, 0.7)',
    paddingVertical: 12,
    paddingHorizontal: 18,
    borderRadius: Theme.borderRadius.md,
  },
  captureButtonText: { color: '#fff', fontWeight: '600', fontSize: 14 },
  renterGetsNothingButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    paddingVertical: s(14),
    paddingHorizontal: s(24),
    borderRadius: s(14),
    borderWidth: s(2),
    borderColor: '#FF3333',
  },
  renterGetsNothingButtonText: { color: '#fff', fontWeight: '600', fontSize: 14 },
  resolveNoActionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: 'rgba(57, 255, 20, 0.6)',
    paddingVertical: 12,
    borderRadius: Theme.borderRadius.md,
  },
  resolveNoActionButtonText: { color: '#fff', fontWeight: '600', fontSize: 14 },
});
