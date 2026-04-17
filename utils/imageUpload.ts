/**
 * Image Upload Utility
 * 
 * Uploads images to Supabase Storage and returns public URLs for cross-device persistence
 */

import { supabase } from './supabase';
import * as FileSystem from 'expo-file-system/legacy';
import * as ImageManipulator from 'expo-image-manipulator';
import { Image } from 'react-native';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

/**
 * Upload an image to Supabase Storage
 * @param localUri - Local file URI from ImagePicker or camera
 * @param bucket - Storage bucket name (default: 'images')
 * @param folder - Optional folder path within bucket (e.g., 'listings', 'profiles', 'licenses')
 * @param options - Optional upload options (compression, max dimensions)
 * @returns Public URL of the uploaded image
 */
export async function uploadImageToStorage(
  localUri: string,
  bucket: string = 'images',
  folder?: string,
  options?: {
    compress?: number; // 0-1, default 0.7
    maxWidth?: number; // Max width in pixels
    maxHeight?: number; // Max height in pixels
  }
): Promise<string> {
  try {
    // Check for session first (faster and doesn't throw if no session)
    const { data: { session }, error: sessionError } = await supabase.auth.getSession();
    
    if (sessionError || !session) {
      // Try getUser as fallback (in case session check failed but user exists)
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      
      if (userError || !user) {
        const errorMessage = sessionError?.message || userError?.message || 'No active session';
        if (__DEV__) {
          console.error('Authentication error in uploadImageToStorage:', {
            sessionError: sessionError?.message,
            userError: userError?.message,
            hasSession: !!session,
            hasUser: !!user,
          });
        }
        throw new Error(`User not authenticated. Please log in and try again. (${errorMessage})`);
      }
      
      // Use user from getUser if session check failed
      const userId = user.id;
      
      // Continue with upload using userId
      return await uploadImageWithUserId(localUri, bucket, folder, options, userId);
    }
    
    // Session exists, use user from session
    const userId = session.user.id;
    return await uploadImageWithUserId(localUri, bucket, folder, options, userId);
  } catch (error: any) {
    // Re-throw if it's already our helpful error message
    if (error?.message?.includes('User not authenticated') || error?.message?.includes('Storage bucket')) {
      throw error;
    }
    
    if (__DEV__) {
      console.error('Error in uploadImageToStorage:', error);
    }
    throw error;
  }
}

/**
 * Internal helper function to upload image with a known user ID
 */
async function uploadImageWithUserId(
  localUri: string,
  bucket: string,
  folder: string | undefined,
  options: { compress?: number; maxWidth?: number; maxHeight?: number } | undefined,
  userId: string
): Promise<string> {
  // Compress and resize image if options provided
  let processedUri = localUri;
  if (options?.maxWidth || options?.maxHeight || options?.compress !== undefined) {
    const manipulateOptions: ImageManipulator.Action[] = [];
    
    // Resize if max dimensions specified (maintains aspect ratio)
    if (options.maxWidth || options.maxHeight) {
      // Get original image dimensions efficiently
      const { width: originalWidth, height: originalHeight } = await new Promise<{ width: number; height: number }>((resolve, reject) => {
        Image.getSize(
          localUri,
          (width, height) => resolve({ width, height }),
          (error) => reject(error)
        );
      });
      
      const aspectRatio = originalWidth / originalHeight;
      
      // Calculate new dimensions that fit within max bounds while maintaining aspect ratio
      let newWidth = originalWidth;
      let newHeight = originalHeight;
      
      if (options.maxWidth && options.maxHeight) {
        // Both dimensions specified - fit within bounds
        const widthScale = options.maxWidth / originalWidth;
        const heightScale = options.maxHeight / originalHeight;
        const scale = Math.min(widthScale, heightScale); // Use smaller scale to fit within both bounds
        
        newWidth = Math.round(originalWidth * scale);
        newHeight = Math.round(originalHeight * scale);
      } else if (options.maxWidth) {
        // Only max width specified
        if (originalWidth > options.maxWidth) {
          newWidth = options.maxWidth;
          newHeight = Math.round(options.maxWidth / aspectRatio);
        }
      } else if (options.maxHeight) {
        // Only max height specified
        if (originalHeight > options.maxHeight) {
          newHeight = options.maxHeight;
          newWidth = Math.round(options.maxHeight * aspectRatio);
        }
      }
      
      // Only resize if dimensions actually need to change
      if (newWidth !== originalWidth || newHeight !== originalHeight) {
        manipulateOptions.push({
          resize: {
            width: newWidth,
            height: newHeight,
          },
        });
      }
    }
    
    // Compress image (with resize if needed)
    const compressed = await ImageManipulator.manipulateAsync(
      localUri,
      manipulateOptions.length > 0 ? manipulateOptions : undefined,
      {
        compress: options.compress ?? 0.7,
        format: ImageManipulator.SaveFormat.JPEG,
      }
    );
    processedUri = compressed.uri;
  }

  // Generate unique filename
  const timestamp = Date.now();
  const randomId = Math.random().toString(36).substring(2, 15);
  const fileName = `${timestamp}_${randomId}.jpg`; // Always use jpg after compression
  
  // Construct file path
  const filePath = folder ? `${folder}/${userId}/${fileName}` : `${userId}/${fileName}`;

  // Read file as base64 (faster for smaller compressed files)
  const base64 = await FileSystem.readAsStringAsync(processedUri, {
    encoding: 'base64',
  });

  // Convert base64 to ArrayBuffer for React Native
  const byteCharacters = atob(base64);
  const byteNumbers = new Array(byteCharacters.length);
  for (let i = 0; i < byteCharacters.length; i++) {
    byteNumbers[i] = byteCharacters.charCodeAt(i);
  }
  const byteArray = new Uint8Array(byteNumbers);

  // Upload to Supabase Storage
  // Note: Supabase Storage accepts ArrayBuffer, Blob, or File
  // In React Native, we use ArrayBuffer which should work
  const { data, error } = await supabase.storage
    .from(bucket)
    .upload(filePath, byteArray.buffer, {
      contentType: 'image/jpeg',
      upsert: false,
      cacheControl: '3600',
    });

  if (error) {
    // Provide helpful error message for missing bucket
    if (error.message && error.message.includes('Bucket not found')) {
      const helpfulError = new Error(
        `Storage bucket "${bucket}" does not exist. Please create it in your Supabase Dashboard:\n\n` +
        `1. Go to Storage in the Supabase Dashboard\n` +
        `2. Click "New bucket"\n` +
        `3. Name it: "${bucket}"\n` +
        `4. Make it Public (or configure RLS policies)\n` +
        `5. Click "Create bucket"\n\n` +
        `See IMAGE_PERSISTENCE_SETUP.md for details.`
      );
      if (__DEV__) {
        console.error('Error uploading image to storage:', error);
        console.error(helpfulError.message);
      }
      throw helpfulError;
    }
    
    if (__DEV__) {
      console.error('Error uploading image to storage:', error);
    }
    throw error;
  }

  // Get public URL
  const { data: urlData } = supabase.storage
    .from(bucket)
    .getPublicUrl(filePath);

  if (!urlData?.publicUrl) {
    throw new Error('Failed to get public URL for uploaded image');
  }

  if (__DEV__) {
    console.log('Image uploaded successfully:', urlData.publicUrl);
  }

  return urlData.publicUrl;
}

/**
 * Upload multiple images to Supabase Storage
 * @param localUris - Array of local file URIs
 * @param bucket - Storage bucket name (default: 'images')
 * @param folder - Optional folder path within bucket
 * @param options - Optional upload options (compression, max dimensions)
 * @returns Array of public URLs
 */
export async function uploadMultipleImagesToStorage(
  localUris: string[],
  bucket: string = 'images',
  folder?: string,
  options?: {
    compress?: number;
    maxWidth?: number;
    maxHeight?: number;
  }
): Promise<string[]> {
  try {
    const uploadPromises = localUris.map(uri => 
      uploadImageToStorage(uri, bucket, folder, options)
    );
    return await Promise.all(uploadPromises);
  } catch (error) {
    if (__DEV__) {
      console.error('Error uploading multiple images:', error);
    }
    throw error;
  }
}

/**
 * Delete an image from Supabase Storage
 * @param imageUrl - Public URL of the image to delete
 * @param bucket - Storage bucket name (default: 'images')
 */
export async function deleteImageFromStorage(
  imageUrl: string,
  bucket: string = 'images'
): Promise<void> {
  try {
    // Extract file path from public URL
    const url = new URL(imageUrl);
    const pathParts = url.pathname.split('/');
    const bucketIndex = pathParts.findIndex(part => part === bucket);
    
    if (bucketIndex === -1) {
      throw new Error('Invalid image URL format');
    }
    
    const filePath = pathParts.slice(bucketIndex + 1).join('/');

    const { error } = await supabase.storage
      .from(bucket)
      .remove([filePath]);

    if (error) {
      if (__DEV__) {
        console.error('Error deleting image from storage:', error);
      }
      throw error;
    }
  } catch (error) {
    if (__DEV__) {
      console.error('Error in deleteImageFromStorage:', error);
    }
    throw error;
  }
}

