-- Add unique code to affiliates so they can share codes; users enter code to link referrer
ALTER TABLE public.affiliates
  ADD COLUMN IF NOT EXISTS code TEXT UNIQUE;

CREATE INDEX IF NOT EXISTS idx_affiliates_code_upper 
  ON public.affiliates(UPPER(TRIM(code))) 
  WHERE code IS NOT NULL;

-- Normalize affiliate codes to uppercase on insert/update (match redeem lookup)
CREATE OR REPLACE FUNCTION normalize_affiliate_code()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.code IS NOT NULL THEN
    NEW.code = UPPER(TRIM(NEW.code));
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS normalize_affiliate_code_trigger ON public.affiliates;
CREATE TRIGGER normalize_affiliate_code_trigger
  BEFORE INSERT OR UPDATE OF code ON public.affiliates
  FOR EACH ROW
  EXECUTE FUNCTION normalize_affiliate_code();

COMMENT ON COLUMN public.affiliates.code IS 'Unique code affiliate shares (e.g. JOHN2024). User enters in Codes screen to set referrer_id.';
