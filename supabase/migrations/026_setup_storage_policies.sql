-- Setup Storage RLS Policies for images bucket
-- This allows authenticated users to upload, read, update, and delete their own images

-- Enable RLS on storage.objects (if not already enabled)
-- Note: RLS is typically enabled by default on storage.objects

-- Policy: Allow authenticated users to upload their own images
-- Path structure: {folder}/{user_id}/{filename} or {user_id}/{filename}
-- PostgreSQL arrays are 1-indexed, so:
--   - For {user_id}/{filename}: [1] = user_id
--   - For {folder}/{user_id}/{filename}: [1] = folder, [2] = user_id
DROP POLICY IF EXISTS "Users can upload own images" ON storage.objects;
CREATE POLICY "Users can upload own images"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'images' AND
  (
    -- Case 1: Path is {user_id}/{filename} - user_id is first folder (index 1)
    (storage.foldername(name))[1] = auth.uid()::text
    OR
    -- Case 2: Path is {folder}/{user_id}/{filename} - user_id is second folder (index 2)
    (storage.foldername(name))[2] = auth.uid()::text
  )
);

-- Policy: Allow authenticated users to read their own images
DROP POLICY IF EXISTS "Users can read own images" ON storage.objects;
CREATE POLICY "Users can read own images"
ON storage.objects FOR SELECT
TO authenticated
USING (
  bucket_id = 'images' AND
  (
    (storage.foldername(name))[1] = auth.uid()::text
    OR
    (storage.foldername(name))[2] = auth.uid()::text
  )
);

-- Policy: Allow authenticated users to update their own images
DROP POLICY IF EXISTS "Users can update own images" ON storage.objects;
CREATE POLICY "Users can update own images"
ON storage.objects FOR UPDATE
TO authenticated
USING (
  bucket_id = 'images' AND
  (
    (storage.foldername(name))[1] = auth.uid()::text
    OR
    (storage.foldername(name))[2] = auth.uid()::text
  )
)
WITH CHECK (
  bucket_id = 'images' AND
  (
    (storage.foldername(name))[1] = auth.uid()::text
    OR
    (storage.foldername(name))[2] = auth.uid()::text
  )
);

-- Policy: Allow authenticated users to delete their own images
DROP POLICY IF EXISTS "Users can delete own images" ON storage.objects;
CREATE POLICY "Users can delete own images"
ON storage.objects FOR DELETE
TO authenticated
USING (
  bucket_id = 'images' AND
  (
    (storage.foldername(name))[1] = auth.uid()::text
    OR
    (storage.foldername(name))[2] = auth.uid()::text
  )
);

-- Policy: Allow public read access (so images can be displayed without authentication)
-- This is useful for displaying images in the app
DROP POLICY IF EXISTS "Public read access for images" ON storage.objects;
CREATE POLICY "Public read access for images"
ON storage.objects FOR SELECT
TO public
USING (bucket_id = 'images');

