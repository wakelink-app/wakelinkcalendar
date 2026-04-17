-- Random bundled ambient track for **image** streams (chosen at insert). NULL for video / legacy rows.
ALTER TABLE public.streams
  ADD COLUMN IF NOT EXISTS photo_ambient_index smallint;

COMMENT ON COLUMN public.streams.photo_ambient_index IS
  '0-based index into app-bundled photo-reel ambient tracks, chosen randomly when an image stream is created; NULL for video or rows created before this column.';
