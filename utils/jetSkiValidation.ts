/**
 * Jet Ski Validation Utility
 * 
 * Validates that make and model are real jet ski manufacturers and models
 */

// Valid jet ski manufacturers
export const VALID_MAKES = [
  'yamaha',
  'sea-doo',
  'seadoo',
  'kawasaki',
  'polaris',
  'honda',
  'suzuki',
  'krash',
  'tiger shark',
  'wetbike',
];

// Valid jet ski models (comprehensive list)
export const VALID_MODELS = [
  // Yamaha
  'gp1800r',
  'gp1800r svho',
  'gp1800r ho',
  'fx svho',
  'fx cruiser svho',
  'fx limited svho',
  'fx cruiser',
  'fx limited',
  'fx',
  'vxr',
  'vx cruiser ho',
  'vx limited',
  'vx deluxe',
  'vx',
  'superjet',
  'waveblaster',
  'wave runner',
  'ex',
  'exr',
  'ex deluxe',
  'ex sport',
  'waverunner',
  
  // Sea-Doo
  'rxp-x',
  'rxp-x 300',
  'rxt-x',
  'rxt-x 300',
  'rxt',
  'rxt 300',
  'gtx limited 300',
  'gtx 300',
  'gtx 230',
  'gtx limited',
  'gtx',
  'spark trixx',
  'spark 3up',
  'spark',
  'gtr 230',
  'gti se 170',
  'gti',
  'gti se',
  'gti se 130',
  'gti se 155',
  'gti se 170',
  'gti se 300',
  'wake pro',
  'wake 230',
  'fish pro',
  'switch',
  'switch cruise',
  'switch sport',
  'switch compact',
  
  // Kawasaki
  'ultra 310r',
  'ultra 310lx',
  'ultra 310x',
  'ultra 310',
  'ultra 250x',
  'ultra 300x',
  'ultra 250',
  'ultra 300',
  'sx-r',
  'sx-r 1500',
  'jet ski sx-r',
  'stx',
  'stx-15f',
  'stx-12f',
  'ultra lx',
  'ultra',
  
  // Polaris
  'slx',
  'slx 780',
  'slx 1050',
  'slh',
  'slh 780',
  'slh 1050',
  'msx',
  'msx 140',
  'msx 150',
  
  // Honda
  'aquatrax',
  'aquatrax f-12',
  'aquatrax f-12x',
  'aquatrax f-15x',
  'aquatrax r-12x',
  
  // Suzuki
  'gpr',
  'gpr 1500',
  'gpr 1300',
  'gpr 1200',
];

/**
 * Validate if a make is a real jet ski manufacturer
 */
export function isValidMake(make: string): boolean {
  if (!make || !make.trim()) {
    return false;
  }
  
  const makeLower = make.trim().toLowerCase();
  
  // Check exact matches
  if (VALID_MAKES.includes(makeLower)) {
    return true;
  }
  
  // Check if make contains a valid manufacturer name
  return VALID_MAKES.some(validMake => makeLower.includes(validMake));
}

/**
 * Validate if a model is a real jet ski model
 */
export function isValidModel(model: string): boolean {
  if (!model || !model.trim()) {
    return false;
  }
  
  const modelLower = model.trim().toLowerCase();
  
  // Check exact matches
  if (VALID_MODELS.includes(modelLower)) {
    return true;
  }
  
  // Check if model contains any valid model keywords
  // This handles variations like "Yamaha VX Deluxe" or "Sea-Doo GTX 300"
  const modelWords = modelLower.split(/[\s-]+/);
  
  // Check if any word matches a valid model
  for (const word of modelWords) {
    if (word.length >= 2 && VALID_MODELS.some(validModel => 
      validModel.includes(word) || word.includes(validModel.split(' ')[0])
    )) {
      return true;
    }
  }
  
  // Check if model contains a valid model name
  return VALID_MODELS.some(validModel => {
    // Check if model contains the valid model or vice versa
    return modelLower.includes(validModel) || validModel.includes(modelLower);
  });
}

/**
 * Get suggestions for a make if invalid
 */
export function getMakeSuggestions(input: string): string[] {
  if (!input || !input.trim()) {
    return VALID_MAKES.slice(0, 5);
  }
  
  const inputLower = input.trim().toLowerCase();
  const suggestions: string[] = [];
  
  // Find makes that are similar
  for (const make of VALID_MAKES) {
    if (make.includes(inputLower) || inputLower.includes(make)) {
      suggestions.push(make.charAt(0).toUpperCase() + make.slice(1));
      if (suggestions.length >= 3) break;
    }
  }
  
  // If no similar makes, return top 3
  if (suggestions.length === 0) {
    return VALID_MAKES.slice(0, 3).map(m => m.charAt(0).toUpperCase() + m.slice(1));
  }
  
  return suggestions;
}


