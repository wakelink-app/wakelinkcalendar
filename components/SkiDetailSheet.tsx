import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  ScrollView,
  Dimensions,
  Animated as RNAnimated,
  Easing,
  Pressable,
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  runOnJS,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Theme } from '../constants/Theme';
import { s, ms } from '../utils/scale';
import { SkiCardData } from './SkiCard';
import { useHapticPress } from '../hooks/useHapticPress';
import { triggerLightPress } from '../utils/haptics';
import { router } from 'expo-router';
import { getUserProfile } from '../services/profileService';
import { OrbitingRing } from './OrbitingRing';
import { MeetHostSheet, defaultMeetHostProfile, type MeetHostProfile } from './MeetHostSheet';
import AsyncStorage from '@react-native-async-storage/async-storage';

const { height: SCREEN_HEIGHT, width: SCREEN_WIDTH } = Dimensions.get('window');
const SHEET_HEIGHT = SCREEN_HEIGHT * 0.85; // 85% of screen height
const SWIPE_THRESHOLD = 100; // Minimum swipe distance to close

interface SkiDetailSheetProps {
  visible: boolean;
  ski: SkiCardData | null;
  onClose: () => void;
  onBookNow?: (ski: SkiCardData) => void;
}

export function SkiDetailSheet({
  visible,
  ski,
  onClose,
  onBookNow,
}: SkiDetailSheetProps) {
  const insets = useSafeAreaInsets();
  const translateY = useSharedValue(SHEET_HEIGHT);
  const opacity = useSharedValue(0);
  const scale = useSharedValue(0.95);
  const [photoIndex, setPhotoIndex] = useState(0);
  const [ownerName, setOwnerName] = useState<string | null>(null);
  const [ownerPhotoUrl, setOwnerPhotoUrl] = useState<string | null>(null);
  const [ownerTotalBookings, setOwnerTotalBookings] = useState<number | null>(null);
  const [ownerUsername, setOwnerUsername] = useState<string | null>(null);
  const [ownerVibeEmoji, setOwnerVibeEmoji] = useState<string | null>(null);
  const [ownerCreatedAt, setOwnerCreatedAt] = useState<string | null>(null);
  const [meetHostVisible, setMeetHostVisible] = useState(false);
  const [meetHostProfile, setMeetHostProfile] = useState<MeetHostProfile>(defaultMeetHostProfile());
  /** Ignore stale getUserProfile results if user switched listing / closed sheet. */
  const meetHostFetchOwnerIdRef = useRef<string | null>(null);
  const [showOwnerPhotoLightbox, setShowOwnerPhotoLightbox] = useState(false);
  const ownerLightboxOpacity = useRef(new RNAnimated.Value(0)).current;

  const ownerPhotoUriForLightbox = ownerPhotoUrl ?? ski?.ownerPhotoUrl ?? null;

  const closeOwnerPhotoLightbox = useCallback(() => {
    ownerLightboxOpacity.stopAnimation();
    RNAnimated.timing(ownerLightboxOpacity, {
      toValue: 0,
      duration: 200,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) setShowOwnerPhotoLightbox(false);
    });
  }, [ownerLightboxOpacity]);

  useLayoutEffect(() => {
    if (!showOwnerPhotoLightbox || !ownerPhotoUriForLightbox) return;
    ownerLightboxOpacity.stopAnimation();
    ownerLightboxOpacity.setValue(0);
    RNAnimated.timing(ownerLightboxOpacity, {
      toValue: 1,
      duration: 260,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [showOwnerPhotoLightbox, ownerPhotoUriForLightbox, ownerLightboxOpacity]);

  const openOwnerPhotoLightbox = useCallback(() => {
    const uri = ownerPhotoUrl ?? ski?.ownerPhotoUrl ?? null;
    if (!uri) return;
    setShowOwnerPhotoLightbox(true);
  }, [ownerPhotoUrl, ski]);

  useEffect(() => {
    if (visible && ski) {
      // Reset photo index when opening a new ski
      setPhotoIndex(0);
      setShowOwnerPhotoLightbox(false);
      
      // Load owner name, photo, and bookings if not already loaded
      if (ski.ownerName) {
        setOwnerName(ski.ownerName);
      }
      if (ski.ownerPhotoUrl) {
        setOwnerPhotoUrl(ski.ownerPhotoUrl);
      }
      if (ski.ownerTotalBookings !== undefined) {
        setOwnerTotalBookings(ski.ownerTotalBookings);
      }

      setOwnerUsername(null);
      setOwnerVibeEmoji(null);
      setOwnerCreatedAt(null);

      if (ski.ownerId) {
        // Always fetch once: Meet host needs username / vibe / member-since even when card already has name/photo/bookings.
        getUserProfile(ski.ownerId)
          .then((profile) => {
            if (!profile) return;
            if (!ski.ownerName && profile.full_name) {
              setOwnerName(profile.full_name);
            }
            if (!ski.ownerPhotoUrl && profile.photo_url) {
              setOwnerPhotoUrl(profile.photo_url);
            }
            if (ski.ownerTotalBookings === undefined && profile.total_bookings !== undefined) {
              setOwnerTotalBookings(profile.total_bookings);
            }
            setOwnerUsername(profile.username ?? null);
            setOwnerVibeEmoji(profile.vibe_emoji ?? null);
            setOwnerCreatedAt(profile.created_at ?? null);
          })
          .catch(() => {
            // Silent fail
          });
      }

      // Open animation - smoother and slower
      translateY.value = withSpring(0, {
        damping: 25,
        stiffness: 200,
        mass: 1.2,
      });
      opacity.value = withTiming(1, { duration: 500 });
      scale.value = withSpring(1, {
        damping: 25,
        stiffness: 200,
        mass: 1.2,
      });
    } else {
      // Close animation
      translateY.value = withTiming(SHEET_HEIGHT, {
        duration: 250,
      });
      opacity.value = withTiming(0, { duration: 200 });
      scale.value = withTiming(0.95, { duration: 250 });
      // Reset owner name, photo, and bookings when closing
      setOwnerName(null);
      setOwnerPhotoUrl(null);
      setOwnerTotalBookings(null);
      setOwnerUsername(null);
      setOwnerVibeEmoji(null);
      setOwnerCreatedAt(null);
      setMeetHostVisible(false);
      setShowOwnerPhotoLightbox(false);
    }
  }, [visible, ski]);

  const openMeetHostSheet = useCallback(() => {
    if (!ski) return;
    triggerLightPress();

    const buildBase = (): MeetHostProfile =>
      defaultMeetHostProfile({
        full_name: ownerName || ski.ownerName || 'Host',
        photo_url: ownerPhotoUrl ?? ski.ownerPhotoUrl ?? null,
        total_bookings:
          ownerTotalBookings !== null ? ownerTotalBookings : ski.ownerTotalBookings ?? 0,
        username: ownerUsername,
        vibe_emoji: ownerVibeEmoji,
        created_at: ownerCreatedAt,
      });

    // Open immediately (Quick Picks / detail sheet); refine when network returns.
    setMeetHostProfile(buildBase());
    setMeetHostVisible(true);

    if (!ski.ownerId) return;

    const ownerId = ski.ownerId;
    meetHostFetchOwnerIdRef.current = ownerId;
    void getUserProfile(ownerId).then((p) => {
      if (!p || meetHostFetchOwnerIdRef.current !== ownerId) return;
      setMeetHostProfile((prev) =>
        defaultMeetHostProfile({
          full_name: p.full_name || prev.full_name,
          photo_url: p.photo_url ?? prev.photo_url,
          total_bookings:
            typeof p.total_bookings === 'number' ? p.total_bookings : prev.total_bookings,
          username: p.username ?? prev.username,
          vibe_emoji: p.vibe_emoji ?? prev.vibe_emoji,
          created_at: p.created_at ?? prev.created_at,
        })
      );
    });
  }, [ski, ownerName, ownerPhotoUrl, ownerTotalBookings, ownerUsername, ownerVibeEmoji, ownerCreatedAt]);

  const panGesture = Gesture.Pan()
    .onUpdate((event) => {
      if (event.translationY > 0) {
        translateY.value = event.translationY;
      }
    })
    .onEnd((event) => {
      if (event.translationY > SWIPE_THRESHOLD || event.velocityY > 500) {
        // Trigger haptic feedback when closing
        runOnJS(triggerLightPress)();
        translateY.value = withTiming(SHEET_HEIGHT, {
          duration: 250,
        }, () => {
          runOnJS(onClose)();
        });
        opacity.value = withTiming(0, { duration: 200 });
      } else {
        translateY.value = withSpring(0, {
          damping: 20,
          stiffness: 300,
        });
      }
    });

  const overlayStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
  }));

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: translateY.value },
      { scale: scale.value },
    ],
  }));

  const handleClose = () => {
    translateY.value = withTiming(SHEET_HEIGHT, {
      duration: 250,
    });
    opacity.value = withTiming(0, { duration: 200 });
    scale.value = withTiming(0.95, { duration: 250 });
    setTimeout(() => {
      onClose();
    }, 250);
  };

  const handleBookNow = useHapticPress(() => {
    if (ski) {
      onBookNow?.(ski);
    }
  });

  const handleLocationPress = useHapticPress(async () => {
    if (ski && ski.pickupLat && ski.pickupLng) {
      // Store that we should reopen the detail sheet when returning
      await AsyncStorage.setItem('should_reopen_detail_sheet', JSON.stringify({
        skiId: ski.id,
        timestamp: Date.now(),
      }));
      
      // Close detail sheet first
      handleClose();
      // Navigate to view pickup location (same as owner pickup location viewer)
      setTimeout(() => {
        router.push({
          pathname: '/owner-pickup-location-editor',
          params: {
            lat: ski.pickupLat!.toString(),
            lng: ski.pickupLng!.toString(),
            name: ski.name,
            address: ski.address || 'Location',
          },
        });
      }, 300);
    }
    triggerLightPress();
  });

  const getTierDisplayName = (tier?: string) => {
    switch (tier?.toLowerCase()) {
      case 'lux':
        return 'Luxury Class';
      case 'grande':
        return 'Grande Class';
      case 'standard':
      default:
        return 'Standard Class';
    }
  };

  const getTierColor = (tier?: string) => {
    switch (tier?.toLowerCase()) {
      case 'lux':
        return Theme.colors.lightGold;
      case 'grande':
        return '#39FF14';
      default:
        return Theme.colors.neonBlue;
    }
  };

  if (!ski) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      onRequestClose={handleClose}
      statusBarTranslucent
    >
      <View style={styles.modalContainer}>
        {/* Dimmed Background */}
        <Animated.View style={[styles.overlay, overlayStyle]}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={handleClose}
          />
        </Animated.View>

        {/* Detail Sheet — pan-to-dismiss only on hero/handle; avoids stealing taps inside vertical ScrollView */}
        <Animated.View
          style={[
            styles.sheetContainer,
            { height: SHEET_HEIGHT + insets.bottom },
            sheetStyle,
          ]}
        >
          <LinearGradient
            colors={Theme.gradients.miamiOcean as [string, string, string]}
            style={[styles.sheet, { paddingBottom: insets.bottom }]}
          >
            <GestureDetector gesture={panGesture}>
              <View style={styles.heroPanRegion}>
              {/* Hero Image Carousel - Fixed at very top */}
              <View style={styles.heroImageContainer}>
                {(() => {
                  const photos = ski.photos && ski.photos.length > 0 
                    ? ski.photos 
                    : ski.image 
                      ? [ski.image] 
                      : [];
                  
                  if (photos.length === 0) {
                    return (
                      <View style={styles.heroImagePlaceholder}>
                        <Ionicons name="boat-outline" size={s(80)} color="rgba(255, 255, 255, 0.4)" />
                      </View>
                    );
                  }

                  return (
                    <>
                      <ScrollView
                        horizontal
                        pagingEnabled
                        showsHorizontalScrollIndicator={false}
                        style={styles.photoScroll}
                        onMomentumScrollEnd={(e) => {
                          const index = Math.round(e.nativeEvent.contentOffset.x / SCREEN_WIDTH);
                          setPhotoIndex(index);
                        }}
                        decelerationRate="fast"
                      >
                        {photos.map((photo, index) => (
                          <View key={index} style={styles.photoContainer}>
                            <Image
                              source={{ uri: photo }}
                              style={styles.heroImage}
                              contentFit="cover"
                            />
                          </View>
                        ))}
                      </ScrollView>
                      
                      {/* Photo Indicators */}
                      {photos.length > 1 && (
                        <View style={styles.photoIndicator}>
                          {photos.map((_, index) => (
                            <View
                              key={index}
                              style={[
                                styles.photoDot,
                                index === photoIndex && styles.photoDotActive,
                              ]}
                            />
                          ))}
                        </View>
                      )}
                    </>
                  );
                })()}
              </View>

              {/* Handle Bar - Overlay on top of photos */}
              <View style={styles.handleContainer}>
                <View style={styles.handleBar} />
              </View>
              </View>
            </GestureDetector>

              {/* Scrollable Content */}
              <ScrollView
                style={styles.scrollView}
                contentContainerStyle={styles.scrollContent}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
              >
                {/* Content */}
                <View style={styles.content}>
                  {/* Title + Type */}
                  <View style={styles.titleSection}>
                    <Text style={styles.title}>{ski.name}</Text>
                    <View style={[styles.typeBadge, { borderColor: getTierColor(ski.tier) }]}>
                      <Text style={[styles.typeText, { color: getTierColor(ski.tier) }]}>
                        {getTierDisplayName(ski.tier)}
                      </Text>
                    </View>
                  </View>

                  {/* Pricing Row */}
                  <View style={styles.pricingRow}>
                    <View style={styles.priceContainer}>
                      <Text style={styles.price}>${ski.pricePerHour}</Text>
                      <Text style={styles.priceUnit}>/hr</Text>
                    </View>
                    <View style={styles.priceDivider} />
                    <View style={styles.priceContainer}>
                      <Text style={styles.price}>${Math.round(ski.pricePerHour * 2)}</Text>
                      <Text style={styles.priceUnit}>/2 hrs</Text>
                    </View>
                  </View>

                  {/* Location */}
                  <TouchableOpacity
                    style={styles.infoRow}
                    onPress={handleLocationPress}
                    activeOpacity={0.7}
                  >
                    <Ionicons name="location" size={s(20)} color={Theme.colors.neonBlue} />
                    <View style={styles.infoTextContainer}>
                      <Text style={styles.infoLabel}>{ski.distance} mi away</Text>
                      <Text style={styles.infoSubtext}>{ski.address || 'Location'}</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={s(16)} color={Theme.colors.textSecondary} />
                  </TouchableOpacity>


                  {/* Owner Preview — tap avatar: full-screen photo; tap name/chevron: Meet your host */}
                  {(ownerName || ski.ownerName || ski.ownerId) ? (
                    <View style={styles.ownerSection}>
                      <TouchableOpacity
                        style={styles.ownerAvatarHit}
                        onPress={openOwnerPhotoLightbox}
                        activeOpacity={ownerPhotoUriForLightbox ? 0.85 : 1}
                        disabled={!ownerPhotoUriForLightbox}
                        accessibilityRole="imagebutton"
                        accessibilityLabel="View host profile photo"
                      >
                        <View style={styles.ownerAvatarContainer} pointerEvents="box-none">
                          <OrbitingRing
                            passThroughTouches
                            bookingCount={(ownerTotalBookings !== null ? ownerTotalBookings : ski.ownerTotalBookings) ?? 0}
                            size={s(48)}
                          />
                          <View style={styles.ownerAvatar}>
                            {(ownerPhotoUrl || ski.ownerPhotoUrl) ? (
                              <Image
                                source={{ uri: ownerPhotoUrl || ski.ownerPhotoUrl }}
                                style={styles.ownerAvatarImage}
                                contentFit="cover"
                              />
                            ) : (
                              <Ionicons name="person" size={s(20)} color={Theme.colors.textPrimary} />
                            )}
                          </View>
                        </View>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.ownerMeetHostHit}
                        onPress={openMeetHostSheet}
                        activeOpacity={0.85}
                        accessibilityRole="button"
                        accessibilityLabel="Meet your host"
                      >
                        <View style={styles.ownerInfo}>
                          <Text style={styles.ownerName}>{ownerName || ski.ownerName || 'Host'}</Text>
                          <View style={styles.ownerSubtextRow}>
                            <View style={styles.verifiedBadge}>
                              <Ionicons name="checkmark-circle" size={s(16)} color={Theme.colors.neonBlue} />
                              <Text style={styles.verifiedText}>Verified</Text>
                            </View>
                            <Text style={styles.ownerSubtext}>
                              {(ownerTotalBookings !== null ? ownerTotalBookings : ski.ownerTotalBookings) ?? 0} {((ownerTotalBookings !== null ? ownerTotalBookings : ski.ownerTotalBookings) ?? 0) === 1 ? 'booking' : 'bookings'}
                            </Text>
                          </View>
                        </View>
                        <Ionicons name="chevron-forward" size={s(16)} color={Theme.colors.textSecondary} />
                      </TouchableOpacity>
                    </View>
                  ) : null}

                  {/* Primary CTA */}
                  <TouchableOpacity
                    style={styles.bookButton}
                    onPress={handleBookNow}
                    activeOpacity={0.8}
                  >
                    <LinearGradient
                      colors={[Theme.colors.neonBlue, Theme.colors.primaryBlue]}
                      style={styles.bookButtonGradient}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 0 }}
                    >
                      <Text style={styles.bookButtonText}>Book Now</Text>
                    </LinearGradient>
                  </TouchableOpacity>
                </View>
              </ScrollView>
          </LinearGradient>
        </Animated.View>

        <MeetHostSheet
          embedInParent
          visible={meetHostVisible}
          onClose={() => {
            meetHostFetchOwnerIdRef.current = null;
            setMeetHostVisible(false);
          }}
          profile={meetHostProfile}
        />

        {showOwnerPhotoLightbox && ownerPhotoUriForLightbox ? (
          <RNAnimated.View
            style={[styles.ownerPhotoLightboxRoot, { opacity: ownerLightboxOpacity }]}
            accessibilityViewIsModal
          >
            <Pressable style={styles.ownerPhotoLightboxBackdrop} onPress={closeOwnerPhotoLightbox} />
            <View style={styles.ownerPhotoLightboxForeground} pointerEvents="box-none">
              <TouchableOpacity
                style={[styles.ownerPhotoLightboxClose, { top: insets.top + s(12) }]}
                onPress={closeOwnerPhotoLightbox}
                activeOpacity={0.7}
              >
                <Ionicons name="close" size={s(24)} color="#FFFFFF" />
              </TouchableOpacity>
              <View style={styles.ownerPhotoLightboxImageWrap}>
                <Image
                  source={{ uri: ownerPhotoUriForLightbox }}
                  style={styles.ownerPhotoLightboxImage}
                  contentFit="contain"
                  transition={0}
                />
              </View>
            </View>
          </RNAnimated.View>
        ) : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalContainer: {
    flex: 1,
    position: 'relative',
  },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
  },
  sheetContainer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    borderTopLeftRadius: s(32),
    borderTopRightRadius: s(32),
    overflow: 'hidden',
    ...Theme.shadows.glass,
  },
  sheet: {
    flex: 1,
    borderTopLeftRadius: s(32),
    borderTopRightRadius: s(32),
  },
  /** Hit target for swipe-down dismiss; must not wrap body ScrollView or taps (e.g. Meet host) fail. */
  heroPanRegion: {
    width: '100%',
    height: s(320),
    position: 'relative',
  },
  handleContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
    paddingTop: s(12),
    paddingBottom: s(8),
    zIndex: 10,
  },
  handleBar: {
    width: s(40),
    height: s(4),
    borderRadius: s(2),
    backgroundColor: 'rgba(255, 255, 255, 0.4)',
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: s(40),
  },
  heroImageContainer: {
    width: '100%',
    height: s(320),
    position: 'relative',
  },
  photoScroll: {
    width: '100%',
    height: '100%',
  },
  photoContainer: {
    width: SCREEN_WIDTH,
    height: s(320),
  },
  heroImage: {
    width: '100%',
    height: '100%',
  },
  heroImagePlaceholder: {
    width: '100%',
    height: '100%',
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoIndicator: {
    position: 'absolute',
    bottom: s(20),
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: s(8),
    zIndex: 5,
  },
  photoDot: {
    width: s(8),
    height: s(8),
    borderRadius: s(4),
    backgroundColor: 'rgba(255, 255, 255, 0.5)',
  },
  photoDotActive: {
    backgroundColor: Theme.colors.textPrimary,
    width: s(24),
    height: s(8),
  },
  content: {
    paddingHorizontal: s(32),
    paddingTop: s(24),
    gap: s(24),
  },
  titleSection: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: s(12),
  },
  title: {
    fontSize: ms(32),
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    flex: 1,
    lineHeight: ms(32) * 1.2,
  },
  typeBadge: {
    paddingHorizontal: s(12),
    paddingVertical: s(6),
    borderRadius: s(8),
    borderWidth: s(1.5),
    backgroundColor: 'rgba(0, 0, 0, 0.3)',
  },
  typeText: {
    fontSize: ms(12),
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  pricingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(16),
    paddingVertical: s(16),
    borderTopWidth: s(1),
    borderBottomWidth: s(1),
    borderColor: 'rgba(255, 255, 255, 0.15)',
  },
  priceContainer: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  price: {
    fontSize: ms(28),
    fontWeight: '800',
    color: Theme.colors.neonBlue,
    lineHeight: ms(28) * 1.2,
  },
  priceUnit: {
    fontSize: ms(14),
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    marginLeft: s(4),
    lineHeight: ms(14) * 1.2,
  },
  priceDivider: {
    width: s(1),
    height: s(24),
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: s(12),
  },
  infoTextContainer: {
    flex: 1,
    gap: s(4),
  },
  infoLabel: {
    fontSize: ms(16),
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    lineHeight: ms(16) * 1.3,
  },
  infoSubtext: {
    fontSize: ms(13),
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    lineHeight: ms(13) * 1.3,
  },
  ownerSection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(12),
    paddingVertical: s(16),
    borderTopWidth: s(1),
    borderBottomWidth: s(1),
    borderColor: 'rgba(255, 255, 255, 0.15)',
  },
  ownerAvatarHit: {
    flexShrink: 0,
  },
  ownerMeetHostHit: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(12),
    minHeight: s(48),
  },
  ownerAvatarContainer: {
    width: s(48),
    height: s(48),
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ownerAvatar: {
    width: s(48),
    height: s(48),
    borderRadius: s(24),
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: s(1),
    borderColor: 'rgba(255, 255, 255, 0.2)',
    overflow: 'hidden',
    position: 'relative',
    zIndex: 1,
  },
  ownerAvatarImage: {
    width: '100%',
    height: '100%',
  },
  ownerInfo: {
    flex: 1,
    gap: s(4),
  },
  ownerName: {
    fontSize: ms(16),
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    lineHeight: ms(16) * 1.3,
  },
  ownerSubtextRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(8),
    flexWrap: 'wrap',
  },
  ownerSubtext: {
    fontSize: ms(13),
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    lineHeight: ms(13) * 1.3,
  },
  verifiedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(4),
  },
  verifiedText: {
    fontSize: ms(12),
    fontWeight: '500',
    color: Theme.colors.neonBlue,
    lineHeight: ms(12) * 1.3,
  },
  bookButton: {
    marginTop: s(8),
    borderRadius: s(16),
    overflow: 'hidden',
    ...Theme.shadows.button,
  },
  bookButtonGradient: {
    paddingVertical: s(18),
    paddingHorizontal: s(32),
    alignItems: 'center',
    justifyContent: 'center',
  },
  bookButtonText: {
    fontSize: ms(18),
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    letterSpacing: 0.5,
  },
  ownerPhotoLightboxRoot: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 2000,
  },
  ownerPhotoLightboxBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.92)',
  },
  ownerPhotoLightboxForeground: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
  },
  ownerPhotoLightboxClose: {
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
  ownerPhotoLightboxImageWrap: {
    flex: 1,
    width: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: s(16),
    paddingTop: s(56),
    paddingBottom: s(24),
  },
  ownerPhotoLightboxImage: {
    width: SCREEN_WIDTH - s(32),
    maxWidth: '100%',
    height: SCREEN_HEIGHT * 0.72,
    maxHeight: '100%',
  },
});

