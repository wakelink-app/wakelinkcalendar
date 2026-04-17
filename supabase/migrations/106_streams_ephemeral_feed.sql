-- Ephemeral "streams" (Reels-style) feed: short-lived media with TTL 3/6/9/12 hours.
-- Storage bucket `streams` holds media; rows in `public.streams` reference paths.
-- Schedule Edge Function `purge-expired-streams` (service role) periodically to delete expired rows + files.

CREATE TABLE IF NOT EXISTS public.streams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE CASCADE,
  media_type TEXT NOT NULL CHECK (media_type IN ('image', 'video')),
  media_path TEXT NOT NULL,
  thumb_path TEXT,
  caption TEXT NOT NULL DEFAULT '',
  duration_hours INTEGER NOT NULL CHECK (duration_hours IN (3, 6, 9, 12)),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_streams_expires_at ON public.streams (expires_at);
CREATE INDEX IF NOT EXISTS idx_streams_owner_id ON public.streams (owner_id);

COMMENT ON TABLE public.streams IS 'Ephemeral user-uploaded reels; hidden from SELECT after expires_at; purge job deletes storage + rows.';

ALTER TABLE public.streams ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "streams_select_active_authenticated" ON public.streams;
CREATE POLICY "streams_select_active_authenticated"
  ON public.streams FOR SELECT
  TO authenticated
  USING (expires_at > NOW());

DROP POLICY IF EXISTS "streams_insert_own" ON public.streams;
CREATE POLICY "streams_insert_own"
  ON public.streams FOR INSERT
  TO authenticated
  WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS "streams_delete_own" ON public.streams;
CREATE POLICY "streams_delete_own"
  ON public.streams FOR DELETE
  TO authenticated
  USING (owner_id = auth.uid());

-- Storage bucket (public URLs; paths still unguessable). Create if missing.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'streams',
  'streams',
  true,
  52428800,
  ARRAY[
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp',
    'video/mp4',
    'video/quicktime'
  ]::text[]
)
ON CONFLICT (id) DO UPDATE SET
  public = true,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Policies: paths are {user_id}/{stream_id}/{filename}
DROP POLICY IF EXISTS "streams_upload_own_prefix" ON storage.objects;
CREATE POLICY "streams_upload_own_prefix"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'streams'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "streams_read_all" ON storage.objects;
CREATE POLICY "streams_read_all"
  ON storage.objects FOR SELECT
  TO public
  USING (bucket_id = 'streams');

DROP POLICY IF EXISTS "streams_update_own" ON storage.objects;
CREATE POLICY "streams_update_own"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'streams'
    AND (storage.foldername(name))[1] = auth.uid()::text
  )
  WITH CHECK (
    bucket_id = 'streams'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "streams_delete_own" ON storage.objects;
CREATE POLICY "streams_delete_own"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'streams'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );
