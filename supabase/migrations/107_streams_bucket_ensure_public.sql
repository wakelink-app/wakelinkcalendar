-- Migration 106's ON CONFLICT only updates file_size_limit + allowed_mime_types, not `public`.
-- If the `streams` bucket was created earlier as private, public playback URLs would 403.
UPDATE storage.buckets
SET public = true
WHERE id = 'streams';
