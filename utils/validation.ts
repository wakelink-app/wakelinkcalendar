/**
 * Validation utilities for form inputs
 */

/**
 * Validate email format
 */
export function isValidEmail(email: string): boolean {
  if (!email || !email.trim()) {
    return false;
  }

  // RFC 5322 compliant email regex (simplified but covers most cases)
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  
  // Additional checks
  const parts = email.trim().split('@');
  if (parts.length !== 2) {
    return false;
  }

  const [localPart, domain] = parts;
  
  // Local part validation
  if (localPart.length === 0 || localPart.length > 64) {
    return false;
  }

  // Domain validation
  if (domain.length === 0 || domain.length > 255) {
    return false;
  }

  // Check for valid domain format
  const domainParts = domain.split('.');
  if (domainParts.length < 2) {
    return false;
  }

  // Check TLD (top-level domain)
  const tld = domainParts[domainParts.length - 1];
  if (tld.length < 2 || tld.length > 63) {
    return false;
  }

  // Check for valid characters
  if (!emailRegex.test(email.trim())) {
    return false;
  }

  // Check for consecutive dots
  if (email.includes('..')) {
    return false;
  }

  return true;
}

/**
 * Validate phone number format
 * Supports various formats: +1234567890, (123) 456-7890, 123-456-7890, etc.
 */
export function isValidPhoneNumber(phone: string): boolean {
  if (!phone || !phone.trim()) {
    return false;
  }

  // Remove all non-digit characters except +
  const cleaned = phone.trim().replace(/[^\d+]/g, '');

  // Check if it starts with + (international format)
  if (cleaned.startsWith('+')) {
    // International format: + followed by 7-15 digits
    const digits = cleaned.substring(1);
    return digits.length >= 7 && digits.length <= 15 && /^\d+$/.test(digits);
  }

  // US/Canada format: 10 digits
  if (cleaned.length === 10 && /^\d+$/.test(cleaned)) {
    return true;
  }

  // US/Canada with country code: 11 digits starting with 1
  if (cleaned.length === 11 && cleaned.startsWith('1') && /^\d+$/.test(cleaned)) {
    return true;
  }

  return false;
}

/**
 * Format phone number for display
 */
export function formatPhoneNumber(phone: string): string {
  if (!phone) return '';
  
  // Remove all non-digit characters
  const cleaned = phone.replace(/\D/g, '');
  
  // Format as (XXX) XXX-XXXX
  if (cleaned.length === 10) {
    return `(${cleaned.slice(0, 3)}) ${cleaned.slice(3, 6)}-${cleaned.slice(6)}`;
  }
  
  // Format with country code
  if (cleaned.length === 11 && cleaned.startsWith('1')) {
    const withoutCountry = cleaned.slice(1);
    return `+1 (${withoutCountry.slice(0, 3)}) ${withoutCountry.slice(3, 6)}-${withoutCountry.slice(6)}`;
  }
  
  // International format
  if (cleaned.length > 10) {
    return `+${cleaned}`;
  }
  
  return phone;
}

/**
 * Format phone number as (000)-000-0000 as user types
 */
export function formatPhoneNumberAsTyping(phone: string): string {
  if (!phone) return '';
  
  // Remove all non-digit characters
  const cleaned = phone.replace(/\D/g, '');
  
  // Limit to 10 digits for US format
  const digits = cleaned.slice(0, 10);
  
  if (digits.length === 0) {
    return '';
  }
  
  if (digits.length <= 3) {
    return `(${digits}`;
  }
  
  if (digits.length <= 6) {
    return `(${digits.slice(0, 3)})-${digits.slice(3)}`;
  }
  
  // Full format: (000)-000-0000
  return `(${digits.slice(0, 3)})-${digits.slice(3, 6)}-${digits.slice(6)}`;
}

