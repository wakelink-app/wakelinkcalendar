/**
 * License Service
 * 
 * Manages user licenses (boating license and ID documents) in database for cross-device persistence
 * Server (Supabase) is source of truth - local storage is only a speed boost
 */

import { supabase } from '../utils/supabase';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

export interface BoatingLicense {
  uri: string;
  uploadedAt: string;
}

export interface IDDocument {
  id: string;
  uri: string;
  uploadedAt: string;
  extractedName?: string;
}

export interface UserLicenses {
  boatingLicense: BoatingLicense | null;
  idDocument: IDDocument | null;
}

/**
 * Get user licenses from DB (source of truth)
 */
export async function getUserLicenses(userId?: string): Promise<UserLicenses> {
  try {
    let targetUserId = userId;
    
    if (!targetUserId) {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        return { boatingLicense: null, idDocument: null };
      }
      targetUserId = user.id;
    }

    const { data, error } = await supabase
      .from('user_licenses')
      .select('*')
      .eq('user_id', targetUserId);

    if (error) {
      if (__DEV__) {
        console.error('Error fetching licenses from DB:', error);
      }
      return { boatingLicense: null, idDocument: null };
    }

    const licenses = data || [];
    
    const boatingLicenseData = licenses.find(l => l.license_type === 'boating_license');
    const idDocumentData = licenses.find(l => l.license_type === 'id_document');

    return {
      boatingLicense: boatingLicenseData ? {
        uri: boatingLicenseData.file_url,
        uploadedAt: boatingLicenseData.uploaded_at,
      } : null,
      idDocument: idDocumentData ? {
        id: idDocumentData.id,
        uri: idDocumentData.file_url,
        uploadedAt: idDocumentData.uploaded_at,
      } : null,
    };
  } catch (error) {
    if (__DEV__) {
      console.error('Error getting user licenses:', error);
    }
    return { boatingLicense: null, idDocument: null };
  }
}

/**
 * Save boating license to DB
 */
export async function saveBoatingLicense(licenseUri: string, userId?: string): Promise<void> {
  try {
    let targetUserId = userId;
    
    if (!targetUserId) {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        throw new Error('User not authenticated');
      }
      targetUserId = user.id;
    }

    // Upsert license (insert or update if exists)
    const { error } = await supabase
      .from('user_licenses')
      .upsert({
        user_id: targetUserId,
        license_type: 'boating_license',
        file_url: licenseUri,
        uploaded_at: new Date().toISOString(),
      }, {
        onConflict: 'user_id,license_type',
      });

    if (error) {
      throw error;
    }
  } catch (error) {
    if (__DEV__) {
      console.error('Error saving boating license to DB:', error);
    }
    throw error;
  }
}

/**
 * Save ID document to DB
 */
export async function saveIDDocument(documentUri: string, userId?: string): Promise<void> {
  try {
    let targetUserId = userId;
    
    if (!targetUserId) {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        throw new Error('User not authenticated');
      }
      targetUserId = user.id;
    }

    // Upsert document (insert or update if exists)
    const { error } = await supabase
      .from('user_licenses')
      .upsert({
        user_id: targetUserId,
        license_type: 'id_document',
        file_url: documentUri,
        uploaded_at: new Date().toISOString(),
      }, {
        onConflict: 'user_id,license_type',
      });

    if (error) {
      throw error;
    }
  } catch (error) {
    if (__DEV__) {
      console.error('Error saving ID document to DB:', error);
    }
    throw error;
  }
}

/**
 * Delete boating license from DB
 */
export async function deleteBoatingLicense(userId?: string): Promise<void> {
  try {
    let targetUserId = userId;
    
    if (!targetUserId) {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        throw new Error('User not authenticated');
      }
      targetUserId = user.id;
    }

    const { error } = await supabase
      .from('user_licenses')
      .delete()
      .eq('user_id', targetUserId)
      .eq('license_type', 'boating_license');

    if (error) {
      throw error;
    }
  } catch (error) {
    if (__DEV__) {
      console.error('Error deleting boating license from DB:', error);
    }
    throw error;
  }
}

/**
 * Delete ID document from DB
 */
export async function deleteIDDocument(userId?: string): Promise<void> {
  try {
    let targetUserId = userId;
    
    if (!targetUserId) {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        throw new Error('User not authenticated');
      }
      targetUserId = user.id;
    }

    const { error } = await supabase
      .from('user_licenses')
      .delete()
      .eq('user_id', targetUserId)
      .eq('license_type', 'id_document');

    if (error) {
      throw error;
    }
  } catch (error) {
    if (__DEV__) {
      console.error('Error deleting ID document from DB:', error);
    }
    throw error;
  }
}

