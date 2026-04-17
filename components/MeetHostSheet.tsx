import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Dimensions,
  Animated,
  Easing,
  Pressable,
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Theme } from '../constants/Theme';
import { s, ms } from '../utils/scale';
import { OrbitingRing, getRingTierForBookings } from './OrbitingRing';
import { CheckoutHostBottomSheet } from './CheckoutHostBottomSheet';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');

export interface MeetHostProfile {
  full_name: string;
  photo_url: string | null;
  total_bookings: number;
  username: string | null;
  vibe_emoji: string | null;
  created_at: string | null;
}

export function defaultMeetHostProfile(overrides: Partial<MeetHostProfile> = {}): MeetHostProfile {
  return {
    full_name: 'Creator',
    photo_url: null,
    total_bookings: 0,
    username: null,
    vibe_emoji: null,
    created_at: null,
    ...overrides,
  };
}

interface MeetHostSheetProps {
  visible: boolean;
  onClose: () => void;
  profile: MeetHostProfile;
  /** Override sheet header (default: **Meet your host** — e.g. streams pass `Meet {name}`). */
  title?: string;
  /** Render inside an existing Modal (Quick Picks) — avoids a second RN Modal which often never appears. */
  embedInParent?: boolean;
}

/** Bottom sheet + in-sheet photo lightbox; bookings/checkout use **Meet your host** unless `title` is set. */
export function MeetHostSheet({
  visible,
  onClose,
  profile,
  title: titleOverride,
  embedInParent = false,
}: MeetHostSheetProps) {
  const insets = useSafeAreaInsets();
  const [showPhotoInSheet, setShowPhotoInSheet] = useState(false);
  const lightboxOpacity = useRef(new Animated.Value(0)).current;

  const sheetTitle = titleOverride?.trim() || 'Meet your host';

  const ownerRingTier = useMemo(
    () => getRingTierForBookings(profile.total_bookings),
    [profile.total_bookings]
  );
  const photoUri = profile.photo_url;

  const closePhotoLightbox = useCallback(() => {
    lightboxOpacity.stopAnimation();
    Animated.timing(lightboxOpacity, {
      toValue: 0,
      duration: 200,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) setShowPhotoInSheet(false);
    });
  }, [lightboxOpacity]);

  useLayoutEffect(() => {
    if (!showPhotoInSheet || !photoUri) return;
    lightboxOpacity.stopAnimation();
    lightboxOpacity.setValue(0);
    Animated.timing(lightboxOpacity, {
      toValue: 1,
      duration: 260,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [showPhotoInSheet, photoUri, lightboxOpacity]);

  useEffect(() => {
    if (!visible) setShowPhotoInSheet(false);
  }, [visible]);

  const sheetPhotoLightbox = useMemo(() => {
    if (!showPhotoInSheet || !photoUri) return null;
    return (
      <Animated.View
        style={[styles.photoLightboxRoot, { opacity: lightboxOpacity }]}
        accessibilityViewIsModal
      >
        <Pressable style={styles.photoLightboxBackdrop} onPress={closePhotoLightbox} />
        <View style={styles.photoLightboxForeground} pointerEvents="box-none">
          <TouchableOpacity
            style={[styles.lightboxCloseButton, { top: insets.top + s(12) }]}
            onPress={closePhotoLightbox}
            activeOpacity={0.7}
          >
            <Ionicons name="close" size={s(24)} color="#FFFFFF" />
          </TouchableOpacity>
          <View style={styles.fullScreenPhotoWrap}>
            <Image
              source={{ uri: photoUri }}
              style={styles.fullScreenPhoto}
              contentFit="contain"
              transition={0}
            />
          </View>
        </View>
      </Animated.View>
    );
  }, [showPhotoInSheet, photoUri, insets.top, lightboxOpacity, closePhotoLightbox]);

  return (
    <CheckoutHostBottomSheet
      embedInParent={embedInParent}
      visible={visible}
      onClose={onClose}
      title={sheetTitle}
      sheetPhotoLightbox={sheetPhotoLightbox}
      intrinsicHeight
    >
      {(close) => (
        <View style={styles.sheetInner}>
          <View style={styles.sheetBodyColumn}>
            <View style={styles.hero}>
              <TouchableOpacity
                activeOpacity={profile.photo_url ? 0.88 : 1}
                onPress={() => {
                  if (profile.photo_url) setShowPhotoInSheet(true);
                }}
                disabled={!profile.photo_url}
                style={styles.ringWrap}
              >
                <View style={styles.avatarInner} pointerEvents="box-none">
                  <OrbitingRing
                    passThroughTouches
                    bookingCount={profile.total_bookings}
                    size={s(72)}
                  />
                  <View style={styles.avatar}>
                    {profile.photo_url ? (
                      <Image
                        source={{ uri: profile.photo_url }}
                        style={styles.avatarImage}
                        contentFit="cover"
                      />
                    ) : (
                      <Ionicons name="person" size={s(36)} color={Theme.colors.textPrimary} />
                    )}
                  </View>
                </View>
              </TouchableOpacity>
              {profile.photo_url ? (
                <Text style={styles.photoHint}>Tap photo to enlarge</Text>
              ) : null}
            </View>

            <View style={styles.nameRow}>
              {profile.vibe_emoji ? <Text style={styles.vibe}>{profile.vibe_emoji}</Text> : null}
              <Text style={styles.name}>{profile.full_name}</Text>
            </View>

            <View style={[styles.ringPill, { borderColor: ownerRingTier.colors[0] }]}>
              <View style={[styles.ringDot, { backgroundColor: ownerRingTier.colors[1] }]} />
              <Text style={styles.ringPillText}>{ownerRingTier.name} ring</Text>
            </View>

            <Text style={styles.bookings}>
              {profile.total_bookings === 1
                ? '1 completed booking on WakeLink'
                : `${profile.total_bookings} completed bookings on WakeLink`}
            </Text>

            <View style={styles.badgeRow}>
              <Ionicons name="checkmark-circle" size={s(18)} color="#00D4FF" />
              <Text style={styles.badgeText}>Verified account</Text>
            </View>
          </View>

          <TouchableOpacity
            style={styles.doneButton}
            onPress={close}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel="Close"
          >
            <Text style={styles.doneText}>Close</Text>
          </TouchableOpacity>
        </View>
      )}
    </CheckoutHostBottomSheet>
  );
}

const styles = StyleSheet.create({
  sheetInner: {
    width: '100%',
    flexGrow: 0,
    flexShrink: 0,
  },
  sheetBodyColumn: {
    width: '100%',
    paddingBottom: s(8),
  },
  hero: {
    alignItems: 'center',
    marginBottom: s(6),
  },
  ringWrap: {
    width: s(118),
    height: s(118),
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInner: {
    width: s(72),
    height: s(72),
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatar: {
    width: s(72),
    height: s(72),
    borderRadius: s(36),
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: s(1),
    borderColor: 'rgba(255, 255, 255, 0.22)',
    overflow: 'hidden',
    zIndex: 1,
  },
  avatarImage: {
    width: '100%',
    height: '100%',
  },
  photoHint: {
    fontSize: ms(11),
    fontWeight: '500',
    color: Theme.colors.textTertiary,
    marginTop: s(6),
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: s(8),
    marginBottom: s(18),
  },
  vibe: {
    fontSize: ms(28),
    lineHeight: ms(32),
  },
  name: {
    fontSize: ms(22),
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    textAlign: 'center',
  },
  ringPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    gap: s(8),
    paddingHorizontal: s(14),
    paddingVertical: s(8),
    borderRadius: s(20),
    borderWidth: s(2),
    backgroundColor: 'rgba(0, 0, 0, 0.28)',
    marginBottom: s(6),
  },
  ringDot: {
    width: s(8),
    height: s(8),
    borderRadius: s(4),
  },
  ringPillText: {
    fontSize: ms(13),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    letterSpacing: 0.3,
  },
  bookings: {
    fontSize: ms(15),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    textAlign: 'center',
    marginTop: s(4),
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: s(8),
    marginTop: s(10),
  },
  badgeText: {
    fontSize: ms(14),
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    flexShrink: 1,
  },
  doneButton: {
    marginTop: s(10),
    backgroundColor: '#00D4FF',
    borderRadius: s(16),
    paddingVertical: s(14),
    alignItems: 'center',
    justifyContent: 'center',
    ...Theme.shadows.button,
  },
  doneText: {
    fontSize: ms(16),
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 0.4,
  },
  photoLightboxRoot: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 500,
  },
  photoLightboxBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.92)',
  },
  photoLightboxForeground: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
  },
  lightboxCloseButton: {
    position: 'absolute',
    left: s(32),
    width: s(44),
    height: s(44),
    borderRadius: s(22),
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 100,
  },
  fullScreenPhotoWrap: {
    flex: 1,
    width: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: s(16),
    paddingTop: s(56),
    paddingBottom: s(24),
  },
  fullScreenPhoto: {
    width: SCREEN_WIDTH - s(32),
    maxWidth: '100%',
    height: SCREEN_HEIGHT * 0.72,
    maxHeight: '100%',
  },
});
