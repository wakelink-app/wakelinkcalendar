import React, { useEffect } from 'react';
import { View, StyleSheet, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withRepeat,
  withTiming,
  Easing,
} from 'react-native-reanimated';
import { Theme } from '../constants/Theme';
import { s } from '../utils/scale';

interface SkeletonLoaderProps {
  width?: number | string;
  height?: number;
  borderRadius?: number;
  style?: ViewStyle;
}

export const SkeletonLoader: React.FC<SkeletonLoaderProps> = ({
  width = '100%',
  height = 20,
  borderRadius = 8,
  style,
}) => {
  const shimmerOpacity = useSharedValue(0.3);

  useEffect(() => {
    shimmerOpacity.value = withRepeat(
      withTiming(0.6, {
        duration: 1500,
        easing: Easing.inOut(Easing.ease),
      }),
      -1,
      true
    );
  }, []);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: shimmerOpacity.value,
  }));

  return (
    <Animated.View
      style={[
        {
          width,
          height: s(height),
          borderRadius: s(borderRadius),
          backgroundColor: Theme.colors.glassBlue,
        },
        animatedStyle,
        style,
      ]}
    />
  );
};

// Skeleton for empty bookings state - matches "no bookings yet" layout
export const EmptyBookingsSkeleton: React.FC = () => {
  return (
    <View style={styles.emptyContainer}>
      {/* Calendar icon skeleton - circular */}
      <SkeletonLoader width={s(64)} height={s(64)} borderRadius={s(32)} />
      {/* "No bookings yet" text skeleton */}
      <SkeletonLoader width={s(180)} height={s(18)} borderRadius={s(8)} style={{ marginTop: s(24) }} />
      {/* Subtext skeleton */}
      <SkeletonLoader width={s(240)} height={s(14)} borderRadius={s(8)} style={{ marginTop: s(8) }} />
    </View>
  );
};

/** Card-shaped skeletons matching the Bookings tab list (not the empty state). */
export const BookingsListSkeleton: React.FC<{ count?: number }> = ({ count = 2 }) => {
  const n = Math.max(1, Math.min(count, 4));
  return (
    <View style={styles.bookingsListSkeletonRoot}>
      {Array.from({ length: n }).map((_, i) => (
        <View key={i} style={styles.bookingsListSkeletonCard}>
          <View style={styles.bookingsListSkeletonHeader}>
            <SkeletonLoader width="52%" height={s(20)} borderRadius={s(10)} />
            <SkeletonLoader width={s(88)} height={s(26)} borderRadius={s(12)} />
          </View>
          <View style={styles.bookingsListSkeletonDetails}>
            <View style={styles.detailRow}>
              <SkeletonLoader width={s(18)} height={s(18)} borderRadius={s(9)} />
              <SkeletonLoader width="72%" height={s(16)} borderRadius={s(8)} />
            </View>
            <View style={styles.detailRow}>
              <SkeletonLoader width={s(18)} height={s(18)} borderRadius={s(9)} />
              <SkeletonLoader width="55%" height={s(16)} borderRadius={s(8)} />
            </View>
          </View>
        </View>
      ))}
    </View>
  );
};

// Skeleton for profile page - matches exact layout
export const ProfileSkeleton: React.FC = () => {
  return (
    <>
      {/* Profile Photo Section - matches profilePhotoSection */}
      <View style={styles.profilePhotoSection}>
        {/* Photo Container - matches photoContainer */}
        <View style={styles.photoContainer}>
          {/* OrbitingRing placeholder - circular skeleton */}
          <SkeletonLoader width={s(140)} height={s(140)} borderRadius={s(70)} />
        </View>
        
        {/* Bookings Row - matches bookingsRow */}
        <View style={styles.bookingsRow}>
          <SkeletonLoader width={s(160)} height={s(18)} borderRadius={s(8)} />
          <SkeletonLoader width={s(16)} height={s(16)} borderRadius={s(8)} />
        </View>
        
        {/* Bookings Hint - matches bookingsHint */}
        <SkeletonLoader 
          width={s(280)} 
          height={s(14)} 
          borderRadius={s(8)} 
          style={styles.bookingsHintSkeleton}
        />
      </View>

      {/* Name Section - matches nameSection */}
      <View style={styles.nameSection}>
        {/* User Name - matches userName */}
        <SkeletonLoader width={s(200)} height={s(28)} borderRadius={s(8)} style={{ marginBottom: s(8) }} />
        
        {/* Username - matches userUsername (optional, but show skeleton) */}
        <SkeletonLoader width={s(120)} height={s(16)} borderRadius={s(8)} style={{ marginBottom: s(8) }} />
        
        {/* Phone Number - matches userPhoneNumber (optional, but show skeleton) */}
        <SkeletonLoader width={s(150)} height={s(16)} borderRadius={s(8)} style={{ marginBottom: s(8) }} />
        
        {/* Email - matches userEmail */}
        <SkeletonLoader width={s(180)} height={s(16)} borderRadius={s(8)} />
      </View>
    </>
  );
};

const styles = StyleSheet.create({
  bookingCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: s(1),
    borderColor: Theme.colors.glassBorder,
    padding: s(24),
    marginBottom: s(24),
    borderRadius: s(24),
    ...Theme.shadows.glass,
  },
  bookingHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: s(16),
  },
  bookingDetails: {
    gap: s(12),
    marginBottom: s(16),
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(12),
  },
  buttonRow: {
    marginTop: s(8),
  },
  bookingsListSkeletonRoot: {
    width: '100%',
    paddingTop: s(16),
    paddingBottom: s(24),
  },
  bookingsListSkeletonCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: s(2),
    borderColor: 'rgba(0, 212, 255, 0.35)',
    padding: s(20),
    marginBottom: s(20),
    marginHorizontal: s(12),
    borderRadius: s(20),
    ...Theme.shadows.glass,
  },
  bookingsListSkeletonHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: s(14),
    gap: s(10),
    width: '100%',
  },
  bookingsListSkeletonDetails: {
    gap: s(12),
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: s(80),
  },
  emptyContainerSkeleton: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(Theme.borderRadius.md),
    borderWidth: s(1),
    borderColor: Theme.colors.glassBorder,
    padding: s(Theme.spacing.xl),
    ...Theme.shadows.glass,
  },
  profilePhotoSection: {
    alignItems: 'center',
    marginBottom: s(40), // Theme.spacing.xl
    marginTop: s(24), // Theme.spacing.md
  },
  photoContainer: {
    position: 'relative',
    width: s(140),
    height: s(140),
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: s(24), // Theme.spacing.md
    overflow: 'visible',
  },
  bookingsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: s(8), // Theme.spacing.xs
    width: '100%',
    marginBottom: s(8),
  },
  bookingsHintSkeleton: {
    marginTop: s(8), // Theme.spacing.xs
  },
  nameSection: {
    alignItems: 'center',
    marginBottom: s(80), // Theme.spacing.xl * 2
    width: '100%',
  },
  // Settings page skeletons
  paymentsContainer: {
    paddingTop: s(Theme.spacing.md),
  },
  sectionSkeleton: {
    paddingHorizontal: Theme.spacing.lg,
  },
  escrowCardSkeleton: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(24),
    padding: s(24),
    marginBottom: s(Theme.spacing.md),
    borderWidth: s(1),
    borderColor: Theme.colors.glassBorder,
    alignItems: 'flex-start',
    ...Theme.shadows.glass,
  },
  paymentMethodsSkeleton: {
    gap: 0, // No gap, marginBottom handles spacing
  },
  paymentMethodCardSkeleton: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(Theme.borderRadius.lg),
    padding: s(Theme.spacing.md),
    marginBottom: s(Theme.spacing.md),
    borderWidth: s(1),
    borderColor: Theme.colors.glassBorder,
    ...Theme.shadows.glass,
  },
  deleteButtonSkeleton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(Theme.borderRadius.lg),
    paddingVertical: s(Theme.spacing.md),
    paddingHorizontal: s(Theme.spacing.lg),
    gap: s(Theme.spacing.xs),
    borderWidth: s(1),
    borderColor: Theme.colors.glassBorder,
    ...Theme.shadows.glass,
  },
  subscriptionsSkeleton: {
    gap: 0, // No gap, marginBottom handles spacing
  },
  subscriptionCardSkeleton: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(Theme.borderRadius.lg),
    padding: s(Theme.spacing.md),
    marginBottom: s(Theme.spacing.md),
    borderWidth: s(1),
    borderColor: Theme.colors.glassBorder,
    ...Theme.shadows.glass,
  },
  cancelSubscriptionButtonSkeleton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: s(Theme.spacing.xs),
  },
  licensesContainer: {
    paddingHorizontal: Theme.spacing.lg,
    gap: s(24),
    paddingTop: s(8),
  },
  licenseSectionSkeleton: {
    gap: s(16),
  },
  documentCardSkeleton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(16),
    padding: s(16),
    borderWidth: s(1),
    borderColor: Theme.colors.glassBorder,
  },
  promoCodeContainer: {
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: s(32),
    gap: s(24),
  },
  heroSectionSkeleton: {
    alignItems: 'center',
    marginBottom: s(32),
  },
  inputCardSkeleton: {
    marginBottom: s(16),
  },
  editProfileContainer: {
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: s(32),
    gap: s(20),
  },
  inputFieldSkeleton: {
    marginBottom: s(20),
  },
  supportContainer: {
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: s(32),
    gap: s(16),
  },
  supportButtonSkeleton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(16),
    padding: s(16),
    borderWidth: s(1),
    borderColor: Theme.colors.glassBorder,
    marginTop: s(16),
  },
  payoutCardSkeleton: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(Theme.borderRadius.md),
    borderWidth: s(1),
    borderColor: Theme.colors.glassBorder,
    padding: s(Theme.spacing.md),
    marginBottom: s(Theme.spacing.sm),
    ...Theme.shadows.glass,
  },
  viewListingContainer: {
    flex: 1,
    paddingHorizontal: s(16),
    paddingTop: s(16),
  },
  checkoutContainer: {
    flex: 1,
  },
  checkoutHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: s(24),
    paddingBottom: s(16),
  },
  checkoutFooter: {
    paddingHorizontal: s(16),
    paddingTop: s(16),
    paddingBottom: s(16),
  },
  cardSkeleton: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(16),
    borderWidth: s(1),
    borderColor: Theme.colors.glassBorder,
    ...Theme.shadows.glass,
  },
  pickupLocationCardSkeleton: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(Theme.borderRadius.lg),
    borderWidth: s(1),
    borderColor: Theme.colors.glassBorder,
    padding: s(Theme.spacing.sm + 2),
    marginBottom: s(Theme.spacing.md),
    ...Theme.shadows.glass,
  },
  pickupLocationHeaderSkeleton: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: s(Theme.spacing.sm),
  },
  pickupLocationIconSkeleton: {
    marginRight: s(Theme.spacing.sm),
  },
  pickupLocationInfoSkeleton: {
    flex: 1,
    marginRight: s(Theme.spacing.sm),
  },
  pickupLocationSwitchSkeleton: {
    transform: [{ scale: 0.9 }],
  },
  pickupLocationMapButtonsSkeleton: {
    flexDirection: 'row',
    gap: s(Theme.spacing.sm),
    marginTop: s(Theme.spacing.md),
  },
  pickupLocationsEmptySkeleton: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: s(Theme.spacing.xxl),
    paddingHorizontal: s(Theme.spacing.lg),
    marginTop: s(Theme.spacing.xl),
  },
});

// Skeleton for payments page - matches escrow card, payment methods, and subscriptions
export const PaymentsSkeleton: React.FC = () => {
  return (
    <View style={styles.paymentsContainer}>
      {/* Escrow Card Skeleton - exact match */}
      <View style={[styles.sectionSkeleton, { marginBottom: s(Theme.spacing.lg) }]}>
        <View style={styles.escrowCardSkeleton}>
        {/* Header with icon and label */}
        <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: s(16), gap: s(10) }}>
          <SkeletonLoader width={s(32)} height={s(32)} borderRadius={s(16)} />
          <SkeletonLoader width={s(120)} height={s(14)} borderRadius={s(8)} />
        </View>
        {/* Amount row with dollar sign */}
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', marginBottom: s(8) }}>
          <SkeletonLoader width={s(32)} height={s(32)} borderRadius={s(8)} style={{ marginRight: s(4) }} />
          <SkeletonLoader width={s(200)} height={s(48)} borderRadius={s(8)} />
        </View>
        {/* Subtext */}
        <SkeletonLoader width={s(200)} height={s(13)} borderRadius={s(8)} />
        </View>
      </View>

      {/* Payment Methods Section Skeleton - exact match */}
      <View style={[styles.sectionSkeleton, { marginBottom: s(Theme.spacing.lg) }]}>
        <View style={styles.paymentMethodsSkeleton}>
        {/* Connected Card */}
        <View style={styles.paymentMethodCardSkeleton}>
          <View style={{ gap: s(Theme.spacing.sm) }}>
            {/* Status Row */}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: s(Theme.spacing.xs) }}>
              <SkeletonLoader width={s(24)} height={s(24)} borderRadius={s(12)} />
              <SkeletonLoader width={s(140)} height={s(18)} borderRadius={s(8)} />
            </View>
            {/* Card Details Row */}
            <View style={{ marginTop: s(4) }}>
              <SkeletonLoader width={s(160)} height={s(14)} borderRadius={s(8)} />
            </View>
          </View>
        </View>
        
        {/* Delete Button */}
        <View style={styles.deleteButtonSkeleton}>
          <SkeletonLoader width={s(20)} height={s(20)} borderRadius={s(10)} />
          <SkeletonLoader width={s(100)} height={s(16)} borderRadius={s(8)} />
        </View>
        </View>
      </View>

      {/* Subscriptions Section Skeleton */}
      <View style={[styles.sectionSkeleton, { marginBottom: s(Theme.spacing.lg) }]}>
        <SkeletonLoader width={s(140)} height={s(20)} borderRadius={s(8)} style={{ marginBottom: s(Theme.spacing.md) }} />
        <View style={styles.subscriptionCardSkeleton}>
          {/* Header with icon */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: s(Theme.spacing.xs), marginBottom: s(Theme.spacing.sm) }}>
            <SkeletonLoader width={s(24)} height={s(24)} borderRadius={s(12)} />
            <SkeletonLoader width={s(150)} height={s(16)} borderRadius={s(8)} />
          </View>
          {/* Details */}
          <View style={{ gap: s(4), marginBottom: s(Theme.spacing.md) }}>
            <SkeletonLoader width={s(180)} height={s(13)} borderRadius={s(8)} />
            <SkeletonLoader width={s(160)} height={s(13)} borderRadius={s(8)} />
            <SkeletonLoader width={s(80)} height={s(13)} borderRadius={s(8)} />
          </View>
          {/* Cancel Button */}
          <View style={styles.cancelSubscriptionButtonSkeleton}>
            <SkeletonLoader width={s(18)} height={s(18)} borderRadius={s(9)} />
            <SkeletonLoader width={s(140)} height={s(14)} borderRadius={s(8)} />
          </View>
        </View>
      </View>
    </View>
  );
};

// Skeleton for licenses page - matches boating license and ID sections
export const LicensesSkeleton: React.FC = () => {
  return (
    <View style={styles.licensesContainer}>
      {/* Boating License Section */}
      <View style={styles.licenseSectionSkeleton}>
        <SkeletonLoader width={s(140)} height={s(18)} borderRadius={s(8)} style={{ marginBottom: s(16) }} />
        <View style={styles.documentCardSkeleton}>
          <SkeletonLoader width={s(24)} height={s(24)} borderRadius={s(12)} />
          <View style={{ flex: 1, marginLeft: s(12) }}>
            <SkeletonLoader width={s(120)} height={s(16)} borderRadius={s(8)} style={{ marginBottom: s(8) }} />
            <SkeletonLoader width={s(100)} height={s(14)} borderRadius={s(8)} style={{ marginBottom: s(4) }} />
            <SkeletonLoader width={s(80)} height={s(12)} borderRadius={s(8)} />
          </View>
        </View>
      </View>

      {/* ID Section */}
      <View style={styles.licenseSectionSkeleton}>
        <SkeletonLoader width={s(180)} height={s(18)} borderRadius={s(8)} style={{ marginBottom: s(16) }} />
        <View style={styles.documentCardSkeleton}>
          <SkeletonLoader width={s(24)} height={s(24)} borderRadius={s(12)} />
          <View style={{ flex: 1, marginLeft: s(12) }}>
            <SkeletonLoader width={s(100)} height={s(16)} borderRadius={s(8)} style={{ marginBottom: s(8) }} />
            <SkeletonLoader width={s(100)} height={s(14)} borderRadius={s(8)} style={{ marginBottom: s(4) }} />
            <SkeletonLoader width={s(80)} height={s(12)} borderRadius={s(8)} />
          </View>
        </View>
      </View>
    </View>
  );
};

// Skeleton for ride details (view-listing) page - matches card layout
export const ViewListingSkeleton: React.FC = () => {
  return (
    <View style={styles.viewListingContainer}>
      {/* Back button skeleton */}
      <SkeletonLoader width={s(44)} height={s(44)} borderRadius={s(22)} style={{ position: 'absolute', top: s(16), left: s(16), zIndex: 10 }} />
      
      {/* Header skeleton */}
      <SkeletonLoader width={s(150)} height={s(28)} borderRadius={s(8)} style={{ marginTop: s(60), marginBottom: s(40), alignSelf: 'center' }} />
      
      {/* Hint text skeleton */}
      <SkeletonLoader width={s(200)} height={s(14)} borderRadius={s(8)} style={{ marginBottom: s(16), alignSelf: 'center' }} />
      
      {/* Card skeleton - matches ListingCard exact layout */}
      <View style={styles.cardSkeleton}>
        {/* Image skeleton - full width, 360px height like ListingCard */}
        <SkeletonLoader width="100%" height={s(360)} borderRadius={0} />
        
        {/* Content skeleton - matches listingInfo padding (32px) */}
        <View style={{ padding: s(32), paddingTop: s(24), gap: s(12) }}>
          {/* Header row - name and tier badge side by side */}
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: s(12) }}>
            <SkeletonLoader width="70%" height={s(16)} borderRadius={s(8)} />
            <SkeletonLoader width={s(38)} height={s(20)} borderRadius={s(7)} />
          </View>
          
          {/* Description - 2 lines */}
          <SkeletonLoader width="100%" height={s(13)} borderRadius={s(8)} style={{ marginBottom: s(4) }} />
          <SkeletonLoader width="85%" height={s(13)} borderRadius={s(8)} />
          
          {/* Price */}
          <SkeletonLoader width={s(100)} height={s(16)} borderRadius={s(8)} style={{ marginTop: s(8) }} />
        </View>
      </View>
      
      {/* Book Now button skeleton */}
      <SkeletonLoader width={s(280)} height={s(56)} borderRadius={s(16)} style={{ marginTop: s(32), alignSelf: 'center' }} />
    </View>
  );
};

// Skeleton for checkout page - matches all cards and sections
export const CheckoutSkeleton: React.FC = () => {
  const insets = useSafeAreaInsets();
  return (
    <View style={styles.checkoutContainer}>
      {/* Header: no skeleton where back button goes — spacer + centered title strip only */}
      <View style={[styles.checkoutHeader, { paddingTop: insets.top + s(16) }]}>
        <View style={{ width: s(40), height: s(40) }} />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <SkeletonLoader width={s(120)} height={s(24)} borderRadius={s(8)} />
        </View>
        <View style={{ width: s(40), height: s(40) }} />
      </View>

      <View style={{ paddingHorizontal: s(16), paddingTop: s(28) }}>
        {/* Jet Ski Card skeleton - matches jetSkiContent layout */}
        <View style={styles.cardSkeleton}>
          <View style={{ flexDirection: 'row', alignItems: 'center', padding: s(16), gap: s(16) }}>
            {/* Image skeleton - matches jetSkiImageContainer (120x120) */}
            <SkeletonLoader width={s(120)} height={s(120)} borderRadius={s(16)} />
            <View style={{ flex: 1, gap: s(10) }}>
              {/* Name skeleton - matches jetSkiName */}
              <SkeletonLoader width="85%" height={s(20)} borderRadius={s(8)} />
              {/* Tier badge skeleton - matches tierBadge */}
              <SkeletonLoader width={s(70)} height={s(24)} borderRadius={s(12)} />
            </View>
          </View>
        </View>
        
        {/* Time & Duration Card skeleton */}
        <View style={[styles.cardSkeleton, { marginTop: s(16) }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', padding: s(16) }}>
            <SkeletonLoader width={s(20)} height={s(20)} borderRadius={s(10)} style={{ marginRight: s(12) }} />
            <View style={{ flex: 1 }}>
              <SkeletonLoader width={s(140)} height={s(14)} borderRadius={s(8)} style={{ marginBottom: s(8) }} />
              <SkeletonLoader width={s(200)} height={s(18)} borderRadius={s(8)} style={{ marginBottom: s(4) }} />
              <SkeletonLoader width={s(160)} height={s(12)} borderRadius={s(8)} />
            </View>
          </View>
        </View>
        
        {/* Pickup Location Card skeleton */}
        <View style={[styles.cardSkeleton, { marginTop: s(16) }]}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', padding: s(16) }}>
            <SkeletonLoader width={s(20)} height={s(20)} borderRadius={s(10)} style={{ marginRight: s(12), marginTop: s(2) }} />
            <View style={{ flex: 1 }}>
              <SkeletonLoader width={s(140)} height={s(14)} borderRadius={s(8)} style={{ marginBottom: s(8) }} />
              <SkeletonLoader width="90%" height={s(18)} borderRadius={s(8)} style={{ marginBottom: s(12) }} />
              {/* Map buttons skeleton */}
              <View style={{ flexDirection: 'row', gap: s(8), marginTop: s(4) }}>
                <SkeletonLoader width={s(100)} height={s(32)} borderRadius={s(16)} />
                <SkeletonLoader width={s(110)} height={s(32)} borderRadius={s(16)} />
              </View>
            </View>
          </View>
        </View>
        
        {/* Price Breakdown Card skeleton */}
        <View style={[styles.cardSkeleton, { marginTop: s(16) }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', padding: s(16) }}>
            <SkeletonLoader width={s(20)} height={s(20)} borderRadius={s(10)} style={{ marginRight: s(12) }} />
            <View style={{ flex: 1 }}>
              <SkeletonLoader width={s(140)} height={s(14)} borderRadius={s(8)} style={{ marginBottom: s(12) }} />
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: s(8) }}>
                <SkeletonLoader width={s(180)} height={s(16)} borderRadius={s(8)} />
                <SkeletonLoader width={s(80)} height={s(16)} borderRadius={s(8)} />
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: s(8) }}>
                <SkeletonLoader width={s(60)} height={s(18)} borderRadius={s(8)} />
                <SkeletonLoader width={s(100)} height={s(20)} borderRadius={s(8)} />
              </View>
            </View>
          </View>
        </View>
        
        {/* Payment Method Card skeleton - matches infoRow layout */}
        <View style={[styles.cardSkeleton, { marginTop: s(16) }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', padding: s(16) }}>
            <SkeletonLoader width={s(20)} height={s(20)} borderRadius={s(10)} style={{ marginRight: s(12) }} />
            <View style={{ flex: 1 }}>
              <SkeletonLoader width={s(140)} height={s(14)} borderRadius={s(8)} style={{ marginBottom: s(8) }} />
              {/* Payment method row - icon + text */}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: s(8) }}>
                <SkeletonLoader width={s(20)} height={s(20)} borderRadius={s(10)} />
                <SkeletonLoader width={s(180)} height={s(16)} borderRadius={s(8)} />
              </View>
            </View>
          </View>
        </View>
      </View>
      
      {/* Confirm & Pay Button skeleton */}
      <View style={styles.checkoutFooter}>
        <SkeletonLoader width={s(320)} height={s(56)} borderRadius={s(16)} style={{ alignSelf: 'center' }} />
      </View>
    </View>
  );
};

// Skeleton for apply promo code page - matches hero section and input
export const ApplyPromoCodeSkeleton: React.FC = () => {
  return (
    <View style={styles.promoCodeContainer}>
      {/* Hero Section */}
      <View style={styles.heroSectionSkeleton}>
        <SkeletonLoader width={s(80)} height={s(80)} borderRadius={s(40)} style={{ marginBottom: s(24) }} />
        <SkeletonLoader width={s(240)} height={s(36)} borderRadius={s(8)} style={{ marginBottom: s(12) }} />
        <SkeletonLoader width={s(280)} height={s(22)} borderRadius={s(8)} />
      </View>

      {/* Input Card */}
      <View style={styles.inputCardSkeleton}>
        <SkeletonLoader width="100%" height={s(48)} borderRadius={s(16)} />
      </View>

      {/* Button */}
      <SkeletonLoader width="100%" height={s(56)} borderRadius={s(24)} style={{ marginTop: s(16) }} />
    </View>
  );
};

// Skeleton for edit profile page - matches form inputs
export const EditProfileSkeleton: React.FC = () => {
  return (
    <View style={styles.editProfileContainer}>
      {/* Name Input */}
      <View style={styles.inputFieldSkeleton}>
        <SkeletonLoader width={s(60)} height={s(13)} borderRadius={s(8)} style={{ marginBottom: s(8) }} />
        <SkeletonLoader width="100%" height={s(48)} borderRadius={s(12)} />
      </View>

      {/* Phone Input */}
      <View style={styles.inputFieldSkeleton}>
        <SkeletonLoader width={s(100)} height={s(13)} borderRadius={s(8)} style={{ marginBottom: s(8) }} />
        <SkeletonLoader width="100%" height={s(48)} borderRadius={s(12)} />
      </View>

      {/* Email Input */}
      <View style={styles.inputFieldSkeleton}>
        <SkeletonLoader width={s(50)} height={s(13)} borderRadius={s(8)} style={{ marginBottom: s(8) }} />
        <SkeletonLoader width="100%" height={s(48)} borderRadius={s(12)} />
      </View>

      {/* Password Input */}
      <View style={styles.inputFieldSkeleton}>
        <SkeletonLoader width={s(200)} height={s(13)} borderRadius={s(8)} style={{ marginBottom: s(8) }} />
        <SkeletonLoader width="100%" height={s(48)} borderRadius={s(12)} />
      </View>

      {/* Save Button */}
      <SkeletonLoader width="100%" height={s(56)} borderRadius={s(12)} style={{ marginTop: s(24) }} />
    </View>
  );
};

// Skeleton for support page - matches support button
export const SupportSkeleton: React.FC = () => {
  return (
    <View style={styles.supportContainer}>
      {/* Section Title */}
      <SkeletonLoader width={s(100)} height={s(24)} borderRadius={s(8)} style={{ marginBottom: s(12) }} />
      
      {/* Section Description */}
      <SkeletonLoader width="100%" height={s(16)} borderRadius={s(8)} style={{ marginBottom: s(8) }} />
      <SkeletonLoader width="80%" height={s(16)} borderRadius={s(8)} style={{ marginBottom: s(24) }} />

      {/* Support Button */}
      <View style={styles.supportButtonSkeleton}>
        <SkeletonLoader width={s(24)} height={s(24)} borderRadius={s(12)} />
        <View style={{ flex: 1, marginLeft: s(12) }}>
          <SkeletonLoader width={s(120)} height={s(18)} borderRadius={s(8)} style={{ marginBottom: s(4) }} />
          <SkeletonLoader width={s(200)} height={s(14)} borderRadius={s(8)} />
        </View>
        <SkeletonLoader width={s(20)} height={s(20)} borderRadius={s(10)} />
      </View>
    </View>
  );
};

// Skeleton for payouts list - matches "no payouts yet" empty state layout
export const PayoutsSkeleton: React.FC = () => {
  return (
    <View style={styles.emptyContainerSkeleton}>
      {/* Cash icon skeleton - circular */}
      <SkeletonLoader width={s(48)} height={s(48)} borderRadius={s(24)} />
      {/* "No payouts yet" text skeleton */}
      <SkeletonLoader width={s(180)} height={s(18)} borderRadius={s(8)} style={{ marginTop: s(24) }} />
      {/* Subtext skeleton */}
      <SkeletonLoader width={s(240)} height={s(14)} borderRadius={s(8)} style={{ marginTop: s(8) }} />
    </View>
  );
};

// Skeleton for pickup location card - matches locationCard layout
export const PickupLocationSkeleton: React.FC = () => {
  return (
    <View style={styles.pickupLocationCardSkeleton}>
      {/* Location Header */}
      <View style={styles.pickupLocationHeaderSkeleton}>
        {/* Icon Container */}
        <View style={styles.pickupLocationIconSkeleton}>
          <SkeletonLoader width={s(36)} height={s(36)} borderRadius={s(18)} />
        </View>
        {/* Location Info */}
        <View style={styles.pickupLocationInfoSkeleton}>
          {/* Name */}
          <SkeletonLoader width="75%" height={s(18)} borderRadius={s(8)} style={{ marginBottom: s(4) }} />
          {/* Address */}
          <SkeletonLoader width="90%" height={s(15)} borderRadius={s(8)} />
        </View>
        {/* Switch Container */}
        <View style={styles.pickupLocationSwitchSkeleton}>
          <SkeletonLoader width={s(50)} height={s(30)} borderRadius={s(15)} />
        </View>
      </View>
      {/* Map Buttons Container */}
      <View style={styles.pickupLocationMapButtonsSkeleton}>
        <SkeletonLoader width="48%" height={s(44)} borderRadius={s(16)} />
        <SkeletonLoader width="48%" height={s(44)} borderRadius={s(16)} />
      </View>
      {/* Delete Button */}
      <SkeletonLoader width="100%" height={s(44)} borderRadius={s(12)} style={{ marginTop: s(16) }} />
    </View>
  );
};

// Skeleton for pickup locations empty state - matches empty state layout
export const PickupLocationsEmptySkeleton: React.FC = () => {
  return (
    <View style={styles.pickupLocationsEmptySkeleton}>
      {/* Icon skeleton - circular, matches emptyIconContainer */}
      <SkeletonLoader width={s(48)} height={s(48)} borderRadius={s(24)} style={{ marginBottom: s(Theme.spacing.md) }} />
      {/* Title skeleton - matches emptyTitle */}
      <SkeletonLoader width={s(180)} height={s(20)} borderRadius={s(8)} style={{ marginBottom: s(Theme.spacing.md) }} />
      {/* Text skeleton - matches emptyText (2 lines) */}
      <SkeletonLoader width={s(280)} height={s(15)} borderRadius={s(8)} style={{ marginBottom: s(4) }} />
      <SkeletonLoader width={s(240)} height={s(15)} borderRadius={s(8)} style={{ marginBottom: s(Theme.spacing.xl) }} />
      {/* Button skeleton - matches addLocationButton */}
      <SkeletonLoader width={s(280)} height={s(48)} borderRadius={s(Theme.borderRadius.lg)} />
    </View>
  );
};

