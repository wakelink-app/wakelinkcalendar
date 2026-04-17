import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  TextInput,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { Theme } from '../constants/Theme';
import { alert } from '../utils/alert';
import { WaveAnimation } from '../components/WaveAnimation';
import AsyncStorage from '@react-native-async-storage/async-storage';

const LISTING_STORAGE_KEY = 'owner_listing';

interface Listing {
  title: string;
  location: string;
  pricePerHour: number;
  description: string;
  rules: string;
}

export default function MyJetSkiScreen() {
  const router = useRouter();
  const [listing, setListing] = useState<Listing>({
    title: 'Sea-Doo Spark',
    location: 'Miami Beach, Haulover',
    pricePerHour: 120,
    description: 'Perfect for a fun day on the water!',
    rules: 'Must have boating license',
  });
  const [isEditing, setIsEditing] = useState(false);

  useEffect(() => {
    loadListing();
  }, []);

  const loadListing = async () => {
    try {
      const stored = await AsyncStorage.getItem(LISTING_STORAGE_KEY);
      if (stored) {
        setListing(JSON.parse(stored));
      }
    } catch (error) {
      console.error('Error loading listing:', error);
    }
  };

  const saveListing = async () => {
    try {
      await AsyncStorage.setItem(LISTING_STORAGE_KEY, JSON.stringify(listing));
      setIsEditing(false);
      alert('Success', 'Listing saved!');
    } catch (error) {
      console.error('Error saving listing:', error);
      alert('Error', 'Failed to save listing');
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
          <Text style={styles.title}>My Jet Ski</Text>
          <TouchableOpacity
            onPress={() => isEditing ? saveListing() : setIsEditing(true)}
            style={styles.saveButton}
            activeOpacity={0.7}
          >
            <Text style={styles.saveButtonText}>{isEditing ? 'Save' : 'Edit'}</Text>
          </TouchableOpacity>
        </View>

        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {/* Photos placeholder */}
          <View style={styles.photosSection}>
            <View style={styles.photoPlaceholder}>
              <Ionicons name="boat-outline" size={48} color="rgba(255, 255, 255, 0.5)" />
              <Text style={styles.photoPlaceholderText}>Add photos (max 5)</Text>
            </View>
          </View>

          {/* Title */}
          <View style={styles.field}>
            <Text style={styles.label}>Title</Text>
            {isEditing ? (
              <TextInput
                style={styles.input}
                value={listing.title}
                onChangeText={(text) => setListing({ ...listing, title: text })}
                placeholder="e.g. Yamaha VX Deluxe"
                placeholderTextColor="rgba(255, 255, 255, 0.5)"
              />
            ) : (
              <Text style={styles.value}>{listing.title}</Text>
            )}
          </View>

          {/* Location */}
          <View style={styles.field}>
            <Text style={styles.label}>Location</Text>
            {isEditing ? (
              <TextInput
                style={styles.input}
                value={listing.location}
                onChangeText={(text) => setListing({ ...listing, location: text })}
                placeholder="Miami Beach, Haulover"
                placeholderTextColor="rgba(255, 255, 255, 0.5)"
              />
            ) : (
              <Text style={styles.value}>{listing.location}</Text>
            )}
          </View>

          {/* Price per hour */}
          <View style={styles.field}>
            <Text style={styles.label}>Price per hour</Text>
            {isEditing ? (
              <TextInput
                style={styles.input}
                value={listing.pricePerHour.toString()}
                onChangeText={(text) => {
                  const num = parseInt(text, 10);
                  if (!isNaN(num)) {
                    setListing({ ...listing, pricePerHour: num });
                  }
                }}
                keyboardType="numeric"
                placeholder="120"
                placeholderTextColor="rgba(255, 255, 255, 0.5)"
              />
            ) : (
              <Text style={styles.value}>${listing.pricePerHour}/hr</Text>
            )}
          </View>

          {/* Description */}
          <View style={styles.field}>
            <Text style={styles.label}>Description</Text>
            {isEditing ? (
              <TextInput
                style={[styles.input, styles.textArea]}
                value={listing.description}
                onChangeText={(text) => setListing({ ...listing, description: text })}
                placeholder="Short description"
                placeholderTextColor="rgba(255, 255, 255, 0.5)"
                multiline
                numberOfLines={3}
              />
            ) : (
              <Text style={styles.value}>{listing.description}</Text>
            )}
          </View>

          {/* Rules */}
          <View style={styles.field}>
            <Text style={styles.label}>Rules (optional)</Text>
            {isEditing ? (
              <TextInput
                style={[styles.input, styles.textArea]}
                value={listing.rules}
                onChangeText={(text) => setListing({ ...listing, rules: text })}
                placeholder="e.g. Must have boating license"
                placeholderTextColor="rgba(255, 255, 255, 0.5)"
                multiline
                numberOfLines={2}
              />
            ) : (
              <Text style={styles.value}>{listing.rules || 'None'}</Text>
            )}
          </View>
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
  saveButton: {
    padding: Theme.spacing.xs,
  },
  saveButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#00B4DB',
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
    paddingBottom: 120,
  },
  photosSection: {
    marginBottom: Theme.spacing.lg,
  },
  photoPlaceholder: {
    height: 200,
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    alignItems: 'center',
    justifyContent: 'center',
    ...Theme.shadows.glass,
  },
  photoPlaceholderText: {
    fontSize: 14,
    fontWeight: '500',
    color: 'rgba(255, 255, 255, 0.5)',
    marginTop: Theme.spacing.xs,
  },
  field: {
    marginBottom: Theme.spacing.lg,
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    marginBottom: Theme.spacing.xs,
    opacity: 0.8,
  },
  input: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.md,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.md,
    fontSize: 16,
    fontWeight: '500',
    color: Theme.colors.textPrimary,
    ...Theme.shadows.glass,
  },
  textArea: {
    minHeight: 80,
    textAlignVertical: 'top',
  },
  value: {
    fontSize: 16,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    paddingVertical: Theme.spacing.sm,
  },
});

