-- Create owner_pickup_locations table
-- Owners manually create pickup locations (meeting points) on a map
-- All radius filtering + notifications use these saved pickup locations instead of owner's live GPS

CREATE TABLE IF NOT EXISTS public.owner_pickup_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text,
  address text,
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  radius_m integer NOT NULL DEFAULT 1000,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_owner_pickup_locations_owner_id 
  ON public.owner_pickup_locations(owner_id);

CREATE INDEX IF NOT EXISTS idx_owner_pickup_locations_is_active 
  ON public.owner_pickup_locations(is_active) 
  WHERE is_active = true;

-- Enable RLS
ALTER TABLE public.owner_pickup_locations ENABLE ROW LEVEL SECURITY;

-- RLS Policies
-- SELECT: owner can select rows where owner_id = auth.uid()
CREATE POLICY "Owners can view their own pickup locations"
  ON public.owner_pickup_locations
  FOR SELECT
  USING (auth.uid() = owner_id);

-- INSERT: owner can insert rows where owner_id = auth.uid()
CREATE POLICY "Owners can create their own pickup locations"
  ON public.owner_pickup_locations
  FOR INSERT
  WITH CHECK (auth.uid() = owner_id);

-- UPDATE: owner can update rows where owner_id = auth.uid()
CREATE POLICY "Owners can update their own pickup locations"
  ON public.owner_pickup_locations
  FOR UPDATE
  USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id);

-- DELETE: owner can delete rows where owner_id = auth.uid()
CREATE POLICY "Owners can delete their own pickup locations"
  ON public.owner_pickup_locations
  FOR DELETE
  USING (auth.uid() = owner_id);

-- Comments
COMMENT ON TABLE public.owner_pickup_locations IS 'Owner-defined pickup locations (meeting points) for radius filtering and notifications. Replaces live GPS-based proximity checks.';
COMMENT ON COLUMN public.owner_pickup_locations.radius_m IS 'Radius in meters for this pickup location (default 1000m). Currently stored but not yet configurable in UI.';
COMMENT ON COLUMN public.owner_pickup_locations.is_active IS 'If false, this pickup location is excluded from radius filtering.';

