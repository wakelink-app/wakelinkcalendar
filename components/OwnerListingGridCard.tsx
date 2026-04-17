import React, { memo } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { TouchableOpacity as TouchableOpacityGH } from 'react-native-gesture-handler';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { Theme } from '../constants/Theme';
import { s, ms } from '../utils/scale';
import type { OwnerListing } from '../services/ownerListingsService';

export type OwnerListingGridCardProps = {
  listing: OwnerListing;
  cardWidth: number;
  onPressCard: (l: OwnerListing) => void;
  onPressPhoto: (listingId: string) => void;
};

export const OwnerListingGridCard = memo(
  function OwnerListingGridCard({
    listing,
    cardWidth,
    onPressCard,
    onPressPhoto,
  }: OwnerListingGridCardProps) {
    return (
      <TouchableOpacityGH
        activeOpacity={0.8}
        delayPressIn={0}
        style={[styles.listingCard, { width: cardWidth }]}
        onPress={() => onPressCard(listing)}
      >
        {listing.photos.length > 0 ? (
          <TouchableOpacityGH
            delayPressIn={0}
            onPress={() => onPressPhoto(listing.id)}
            activeOpacity={0.9}
            style={styles.listingImageContainer}
          >
            <Image
              source={{ uri: listing.photos[0] }}
              style={styles.listingImage}
              contentFit="cover"
              cachePolicy="memory-disk"
              recyclingKey={listing.id}
            />
            {listing.photos.length > 1 ? (
              <View style={styles.photoCountBadge}>
                <Ionicons name="images" size={s(12)} color="#FFFFFF" />
                <Text style={styles.photoCountText}>{listing.photos.length}</Text>
              </View>
            ) : null}
          </TouchableOpacityGH>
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
              {listing.tier ? (
                <View
                  style={[
                    styles.tierBadge,
                    listing.tier === 'grande' && styles.tierBadgeGrande,
                    listing.tier === 'lux' && styles.tierBadgeLux,
                    listing.tier === 'standard' && styles.tierBadgeStandard,
                  ]}
                >
                  <Text style={styles.tierBadgeText}>
                    {listing.tier === 'grande' ? 'Gra' : listing.tier === 'lux' ? 'Lux' : 'Sta'}
                  </Text>
                </View>
              ) : null}
            </View>
          </View>
          <Text style={styles.listingDescription} numberOfLines={2}>
            {listing.description}
          </Text>
          <Text style={styles.listingPrice}>${listing.pricePerHour}/hr</Text>
        </View>
      </TouchableOpacityGH>
    );
  },
  (prev, next) =>
    prev.cardWidth === next.cardWidth &&
    prev.listing.id === next.listing.id &&
    prev.listing.photos[0] === next.listing.photos[0] &&
    prev.listing.name === next.listing.name &&
    prev.listing.description === next.listing.description &&
    prev.listing.pricePerHour === next.listing.pricePerHour &&
    prev.listing.tier === next.listing.tier &&
    prev.listing.photos.length === next.listing.photos.length &&
    prev.onPressCard === next.onPressCard &&
    prev.onPressPhoto === next.onPressPhoto
);

const styles = StyleSheet.create({
  listingCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(24),
    borderWidth: s(1),
    borderColor: Theme.colors.glassBorder,
    overflow: 'hidden',
    ...Theme.shadows.glass,
  },
  listingImageContainer: {
    width: '100%',
    height: s(160),
    position: 'relative',
  },
  listingImage: {
    width: '100%',
    height: '100%',
  },
  listingImagePlaceholder: {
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
  listingInfo: {
    padding: s(24),
    gap: s(8),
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
    backgroundColor: 'rgba(0, 255, 127, 0.3)',
    borderColor: '#00FF7F',
  },
  tierBadgeLux: {
    backgroundColor: 'rgba(255, 215, 0, 0.3)',
    borderColor: '#FFD700',
  },
  tierBadgeStandard: {
    backgroundColor: 'rgba(0, 180, 219, 0.3)',
    borderColor: '#00B4DB',
  },
  tierBadgeText: {
    fontSize: ms(10),
    fontWeight: '800',
    color: '#FFFFFF',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  listingDescription: {
    fontSize: ms(14),
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    lineHeight: ms(14) * 1.5,
    opacity: 0.9,
  },
  listingPrice: {
    fontSize: ms(16),
    fontWeight: '700',
    color: Theme.colors.neonBlue,
    lineHeight: ms(16) * 1.4,
  },
});
