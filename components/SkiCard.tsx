import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Dimensions,
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { Theme } from '../constants/Theme';
import { s, ms } from '../utils/scale';
import { useHapticPress } from '../hooks/useHapticPress';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const CARD_WIDTH = SCREEN_WIDTH * 0.75; // 75% of screen width, showing ~1.3 cards
const CARD_HEIGHT = s(280);

export interface SkiCardData {
  id: string;
  name: string;
  image?: string;
  photos?: string[]; // Array of photo URLs
  pricePerHour: number;
  distance: number;
  address?: string; // Real address of the pickup location
  pickupLat?: number; // Pickup location latitude
  pickupLng?: number; // Pickup location longitude
  rating: number;
  tier?: 'standard' | 'lux' | 'grande';
  isDeal?: boolean;
  dealBadge?: string;
  ownerId: string;
  /** Real listing id for availability checks (e.g. Quick Picks). */
  listingId?: string;
  ownerName?: string; // Owner's full name
  ownerPhotoUrl?: string; // Owner's profile picture URL
  ownerTotalBookings?: number; // Owner's total bookings count
}

interface SkiCardProps {
  ski: SkiCardData;
  onPress?: () => void;
}

const AnimatedTouchable = Animated.createAnimatedComponent(TouchableOpacity);

export const SkiCard = React.memo(function SkiCard({ ski, onPress }: SkiCardProps) {
  const scale = useSharedValue(1);
  const opacity = useSharedValue(1);

  const animatedStyle = useAnimatedStyle(() => {
    return {
      transform: [{ scale: scale.value }],
      opacity: opacity.value,
    };
  });

  const handlePressIn = () => {
    scale.value = withSpring(0.96, {
      damping: 15,
      stiffness: 300,
    });
    opacity.value = withTiming(0.9, { duration: 100 });
  };

  const handlePressOut = () => {
    scale.value = withSpring(1, {
      damping: 15,
      stiffness: 300,
    });
    opacity.value = withTiming(1, { duration: 100 });
  };

  const handlePress = useHapticPress(() => {
    onPress?.();
  });

  const getTierColor = () => {
    switch (ski.tier) {
      case 'lux':
        return Theme.colors.lightGold;
      case 'grande':
        return '#39FF14';
      default:
        return Theme.colors.neonBlue;
    }
  };

  return (
    <AnimatedTouchable
      style={[styles.card, animatedStyle]}
      onPress={handlePress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      activeOpacity={1}
    >
      <View style={styles.imageContainer}>
        {(() => {
          // Use first photo from photos array, or single image, or placeholder
          const imageUrl = ski.photos && ski.photos.length > 0 
            ? ski.photos[0] 
            : ski.image;
          
          if (imageUrl) {
            return (
              <Image
                source={{ uri: imageUrl }}
                style={styles.image}
                contentFit="cover"
              />
            );
          }
          
          return (
            <View style={styles.imagePlaceholder}>
              <Ionicons name="boat-outline" size={s(48)} color="rgba(255, 255, 255, 0.4)" />
            </View>
          );
        })()}
        
        {/* Deal Badge */}
        {ski.isDeal && ski.dealBadge && (
          <View style={styles.dealBadge}>
            <Text style={styles.dealBadgeText}>{ski.dealBadge}</Text>
          </View>
        )}

        {/* Tier Badge */}
        {ski.tier && (
          <View style={[styles.tierBadge, { borderColor: getTierColor() }]}>
            <Text style={[styles.tierBadgeText, { color: getTierColor() }]}>
              {ski.tier === 'lux' ? 'Lux' : ski.tier === 'grande' ? 'Grande' : 'Sta'}
            </Text>
          </View>
        )}
      </View>

      <View style={styles.infoContainer}>
        <Text style={styles.name} numberOfLines={1}>
          {ski.name}
        </Text>
        
        <View style={styles.detailsRow}>
          <View style={styles.priceContainer}>
            <Text style={styles.price}>${ski.pricePerHour}</Text>
            <Text style={styles.priceUnit}>/hr</Text>
          </View>
        </View>

        <View style={styles.locationRow}>
          <Ionicons name="location" size={s(12)} color={Theme.colors.textSecondary} />
          <Text style={styles.distance} numberOfLines={1}>
            {ski.distance} mi away
          </Text>
        </View>
      </View>
    </AnimatedTouchable>
  );
});

const styles = StyleSheet.create({
  card: {
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(20),
    borderWidth: s(1),
    borderColor: Theme.colors.glassBorder,
    overflow: 'hidden',
    marginRight: s(16),
    ...Theme.shadows.glass,
  },
  imageContainer: {
    width: '100%',
    height: s(180),
    position: 'relative',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  imagePlaceholder: {
    width: '100%',
    height: '100%',
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dealBadge: {
    position: 'absolute',
    top: s(8),
    left: s(8),
    backgroundColor: Theme.colors.lightGold,
    paddingHorizontal: s(10),
    paddingVertical: s(6),
    borderRadius: s(8),
    borderWidth: s(1),
    borderColor: 'rgba(255, 255, 255, 0.3)',
  },
  dealBadgeText: {
    fontSize: ms(10),
    fontWeight: '800',
    color: '#000000',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  tierBadge: {
    position: 'absolute',
    top: s(8),
    right: s(8),
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    paddingHorizontal: s(8),
    paddingVertical: s(4),
    borderRadius: s(6),
    borderWidth: s(1.5),
  },
  tierBadgeText: {
    fontSize: ms(9),
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  infoContainer: {
    flex: 1,
    padding: s(16),
    justifyContent: 'space-between',
  },
  name: {
    fontSize: ms(16),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    marginBottom: s(8),
    lineHeight: ms(16) * 1.3,
  },
  detailsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: s(8),
  },
  priceContainer: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  price: {
    fontSize: ms(20),
    fontWeight: '800',
    color: Theme.colors.neonBlue,
    lineHeight: ms(20) * 1.2,
  },
  priceUnit: {
    fontSize: ms(12),
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    marginLeft: s(2),
    lineHeight: ms(12) * 1.2,
  },
  ratingContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(4),
  },
  rating: {
    fontSize: ms(13),
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    lineHeight: ms(13) * 1.2,
  },
  locationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(4),
  },
  distance: {
    fontSize: ms(12),
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    lineHeight: ms(12) * 1.2,
  },
});

