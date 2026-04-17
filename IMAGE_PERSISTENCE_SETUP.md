# Image Persistence Setup

## Problem Fixed
Images were being stored as local file URIs (device-specific paths like `file://`, `ph://`, or `content://`) instead of being uploaded to Supabase Storage. This caused images to appear empty/invisible when switching devices because the local paths don't exist on other devices.

## Solution
All images are now uploaded to Supabase Storage when selected/added, and public URLs are stored instead of local URIs. This ensures images persist across all devices.

## Changes Made

### 1. Created Image Upload Utility (`utils/imageUpload.ts`)
- `uploadImageToStorage()` - Uploads a single image to Supabase Storage
- `uploadMultipleImagesToStorage()` - Uploads multiple images in parallel
- `deleteImageFromStorage()` - Deletes an image from storage

### 2. Updated Components
- **`app/owner-hub-my-listings.tsx`** - Listing photos are now uploaded when added
- **`app/(tabs)/profile.tsx`** - Profile photos are uploaded when selected
- **`app/setup-profile.tsx`** - Profile photos are uploaded during setup
- **`app/licenses.tsx`** - License and ID document images are uploaded

## Required Setup

### 1. Create Supabase Storage Bucket

1. Go to your Supabase Dashboard
2. Navigate to **Storage** in the left sidebar
3. Click **New bucket**
4. Name it: `images`
5. Make it **Public** (or configure RLS policies if you prefer)
6. Click **Create bucket**

### 2. Configure Storage Policies (if bucket is not public)

If you want to keep the bucket private, you'll need to set up RLS policies:

```sql
-- Allow authenticated users to upload their own images
CREATE POLICY "Users can upload own images"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'images' AND
  (storage.foldername(name))[1] = auth.uid()::text
);

-- Allow authenticated users to read their own images
CREATE POLICY "Users can read own images"
ON storage.objects FOR SELECT
TO authenticated
USING (
  bucket_id = 'images' AND
  (storage.foldername(name))[1] = auth.uid()::text
);

-- Allow public read access (if you want images to be publicly accessible)
CREATE POLICY "Public read access"
ON storage.objects FOR SELECT
TO public
USING (bucket_id = 'images');
```

### 3. Test Image Upload

1. Try uploading a profile photo
2. Try adding photos to a listing
3. Switch devices and verify images persist

## Image Storage Structure

Images are stored in the following structure:
```
images/
  ├── listings/
  │   └── {user_id}/
  │       └── {timestamp}_{random}.{ext}
  ├── profiles/
  │   └── {user_id}/
  │       └── {timestamp}_{random}.{ext}
  └── licenses/
      └── {user_id}/
          └── {timestamp}_{random}.{ext}
```

## Notes

- Images are uploaded immediately when selected (for listings) or when saved (for profiles/licenses)
- Old local URIs in existing data will need to be re-uploaded
- The upload utility handles errors gracefully and shows user-friendly error messages
- Loading indicators are shown during uploads

