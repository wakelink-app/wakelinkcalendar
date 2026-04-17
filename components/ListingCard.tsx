import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { Theme } from '../constants/Theme';
import { s, ms } from '../utils/scale';

export interface ListingCardData {
  id: string;
  name: string;
  description: string;
  photos: string[];
  pricePerHour: string | number;
  tier: string;
}

interface ListingCardProps {
  listing: ListingCardData;
  onPress?: () => void;
  onPhotoPress?: () => void;
}

export const ListingCard = React.memo(function ListingCard({ listing, onPress, onPhotoPress }: ListingCardProps) {
  const getTierDisplayName = (tier: string) => {
    switch (tier?.toLowerCase()) {
      case 'lux':
        return 'Lux';
      case 'grande':
        return 'Grande';
      case 'standard':
      default:
        return 'Sta';
    }
  };

  return (
    <TouchableOpacity
      style={styles.listingCard}
      activeOpacity={0.9}
      onPress={onPress}
    >
      {listing.photos.length > 0 ? (
        <TouchableOpacity
          onPress={(e) => {
            e.stopPropagation();
            onPhotoPress?.();
          }}
          activeOpacity={0.9}
          style={styles.listingImageContainer}
        >
          <Image
            source={{ uri: listing.photos[0] }}
            style={styles.listingImage}
            contentFit="cover"
          />
          {listing.photos.length > 1 && (
            <View style={styles.photoCountBadge}>
              <Ionicons name="images" size={s(12)} color="#FFFFFF" />
              <Text style={styles.photoCountText}>{listing.photos.length}</Text>
            </View>
          )}
        </TouchableOpacity>
      ) : (
        <View style={styles.listingImagePlaceholder}>
          <Ionicons name="image-outline" size={s(32)} color="rgba(255, 255, 255, 0.5)" />
        </View>
      )}
      <View style={styles.listingInfo}>
        <View style={styles.listingHeaderRow}>
          <Text style={styles.listingName} numberOfLines={1}>
            {listing.name}
          </Text>
          <View style={styles.listingBadges}>
            {listing.tier && (
              <View style={[
                styles.tierBadge,
                listing.tier === 'grande' && styles.tierBadgeGrande,
                listing.tier === 'lux' && styles.tierBadgeLux,
                listing.tier === 'standard' && styles.tierBadgeStandard,
              ]}>
                <Text style={styles.tierBadgeText}>
                  {getTierDisplayName(listing.tier)}
                </Text>
              </View>
            )}
          </View>
        </View>
        <Text style={styles.listingDescription} numberOfLines={2}>
          {listing.description}
        </Text>
        <Text style={styles.listingPrice}>
          ${listing.pricePerHour}/hr
        </Text>
      </View>
    </TouchableOpacity>
  );
});

const styles = StyleSheet.create({
  listingCard: {
    width: '100%',
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(24),
    borderWidth: s(1),
    borderColor: '#00D4FF',
    overflow: 'hidden',
    ...Theme.shadows.glass,
  },
  listingImageContainer: {
    width: '100%',
    height: s(360),
    position: 'relative',
  },
  listingImage: {
    width: '100%',
    height: '100%',
  },
  listingImagePlaceholder: {
    width: '100%',
    height: s(360),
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
  listingInfo: {
    padding: s(32),
    paddingTop: s(24),
    gap: s(12),
  },
  listingHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: s(12),
  },
  listingName: {
    fontSize: ms(16),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    lineHeight: ms(16) * 1.4,
    flex: 1,
    flexShrink: 1,
  },
  listingBadges: {
    flexDirection: 'row',
    gap: s(8),
    alignItems: 'center',
    flexShrink: 0,
  },
  tierBadge: {
    borderRadius: s(7),
    paddingHorizontal: s(10),
    paddingVertical: s(5),
    borderWidth: s(1.5),
    minWidth: s(38),
    alignItems: 'center',
    justifyContent: 'center',
  },
  tierBadgeGrande: {
    backgroundColor: 'rgba(57, 255, 20, 0.3)',
    borderColor: '#39FF14',
  },
  tierBadgeLux: {
    backgroundColor: 'rgba(255, 255, 0, 0.3)',
    borderColor: '#FFFF00',
  },
  tierBadgeStandard: {
    backgroundColor: 'rgba(0, 212, 255, 0.3)',
    borderColor: '#00D4FF',
  },
  tierBadgeText: {
    fontSize: ms(10),
    fontWeight: '800',
    color: '#FFFFFF',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  listingDescription: {
    fontSize: ms(13),
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    opacity: 0.9,
    lineHeight: ms(13) * 1.38,
  },
  listingPrice: {
    fontSize: ms(16),
    fontWeight: '700',
    color: '#00D4FF',
    marginTop: s(8),
    lineHeight: ms(16) * 1.3,
  },
});

