import { router } from 'expo-router';
import { alert } from './alert';
import { getCachedBoatingLicense, getCachedIdDocument, isLicensesCacheInitialized } from './licensesCache';
import { getCachedPaymentMethodsCount, isPaymentMethodsCacheInitialized } from './paymentMethodCache';
import { getPaymentMethods } from '../services/paymentMethodService';
import { getUserStorageKey } from './auth';
import AsyncStorage from '@react-native-async-storage/async-storage';

const BOATING_LICENSE_STORAGE_KEY = 'user_boating_license';
const ID_DOCUMENTS_STORAGE_KEY = 'user_id_documents';

interface RequirementStatus {
  hasBoatingLicense: boolean;
  hasIdDocument: boolean;
  hasPaymentMethod: boolean;
}

interface MissingRequirement {
  item: string;
  action: { label: string; route: string };
}

/**
 * Check if user has required licenses from storage (fallback when cache not ready)
 */
async function checkLicensesFromStorage(): Promise<{ hasBoatingLicense: boolean; hasIdDocument: boolean }> {
  try {
    const licenseKey = await getUserStorageKey(BOATING_LICENSE_STORAGE_KEY);
    const idKey = await getUserStorageKey(ID_DOCUMENTS_STORAGE_KEY);
    
    const [licenseData, idData] = await Promise.all([
      AsyncStorage.getItem(licenseKey),
      AsyncStorage.getItem(idKey),
    ]);
    
    const hasBoatingLicense = licenseData !== null && licenseData.length > 2;
    const hasIdDocument = idData !== null && idData.length > 2;
    
    return { hasBoatingLicense, hasIdDocument };
  } catch (error) {
    console.error('Error checking licenses from storage:', error);
    return { hasBoatingLicense: false, hasIdDocument: false };
  }
}

/**
 * Check requirements from cache (synchronous, instant)
 */
export function checkRequirementsFromCache(): RequirementStatus {
  const cachedBoatingLicense = getCachedBoatingLicense();
  const cachedIdDocument = getCachedIdDocument();
  const cachedPaymentCount = getCachedPaymentMethodsCount();
  
  return {
    hasBoatingLicense: cachedBoatingLicense !== null,
    hasIdDocument: cachedIdDocument !== null,
    hasPaymentMethod: cachedPaymentCount > 0,
  };
}

/**
 * Check requirements from storage (async fallback)
 */
export async function checkRequirementsFromStorage(): Promise<RequirementStatus> {
  const [paymentMethods, storageLicenses] = await Promise.all([
    getPaymentMethods(),
    checkLicensesFromStorage(),
  ]);
  
  return {
    hasBoatingLicense: storageLicenses.hasBoatingLicense,
    hasIdDocument: storageLicenses.hasIdDocument,
    hasPaymentMethod: paymentMethods.length > 0,
  };
}

/**
 * Check if all caches are initialized
 */
export function areCachesInitialized(): boolean {
  return isLicensesCacheInitialized() && isPaymentMethodsCacheInitialized();
}

/**
 * Build list of missing requirements
 */
export function buildMissingRequirements(status: RequirementStatus): MissingRequirement[] {
  const missing: MissingRequirement[] = [];
  
  if (!status.hasPaymentMethod) {
    missing.push({
      item: 'Payment method',
      action: { label: 'Add Payment', route: '/payments' },
    });
  }
  
  if (!status.hasIdDocument) {
    missing.push({
      item: 'ID document',
      action: { label: 'Add Licenses', route: '/licenses' },
    });
  }
  
  if (!status.hasBoatingLicense) {
    missing.push({
      item: 'Boating license',
      action: { label: 'Add Licenses', route: '/licenses' },
    });
  }
  
  return missing;
}

/**
 * Build alert buttons from missing requirements
 */
export function buildAlertButtons(missingRequirements: MissingRequirement[]): any[] {
  const buttons: any[] = [];
  
  // Deduplicate actions by route
  const uniqueActions = Array.from(
    new Map(missingRequirements.map(req => [req.action.route, req.action])).values()
  );
  
  // Add specific action buttons (up to 2)
  uniqueActions.slice(0, 2).forEach((action) => {
    buttons.push({
      text: action.label,
      onPress: () => router.push(action.route),
    });
  });
  
  // Add Settings if multiple items missing or couldn't add all actions
  if (missingRequirements.length > 1 || uniqueActions.length > 2) {
    buttons.push({
      text: 'Go to Settings',
      onPress: () => router.push('/settings'),
    });
  }
  
  // Always add Cancel
  buttons.push({
    text: 'Cancel',
    style: 'cancel',
  });
  
  return buttons;
}

/**
 * Show setup required alert
 */
export function showSetupRequiredAlert(missingRequirements: MissingRequirement[]): void {
  const itemsList = missingRequirements.map((req) => `• ${req.item}`).join('\n');
  const message = `Please add the following before booking a ride:\n\n${itemsList}`;
  const buttons = buildAlertButtons(missingRequirements);
  
  alert('Setup Required', message, buttons);
}

/**
 * Show generic setup required alert (fallback)
 */
export function showGenericSetupRequiredAlert(): void {
  alert(
    'Setup Required',
    'Please add your payment method and licenses before booking. You can add them in Settings.',
    [
      {
        text: 'Go to Settings',
        onPress: () => router.push('/settings'),
      },
      {
        text: 'Cancel',
        style: 'cancel',
      },
    ]
  );
}

