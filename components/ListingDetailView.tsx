import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Dimensions,
  Platform,
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { Theme } from '../constants/Theme';
import { s, ms } from '../utils/scale';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

export interface ListingDetailData {
  id: string;
  name: string;
  description: string;
  photos: string[];
  pricePerHour: string | number;
  tier: string;
  specialPackages?: Array<{ hours: string; price: string }>;
}

interface ListingDetailViewProps {
  listing: ListingDetailData;
  onClose?: () => void;
  mode?: 'owner' | 'renter';
  onBook?: () => void;
  onDelete?: () => void;
  onEdit?: () => void;
  showCloseButton?: boolean;
}

export function ListingDetailView({
  listing,
  onClose,
  mode = 'renter',
  onBook,
  onDelete,
  onEdit,
  showCloseButton = true,
}: ListingDetailViewProps) {
  const insets = useSafeAreaInsets();
  const [photoIndex, setPhotoIndex] = useState(0);

  const getTierDisplayName = (tier: string) => {
    switch (tier?.toLowerCase()) {
      case 'lux':
        return 'Luxe';
      case 'grande':
        return 'Grande';
      case 'standard':
      default:
        return 'Standard';
    }
  };

  return (
    <View style={styles.container}>
      {/* Photos at Top */}
      {listing.photos.length > 0 ? (
        <View style={styles.photosTop}>
          <ScrollView
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            style={styles.photoScroll}
            onMomentumScrollEnd={(e) => {
              const index = Math.round(e.nativeEvent.contentOffset.x / SCREEN_WIDTH);
              setPhotoIndex(index);
            }}
          >
            {listing.photos.map((photo, index) => (
              <View key={index} style={styles.photoContainer}>
                <Image
                  source={{ uri: photo }}
                  style={styles.photo}
                  contentFit="cover"
                />
              </View>
            ))}
          </ScrollView>
          {listing.photos.length > 1 && (
            <View style={styles.photoIndicator}>
              {listing.photos.map((_, index) => (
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
          {/* Close/Back Button */}
          {showCloseButton && onClose && (
            <TouchableOpacity
              style={[styles.closeButton, { top: Platform.OS === 'ios' ? insets.top + s(16) : s(16) }]}
              onPress={onClose}
              activeOpacity={0.7}
            >
              <Ionicons name="close" size={s(24)} color="#FFFFFF" />
            </TouchableOpacity>
          )}
        </View>
      ) : (
        <View style={styles.photosTop}>
          <View style={styles.photoPlaceholder}>
            <Ionicons name="image-outline" size={s(64)} color="rgba(255, 255, 255, 0.5)" />
          </View>
          {showCloseButton && onClose && (
            <TouchableOpacity
              style={[styles.closeButton, { top: Platform.OS === 'ios' ? insets.top + s(16) : s(16) }]}
              onPress={onClose}
              activeOpacity={0.7}
            >
              <Ionicons name="close" size={s(24)} color="#FFFFFF" />
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* Content */}
      <ScrollView
        style={styles.content}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        {/* Header/Title */}
        <View style={styles.headerSection}>
          <View style={styles.titleRow}>
            <Text style={styles.title}>{listing.name}</Text>
            {/* Owner-only: Delete button */}
            {mode === 'owner' && onDelete && (
              <TouchableOpacity
                style={styles.deleteButton}
                onPress={onDelete}
                activeOpacity={0.7}
              >
                <Ionicons name="trash-outline" size={s(20)} color="#FF6B6B" />
              </TouchableOpacity>
            )}
          </View>
        </View>

        {/* Price Per Hour */}
        <View style={styles.section}>
          <Text style={styles.priceLabel}>Price Per Hour</Text>
          <Text style={styles.price}>${listing.pricePerHour}/hr</Text>
        </View>

        {/* Packages Available - Hidden for now */}
        {false && listing.specialPackages && listing.specialPackages.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Packages Available</Text>
            {listing.specialPackages.map((pkg, index) => (
              <View key={index} style={styles.packageItem}>
                <Text style={styles.packageText}>
                  {pkg.hours} {pkg.hours === '1' ? 'hr' : 'hrs'} - ${pkg.price}
                </Text>
              </View>
            ))}
          </View>
        )}

        {/* Tier Badge */}
        {listing.tier && (
          <View style={styles.section}>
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
          </View>
        )}

        {/* Description */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Description</Text>
          <Text style={styles.description}>{listing.description}</Text>
        </View>

        {/* Action Buttons */}
        {mode === 'renter' && onBook && (
          <TouchableOpacity
            style={styles.bookButton}
            onPress={onBook}
            activeOpacity={0.8}
          >
            <Text style={styles.bookButtonText}>Book Now</Text>
          </TouchableOpacity>
        )}

        {mode === 'owner' && onEdit && (
          <TouchableOpacity
            style={styles.editButton}
            onPress={onEdit}
            activeOpacity={0.8}
          >
            <Text style={styles.editButtonText}>Edit Listing</Text>
          </TouchableOpacity>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
  photosTop: {
    width: '100%',
    height: Dimensions.get('window').height * 0.55,
    position: 'relative',
  },
  photoScroll: {
    width: '100%',
    height: '100%',
  },
  photoContainer: {
    width: SCREEN_WIDTH,
    height: Dimensions.get('window').height * 0.55,
  },
  photo: {
    width: '100%',
    height: '100%',
  },
  photoIndicator: {
    position: 'absolute',
    bottom: s(24),
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: s(8),
  },
  photoDot: {
    width: s(8),
    height: s(8),
    borderRadius: s(4),
    backgroundColor: 'rgba(255, 255, 255, 0.4)',
  },
  photoDotActive: {
    backgroundColor: '#FFFFFF',
    width: s(24),
  },
  photoPlaceholder: {
    width: '100%',
    height: '100%',
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeButton: {
    position: 'absolute',
    left: s(32),
    width: s(44),
    height: s(44),
    borderRadius: s(22),
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 100,
    borderWidth: s(1),
    borderColor: 'rgba(255, 255, 255, 0.3)',
  },
  content: {
    flex: 1,
  },
  scrollContent: {
    padding: s(32),
    paddingBottom: s(40),
  },
  headerSection: {
    marginBottom: s(32),
    paddingBottom: s(24),
    borderBottomWidth: s(1),
    borderBottomColor: 'rgba(255, 255, 255, 0.1)',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: s(24),
  },
  title: {
    fontSize: ms(28),
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: -0.5,
    flex: 1,
    lineHeight: ms(28) * 1.2,
  },
  deleteButton: {
    padding: s(8),
    borderRadius: s(12),
    backgroundColor: 'rgba(255, 107, 107, 0.1)',
    borderWidth: s(1),
    borderColor: 'rgba(255, 107, 107, 0.3)',
  },
  section: {
    marginBottom: s(40),
  },
  priceLabel: {
    fontSize: ms(14),
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    marginBottom: s(8),
    opacity: 0.8,
    lineHeight: ms(14) * 1.4,
  },
  price: {
    fontSize: ms(32),
    fontWeight: '800',
    color: '#00B4DB',
    lineHeight: ms(32) * 1.2,
  },
  tierBadge: {
    alignSelf: 'flex-start',
    paddingHorizontal: s(20),
    paddingVertical: s(10),
    borderRadius: s(16),
    borderWidth: s(2),
  },
  tierBadgeGrande: {
    backgroundColor: 'rgba(0, 255, 127, 0.2)',
    borderColor: '#00FF7F',
  },
  tierBadgeLux: {
    backgroundColor: 'rgba(255, 215, 0, 0.2)',
    borderColor: '#FFD700',
  },
  tierBadgeStandard: {
    backgroundColor: 'rgba(0, 180, 219, 0.2)',
    borderColor: '#00B4DB',
  },
  tierBadgeText: {
    fontSize: ms(16),
    fontWeight: '700',
    color: '#FFFFFF',
  },
  sectionTitle: {
    fontSize: ms(18),
    fontWeight: '700',
    color: '#FFFFFF',
    marginBottom: s(24),
    lineHeight: ms(18) * 1.3,
  },
  description: {
    fontSize: ms(16),
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    lineHeight: ms(16) * 1.5,
    opacity: 0.9,
  },
  packageItem: {
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: s(16),
    padding: s(24),
    marginBottom: s(16),
    borderWidth: s(1),
    borderColor: 'rgba(255, 255, 255, 0.2)',
  },
  packageText: {
    fontSize: ms(16),
    fontWeight: '600',
    color: '#FFFFFF',
    lineHeight: ms(16) * 1.3,
  },
  bookButton: {
    backgroundColor: '#00D4FF',
    borderRadius: s(16),
    paddingVertical: s(18),
    paddingHorizontal: s(48),
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: s(24),
    width: '100%',
    shadowColor: '#00D4FF',
    shadowOffset: { width: 0, height: s(4) },
    shadowOpacity: 0.5,
    shadowRadius: s(12),
    elevation: 8,
  },
  bookButtonText: {
    fontSize: ms(18),
    fontWeight: '700',
    color: '#FFFFFF',
  },
  editButton: {
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    borderRadius: s(16),
    paddingVertical: s(18),
    paddingHorizontal: s(32),
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: s(24),
    borderWidth: s(1),
    borderColor: 'rgba(255, 255, 255, 0.3)',
  },
  editButtonText: {
    fontSize: ms(18),
    fontWeight: '700',
    color: '#FFFFFF',
  },
});

