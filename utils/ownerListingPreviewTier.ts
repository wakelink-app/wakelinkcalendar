import { classifyTier, type Tier } from './tierClassification';
import { isValidMake, isValidModel } from './jetSkiValidation';
import {
  getClassificationModelYearBounds,
} from './ownerListingYearClassification';

export type PreviewTierInput = {
  year: string;
  make: string;
  model: string;
  seats: string;
  lengthFt: string;
  conditionRating: number | null;
  damageLevel: 'none' | 'minor' | 'major' | null;
};

/** Tier badge preview from classification form fields (null = incomplete / invalid). */
export function computePreviewTier(input: PreviewTierInput): Tier | null {
  const {
    year,
    make,
    model,
    seats,
    lengthFt,
    conditionRating,
    damageLevel,
  } = input;

  if (
    !year.trim() ||
    !make.trim() ||
    !model.trim() ||
    conditionRating === null ||
    damageLevel === null
  ) {
    return null;
  }

  const yearNum = parseInt(year.trim(), 10);
  const { minYear, maxYear } = getClassificationModelYearBounds();
  if (isNaN(yearNum) || year.length !== 4 || yearNum < minYear || yearNum > maxYear) {
    return null;
  }

  const makeTrimmed = make.trim();
  if (!isValidMake(makeTrimmed)) return null;

  const modelTrimmed = model.trim();
  if (modelTrimmed.length < 2 || modelTrimmed.length > 50 || !isValidModel(modelTrimmed)) {
    return null;
  }

  if (conditionRating < 1 || conditionRating > 5) return null;

  if (seats.trim()) {
    const seatsNum = parseInt(seats.trim(), 10);
    if (isNaN(seatsNum) || seatsNum < 1 || seatsNum > 10) return null;
  }

  if (lengthFt.trim()) {
    const lengthNum = parseFloat(lengthFt.trim());
    if (isNaN(lengthNum) || lengthNum < 5 || lengthNum > 20) return null;
  }

  const result = classifyTier({
    seats: seats ? parseInt(seats, 10) : null,
    lengthFt: lengthFt ? parseFloat(lengthFt) : null,
    model: modelTrimmed,
    hin: null,
    registrationUrl: null,
    photosCount: 0,
    damageLevel,
    year: yearNum,
    conditionRating,
  });

  return result.tier;
}
