import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  Modal,
  Linking,
} from 'react-native';
import Animated, { useSharedValue, useAnimatedStyle, withTiming, Easing } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter, useFocusEffect } from 'expo-router';
import { Theme } from '../constants/Theme';
import { alert } from '../utils/alert';
import { triggerSelection } from '../utils/haptics';
import { WaveAnimation } from '../components/WaveAnimation';
import { LicensesSkeleton } from '../components/SkeletonLoader';
import { getUserStorageKey } from '../utils/auth';
import { useCallback } from 'react';
import {
  preloadLicenses,
  getCachedBoatingLicense,
  getCachedIdDocument,
  setCachedBoatingLicense,
  setCachedIdDocument,
  isLicensesCacheInitialized,
} from '../utils/licensesCache';
import {
  validateIdDocument,
  validateBoatingLicense,
} from '../services/licenseValidationService';
import { AnimatedLoadingSpinner } from '../components/AnimatedLoadingSpinner';

const BOATING_LICENSE_STORAGE_KEY = 'user_boating_license';
const ID_DOCUMENTS_STORAGE_KEY = 'user_id_documents';

/** Official Florida temporary boating certificate (FWC-approved provider). */
const FLORIDA_TEMPORARY_BOATING_LICENSE_URL =
  'https://boattests101.com/united-states/florida/florida-rental?gad_source=1&gad_campaignid=15547701541&gclid=CjwKCAjwhe3OBhABEiwA6392zHv_i2BLyROCi4XHp1Q-etIPzPfQMXlY3oAgdSTiGSnsyuQAxL5aDhoCkcMQAvD_BwE';

const SUPPORT_EMAIL = 'support@wakelinkapp.com';
const ID_NAME_STORAGE_KEY = 'user_id_extracted_name';
const ID_DOB_STORAGE_KEY = 'user_id_extracted_dob';

interface BoatingLicense {
  uri: string;
  uploadedAt: string;
}

interface IDDocument {
  id: string;
  uri: string;
  uploadedAt: string;
  extractedName?: string; // Name extracted from ID during validation
  extractedDob?: string; // Date of birth from ID (YYYY-MM-DD) for license comparison
}

export default function LicensesScreen() {
  const router = useRouter();
  // Initialize state from cache immediately for instant display (empty or with data)
  const [boatingLicense, setBoatingLicense] = useState<BoatingLicense | null>(getCachedBoatingLicense());
  const [idDocument, setIdDocument] = useState<IDDocument | null>(getCachedIdDocument());
  const [viewingDocument, setViewingDocument] = useState<{ uri: string; title: string } | null>(null);
  const [isValidatingId, setIsValidatingId] = useState(false);
  const [isValidatingBoatingLicense, setIsValidatingBoatingLicense] = useState(false);
  const [imageLoadingError, setImageLoadingError] = useState<string | null>(null);
  const [isImageLoading, setIsImageLoading] = useState(true);
  const [isLoading, setIsLoading] = useState(() => !isLicensesCacheInitialized());

  // Fade-in animations for individual content boxes
  const boatingSectionOpacity = useSharedValue(0);
  const idSectionOpacity = useSharedValue(0);
  
  // Fade in content boxes when loaded
  useEffect(() => {
    if (!isLoading) {
      // Stagger the animations
      boatingSectionOpacity.value = withTiming(1, {
        duration: 400,
        easing: Easing.out(Easing.ease),
      });
      
      setTimeout(() => {
        idSectionOpacity.value = withTiming(1, {
          duration: 400,
          easing: Easing.out(Easing.ease),
        });
      }, 100);
    } else {
      boatingSectionOpacity.value = 0;
      idSectionOpacity.value = 0;
    }
  }, [isLoading]);

  const boatingSectionStyle = useAnimatedStyle(() => ({
    opacity: boatingSectionOpacity.value,
  }));

  const idSectionStyle = useAnimatedStyle(() => ({
    opacity: idSectionOpacity.value,
  }));

  // Load boating license from DB/AsyncStorage
  const loadBoatingLicense = useCallback(async () => {
    try {
      // Load from DB first (source of truth)
      const { getUserLicenses } = await import('../services/licenseService');
      const licenses = await getUserLicenses().catch(() => ({ boatingLicense: null, idDocument: null }));
      
      if (licenses.boatingLicense) {
        const license: BoatingLicense = {
          uri: licenses.boatingLicense.uri,
          uploadedAt: licenses.boatingLicense.uploadedAt,
        };
        setBoatingLicense(license);
        setCachedBoatingLicense(license);
        
        // Also sync to AsyncStorage for backward compatibility
        const storageKey = await getUserStorageKey(BOATING_LICENSE_STORAGE_KEY);
        await AsyncStorage.setItem(storageKey, JSON.stringify(license)).catch(() => {});
        return;
      }

      // Fallback to AsyncStorage if DB doesn't have it
      const storageKey = await getUserStorageKey(BOATING_LICENSE_STORAGE_KEY);
      const stored = await AsyncStorage.getItem(storageKey);
      if (stored) {
        const parsed = JSON.parse(stored);
        setBoatingLicense(parsed);
        setCachedBoatingLicense(parsed); // Update cache
      } else {
        setBoatingLicense(null);
        setCachedBoatingLicense(null); // Update cache
      }
    } catch (error) {
      console.error('Error loading boating license:', error);
    }
  }, []);

  // Load ID document from DB/AsyncStorage
  const loadIdDocument = useCallback(async () => {
    try {
      // Load from DB first (source of truth)
      const { getUserLicenses } = await import('../services/licenseService');
      const licenses = await getUserLicenses().catch(() => ({ boatingLicense: null, idDocument: null }));
      
      if (licenses.idDocument) {
        const document: IDDocument = {
          id: licenses.idDocument.id,
          uri: licenses.idDocument.uri,
          uploadedAt: licenses.idDocument.uploadedAt,
        };
        setIdDocument(document);
        setCachedIdDocument(document);
        
        // Also sync to AsyncStorage for backward compatibility (non-blocking)
        const storageKey = await getUserStorageKey(ID_DOCUMENTS_STORAGE_KEY);
        AsyncStorage.setItem(storageKey, JSON.stringify(document)).catch(() => {});
        return;
      }

      // Fallback to AsyncStorage if DB doesn't have it
      const storageKey = await getUserStorageKey(ID_DOCUMENTS_STORAGE_KEY);
      const stored = await AsyncStorage.getItem(storageKey);
      if (stored) {
        const parsed = JSON.parse(stored);
        // Handle both old array format and new single format
        if (Array.isArray(parsed) && parsed.length > 0) {
          // Migrate from array to single document
          const document = parsed[0];
          setIdDocument(document);
          setCachedIdDocument(document); // Update cache
          // Save to DB in background (migration)
          const { saveIDDocument } = await import('../services/licenseService');
          saveIDDocument(document.uri).catch(() => {}); // Non-blocking migration
        } else if (!Array.isArray(parsed)) {
          setIdDocument(parsed);
          setCachedIdDocument(parsed); // Update cache
        } else {
          setIdDocument(null);
          setCachedIdDocument(null); // Update cache
        }
      } else {
        setIdDocument(null);
        setCachedIdDocument(null); // Update cache
      }
    } catch (error) {
      console.error('Error loading ID document:', error);
    }
  }, []);

  // Load data on mount - preload from cache first for instant display, then refresh from DB
  useEffect(() => {
    const loadData = async () => {
      if (!isLicensesCacheInitialized()) {
        await preloadLicenses();
        setBoatingLicense(getCachedBoatingLicense());
        setIdDocument(getCachedIdDocument());
        setIsLoading(false);
      }
      await Promise.all([loadBoatingLicense(), loadIdDocument()]);
      setIsLoading(false);
    };
    loadData();
  }, [loadBoatingLicense, loadIdDocument]);

  // Refresh from cache when screen comes into focus (fast, instant)
  useFocusEffect(
    useCallback(() => {
      // Only refresh from cache for instant display, don't reload from DB
      // DB reload happens on mount and after saves
      const cachedLicense = getCachedBoatingLicense();
      const cachedId = getCachedIdDocument();
      if (cachedLicense !== boatingLicense) {
        setBoatingLicense(cachedLicense);
      }
      if (cachedId !== idDocument) {
        setIdDocument(cachedId);
      }
    }, [boatingLicense, idDocument])
  );

  const saveBoatingLicense = async (license: BoatingLicense | null) => {
    // Optimistic update - update UI immediately
    setBoatingLicense(license);
    setCachedBoatingLicense(license);
    
    // Save to storage in background (non-blocking)
    try {
      // Save to AsyncStorage first (fastest)
      const storageKey = await getUserStorageKey(BOATING_LICENSE_STORAGE_KEY);
      if (license) {
        await AsyncStorage.setItem(storageKey, JSON.stringify(license));
      } else {
        await AsyncStorage.removeItem(storageKey);
      }

      // Then save to DB (source of truth, but don't block UI)
      const { saveBoatingLicense: saveToDB, deleteBoatingLicense } = await import('../services/licenseService');
      if (license) {
        saveToDB(license.uri).catch((error) => {
          if (__DEV__) {
            console.error('Error saving boating license to DB:', error);
          }
        });
      } else {
        deleteBoatingLicense().catch((error) => {
          if (__DEV__) {
            console.error('Error deleting boating license from DB:', error);
          }
        });
      }
    } catch (error) {
      console.error('Error saving boating license:', error);
    }
  };

  const saveIdDocument = async (document: IDDocument | null) => {
    // Optimistic update - update UI immediately
    setIdDocument(document);
    setCachedIdDocument(document);
    
    // Save to storage in background (non-blocking)
    try {
      // Save to AsyncStorage first (fastest)
      const storageKey = await getUserStorageKey(ID_DOCUMENTS_STORAGE_KEY);
      const nameStorageKey = await getUserStorageKey(ID_NAME_STORAGE_KEY);
      const dobStorageKey = await getUserStorageKey(ID_DOB_STORAGE_KEY);

      if (document) {
        await AsyncStorage.setItem(storageKey, JSON.stringify(document));
        if (document.extractedName) {
          await AsyncStorage.setItem(nameStorageKey, document.extractedName);
        } else {
          await AsyncStorage.removeItem(nameStorageKey);
        }
        if (document.extractedDob) {
          await AsyncStorage.setItem(dobStorageKey, document.extractedDob);
        } else {
          await AsyncStorage.removeItem(dobStorageKey);
        }
      } else {
        await AsyncStorage.removeItem(storageKey);
        await AsyncStorage.removeItem(nameStorageKey);
        await AsyncStorage.removeItem(dobStorageKey);
      }

      // Then save to DB (source of truth, but don't block UI)
      const { saveIDDocument: saveToDB, deleteIDDocument } = await import('../services/licenseService');
      if (document) {
        saveToDB(document.uri).catch((error) => {
          if (__DEV__) {
            console.error('Error saving ID document to DB:', error);
          }
        });
      } else {
        deleteIDDocument().catch((error) => {
          if (__DEV__) {
            console.error('Error deleting ID document from DB:', error);
          }
        });
      }
    } catch (error) {
      console.error('Error saving ID document:', error);
    }
  };

  const getIdName = async (): Promise<string | null> => {
    try {
      const nameStorageKey = await getUserStorageKey(ID_NAME_STORAGE_KEY);
      const storedName = await AsyncStorage.getItem(nameStorageKey);
      return storedName || null;
    } catch (error) {
      console.error('Error loading ID name:', error);
      return null;
    }
  };

  const getIdDob = async (): Promise<string | null> => {
    try {
      const dobStorageKey = await getUserStorageKey(ID_DOB_STORAGE_KEY);
      const storedDob = await AsyncStorage.getItem(dobStorageKey);
      return storedDob || null;
    } catch (error) {
      console.error('Error loading ID DOB:', error);
      return null;
    }
  };

  const handleBoatingLicenseUpload = async () => {
    try {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') {
        alert('Permission needed', 'Please grant camera roll permissions to upload your boating license.');
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: false,
        quality: 0.6, // Reduced quality for faster processing
      });

      if (!result.canceled && result.assets[0]) {
        const imageUri = result.assets[0].uri;
        
        // Show loading state
        setIsValidatingBoatingLicense(true);

        // Get ID name and DOB for comparison
        const [idName, idDob] = await Promise.all([getIdName(), getIdDob()]);

        // Validate the boating license (pass ID name and DOB for comparison)
        const validation = await validateBoatingLicense(imageUri, idName, idDob);

        setIsValidatingBoatingLicense(false);

        if (!validation.isValid) {
          alert(
            'Invalid Boating License',
            validation.error || 'Please upload a valid boating license or permit.',
            [{ text: 'OK' }]
          );
          return;
        }

        // Upload to Supabase Storage first
        const { uploadImageToStorage } = await import('../utils/imageUpload');
        const uploadedUrl = await uploadImageToStorage(imageUri, 'images', 'licenses');
        
        // Save if valid (with uploaded URL)
        const newLicense: BoatingLicense = {
          uri: uploadedUrl,
          uploadedAt: new Date().toISOString(),
        };
        await saveBoatingLicense(newLicense);
        
        alert('Success', 'Boating license uploaded');
      }
    } catch (error: any) {
      setIsValidatingBoatingLicense(false);
      console.error('Error uploading boating license:', error);
      
      // Show more specific error message if available
      const errorMessage = error?.message || 'Failed to upload boating license. Please try again.';
      alert('Error', errorMessage);
    }
  };

  const handleDeleteBoatingLicense = async () => {
    alert(
      'Delete Boating License',
      'Are you sure you want to delete your boating license?',
      [
        {
          text: 'Cancel',
          style: 'cancel',
        },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            saveBoatingLicense(null); // UI clears immediately, persist in background
          },
        },
      ]
    );
  };

  const handleIdUpload = async () => {
    try {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') {
        alert('Permission needed', 'Please grant camera roll permissions to upload your ID.');
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: false,
        quality: 0.6, // Reduced quality for faster processing
      });

      if (!result.canceled && result.assets[0]) {
        const imageUri = result.assets[0].uri;
        
        // Show loading state
        setIsValidatingId(true);

        // Validate the ID document
        const validation = await validateIdDocument(imageUri);

        setIsValidatingId(false);

        if (!validation.isValid) {
          alert(
            'Invalid ID',
            validation.error || 'Please upload a valid government-issued ID.',
            [{ text: 'OK' }]
          );
          return;
        }

        // Upload to Supabase Storage first
        const { uploadImageToStorage } = await import('../utils/imageUpload');
        const uploadedUrl = await uploadImageToStorage(imageUri, 'images', 'licenses');
        
        // Save if valid (include extracted name and DOB, with uploaded URL)
        const newDocument: IDDocument = {
          id: Date.now().toString(),
          uri: uploadedUrl,
          uploadedAt: new Date().toISOString(),
          extractedName: validation.details?.extractedName || undefined,
          extractedDob: validation.details?.dateOfBirth || undefined,
        };
        await saveIdDocument(newDocument);
        
        alert('Success', 'ID uploaded');
      }
    } catch (error: any) {
      setIsValidatingId(false);
      console.error('Error uploading ID:', error);
      const errorMessage = error?.message?.includes('Storage bucket')
        ? error.message
        : 'Failed to upload ID. Please try again.';
      alert('Error', errorMessage);
    }
  };

  const handleDeleteIdDocument = async () => {
    alert(
      'Delete ID',
      'Are you sure you want to delete your ID? This will also clear the name used for boating license verification.',
      [
        {
          text: 'Cancel',
          style: 'cancel',
        },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            saveIdDocument(null); // UI clears immediately, persist in background
          },
        },
      ]
    );
  };

  const handleViewDocument = (uri: string, title: string) => {
    setImageLoadingError(null);
    setIsImageLoading(true);
    setViewingDocument({ uri, title });
  };

  const openFloridaTemporaryLicense = async () => {
    triggerSelection();
    try {
      await Linking.openURL(FLORIDA_TEMPORARY_BOATING_LICENSE_URL);
    } catch {
      alert('Error', 'Could not open the link. Please try again.');
    }
  };

  const showFloridaTempLicenseInfo = () => {
    const plainBody =
      `Get your temporary Florida licence using the button here. It opens the official test site.\n\n` +
      `Make sure the name and date of birth you enter match your uploaded ID exactly. That helps us make sure the right person is tied to the right licence.\n\n` +
      `If anything goes wrong or you are stuck, contact support: ${SUPPORT_EMAIL}`;

    alert(
      'Temporary Florida licence',
      plainBody,
      [{ text: 'OK' }],
      {
        messageNode: (
          <View>
            <Text style={styles.flInfoAlertParagraph}>
              Get your temporary Florida licence using the button here. It opens the official test site.
            </Text>
            <Text style={styles.flInfoAlertParagraph}>
              Make sure the name and date of birth you enter match your uploaded ID exactly. That helps us make sure
              the right person is tied to the right licence.
            </Text>
            <Text style={styles.flInfoAlertParagraphLast}>
              If anything goes wrong or you are stuck, contact support:{' '}
              <Text
                style={styles.flInfoAlertEmail}
                onPress={() => {
                  void Linking.openURL(`mailto:${SUPPORT_EMAIL}`).catch(() => {
                    alert('Error', `Could not open email. You can write to us at ${SUPPORT_EMAIL}.`);
                  });
                }}
              >
                {SUPPORT_EMAIL}
              </Text>
            </Text>
          </View>
        ),
      }
    );
  };

  return (
    <LinearGradient
      colors={Theme.gradients.miamiOcean as [string, string, string]}
      style={styles.container}
    >
      <SafeAreaView style={styles.safeArea}>
        <WaveAnimation />

        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
            <Ionicons name="arrow-back" size={24} color="#FFFFFF" />
          </TouchableOpacity>
          <View style={styles.titleContainer}>
            <Text style={styles.title}>Licences</Text>
          </View>
          <View style={styles.headerSpacer} />
        </View>

        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {isLoading ? (
            <LicensesSkeleton />
          ) : (
            <>
              {/* Boating Licence Subsection */}
              <Animated.View style={[styles.subsection, boatingSectionStyle]}>
            <Text style={styles.subsectionTitle}>Boating Licence</Text>
            {boatingLicense ? (
              <View style={styles.documentCard}>
                <TouchableOpacity
                  style={styles.documentContent}
                  onPress={() => handleViewDocument(boatingLicense.uri, 'Boating Licence')}
                  activeOpacity={0.7}
                >
                  <Ionicons name="boat-outline" size={24} color="#FFFFFF" />
                  <View style={styles.documentInfo}>
                    <Text style={styles.documentType}>Boating Licence</Text>
                    <Text style={styles.documentDate}>
                      Uploaded {new Date(boatingLicense.uploadedAt).toLocaleDateString()}
                    </Text>
                    <Text style={styles.documentTapToView}>Tap to view</Text>
                  </View>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.deleteDocumentButton}
                  onPress={handleDeleteBoatingLicense}
                  activeOpacity={0.7}
                >
                  <Ionicons name="trash-outline" size={20} color="rgba(255, 100, 100, 0.9)" />
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity
                style={styles.uploadButton}
                onPress={handleBoatingLicenseUpload}
                activeOpacity={0.8}
                disabled={isValidatingBoatingLicense}
              >
                {isValidatingBoatingLicense ? (
                  <>
                    <AnimatedLoadingSpinner size={24} color="#FFFFFF" />
                    <Text style={styles.uploadButtonText}>Validating...</Text>
                  </>
                ) : (
                  <>
                    <Ionicons name="add-circle-outline" size={24} color="#FFFFFF" />
                    <Text style={styles.uploadButtonText}>Upload</Text>
                  </>
                )}
              </TouchableOpacity>
            )}
            <View style={styles.floridaTempLicenseRow}>
              <TouchableOpacity
                style={styles.floridaTempLicenseButton}
                onPress={openFloridaTemporaryLicense}
                activeOpacity={0.8}
              >
                <MaterialCommunityIcons name="card-account-details-outline" size={20} color="#FFFFFF" />
                <Text style={styles.floridaTempLicenseButtonText}>Get temporary Florida licence</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.floridaTempLicenseInfoButton}
                onPress={showFloridaTempLicenseInfo}
                activeOpacity={0.75}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityLabel="About temporary Florida licence"
                accessibilityRole="button"
              >
                <Ionicons name="information-circle-outline" size={26} color="rgba(255, 255, 255, 0.95)" />
              </TouchableOpacity>
            </View>
          </Animated.View>

          {/* IDs Subsection */}
          <Animated.View style={[styles.subsection, idSectionStyle]}>
            <Text style={styles.subsectionTitle}>ID <Text style={styles.subsectionSubtitle}>(driver's licence, passport, etc)</Text></Text>
            {idDocument ? (
              <View style={styles.documentCard}>
                <TouchableOpacity
                  style={styles.documentContent}
                  onPress={() => handleViewDocument(idDocument.uri, 'ID')}
                  activeOpacity={0.7}
                >
                  <Ionicons name="id-card-outline" size={24} color="#FFFFFF" />
                  <View style={styles.documentInfo}>
                    <Text style={styles.documentType}>ID</Text>
                    <Text style={styles.documentDate}>
                      Uploaded {new Date(idDocument.uploadedAt).toLocaleDateString()}
                    </Text>
                    <Text style={styles.documentTapToView}>Tap to view</Text>
                  </View>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.deleteDocumentButton}
                  onPress={handleDeleteIdDocument}
                  activeOpacity={0.7}
                >
                  <Ionicons name="trash-outline" size={20} color="rgba(255, 100, 100, 0.9)" />
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity
                style={styles.uploadButton}
                onPress={handleIdUpload}
                activeOpacity={0.8}
                disabled={isValidatingId}
              >
                {isValidatingId ? (
                  <>
                    <AnimatedLoadingSpinner size={24} color="#FFFFFF" />
                    <Text style={styles.uploadButtonText}>Validating...</Text>
                  </>
                ) : (
                  <>
                    <Ionicons name="add-circle-outline" size={24} color="#FFFFFF" />
                    <Text style={styles.uploadButtonText}>Upload</Text>
                  </>
                )}
              </TouchableOpacity>
            )}
          </Animated.View>
            </>
          )}
        </ScrollView>

        {/* Document Viewer Modal */}
        <Modal
          visible={!!viewingDocument}
          transparent={true}
          animationType="fade"
          onRequestClose={() => {
            setViewingDocument(null);
            setImageLoadingError(null);
            setIsImageLoading(true);
          }}
        >
          <View style={styles.photoViewerOverlay}>
            <TouchableOpacity
              style={styles.photoViewerCloseButton}
              onPress={() => {
                setViewingDocument(null);
                setImageLoadingError(null);
                setIsImageLoading(true);
              }}
              activeOpacity={0.8}
            >
              <Ionicons name="close" size={32} color="#FFFFFF" />
            </TouchableOpacity>
            {viewingDocument && (
              <>
                <Text style={styles.documentViewerTitle}>
                  {viewingDocument.title}
                </Text>
                {imageLoadingError ? (
                  <View style={styles.imageErrorContainer}>
                    <Ionicons name="alert-circle-outline" size={64} color="rgba(255, 255, 255, 0.7)" />
                    <Text style={styles.imageErrorText}>Failed to load image</Text>
                    <Text style={styles.imageErrorSubtext}>{imageLoadingError}</Text>
                    <TouchableOpacity
                      style={styles.retryButton}
                      onPress={() => {
                        setImageLoadingError(null);
                        setIsImageLoading(true);
                      }}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.retryButtonText}>Retry</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <View style={styles.imageContainer}>
                    <Image
                      source={{ uri: viewingDocument.uri }}
                      style={styles.fullScreenPhoto}
                      contentFit="contain"
                      onLoadStart={() => setIsImageLoading(true)}
                      onLoadEnd={() => setIsImageLoading(false)}
                      onError={(error) => {
                        setIsImageLoading(false);
                        setImageLoadingError('Unable to load image. Please check your connection and try again.');
                        if (__DEV__) {
                          console.error('Error loading license image:', error);
                        }
                      }}
                    />
                    {isImageLoading && (
                      <View style={styles.imageLoadingOverlay}>
                        <AnimatedLoadingSpinner size={48} color="#FFFFFF" />
                        <Text style={styles.imageLoadingText}>Loading image...</Text>
                      </View>
                    )}
                  </View>
                )}
              </>
            )}
          </View>
        </Modal>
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
    paddingBottom: Theme.spacing.md,
  },
  backButton: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleContainer: {
    flex: 1,
    alignItems: 'center',
  },
  title: {
    fontSize: 36,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.5,
  },
  headerSpacer: {
    width: 40,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.sm,
    paddingBottom: 120,
    gap: Theme.spacing.lg,
  },
  subsection: {
    gap: Theme.spacing.md,
  },
  subsectionTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    marginBottom: Theme.spacing.xs,
    opacity: 0.9,
  },
  subsectionSubtitle: {
    fontSize: 16,
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    opacity: 0.8,
  },
  uploadButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    borderStyle: 'dashed',
    padding: Theme.spacing.lg,
    gap: Theme.spacing.md,
    ...Theme.shadows.glass,
  },
  uploadButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
  },
  floridaTempLicenseRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    gap: Theme.spacing.xs,
  },
  floridaTempLicenseButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    paddingVertical: Theme.spacing.sm,
    paddingHorizontal: Theme.spacing.md,
    gap: Theme.spacing.xs,
    ...Theme.shadows.glass,
  },
  floridaTempLicenseInfoButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
  },
  floridaTempLicenseButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
  },
  flInfoAlertParagraph: {
    ...Theme.bannerText,
    marginBottom: Theme.spacing.sm,
  },
  flInfoAlertParagraphLast: {
    ...Theme.bannerText,
  },
  flInfoAlertEmail: {
    color: '#00B4DB',
    fontWeight: '700',
    textDecorationLine: 'underline',
  },
  documentCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.md,
    ...Theme.shadows.glass,
  },
  documentContent: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: Theme.spacing.md,
  },
  documentInfo: {
    flex: 1,
  },
  documentType: {
    fontSize: 16,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    marginBottom: Theme.spacing.xs / 2,
  },
  documentDate: {
    fontSize: 14,
    fontWeight: '400',
    color: Theme.colors.textSecondary,
  },
  documentTapToView: {
    fontSize: 12,
    fontWeight: '400',
    color: Theme.colors.textTertiary,
    marginTop: Theme.spacing.xs / 2,
    opacity: 0.8,
  },
  deleteDocumentButton: {
    padding: Theme.spacing.xs,
    marginLeft: Theme.spacing.sm,
  },
  photoViewerOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.95)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  photoViewerCloseButton: {
    position: 'absolute',
    top: 50,
    right: Theme.spacing.lg,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
  },
  imageContainer: {
    width: '100%',
    height: '100%',
    position: 'relative',
  },
  fullScreenPhoto: {
    width: '100%',
    height: '100%',
  },
  documentViewerTitle: {
    position: 'absolute',
    top: 100,
    left: 0,
    right: 0,
    fontSize: 24,
    fontWeight: '700',
    color: '#FFFFFF',
    textAlign: 'center',
    zIndex: 10,
    paddingHorizontal: Theme.spacing.lg,
  },
  imageLoadingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    gap: Theme.spacing.md,
    zIndex: 5,
  },
  imageLoadingText: {
    fontSize: 16,
    fontWeight: '500',
    color: 'rgba(255, 255, 255, 0.9)',
  },
  imageErrorContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: Theme.spacing.xl,
    gap: Theme.spacing.md,
  },
  imageErrorText: {
    fontSize: 20,
    fontWeight: '600',
    color: '#FFFFFF',
    textAlign: 'center',
  },
  imageErrorSubtext: {
    fontSize: 14,
    fontWeight: '400',
    color: 'rgba(255, 255, 255, 0.7)',
    textAlign: 'center',
    marginTop: Theme.spacing.xs,
  },
  retryButton: {
    marginTop: Theme.spacing.md,
    backgroundColor: Theme.colors.primaryBlue,
    paddingHorizontal: Theme.spacing.lg,
    paddingVertical: Theme.spacing.md,
    borderRadius: Theme.borderRadius.md,
  },
  retryButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#FFFFFF',
  },
});

