import * as FileSystem from 'expo-file-system/legacy';

const OPENAI_API_KEY = process.env.EXPO_PUBLIC_OPENAI_API_KEY || '';

export interface ValidationResult {
  isValid: boolean;
  error?: string;
  details?: {
    isGovernmentId?: boolean;
    isOver18?: boolean;
    licenseType?: string;
    expirationDate?: string;
    licenseNumber?: string;
    extractedName?: string; // Name extracted from the document
    dateOfBirth?: string; // YYYY-MM-DD
    appearsFakeOrTampered?: boolean;
  };
}

/**
 * Safely parse JSON from OpenAI response
 * Handles cases where OpenAI returns plain text instead of JSON
 */
function safeParseJSON(content: string): { success: boolean; data?: any; error?: string } {
  const trimmed = content.trim();
  
  // Check if content looks like JSON (starts with {)
  if (!trimmed.startsWith('{')) {
    // Check if it's wrapped in markdown code blocks
    if (trimmed.includes('```')) {
      const jsonMatch = trimmed.match(/```(?:json)?\s*(\{[\s\S]*\})\s*```/);
      if (jsonMatch && jsonMatch[1]) {
        const extracted = jsonMatch[1].trim();
        if (extracted.startsWith('{')) {
          try {
            return { success: true, data: JSON.parse(extracted) };
          } catch (error: any) {
            return { 
              success: false, 
              error: `Failed to parse JSON from code block: ${error.message}` 
            };
          }
        }
      }
    }
    
    // Not JSON - likely a plain text error message
    return { 
      success: false, 
      error: 'Response is not valid JSON. Model may be unable to analyze the image.' 
    };
  }
  
  // Try to parse as JSON
  try {
    return { success: true, data: JSON.parse(trimmed) };
  } catch (error: any) {
    return { 
      success: false, 
      error: `JSON parse error: ${error.message}` 
    };
  }
}

/**
 * Convert image URI to base64 string
 */
async function imageToBase64(uri: string): Promise<string> {
  try {
    const base64 = await FileSystem.readAsStringAsync(uri, {
      encoding: 'base64',
    });
    return base64;
  } catch (error: any) {
    console.error('Error converting image to base64:', error.message);
    throw new Error(`Failed to process image: ${error.message || 'Unknown error'}`);
  }
}

/**
 * Validate ID document using OpenAI Vision API
 * Checks if it's a government-issued ID and if the person is over 18
 */
export async function validateIdDocument(imageUri: string): Promise<ValidationResult> {
  if (!OPENAI_API_KEY) {
    return {
      isValid: false,
      error: 'OpenAI API key not configured. Please contact support.',
    };
  }

  try {
    // Convert image to base64
    const base64Image = await imageToBase64(imageUri);

    // Determine image format (default to jpeg if unknown)
    let imageFormat = 'jpeg';
    const uriLower = imageUri.toLowerCase();
    if (uriLower.includes('.png') || uriLower.includes('png')) {
      imageFormat = 'png';
    } else if (uriLower.includes('.jpg') || uriLower.includes('.jpeg') || uriLower.includes('jpeg')) {
      imageFormat = 'jpeg';
    }
    const imageDataUrl = `data:image/${imageFormat};base64,${base64Image}`;

    // Real-time date for age check (18+ = born on or before cutoff)
    const today = new Date();
    const todayStr = today.toISOString().split('T')[0];
    const cutoff = new Date(today);
    cutoff.setFullYear(cutoff.getFullYear() - 18);
    const cutoffStr = cutoff.toISOString().split('T')[0];

    // Call OpenAI Vision API
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o', // Using gpt-4o for vision capabilities
        messages: [
          {
            role: 'system',
            content: `You MUST respond with ONLY valid JSON. No explanations, no markdown, just JSON.

Verify government ID. Extract name, DOB, check age 18+. CRITICAL: Detect if the ID appears FAKE or TAMPERED.

AGE CHECK (use these exact dates - computed in real time):
- Today's date: ${todayStr}
- To be 18+, dateOfBirth must be on or BEFORE: ${cutoffStr}
- Example: if DOB is 2007-03-12 or earlier, isOver18=true. If DOB is 2007-03-13 or later, isOver18=false.

FAKE/TAMPERED red flags to check:
- Inconsistent fonts, spacing, or alignment (e.g. name/DOB in different font than rest)
- Signs of editing: white-out, overwriting, cut-and-paste, digital blur
- Poor quality: photocopy, screenshot, printed photo of a screen
- Wrong proportions: stretched, squashed, or distorted elements
- Missing security features: no hologram area, no microprinting texture
- Obvious fake: novelty ID, prop, or clearly altered document

Required JSON format:
{
  "isGovernmentId": true/false,
  "isOver18": true/false,
  "dateOfBirth": "YYYY-MM-DD" or null,
  "documentType": "driver's license" | "passport" | "state id" | "other" | null,
  "extractedName": "FULL NAME UPPERCASE" or null,
  "appearsFakeOrTampered": true/false,
  "isValid": true/false,
  "error": "error message" or null
}

Set appearsFakeOrTampered=true if you see ANY red flag. Set isValid=false if appearsFakeOrTampered=true.
If you cannot analyze the image, return: {"isValid": false, "error": "Unable to analyze image", "isGovernmentId": false, "isOver18": false, "appearsFakeOrTampered": false}`,
          },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: 'Analyze ID: verify government-issued, extract name/DOB, check age 18+. Check for signs of fake or tampered document (editing, wrong fonts, photocopy, etc). Respond with JSON only.',
              },
              {
                type: 'image_url',
                image_url: {
                  url: imageDataUrl,
                  detail: 'high', // High detail needed to detect tampering/fakes
                },
              },
            ],
          },
        ],
        max_tokens: 300,
        temperature: 0.1, // Low temperature for more consistent results
        response_format: { type: 'json_object' }, // Force JSON output
      }),
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      console.error('OpenAI API error:', errorData);
      return {
        isValid: false,
        error: 'Failed to validate ID. Please try again.',
      };
    }

    const data = await response.json();
    const content = data.choices[0]?.message?.content?.trim() || '';

    if (!content) {
      return {
        isValid: false,
        error: 'No validation response received.',
      };
    }

    // Safely parse JSON response
    const parseResult = safeParseJSON(content);
    if (!parseResult.success) {
      console.error('OpenAI returned non-JSON response for ID validation:', {
        contentPreview: content.substring(0, 200), // Only log preview, not full content
        error: parseResult.error,
      });
      return {
        isValid: false,
        error: 'Unable to analyze the image. Please ensure the image is clear and shows a valid ID document.',
      };
    }

    const validation = parseResult.data;

    if (!validation.isValid) {
      const errorMsg = validation.appearsFakeOrTampered
        ? 'This ID appears to be altered, tampered with, or not authentic. Please upload a clear photo of your original government-issued ID.'
        : (validation.error || 'ID validation failed. Please ensure you upload a valid government-issued ID.');
      return {
        isValid: false,
        error: errorMsg,
        details: {
          isGovernmentId: validation.isGovernmentId || false,
          isOver18: validation.isOver18 || false,
          appearsFakeOrTampered: validation.appearsFakeOrTampered || false,
        },
      };
    }

    if (!validation.isGovernmentId) {
      return {
        isValid: false,
        error: 'This does not appear to be a valid government-issued ID. Please upload a driver\'s license, passport, or state ID.',
        details: {
          isGovernmentId: false,
          isOver18: validation.isOver18 || false,
        },
      };
    }

    // Double-check age with real-time date (AI can misread)
    if (validation.dateOfBirth) {
      const dob = new Date(validation.dateOfBirth);
      if (!isNaN(dob.getTime())) {
        const now = new Date();
        const age = now.getFullYear() - dob.getFullYear() -
          (now < new Date(now.getFullYear(), dob.getMonth(), dob.getDate()) ? 1 : 0);
        if (age >= 18) {
          validation.isOver18 = true; // Override AI if our math says 18+
        }
      }
    }

    if (!validation.isOver18) {
      return {
        isValid: false,
        error: 'You must be 18 years or older to use this service. The ID shows you are under 18.',
        details: {
          isGovernmentId: true,
          isOver18: false,
        },
      };
    }

    if (validation.appearsFakeOrTampered === true) {
      return {
        isValid: false,
        error: 'This ID appears to be altered, tampered with, or not authentic. Please upload a clear photo of your original government-issued ID.',
        details: {
          isGovernmentId: validation.isGovernmentId || false,
          isOver18: validation.isOver18 || false,
          appearsFakeOrTampered: true,
        },
      };
    }

    return {
      isValid: true,
      details: {
        isGovernmentId: true,
        isOver18: true,
        extractedName: validation.extractedName || null,
        dateOfBirth: validation.dateOfBirth || undefined,
      },
    };
  } catch (error: any) {
    console.error('Error validating ID document:', error);
    
    // Handle JSON parse errors
    if (error.message?.includes('JSON')) {
      return {
        isValid: false,
        error: 'Failed to process ID validation. Please ensure the image is clear and try again.',
      };
    }

    return {
      isValid: false,
      error: error.message || 'Failed to validate ID. Please try again.',
    };
  }
}

/**
 * Normalize name for comparison (uppercase, trim, remove extra spaces)
 */
function normalizeName(name: string | null | undefined): string | null {
  if (!name) return null;
  return name
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' '); // Replace multiple spaces with single space
}

/**
 * Compare two names (case-insensitive, handles order differences)
 * IDs often use "LAST FIRST MIDDLE" while licenses use "FIRST LAST"
 * e.g. "Grossman Dov Shimon" (ID) vs "Shimon Grossman" (license) = same person
 */
function namesMatch(name1: string | null | undefined, name2: string | null | undefined): boolean {
  if (!name1 || !name2) return false;

  const normalized1 = normalizeName(name1);
  const normalized2 = normalizeName(name2);

  if (!normalized1 || !normalized2) return false;

  // Exact match
  if (normalized1 === normalized2) return true;

  // Treat as sets of name parts (ignore order - ID may be Last First Middle)
  const parts1 = normalized1.split(/\s+/).filter(p => p.length > 0);
  const parts2 = normalized2.split(/\s+/).filter(p => p.length > 0);

  const set1 = new Set(parts1);
  const set2 = new Set(parts2);

  // All parts from the shorter name must appear in the longer (same person, different format)
  const shorter = parts1.length <= parts2.length ? set1 : set2;
  const longer = parts1.length <= parts2.length ? set2 : set1;

  for (const part of shorter) {
    if (!longer.has(part)) return false;
  }

  // Require at least 2 matching parts (first + last) to avoid "JOHN" matching "JOHN DOE"
  return shorter.size >= 2;
}

/**
 * Validate boating license using OpenAI Vision API
 * Checks if it's a valid boating license (including one-day passes)
 * Optionally compares the name and DOB with ID to ensure they match
 */
export async function validateBoatingLicense(
  imageUri: string,
  idName?: string | null,
  idDob?: string | null
): Promise<ValidationResult> {
  if (!OPENAI_API_KEY) {
    console.error('OpenAI API key not configured');
    return {
      isValid: false,
      error: 'OpenAI API key not configured. Please contact support.',
    };
  }

  try {
    // Convert image to base64
    const base64Image = await imageToBase64(imageUri);

    // Determine image format (default to jpeg if unknown)
    let imageFormat = 'jpeg';
    const uriLower = imageUri.toLowerCase();
    if (uriLower.includes('.png') || uriLower.includes('png')) {
      imageFormat = 'png';
    } else if (uriLower.includes('.jpg') || uriLower.includes('.jpeg') || uriLower.includes('jpeg')) {
      imageFormat = 'jpeg';
    }
    const imageDataUrl = `data:image/${imageFormat};base64,${base64Image}`;

    // Call OpenAI Vision API
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o', // Using gpt-4o for vision capabilities
        messages: [
          {
            role: 'system',
            content: `You MUST respond with ONLY valid JSON. No explanations, no markdown, just JSON.

Verify boating license/permit. Extract name, dateOfBirth (if shown), check type (full/one-day/temporary), verify expiration. Accept all states/countries.

Required JSON format:
{
  "isValid": true/false,
  "licenseType": "full license" | "one-day pass" | "temporary permit" | "safety certificate" | "other" | null,
  "expirationDate": "YYYY-MM-DD" or null,
  "dateOfBirth": "YYYY-MM-DD" or null,
  "licenseNumber": "number" or null,
  "extractedName": "FULL NAME UPPERCASE" or null,
  "isExpired": true/false,
  "error": "error message" or null
}

If you cannot analyze the image, return: {"isValid": false, "error": "Unable to analyze image", "licenseType": null}`,
          },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: 'Analyze boating license: verify valid, extract name, dateOfBirth (if shown), check expiration. Accept one-day/temporary permits. Respond with JSON only.',
              },
              {
                type: 'image_url',
                image_url: {
                  url: imageDataUrl,
                  detail: 'low', // Use low detail for faster processing
                },
              },
            ],
          },
        ],
        max_tokens: 250, // Reduced for faster response
        temperature: 0.1, // Low temperature for more consistent results
        response_format: { type: 'json_object' }, // Force JSON output
      }),
    });

    if (!response.ok) {
      let errorMessage = 'Failed to validate boating license. Please try again.';
      try {
        const errorData = await response.json();
        console.error('OpenAI API error:', {
          status: response.status,
          statusText: response.statusText,
          error: errorData,
        });
        
        // Provide more specific error messages
        if (response.status === 401) {
          errorMessage = 'OpenAI API authentication failed. Please contact support.';
        } else if (response.status === 429) {
          errorMessage = 'Too many requests. Please wait a moment and try again.';
        } else if (response.status === 400) {
          errorMessage = errorData.error?.message || 'Invalid request. Please ensure the image is clear and try again.';
        } else if (response.status >= 500) {
          errorMessage = 'OpenAI service is temporarily unavailable. Please try again later.';
        } else if (errorData.error?.message) {
          errorMessage = errorData.error.message;
        }
      } catch (parseError) {
        const errorText = await response.text().catch(() => 'Unknown error');
        console.error('OpenAI API error (non-JSON):', {
          status: response.status,
          statusText: response.statusText,
          body: errorText,
        });
      }
      
      return {
        isValid: false,
        error: errorMessage,
      };
    }

    const data = await response.json();
    const content = data.choices[0]?.message?.content?.trim() || '';

    if (!content) {
      return {
        isValid: false,
        error: 'No validation response received.',
      };
    }

    // Safely parse JSON response
    const parseResult = safeParseJSON(content);
    if (!parseResult.success) {
      console.error('OpenAI returned non-JSON response for boating license validation:', {
        contentPreview: content.substring(0, 200), // Only log preview, not full content
        error: parseResult.error,
      });
      return {
        isValid: false,
        error: 'Unable to analyze the image. Please ensure the image is clear and shows a valid boating license or permit.',
      };
    }

    const validation = parseResult.data;

    if (!validation.isValid) {
      return {
        isValid: false,
        error: validation.error || 'Boating license validation failed. Please ensure you upload a valid boating license or permit.',
        details: {
          licenseType: validation.licenseType || null,
        },
      };
    }

    // Check if expired (only if expiration date exists)
    if (validation.isExpired === true) {
      return {
        isValid: false,
        error: `This boating license has expired (expiration date: ${validation.expirationDate || 'unknown'}). Please upload a valid, non-expired license.`,
        details: {
          licenseType: validation.licenseType || null,
          expirationDate: validation.expirationDate || null,
        },
      };
    }

    // Check if name matches ID name (if ID name is provided)
    if (idName && validation.extractedName) {
      if (!namesMatch(idName, validation.extractedName)) {
        return {
          isValid: false,
          error: `The name on the boating license ("${validation.extractedName}") does not match the name on your ID ("${idName}"). Please upload a boating license that matches your ID.`,
          details: {
            licenseType: validation.licenseType || null,
            extractedName: validation.extractedName,
          },
        };
      }
    }

    // Check if DOB matches ID DOB (when both are available)
    if (idDob && validation.dateOfBirth) {
      const idDobNorm = idDob.trim().replace(/\D/g, '').slice(0, 8); // YYYYMMDD
      const licenseDobNorm = String(validation.dateOfBirth).trim().replace(/\D/g, '').slice(0, 8);
      if (idDobNorm && licenseDobNorm && idDobNorm !== licenseDobNorm) {
        return {
          isValid: false,
          error: 'The date of birth on the boating license does not match your ID. Please upload a boating license that matches your ID.',
          details: {
            licenseType: validation.licenseType || null,
            extractedName: validation.extractedName || null,
          },
        };
      }
    }

    return {
      isValid: true,
      details: {
        licenseType: validation.licenseType || null,
        expirationDate: validation.expirationDate || null,
        licenseNumber: validation.licenseNumber || null,
        extractedName: validation.extractedName || null,
      },
    };
  } catch (error: any) {
    console.error('Error validating boating license:', {
      message: error.message,
      stack: error.stack,
      name: error.name,
    });
    
    // Handle specific error types
    if (error.message?.includes('JSON') || error.name === 'SyntaxError') {
      return {
        isValid: false,
        error: 'Failed to process boating license validation. Please ensure the image is clear and try again.',
      };
    }
    
    if (error.message?.includes('network') || error.message?.includes('fetch')) {
      return {
        isValid: false,
        error: 'Network error. Please check your internet connection and try again.',
      };
    }
    
    if (error.message?.includes('Failed to process image')) {
      return {
        isValid: false,
        error: 'Failed to process image. Please ensure the image file is valid and try again.',
      };
    }

    return {
      isValid: false,
      error: error.message || 'Failed to validate boating license. Please try again.',
    };
  }
}

