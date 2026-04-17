import React, { useState, useRef, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  TouchableOpacity,
  Modal,
  ScrollView,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  Dimensions,
  Alert,
  useWindowDimensions,
  type ListRenderItem,
} from 'react-native';
import { FlatList } from 'react-native-gesture-handler';
import { alert } from '../utils/alert';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { Theme } from '../constants/Theme';
import { WaveAnimation } from '../components/WaveAnimation';
import { s, ms, hit } from '../utils/scale';
import { uploadImageToStorage, uploadMultipleImagesToStorage } from '../utils/imageUpload';
import { AnimatedLoadingSpinner } from '../components/AnimatedLoadingSpinner';
import { type ThemedAlertButton } from '../components/ThemedAlertBanner';
import { OwnerListingDetailSheet } from '../components/OwnerListingDetailSheet';
import { OwnerListingGridCard } from '../components/OwnerListingGridCard';
import {
  createOwnerListing,
  deleteOwnerListing,
  getOwnerListingById,
  type OwnerListing,
} from '../services/ownerListingsService';
import { clearViewListingCache } from '../utils/viewListingCache';
import {
  triggerMediumPress,
  triggerHeavyPress,
  triggerLightPress,
  triggerNotification,
} from '../utils/haptics';
import { getMakeSuggestions } from '../utils/jetSkiValidation';
import {
  getYearClassificationFieldError,
  isClassificationYearInputValid,
  YEAR_CLASSIFICATION_RANGE_MESSAGE,
  getClassificationModelYearBounds,
} from '../utils/ownerListingYearClassification';
import { computePreviewTier } from '../utils/ownerListingPreviewTier';
import { OWNER_LISTING_DESCRIPTION_TEMPLATES } from '../constants/ownerListingDescriptionTemplates';
import { useOwnerMyListingsCache } from '../hooks/useOwnerMyListingsCache';
import { prefetchListingPhotos } from '../utils/ownerListingsImagePrefetch';
import { useHapticPress } from '../hooks/useHapticPress';

interface SpecialPackage {
  hours: string;
  price: string;
}

// Use OwnerListing from service (same structure)
type SavedListing = OwnerListing;

const MAX_PHOTOS = 3;

const LIST_H_PADDING = Theme.spacing.lg;
const LIST_COLUMN_GAP = s(12);
/** After sheet close animation; keep >= OwnerListingDetailSheet close translate (250ms). */
const LISTING_DETAIL_STATE_CLEAR_MS = 280;

export default function MyListingsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const handleBack = useHapticPress(() => {
    router.back();
  });
  const { width: windowWidth } = useWindowDimensions();
  const {
    listings,
    isLoadingListings,
    loadListings,
    prependListing,
    removeListingById,
  } = useOwnerMyListingsCache();
  const listingCardWidth = useMemo(
    () => (windowWidth - LIST_H_PADDING * 2 - LIST_COLUMN_GAP) / 2,
    [windowWidth]
  );
  const [showClassificationModal, setShowClassificationModal] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [photos, setPhotos] = useState<string[]>([]);
  const [listingName, setListingName] = useState('');
  const [description, setDescription] = useState('');
  const [pricePerHour, setPricePerHour] = useState('');
  const [specialPackages, setSpecialPackages] = useState<SpecialPackage[]>([]);
  // Tier classification fields
  const [year, setYear] = useState<string>('');
  const [make, setMake] = useState<string>('');
  const [model, setModel] = useState<string>('');
  const [seats, setSeats] = useState<string>('');
  const [lengthFt, setLengthFt] = useState<string>('');
  const [conditionRating, setConditionRating] = useState<number | null>(null);
  const [damageLevel, setDamageLevel] = useState<'none' | 'minor' | 'major' | null>(null);
  const [hin, setHin] = useState<string>('');
  const [registrationUrl, setRegistrationUrl] = useState<string | null>(null);
  const [selectedPackageIndex, setSelectedPackageIndex] = useState<number | null>(null);
  const [showPhotoViewer, setShowPhotoViewer] = useState(false);
  const [selectedPhotoIndex, setSelectedPhotoIndex] = useState<number | null>(null);
  const [viewingListingPhotoIndex, setViewingListingPhotoIndex] = useState<number | null>(null);
  const [viewingListingId, setViewingListingId] = useState<string | null>(null);
  const [selectedListing, setSelectedListing] = useState<SavedListing | null>(null);
  const [showListingDetail, setShowListingDetail] = useState(false);
  const [currentPhotoIndex, setCurrentPhotoIndex] = useState(0);
  const photoScrollViewRef = useRef<ScrollView>(null);

  const closePhotoViewer = useCallback(() => {
    setShowPhotoViewer(false);
    setViewingListingId(null);
    setViewingListingPhotoIndex(null);
    setSelectedPhotoIndex(null);
    setCurrentPhotoIndex(0);
  }, []);

  const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isUploadingPhotos, setIsUploadingPhotos] = useState(false);
  const [isSavingListing, setIsSavingListing] = useState(false);
  const [isDeletingListing, setIsDeletingListing] = useState(false);
  const [yearClassificationError, setYearClassificationError] = useState<string | null>(null);
  const [deleteListingConfirm, setDeleteListingConfirm] = useState<{ id: string; name: string } | null>(
    null
  );
  const deleteListingConfirmRef = useRef<{ id: string; name: string } | null>(null);

  const previewTierBadge = useMemo(
    () =>
      computePreviewTier({
        year,
        make,
        model,
        seats,
        lengthFt,
        conditionRating,
        damageLevel,
      }),
    [year, make, model, seats, lengthFt, conditionRating, damageLevel]
  );

  /** After sheet close animation (or instant e.g. after delete). */
  const closeListingDetailModal = useCallback(() => {
    setShowListingDetail(false);
    setSelectedListing(null);
    setDeleteListingConfirm(null);
    deleteListingConfirmRef.current = null;
  }, []);

  /** Called from listing detail sheet after spring-out / dismiss animation. */
  const finishListingDetailSheetClose = useCallback(() => {
    setShowListingDetail(false);
    setTimeout(() => {
      setSelectedListing(null);
      setDeleteListingConfirm(null);
      deleteListingConfirmRef.current = null;
    }, LISTING_DETAIL_STATE_CLEAR_MS);
  }, []);

  const handleDeleteListingBannerPress = useCallback(
    async (btn: ThemedAlertButton) => {
      const pending = deleteListingConfirmRef.current;
      if (!pending) return;
      if (btn.style === 'cancel') {
        triggerLightPress();
        setDeleteListingConfirm(null);
        deleteListingConfirmRef.current = null;
        return;
      }
      triggerHeavyPress();
      setIsDeletingListing(true);
      try {
        await deleteOwnerListing(pending.id);
        clearViewListingCache(pending.id);
        removeListingById(pending.id);
        closeListingDetailModal();
        triggerNotification('success');
      } catch (error) {
        if (__DEV__) {
          console.error('Error deleting listing:', error);
        }
        triggerNotification('error');
        setDeleteListingConfirm(null);
        deleteListingConfirmRef.current = null;
        Alert.alert('Error', 'Failed to delete listing. Please try again.');
      } finally {
        setIsDeletingListing(false);
      }
    },
    [closeListingDetailModal, removeListingById]
  );

  const handleAddPhoto = async () => {
    const remainingSlots = MAX_PHOTOS - photos.length;
    if (remainingSlots <= 0) {
      alert('Limit reached', `You can only add up to ${MAX_PHOTOS} photos`);
      return;
    }

    try {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') {
        alert('Permission needed', 'Please grant camera roll permissions to add photos.');
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: false,
        allowsMultipleSelection: true,
        quality: 0.8,
        selectionLimit: remainingSlots,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        // Set loading state immediately after images are selected
        setIsUploadingPhotos(true);
        
        const newPhotoUris = result.assets.map(asset => asset.uri);
        const totalPhotos = photos.length + newPhotoUris.length;
        const photosToProcess = totalPhotos > MAX_PHOTOS 
          ? newPhotoUris.slice(0, remainingSlots) 
          : newPhotoUris;
        
        if (photosToProcess.length === 0) {
          setIsUploadingPhotos(false);
          if (newPhotoUris.length > remainingSlots) {
            alert(
              'Limit reached',
              `Only ${remainingSlots} photo(s) were added. You can add up to ${MAX_PHOTOS} photos total.`
            );
          }
          return;
        }

        // Upload photos to Supabase Storage
        try {
          const uploadedUrls = await uploadMultipleImagesToStorage(
            photosToProcess,
            'images',
            'listings'
          );
          
          // Add uploaded URLs to photos state
          setPhotos([...photos, ...uploadedUrls]);
          
          if (newPhotoUris.length > photosToProcess.length) {
            alert(
              'Limit reached',
              `Only ${photosToProcess.length} photo(s) were added. You can add up to ${MAX_PHOTOS} photos total.`
            );
          }
        } catch (error: any) {
          console.error('Error uploading photos:', error);
          const errorMessage = error?.message?.includes('Storage bucket')
            ? error.message
            : 'Failed to upload photos. Please try again.';
          alert('Error', errorMessage);
        } finally {
          setIsUploadingPhotos(false);
        }
      }
    } catch (error) {
      console.error('Error picking image:', error);
      alert('Error', 'Failed to pick image. Please try again.');
    }
  };

  const handleRemovePhoto = (index: number) => {
    setPhotos(photos.filter((_, i) => i !== index));
  };

  const handleViewPhoto = (index: number) => {
    setViewingListingId(null);
    setViewingListingPhotoIndex(null);
    setSelectedPhotoIndex(index);
    setShowPhotoViewer(true);
  };

  const handleAddPackage = () => {
    setSpecialPackages([...specialPackages, { hours: '', price: '' }]);
  };

  const handleRemovePackage = (index: number) => {
    setSpecialPackages(specialPackages.filter((_, i) => i !== index));
  };

  const handleUpdatePackage = (index: number, field: 'hours' | 'price', value: string) => {
    const updated = [...specialPackages];
    updated[index][field] = value;
    setSpecialPackages(updated);
  };

  const resetForm = () => {
    setPhotos([]);
    setListingName('');
    setDescription('');
    setPricePerHour('');
    setSpecialPackages([]);
    setSelectedPackageIndex(null);
    // Reset tier classification fields
    setYear('');
    setYearClassificationError(null);
    setMake('');
    setModel('');
    setSeats('');
    setLengthFt('');
    setConditionRating(null);
    setDamageLevel(null);
    setHin('');
    setRegistrationUrl(null);
    setHasAttemptedSubmit(false);
  };

  const handleYearChange = (text: string) => {
    const numericOnly = text.replace(/[^0-9]/g, '');
    if (numericOnly.length <= 4) {
      setYear(numericOnly);
      setYearClassificationError(getYearClassificationFieldError(numericOnly));
    }
  };

  const handleSeatsChange = (text: string) => {
    // Only allow numeric characters and limit to 1 digit
    const numericOnly = text.replace(/[^0-9]/g, '');
    if (numericOnly.length <= 1) {
      setSeats(numericOnly);
    }
  };

  const handlePricePerHourChange = (text: string) => {
    // Only allow numeric characters and decimal point
    const numericOnly = text.replace(/[^0-9.]/g, '');
    // Prevent multiple decimal points
    const parts = numericOnly.split('.');
    const formatted = parts.length > 2 
      ? parts[0] + '.' + parts.slice(1).join('')
      : numericOnly;
    
    // Allow any numeric input (including partial values like "8" that will become "80")
    // Validation will be shown via error message and form submission check
    setPricePerHour(formatted);
    // Reset the attempted submit flag when user changes the price
    setHasAttemptedSubmit(false);
  };

  const handleCloseModal = () => {
    setShowCreateModal(false);
    resetForm();
  };

  const handleClassificationComplete = () => {
    if (!isClassificationYearInputValid(year)) {
      setYearClassificationError(
        year.length < 4 ? 'Enter a 4-digit year' : getYearClassificationFieldError(year) ?? YEAR_CLASSIFICATION_RANGE_MESSAGE
      );
      return;
    }
    // Validate required fields for classification
    if (!year.trim() || !make.trim() || !model.trim() || 
        conditionRating === null || damageLevel === null) {
      alert('Error', 'Please fill in all required fields to classify your listing');
      return;
    }

    // Close classification modal and open create listing modal
    setShowClassificationModal(false);
    setShowCreateModal(true);
  };

  const handleCloseClassificationModal = () => {
    setShowClassificationModal(false);
    // Reset classification fields
    setYear('');
    setYearClassificationError(null);
    setMake('');
    setModel('');
    setSeats('');
    setLengthFt('');
    setConditionRating(null);
    setDamageLevel(null);
    setHin('');
    setRegistrationUrl(null);
  };

  const handleSaveListing = async () => {
    // Prevent double-clicking
    if (isSavingListing) {
      return;
    }

    // Mark that user has attempted to submit
    setHasAttemptedSubmit(true);

    if (!listingName.trim() || !description.trim() || !pricePerHour.trim()) {
      alert('Error', 'Please fill in all required fields (marked with *)');
      return;
    }

    // Validate price per hour is at least $80
    const priceNum = parseFloat(pricePerHour.trim());
    if (isNaN(priceNum) || priceNum < 80) {
      alert('Error', 'Price per hour must be at least $80');
      return;
    }

    // Classification fields should already be filled from classification modal
    if (!year.trim() || !make.trim() || !model.trim() || 
        conditionRating === null || damageLevel === null) {
      alert('Error', 'Please complete the classification step first');
      setShowCreateModal(false);
      setShowClassificationModal(true);
      return;
    }

    if (!isClassificationYearInputValid(year)) {
      alert('Error', YEAR_CLASSIFICATION_RANGE_MESSAGE);
      setShowCreateModal(false);
      setShowClassificationModal(true);
      setYearClassificationError(getYearClassificationFieldError(year) ?? YEAR_CLASSIFICATION_RANGE_MESSAGE);
      return;
    }

    setIsSavingListing(true);

    // Photos should already be uploaded URLs at this point, but double-check
    // If any photos are still local URIs, upload them now
    const photosToSave = [...photos];
    const localPhotoIndices: number[] = [];
    
    photosToSave.forEach((photo, index) => {
      // Check if it's a local URI (starts with file://, ph://, or content://)
      if (photo.startsWith('file://') || photo.startsWith('ph://') || photo.startsWith('content://')) {
        localPhotoIndices.push(index);
      }
    });

    // If there are local URIs, upload them
    if (localPhotoIndices.length > 0) {
      setIsUploadingPhotos(true);
      try {
        const localPhotos = localPhotoIndices.map(i => photosToSave[i]);
        const uploadedUrls = await uploadMultipleImagesToStorage(
          localPhotos,
          'images',
          'listings'
        );
        
        // Replace local URIs with uploaded URLs
        localPhotoIndices.forEach((localIndex, uploadIndex) => {
          photosToSave[localIndex] = uploadedUrls[uploadIndex];
        });
      } catch (error: any) {
        console.error('Error uploading photos:', error);
        const errorMessage = error?.message?.includes('Storage bucket')
          ? error.message
          : 'Failed to upload photos. Please try again.';
        alert('Error', errorMessage);
        setIsUploadingPhotos(false);
        return;
      } finally {
        setIsUploadingPhotos(false);
      }
    }

    const newListing: SavedListing = {
      id: `listing_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      name: listingName.trim(),
      description: description.trim(),
      photos: photosToSave,
      pricePerHour: pricePerHour.trim(),
      specialPackages: [...specialPackages],
      // Tier classification fields
      year: year ? parseInt(year, 10) : null,
      make: make.trim() || null,
      model: model.trim() || null,
      seats: seats ? parseInt(seats, 10) : null,
      lengthFt: lengthFt ? parseFloat(lengthFt) : null,
      conditionRating: conditionRating || null,
      damageLevel: damageLevel || null,
      hin: hin.trim() || null,
      registrationUrl: registrationUrl || null,
    };

    // Save to Supabase
    try {
      const created = await createOwnerListing(newListing);
      prependListing(created);
      prefetchListingPhotos(created.photos);
      // Close modal + reset before success alert so we never stack two Modals (iOS can freeze).
      setShowCreateModal(false);
      setShowPhotoViewer(false);
      resetForm();
      queueMicrotask(() => {
        alert('Success', 'Listing created!');
      });
    } catch (error) {
      console.error('Error creating listing:', error);
      alert('Error', 'Failed to create listing. Please try again.');
    } finally {
      setIsSavingListing(false);
    }
  };

  const handleGenerateWithAI = async () => {
    if (!listingName.trim()) {
      alert('Error', 'Please enter a listing name first');
      return;
    }

    setIsGenerating(true);
    
    // Add a small delay to make it feel like AI processing
    await new Promise(resolve => setTimeout(resolve, 800));
    
    try {
      // Randomly pick a template and fill in the listing name
      const randomIndex = Math.floor(Math.random() * OWNER_LISTING_DESCRIPTION_TEMPLATES.length);
      const template = OWNER_LISTING_DESCRIPTION_TEMPLATES[randomIndex];
      const generatedDescription = template.replace(/{name}/g, listingName.trim());
      
      setDescription(generatedDescription);
    } catch (error) {
      console.error('Error generating description:', error);
      alert(
        'Error',
        'Failed to generate description. Please try again.',
        [{ text: 'OK' }]
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const handleOpenListing = useCallback((listing: SavedListing) => {
    triggerMediumPress();
    setSelectedListing(listing);
    setShowListingDetail(true);
  }, []);

  const handleListingGoogleCalendarSynced = useCallback(
    async (listingId: string) => {
      await loadListings({ showLoadingSpinner: false });
      const fresh = await getOwnerListingById(listingId);
      if (fresh) setSelectedListing(fresh);
    },
    [loadListings]
  );

  const handleViewListingPhoto = useCallback((listingId: string, photoIndex: number) => {
    setSelectedPhotoIndex(null);
    setViewingListingId(listingId);
    setViewingListingPhotoIndex(photoIndex);
    setCurrentPhotoIndex(photoIndex);
    setShowPhotoViewer(true);
    requestAnimationFrame(() => {
      const w = Dimensions.get('window').width;
      photoScrollViewRef.current?.scrollTo({
        x: w * photoIndex,
        y: 0,
        animated: false,
      });
    });
  }, []);

  const handleListingPhotoOpen = useCallback(
    (listingId: string) => {
      handleViewListingPhoto(listingId, 0);
    },
    [handleViewListingPhoto]
  );

  const renderListingItem = useCallback<ListRenderItem<SavedListing>>(
    ({ item }) => (
      <OwnerListingGridCard
        listing={item}
        cardWidth={listingCardWidth}
        onPressCard={handleOpenListing}
        onPressPhoto={handleListingPhotoOpen}
      />
    ),
    [listingCardWidth, handleOpenListing, handleListingPhotoOpen]
  );

  const wavesActive =
    !showClassificationModal &&
    !showCreateModal &&
    !showPhotoViewer &&
    !showListingDetail;

  return (
    <LinearGradient
      colors={Theme.gradients.miamiOcean as [string, string, string]}
      style={styles.container}
    >
      <SafeAreaView style={styles.safeArea}>
        <WaveAnimation active={wavesActive} />

        <View style={styles.header}>
          <TouchableOpacity
            onPress={handleBack}
            style={styles.backButton}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Go back"
          >
            <View style={styles.backButtonGlass}>
              <View style={styles.backButtonInner}>
                <Ionicons name="arrow-back" size={s(22)} color={Theme.colors.textPrimary} />
              </View>
            </View>
          </TouchableOpacity>
          <View style={styles.headerTitleWrap} pointerEvents="none">
            <Text style={styles.title} numberOfLines={1}>
              My Listings
            </Text>
          </View>
          <View style={styles.headerRightSpacer} />
        </View>

        <View style={styles.listBody}>
          {isLoadingListings && listings.length === 0 ? (
            <View style={styles.emptyContainer}>
              <AnimatedLoadingSpinner size={s(48)} color="rgba(255, 255, 255, 0.7)" />
              <Text style={styles.emptyText}>Loading listings...</Text>
            </View>
          ) : listings.length === 0 ? (
            <View style={styles.emptyContainer}>
              <Ionicons name="list-outline" size={s(64)} color="rgba(255, 255, 255, 0.5)" />
              <Text style={styles.emptyText}>No listings yet</Text>
              <Text style={styles.emptySubtext}>Create your first listing to get started</Text>
            </View>
          ) : (
            <FlatList
              data={listings}
              extraData={listingCardWidth}
              keyExtractor={(item) => item.id}
              numColumns={2}
              renderItem={renderListingItem}
              columnWrapperStyle={styles.listingsColumnWrapper}
              contentContainerStyle={[
                styles.scrollContent,
                { paddingBottom: Math.max(s(100), insets.bottom + s(96)) },
              ]}
              style={styles.scrollView}
              keyboardShouldPersistTaps="always"
              showsVerticalScrollIndicator={false}
              removeClippedSubviews={false}
              windowSize={5}
              maxToRenderPerBatch={8}
              initialNumToRender={6}
            />
          )}
        </View>

        <TouchableOpacity
          style={[styles.addButton, { bottom: insets.bottom + s(24) }]}
          onPress={() => {
            triggerMediumPress();
            setShowClassificationModal(true);
          }}
          activeOpacity={0.8}
        >
          <Ionicons name="add" size={s(32)} color="#FFFFFF" />
        </TouchableOpacity>
      </SafeAreaView>

      {/* Classification Modal - Shows first */}
      <Modal
        visible={showClassificationModal}
        animationType="slide"
        transparent={true}
        onRequestClose={handleCloseClassificationModal}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalContainer}
        >
          <View style={styles.modalOverlay}>
            <TouchableOpacity
              style={StyleSheet.absoluteFill}
              activeOpacity={1}
              onPress={handleCloseClassificationModal}
            />
            <View style={[styles.modalCard, styles.classificationModalCard]}>
              <View style={styles.classificationModalHeader}>
                <View style={styles.classificationHeaderTextBlock}>
                  <Text style={styles.classificationModalTitle}>Classify your jet ski</Text>
                  <Text style={styles.classificationModalSubtitle}>
                    Size, condition & tier preview
                  </Text>
                </View>
              </View>

              <ScrollView
                style={styles.modalContent}
                showsVerticalScrollIndicator={true}
                contentContainerStyle={styles.modalScrollContent}
              >
                <Text style={styles.classificationHint}>
                  Fill in the information below to classify your jet ski. This helps us determine if it qualifies for Grande or Luxe tier. Grande is based on size, while Luxe requires high quality and condition.
                </Text>

                {/* Basic Jet Ski Information */}
                <View style={styles.section}>
                  <Text style={styles.sectionLabel}>Year *</Text>
                  <TextInput
                    style={[
                      styles.input,
                      yearClassificationError ? styles.inputClassificationYearInvalid : null,
                    ]}
                    value={year}
                    onChangeText={handleYearChange}
                    placeholder={`e.g. ${getClassificationModelYearBounds().maxYear}`}
                    placeholderTextColor="rgba(255, 255, 255, 0.5)"
                    keyboardType="numeric"
                    textAlignVertical="center"
                    maxLength={4}
                  />
                  {yearClassificationError ? (
                    <Text style={styles.classificationYearErrorText}>{yearClassificationError}</Text>
                  ) : null}
                </View>

                <View style={styles.section}>
                  <Text style={styles.sectionLabel}>Make *</Text>
                  <TextInput
                    style={styles.input}
                    value={make}
                    onChangeText={setMake}
                    placeholder="e.g. Yamaha, Sea-Doo, Kawasaki"
                    placeholderTextColor="rgba(255, 255, 255, 0.5)"
                    textAlignVertical="center"
                  />
                </View>

                <View style={styles.section}>
                  <Text style={styles.sectionLabel}>Model *</Text>
                  <TextInput
                    style={styles.input}
                    value={model}
                    onChangeText={setModel}
                    placeholder="e.g. VX Deluxe, Spark, Ultra 310"
                    placeholderTextColor="rgba(255, 255, 255, 0.5)"
                    textAlignVertical="center"
                  />
                </View>

                {/* Size Information */}
                <View style={styles.section}>
                  <Text style={styles.sectionLabel}>Seats</Text>
                  <TextInput
                    style={styles.input}
                    value={seats}
                    onChangeText={handleSeatsChange}
                    placeholder="e.g. 3"
                    placeholderTextColor="rgba(255, 255, 255, 0.5)"
                    keyboardType="numeric"
                    textAlignVertical="center"
                    maxLength={1}
                  />
                </View>

                <View style={styles.section}>
                  <Text style={styles.sectionLabel}>Length (ft)</Text>
                  <TextInput
                    style={styles.input}
                    value={lengthFt}
                    onChangeText={setLengthFt}
                    placeholder="e.g. 10.5"
                    placeholderTextColor="rgba(255, 255, 255, 0.5)"
                    keyboardType="decimal-pad"
                    textAlignVertical="center"
                  />
                </View>

                {/* Condition Information */}
                <View style={styles.section}>
                  <Text style={styles.sectionLabel}>Condition Rating (1-5) *</Text>
                  <View style={styles.ratingContainer}>
                    {[1, 2, 3, 4, 5].map((rating) => (
                      <TouchableOpacity
                        key={rating}
                        style={[
                          styles.ratingButton,
                          conditionRating === rating && styles.ratingButtonSelected,
                        ]}
                        onPress={() => setConditionRating(rating)}
                        activeOpacity={0.7}
                      >
                        <Text
                          style={[
                            styles.ratingButtonText,
                            conditionRating === rating && styles.ratingButtonTextSelected,
                          ]}
                        >
                          {rating}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                  <Text style={styles.ratingHint}>1 = Poor, 5 = Excellent</Text>
                </View>

                <View style={styles.section}>
                  <Text style={styles.sectionLabel}>Damage Level *</Text>
                  <View style={styles.damageLevelContainer}>
                    {(['none', 'minor', 'major'] as const).map((level) => (
                      <TouchableOpacity
                        key={level}
                        style={[
                          styles.damageLevelButton,
                          damageLevel === level && styles.damageLevelButtonSelected,
                        ]}
                        onPress={() => setDamageLevel(level)}
                        activeOpacity={0.7}
                      >
                        <Text
                          style={[
                            styles.damageLevelButtonText,
                            damageLevel === level && styles.damageLevelButtonTextSelected,
                          ]}
                        >
                          {level.charAt(0).toUpperCase() + level.slice(1)}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>

                {/* Tier Preview - Automatically show when all fields are filled */}
                {previewTierBadge ? (
                  <View style={styles.tierPreviewSection}>
                    <Text style={styles.tierPreviewLabel}>Classification Result</Text>
                    <View
                      style={[
                        styles.tierPreviewBadge,
                        previewTierBadge === 'grande' && styles.tierBadgeGrande,
                        previewTierBadge === 'lux' && styles.tierBadgeLux,
                        previewTierBadge === 'standard' && styles.tierBadgeStandard,
                      ]}
                    >
                      <Text style={styles.tierPreviewText}>
                        {previewTierBadge === 'grande'
                          ? 'Grande'
                          : previewTierBadge === 'lux'
                            ? 'Luxe'
                            : 'Standard'}
                      </Text>
                    </View>
                  </View>
                ) : null}
              </ScrollView>

              <View style={styles.modalFooter}>
                <TouchableOpacity
                  style={[
                    styles.continueButton,
                    (!isClassificationYearInputValid(year) ||
                      !make.trim() ||
                      !model.trim() ||
                      conditionRating === null ||
                      damageLevel === null) &&
                      styles.continueButtonDisabled,
                  ]}
                  onPress={handleClassificationComplete}
                  disabled={
                    !isClassificationYearInputValid(year) ||
                    !make.trim() ||
                    !model.trim() ||
                    conditionRating === null ||
                    damageLevel === null
                  }
                  activeOpacity={0.8}
                >
                  <Text style={styles.continueButtonText}>Continue</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <Modal
        visible={showCreateModal}
        animationType="slide"
        transparent={true}
        onRequestClose={handleCloseModal}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalContainer}
        >
          <View style={styles.modalOverlay}>
            <TouchableOpacity
              style={StyleSheet.absoluteFill}
              activeOpacity={1}
              onPress={handleCloseModal}
            />
            <View style={[styles.modalCard, styles.classificationModalCard]}>
              {/* Full-screen photo: tap outside image area (underlay) to dismiss */}
              {showPhotoViewer && (
                <View style={styles.photoViewerOverlay}>
                  <TouchableOpacity
                    style={StyleSheet.absoluteFill}
                    activeOpacity={1}
                    onPress={closePhotoViewer}
                  />
                  {viewingListingId && viewingListingPhotoIndex !== null ? (
                    (() => {
                      const listing = listings.find(l => l.id === viewingListingId);
                      return listing && listing.photos[viewingListingPhotoIndex] ? (
                        <Image
                          source={{ uri: listing.photos[viewingListingPhotoIndex] }}
                          style={styles.fullScreenPhoto}
                          contentFit="contain"
                        />
                      ) : null;
                    })()
                  ) : selectedPhotoIndex !== null && photos[selectedPhotoIndex] ? (
                    <Image
                      source={{ uri: photos[selectedPhotoIndex] }}
                      style={styles.fullScreenPhoto}
                      contentFit="contain"
                    />
                  ) : null}
                  <TouchableOpacity
                    style={[styles.photoViewerCloseButton, { top: insets.top + s(8) }]}
                    onPress={() => {
                      triggerLightPress();
                      closePhotoViewer();
                    }}
                    activeOpacity={0.85}
                    hitSlop={hit(10)}
                    accessibilityLabel="Close photo"
                    accessibilityRole="button"
                  >
                    <Ionicons name="close" size={s(28)} color="#FFFFFF" />
                  </TouchableOpacity>
                </View>
              )}

              <View style={styles.classificationModalHeader}>
                <View style={styles.classificationHeaderTextBlock}>
                  <Text style={styles.classificationModalTitle}>Create new listing</Text>
                  <Text style={styles.classificationModalSubtitle}>
                    Photos, details & pricing
                  </Text>
                </View>
              </View>

              <ScrollView
                style={styles.modalContent}
                showsVerticalScrollIndicator={true}
                contentContainerStyle={styles.modalScrollContent}
                scrollEnabled={selectedPackageIndex === null}
              >
                <Text style={styles.classificationHint}>
                  Add photos, a clear name and description, then set your hourly rate. You can refine everything before it goes live.
                </Text>

                <View style={styles.section}>
                  <Text style={styles.sectionLabel}>Photos (up to {MAX_PHOTOS})</Text>
                  <View style={styles.photosContainer}>
                    {photos.map((photo, index) => (
                      <View key={index} style={styles.photoWrapper}>
                        <View style={styles.photoTouchable}>
                          <Image source={{ uri: photo }} style={styles.photo} contentFit="cover" />
                        </View>
                        <TouchableOpacity
                          style={styles.removePhotoButton}
                          onPress={(e) => {
                            e.stopPropagation();
                            handleRemovePhoto(index);
                          }}
                          activeOpacity={0.8}
                        >
                          <Ionicons name="close-circle" size={s(24)} color="#FF0000" />
                        </TouchableOpacity>
                      </View>
                    ))}
                    {photos.length < MAX_PHOTOS && (
                      <TouchableOpacity
                        style={styles.addPhotoButton}
                        onPress={handleAddPhoto}
                        activeOpacity={0.8}
                        disabled={isUploadingPhotos}
                      >
                        {isUploadingPhotos ? (
                          <AnimatedLoadingSpinner size={s(32)} color="rgba(255, 255, 255, 0.7)" />
                        ) : (
                          <Ionicons name="add" size={s(32)} color="rgba(255, 255, 255, 0.7)" />
                        )}
                        <Text style={styles.addPhotoText}>
                          {isUploadingPhotos ? 'Uploading...' : 'Add Photo'}
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>

                <View style={styles.section}>
                  <Text style={styles.sectionLabel}>Listing Name *</Text>
                  <TextInput
                    style={styles.input}
                    value={listingName}
                    onChangeText={setListingName}
                    placeholder="e.g. Sea-Doo Spark"
                    placeholderTextColor="rgba(255, 255, 255, 0.5)"
                    textAlignVertical="center"
                    maxLength={23}
                  />
                </View>

                <View style={styles.section}>
                  <View style={styles.sectionHeader}>
                    <Text style={styles.sectionLabel}>Description *</Text>
                    <TouchableOpacity
                      style={styles.generateAIButton}
                      onPress={handleGenerateWithAI}
                      disabled={isGenerating || !listingName.trim()}
                      activeOpacity={0.7}
                    >
                      {isGenerating ? (
                        <Text style={styles.generateAIButtonText}>Generating...</Text>
                      ) : (
                        <>
                          <Ionicons name="sparkles" size={s(12)} color="#00B4DB" />
                          <Text style={styles.generateAIButtonText}>Generate from name</Text>
                        </>
                      )}
                    </TouchableOpacity>
                  </View>
                  <TextInput
                    style={[styles.input, styles.textArea]}
                    value={description}
                    onChangeText={setDescription}
                    placeholder="Describe your jet ski..."
                    placeholderTextColor="rgba(255, 255, 255, 0.5)"
                    multiline
                    numberOfLines={4}
                  />
                </View>

                <View style={styles.section}>
                  <Text style={styles.sectionLabel}>Price Per Hour *</Text>
                  <View style={styles.priceInputContainer}>
                    <Text style={styles.currencySymbol}>$</Text>
                    <TextInput
                      style={[styles.input, styles.priceInput]}
                      value={pricePerHour}
                      onChangeText={handlePricePerHourChange}
                      placeholder="min $80"
                      placeholderTextColor="rgba(255, 255, 255, 0.5)"
                      keyboardType="numeric"
                      textAlignVertical="center"
                    />
                    <Text style={styles.priceUnit}>/hr</Text>
                  </View>
                  {hasAttemptedSubmit && pricePerHour && parseFloat(pricePerHour) < 80 && (
                    <View style={styles.errorTextContainer}>
                      <Text style={styles.errorText}>Price must be at least $80</Text>
                    </View>
                  )}
                </View>

                {/* Special Packages Section - Hidden for later update */}
                {false && (
                <View style={styles.section}>
                  <Text style={styles.sectionLabel}>Special Packages (Optional)</Text>
                  <View style={styles.packagesHeader}>
                    <TouchableOpacity
                      onPress={handleAddPackage}
                      style={styles.addPackageButton}
                      activeOpacity={0.7}
                    >
                      <Ionicons name="add-circle-outline" size={s(20)} color="#00B4DB" />
                      <Text style={styles.addPackageText}>Add Package</Text>
                    </TouchableOpacity>
                  </View>
                  {specialPackages.map((pkg, index) => (
                    <View key={index} style={styles.packageRow}>
                      <View style={styles.packageInputs}>
                        <View style={styles.hoursWrapper}>
                          <TouchableOpacity
                            style={styles.hoursSelector}
                            onPress={() => setSelectedPackageIndex(selectedPackageIndex === index ? null : index)}
                            activeOpacity={0.8}
                          >
                            <Text 
                              style={[styles.hoursSelectorText, !pkg.hours && styles.hoursSelectorPlaceholder]}
                              numberOfLines={1}
                              adjustsFontSizeToFit={true}
                              minimumFontScale={0.8}
                            >
                              {pkg.hours ? `${pkg.hours}${pkg.hours === '1' ? 'hr' : 'hrs'}` : 'Hrs'}
                            </Text>
                            <Ionicons 
                              name={selectedPackageIndex === index ? "chevron-up" : "chevron-down"} 
                              size={18} 
                              color="rgba(255, 255, 255, 0.6)" 
                            />
                          </TouchableOpacity>
                          {selectedPackageIndex === index && (
                            <ScrollView
                              style={styles.hoursDropdown}
                              nestedScrollEnabled={true}
                              showsVerticalScrollIndicator={false}
                              contentContainerStyle={styles.hoursDropdownContent}
                            >
                              {[1, 2, 3, 4].map((hour) => (
                                <TouchableOpacity
                                  key={hour}
                                  style={[
                                    styles.hourButton,
                                    pkg.hours === hour.toString() && styles.hourButtonActive,
                                  ]}
                                  onPress={() => {
                                    handleUpdatePackage(index, 'hours', hour.toString());
                                    setSelectedPackageIndex(null);
                                  }}
                                  activeOpacity={0.7}
                                >
                                  <Text
                                    style={[
                                      styles.hourButtonText,
                                      pkg.hours === hour.toString() && styles.hourButtonTextActive,
                                    ]}
                                    numberOfLines={1}
                                    adjustsFontSizeToFit={true}
                                  >
                                    {hour}{hour === 1 ? 'hr' : 'hrs'}
                                  </Text>
                                </TouchableOpacity>
                              ))}
                            </ScrollView>
                          )}
                        </View>
                        <View style={styles.priceWrapper}>
                          <Text style={styles.currencySymbol}>$</Text>
                          <TextInput
                            style={[styles.input, styles.priceInput]}
                            value={pkg.price}
                            onChangeText={(value) => handleUpdatePackage(index, 'price', value)}
                            placeholder="200"
                            placeholderTextColor="rgba(255, 255, 255, 0.5)"
                            keyboardType="numeric"
                          />
                        </View>
                      </View>
                      <TouchableOpacity
                        onPress={() => handleRemovePackage(index)}
                        style={styles.removePackageButton}
                        activeOpacity={0.7}
                      >
                        <Ionicons name="trash-outline" size={s(20)} color="#FF6B6B" />
                      </TouchableOpacity>
                    </View>
                  ))}
                  {specialPackages.length === 0 && (
                    <Text style={styles.packagesHint}>
                      Add special deals like "2 hrs for $200"
                    </Text>
                  )}
                </View>
                )}
              </ScrollView>

              <View style={styles.modalFooter}>
                <TouchableOpacity
                  style={[
                    styles.continueButton,
                    isSavingListing && styles.continueButtonDisabled,
                  ]}
                  onPress={handleSaveListing}
                  activeOpacity={0.8}
                  disabled={isSavingListing}
                >
                  {isSavingListing ? (
                    <View style={styles.saveButtonLoading}>
                      <AnimatedLoadingSpinner size={s(20)} color="#FFFFFF" />
                      <Text style={styles.continueButtonText}>Creating...</Text>
                    </View>
                  ) : (
                    <Text style={styles.continueButtonText}>Create listing</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {selectedListing != null ? (
        <OwnerListingDetailSheet
          visible={showListingDetail}
          listing={selectedListing}
          onClose={finishListingDetailSheetClose}
          isDeletingListing={isDeletingListing}
          onPressDelete={() => {
            if (isDeletingListing || !selectedListing) return;
            triggerMediumPress();
            const listingId = selectedListing.id;
            const listingName = selectedListing.name;
            deleteListingConfirmRef.current = { id: listingId, name: listingName };
            setDeleteListingConfirm({ id: listingId, name: listingName });
          }}
          deleteConfirm={deleteListingConfirm}
          onDeleteBannerPress={handleDeleteListingBannerPress}
          onDeleteBackdropPress={() => {
            triggerLightPress();
            setDeleteListingConfirm(null);
            deleteListingConfirmRef.current = null;
          }}
          onGoogleCalendarSynced={handleListingGoogleCalendarSynced}
        />
      ) : null}

      {/* Full Screen Photo Viewer Modal */}
      <Modal
        visible={showPhotoViewer}
        transparent={true}
        animationType="fade"
        onRequestClose={closePhotoViewer}
        statusBarTranslucent={true}
        presentationStyle="overFullScreen"
      >
          <View style={styles.photoViewerOverlay}>
            <TouchableOpacity
              style={StyleSheet.absoluteFill}
              activeOpacity={1}
              onPress={closePhotoViewer}
            />
            {viewingListingId && viewingListingPhotoIndex !== null ? (
              (() => {
                const listing = listings.find(l => l.id === viewingListingId);
                return listing && listing.photos.length > 0 ? (
                  <>
                    <ScrollView
                      ref={photoScrollViewRef}
                      horizontal
                      pagingEnabled
                      showsHorizontalScrollIndicator={false}
                      onMomentumScrollEnd={(e) => {
                        const index = Math.round(e.nativeEvent.contentOffset.x / Dimensions.get('window').width);
                        setCurrentPhotoIndex(index);
                        setViewingListingPhotoIndex(index);
                      }}
                      style={styles.photoViewerScroll}
                    >
                      {listing.photos.map((photo, index) => (
                        <Image
                          key={index}
                          source={{ uri: photo }}
                          style={styles.fullScreenPhoto}
                          contentFit="contain"
                        />
                      ))}
                    </ScrollView>
                    {listing.photos.length > 1 && (
                      <View style={styles.photoViewerIndicator}>
                        {listing.photos.map((_, index) => (
                          <View
                            key={index}
                            style={[
                              styles.photoViewerDot,
                              index === currentPhotoIndex && styles.photoViewerDotActive,
                            ]}
                          />
                        ))}
                      </View>
                    )}
                  </>
                ) : null;
              })()
            ) : selectedPhotoIndex !== null && photos[selectedPhotoIndex] ? (
              <Image
                source={{ uri: photos[selectedPhotoIndex] }}
                style={styles.fullScreenPhoto}
                contentFit="contain"
              />
            ) : null}
            <TouchableOpacity
              style={[styles.photoViewerCloseButton, { top: insets.top + s(8) }]}
              onPress={() => {
                triggerLightPress();
                closePhotoViewer();
              }}
              activeOpacity={0.85}
              hitSlop={hit(10)}
              accessibilityLabel="Close photo"
              accessibilityRole="button"
            >
              <Ionicons name="close" size={s(28)} color="#FFFFFF" />
            </TouchableOpacity>
          </View>
        </Modal>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  // Main container
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
  header: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
    paddingBottom: Theme.spacing.sm,
    minHeight: s(52),
  },
  backButton: {
    zIndex: 2,
    alignSelf: 'center',
  },
  backButtonGlass: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(24),
    borderWidth: s(1.5),
    borderColor: Theme.colors.glassBorder,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: s(4) },
    shadowOpacity: 0.2,
    shadowRadius: s(12),
    elevation: 6,
    width: s(48),
    height: s(48),
  },
  backButtonInner: {
    backgroundColor: Theme.colors.glassOverlay,
    borderRadius: s(24),
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    height: '100%',
  },
  headerTitleWrap: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: s(56),
  },
  title: {
    fontSize: ms(28),
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.5,
    lineHeight: ms(28) * 1.2,
    textAlign: 'center',
  },
  headerRightSpacer: {
    zIndex: 2,
    width: s(48),
    height: s(48),
  },
  emptyContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: s(32),
  },
  listBody: {
    flex: 1,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: s(32),
    paddingTop: s(24),
    paddingBottom: s(100),
  },
  listingsColumnWrapper: {
    justifyContent: 'space-between',
    marginBottom: s(24),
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
  classificationHint: {
    fontSize: ms(14),
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    marginBottom: s(24),
    lineHeight: ms(14) * 1.5,
    opacity: 0.9,
  },
  tierPreviewSection: {
    backgroundColor: 'rgba(0, 180, 219, 0.1)',
    borderRadius: s(16),
    borderWidth: s(1.5),
    borderColor: '#00B4DB',
    padding: s(20),
    marginTop: s(16),
    alignItems: 'center',
  },
  tierPreviewLabel: {
    fontSize: ms(12),
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    marginBottom: s(8),
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  tierPreviewBadge: {
    paddingHorizontal: s(20),
    paddingVertical: s(10),
    borderRadius: s(16),
    marginBottom: s(8),
  },
  tierPreviewText: {
    fontSize: ms(20),
    fontWeight: '800',
    color: '#FFFFFF',
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  tierPreviewNote: {
    fontSize: ms(12),
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    textAlign: 'center',
    opacity: 0.8,
    lineHeight: ms(12) * 1.4,
  },
  continueButton: {
    backgroundColor: '#00B4DB',
    borderRadius: s(16),
    paddingVertical: s(16),
    paddingHorizontal: s(32),
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: hit(56),
    ...Theme.shadows.button,
  },
  continueButtonDisabled: {
    opacity: 0.4,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
  },
  continueButtonText: {
    fontSize: ms(16),
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 0.5,
  },
  modalFooter: {
    padding: s(24),
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(0, 180, 219, 0.35)',
  },
  modalCloseButton: {
    width: s(40),
    height: s(40),
    alignItems: 'center',
    justifyContent: 'center',
  },
  classificationModalCard: {
    padding: 0,
    overflow: 'hidden',
  },
  classificationModalHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'center',
    // Inset matches close chip width so title block spans X → right edge; text centered in that band.
    paddingLeft: s(52),
    paddingRight: s(22),
    paddingTop: s(18),
    paddingBottom: s(20),
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(0, 180, 219, 0.35)',
  },
  classificationHeaderTextBlock: {
    flex: 1,
    minWidth: 0,
    paddingTop: s(4),
    alignItems: 'center',
  },
  classificationModalTitle: {
    fontSize: ms(22),
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: -0.35,
    lineHeight: ms(22) * 1.2,
    textAlign: 'center',
    width: '100%',
  },
  classificationModalSubtitle: {
    marginTop: s(6),
    fontSize: ms(13),
    fontWeight: '600',
    color: 'rgba(0, 180, 219, 0.95)',
    letterSpacing: 0.2,
    lineHeight: ms(13) * 1.35,
    textAlign: 'center',
    width: '100%',
  },
  emptyText: {
    fontSize: ms(20),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    marginTop: s(24),
    textAlign: 'center',
    lineHeight: ms(20) * 1.3,
  },
  emptySubtext: {
    fontSize: ms(14),
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    marginTop: s(8),
    textAlign: 'center',
    opacity: 0.8,
    lineHeight: ms(14) * 1.4,
  },
  addButton: {
    position: 'absolute',
    left: Theme.spacing.lg,
    width: s(64),
    height: s(64),
    borderRadius: s(32),
    backgroundColor: '#00B4DB',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#00B4DB',
    shadowOffset: { width: 0, height: s(4) },
    shadowOpacity: 0.4,
    shadowRadius: s(8),
    elevation: 8,
  },
  // Modal styles
  modalContainer: {
    flex: 1,
  },
  modalOverlay: {
    ...Theme.modalOverlay,
    padding: s(32),
  },
  modalCard: {
    ...Theme.modalContent,
    width: '100%',
    height: s(600),
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: s(32),
    paddingVertical: s(24),
    borderBottomWidth: s(1),
    borderBottomColor: 'rgba(255, 255, 255, 0.1)',
  },
  modalTitle: {
    fontSize: ms(24),
    fontWeight: '800',
    color: '#FFFFFF',
    lineHeight: ms(24) * 1.2,
  },
  closeButton: {
    padding: s(8),
  },
  modalContent: {
    flex: 1,
  },
  modalScrollContent: {
    padding: s(32),
    paddingBottom: s(40),
  },
  // Form styles
  section: {
    marginBottom: s(24),
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: s(8),
  },
  sectionLabel: {
    fontSize: ms(15),
    fontWeight: '700',
    color: '#FFFFFF',
    lineHeight: ms(15) * 1.3,
  },
  generateAIButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(4),
    paddingHorizontal: s(8),
    paddingVertical: s(4),
    backgroundColor: 'rgba(0, 180, 219, 0.2)',
    borderRadius: s(12),
    borderWidth: s(1),
    borderColor: Theme.colors.neonBlue,
  },
  generateAIButtonText: {
    fontSize: ms(11),
    fontWeight: '600',
    color: '#00B4DB',
    lineHeight: ms(11) * 1.3,
  },
  // Photo styles
  photosContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: s(16),
  },
  photoWrapper: {
    position: 'relative',
    width: s(100),
    height: s(100),
    borderRadius: s(16),
    overflow: 'hidden',
  },
  photoTouchable: {
    width: '100%',
    height: '100%',
  },
  photo: {
    width: '100%',
    height: '100%',
  },
  removePhotoButton: {
    position: 'absolute',
    top: s(4),
    right: s(4),
    backgroundColor: 'rgba(255, 255, 255, 0.9)',
    borderRadius: s(12),
    zIndex: 10,
  },
  addPhotoButton: {
    width: s(100),
    height: s(100),
    borderRadius: s(16),
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: s(2),
    borderColor: 'rgba(255, 255, 255, 0.3)',
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    gap: s(8),
  },
  addPhotoText: {
    fontSize: ms(12),
    fontWeight: '500',
    color: 'rgba(255, 255, 255, 0.7)',
    lineHeight: ms(12) * 1.4,
  },
  // Input styles
  input: {
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    borderRadius: s(16),
    borderWidth: s(1),
    borderColor: 'rgba(255, 255, 255, 0.3)',
    paddingHorizontal: s(24),
    paddingVertical: s(16),
    fontSize: ms(16),
    fontWeight: '500',
    color: '#FFFFFF',
    lineHeight: ms(20),
    height: s(52),
  },
  inputClassificationYearInvalid: {
    borderColor: '#FF0040',
    borderWidth: s(2),
    backgroundColor: 'rgba(255, 0, 64, 0.08)',
  },
  classificationYearErrorText: {
    fontSize: ms(13),
    fontWeight: '600',
    color: '#FF0040',
    marginTop: s(8),
    lineHeight: ms(13) * 1.35,
  },
  textArea: {
    minHeight: s(100),
    height: undefined,
    textAlignVertical: 'top',
    paddingTop: s(16),
  },
  priceInputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(8),
    marginTop: s(8),
  },
  currencySymbol: {
    fontSize: ms(18),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    lineHeight: ms(18) * 1.2,
  },
  priceInput: {
    flex: 1,
  },
  priceUnit: {
    fontSize: ms(16),
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    opacity: 0.8,
    lineHeight: ms(16) * 1.3,
  },
  errorTextContainer: {
    alignItems: 'flex-end',
    marginTop: s(8),
    paddingRight: s(60),
  },
  errorText: {
    fontSize: ms(14),
    fontWeight: '500',
    color: '#FF0040',
    lineHeight: ms(14) * 1.4,
    textShadowColor: '#FF0040',
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: s(12),
  },
  // Tier classification field styles
  ratingContainer: {
    flexDirection: 'row',
    gap: s(12),
    marginTop: s(8),
  },
  ratingButton: {
    flex: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    borderRadius: s(12),
    borderWidth: s(1.5),
    borderColor: 'rgba(255, 255, 255, 0.3)',
    paddingVertical: s(12),
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: s(44),
  },
  ratingButtonSelected: {
    borderColor: '#00B4DB',
    backgroundColor: 'rgba(0, 180, 219, 0.2)',
    borderWidth: s(2),
  },
  ratingButtonText: {
    fontSize: ms(18),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
  },
  ratingButtonTextSelected: {
    color: '#FFFFFF',
  },
  ratingHint: {
    fontSize: ms(12),
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    marginTop: s(8),
    opacity: 0.7,
    lineHeight: ms(12) * 1.4,
  },
  damageLevelContainer: {
    flexDirection: 'row',
    gap: s(12),
    marginTop: s(8),
  },
  damageLevelButton: {
    flex: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    borderRadius: s(12),
    borderWidth: s(1.5),
    borderColor: 'rgba(255, 255, 255, 0.3)',
    paddingVertical: s(12),
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: s(44),
  },
  damageLevelButtonSelected: {
    borderColor: '#00B4DB',
    backgroundColor: 'rgba(0, 180, 219, 0.2)',
    borderWidth: s(2),
  },
  damageLevelButtonText: {
    fontSize: ms(14),
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    textTransform: 'capitalize',
  },
  damageLevelButtonTextSelected: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  fieldHint: {
    fontSize: ms(11),
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    marginTop: s(6),
    opacity: 0.7,
    lineHeight: ms(11) * 1.4,
    fontStyle: 'italic',
  },
  registrationContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(12),
    backgroundColor: 'rgba(0, 180, 219, 0.15)',
    borderRadius: s(12),
    borderWidth: s(1.5),
    borderColor: '#00B4DB',
    paddingVertical: s(12),
    paddingHorizontal: s(16),
  },
  registrationText: {
    flex: 1,
    fontSize: ms(14),
    fontWeight: '600',
    color: '#FFFFFF',
  },
  removeRegistrationButton: {
    padding: s(4),
  },
  uploadButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(12),
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    borderRadius: s(12),
    borderWidth: s(1.5),
    borderColor: 'rgba(255, 255, 255, 0.3)',
    borderStyle: 'dashed',
    paddingVertical: s(16),
    paddingHorizontal: s(16),
    justifyContent: 'center',
  },
  uploadButtonText: {
    fontSize: ms(14),
    fontWeight: '600',
    color: '#00B4DB',
  },
  // Package styles
  packagesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: s(16),
    marginTop: s(8),
  },
  addPackageButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(8),
    paddingVertical: s(8),
    paddingHorizontal: s(16),
  },
  addPackageText: {
    fontSize: ms(14),
    fontWeight: '600',
    color: '#00B4DB',
    lineHeight: ms(14) * 1.3,
  },
  packageRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: s(16),
    marginBottom: s(16),
  },
  packageInputs: {
    flex: 1,
    flexDirection: 'row',
    gap: s(16),
    alignItems: 'flex-start',
  },
  hoursWrapper: {
    flex: 1,
    position: 'relative',
    zIndex: 10,
  },
  priceWrapper: {
    flex: 1.2,
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(8),
  },
  packageLabel: {
    fontSize: 14,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    opacity: 0.8,
  },
  hoursSelector: {
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    borderRadius: s(16),
    borderWidth: s(1),
    borderColor: 'rgba(255, 255, 255, 0.3)',
    paddingHorizontal: s(24),
    paddingVertical: s(16),
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minWidth: s(80),
    height: hit(48),
  },
  hoursSelectorText: {
    fontSize: ms(15),
    fontWeight: '600',
    color: '#FFFFFF',
    lineHeight: ms(15) * 1.3,
  },
  hoursSelectorPlaceholder: {
    color: 'rgba(255, 255, 255, 0.5)',
    fontWeight: '500',
  },
  hoursDropdown: {
    position: 'absolute',
    top: '100%',
    left: 0,
    right: 0,
    marginTop: s(6),
    backgroundColor: 'transparent',
    borderRadius: s(16),
    maxHeight: s(200),
    zIndex: 1000,
    overflow: 'visible',
  },
  hoursDropdownContent: {
    padding: s(4),
    paddingBottom: s(6),
    flexDirection: 'row',
    gap: s(4),
    minWidth: '100%',
  },
  hourButton: {
    flex: 1,
    paddingVertical: s(16),
    paddingHorizontal: s(2),
    borderRadius: s(12),
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: s(1),
    borderColor: 'rgba(255, 255, 255, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: hit(40),
    minWidth: s(50),
  },
  hourButtonActive: {
    backgroundColor: '#00B4DB',
    borderColor: Theme.colors.neonBlue,
  },
  hourButtonText: {
    fontSize: ms(14),
    fontWeight: '600',
    color: 'rgba(255, 255, 255, 0.8)',
    lineHeight: ms(14) * 1.3,
  },
  hourButtonTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  removePackageButton: {
    padding: s(16),
  },
  packagesHint: {
    fontSize: ms(12),
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    opacity: 0.6,
    fontStyle: 'italic',
    marginTop: s(8),
    paddingLeft: s(8),
    lineHeight: ms(12) * 1.4,
  },
  // Button styles
  saveButton: {
    backgroundColor: '#00B4DB',
    borderRadius: s(16),
    paddingVertical: s(24),
    paddingHorizontal: s(32),
    alignItems: 'center',
    marginTop: s(24),
    marginBottom: s(16),
    minHeight: hit(44),
  },
  saveButtonDisabled: {
    opacity: 0.6,
  },
  saveButtonLoading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: s(12),
  },
  saveButtonText: {
    fontSize: ms(18),
    fontWeight: '700',
    color: '#FFFFFF',
    lineHeight: ms(18) * 1.2,
  },
  // Photo Viewer styles
  photoViewerOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: '100%',
    height: '100%',
    backgroundColor: '#000000',
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 1000,
  },
  photoViewerCloseButton: {
    position: 'absolute',
    right: s(16),
    zIndex: 1002,
    width: s(44),
    height: s(44),
    borderRadius: s(22),
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.25)',
    ...(Platform.OS === 'android' ? { elevation: 8 } : {}),
  },
  photoViewerScroll: {
    width: '100%',
    height: '100%',
  },
  fullScreenPhoto: {
    width: Dimensions.get('window').width,
    height: '100%',
    paddingHorizontal: s(24),
    paddingVertical: s(40),
  },
  photoViewerIndicator: {
    position: 'absolute',
    bottom: s(40),
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: s(8),
  },
  photoViewerDot: {
    width: s(8),
    height: s(8),
    borderRadius: s(4),
    backgroundColor: 'rgba(255, 255, 255, 0.4)',
  },
  photoViewerDotActive: {
    backgroundColor: '#FFFFFF',
    width: s(24),
  },
});

