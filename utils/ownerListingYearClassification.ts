export const CLASSIFICATION_MODEL_YEAR_LOOKBACK = 35;

export const YEAR_CLASSIFICATION_RANGE_MESSAGE =
  'Year must be within the last 35 years and must already have happened.';

export function getClassificationModelYearBounds(): { minYear: number; maxYear: number } {
  const maxYear = new Date().getFullYear();
  return { minYear: maxYear - CLASSIFICATION_MODEL_YEAR_LOOKBACK, maxYear };
}

/** When `yearDigits` has 4 characters, returns an error message or null if valid. */
export function getYearClassificationFieldError(yearDigits: string): string | null {
  if (yearDigits.length === 0) return null;
  if (yearDigits.length < 4) return null;
  const n = parseInt(yearDigits, 10);
  if (Number.isNaN(n)) return YEAR_CLASSIFICATION_RANGE_MESSAGE;
  const { minYear, maxYear } = getClassificationModelYearBounds();
  if (n < minYear || n > maxYear) return YEAR_CLASSIFICATION_RANGE_MESSAGE;
  return null;
}

export function isClassificationYearInputValid(yearDigits: string): boolean {
  return yearDigits.length === 4 && getYearClassificationFieldError(yearDigits) === null;
}
