import React, { useRef, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Dimensions,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Theme } from '../constants/Theme';
import { s, ms } from '../utils/scale';
import { SkiCard, SkiCardData } from './SkiCard';

// Get screen dimensions - use function to get fresh values on orientation change
const getScreenDimensions = () => {
  const { width } = Dimensions.get('window');
  return {
    width,
    cardWidth: width * 0.75, // 75% of screen width
    cardMargin: s(16), // Match SkiCard marginRight
    sectionPadding: s(50), // Left padding of the section
  };
};

interface DiscoverySectionProps {
  title?: string;
  icon?: string;
  skis: SkiCardData[];
  onCardPress?: (ski: SkiCardData) => void;
  onHeaderPress?: () => void;
  autoCenter?: boolean; // Force centering when true
}

export const DiscoverySection = React.memo(function DiscoverySection({
  title,
  icon,
  skis,
  onCardPress,
  onHeaderPress,
  autoCenter = true,
}: DiscoverySectionProps) {
  const scrollViewRef = useRef<ScrollView>(null);

  // Calculate scroll position to center middle card - responsive to screen size
  const centerToMiddle = React.useCallback(() => {
    if (skis.length <= 1 || !scrollViewRef.current) return;
    
    const { width: SCREEN_WIDTH, cardWidth: CARD_WIDTH, cardMargin: CARD_MARGIN, sectionPadding: SECTION_PADDING } = getScreenDimensions();
    
    const middleIndex = Math.floor(skis.length / 2);
    // Calculate the position of the middle card's left edge
    const cardLeftPosition = SECTION_PADDING + middleIndex * (CARD_WIDTH + CARD_MARGIN);
    
    // Center the card: position it so the card center aligns with screen center
    // Card center = cardLeftPosition + CARD_WIDTH / 2
    // Screen center = SCREEN_WIDTH / 2
    // Scroll position = cardLeftPosition - (SCREEN_WIDTH - CARD_WIDTH) / 2
    const baseScrollPosition = cardLeftPosition - (SCREEN_WIDTH - CARD_WIDTH) / 2;
    
    // Add a small proportional offset to fine-tune positioning (scales with screen width)
    // Use a percentage of screen width instead of fixed value
    const offset = -(SCREEN_WIDTH * 0.02); // 2% of screen width, negative to move slightly right
    
    const scrollPosition = baseScrollPosition + offset;
    
    scrollViewRef.current.scrollTo({
      x: Math.max(0, scrollPosition),
      animated: false,
    });
  }, [skis.length]);

  const CENTER_DELAY_MS = 150;

  // Scroll to middle when screen gains focus
  useFocusEffect(
    React.useCallback(() => {
      if (!autoCenter || skis.length <= 1) return;
      const timeoutId = setTimeout(centerToMiddle, CENTER_DELAY_MS);
      return () => clearTimeout(timeoutId);
    }, [skis.length, centerToMiddle, autoCenter])
  );

  // Scroll to middle when skis data changes (e.g. async load) - same delay avoids double-scroll race
  useEffect(() => {
    if (!autoCenter || skis.length <= 1) return;
    const timeoutId = setTimeout(centerToMiddle, CENTER_DELAY_MS);
    return () => clearTimeout(timeoutId);
  }, [skis.length, centerToMiddle, autoCenter]);

  if (skis.length === 0) {
    return null;
  }

  return (
    <View style={[styles.container, !(title || icon) && styles.containerNoHeader]}>
      {(title || icon) && (
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            {icon && (
              <Ionicons
                name={icon as any}
                size={s(20)}
                color={Theme.colors.textPrimary}
                style={styles.headerIcon}
              />
            )}
            {title && <Text style={styles.title}>{title}</Text>}
          </View>
          {onHeaderPress && (
            <TouchableOpacity
              onPress={onHeaderPress}
              activeOpacity={0.7}
              style={styles.seeAllButton}
            >
              <Ionicons
                name="chevron-forward"
                size={s(20)}
                color={Theme.colors.textSecondary}
              />
            </TouchableOpacity>
          )}
        </View>
      )}

      <ScrollView
        ref={scrollViewRef}
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
        decelerationRate="fast"
        snapToInterval={getScreenDimensions().cardWidth + getScreenDimensions().cardMargin}
        snapToAlignment="start"
        pagingEnabled={false}
        directionalLockEnabled
        nestedScrollEnabled
      >
        {skis.map((ski) => (
          <SkiCard
            key={ski.id}
            ski={ski}
            onPress={() => onCardPress?.(ski)}
          />
        ))}
      </ScrollView>
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    marginTop: s(40),
    marginBottom: s(8),
  },
  containerNoHeader: {
    marginTop: s(0),
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: s(32),
    marginBottom: s(20),
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(8),
  },
  headerIcon: {
    marginRight: s(4),
  },
  title: {
    fontSize: ms(22),
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    letterSpacing: 0.3,
    lineHeight: ms(22) * 1.2,
  },
  seeAllButton: {
    padding: s(4),
  },
  scrollContent: {
    paddingLeft: s(50), // Adjusted to position content
    paddingRight: s(16),
  },
});

