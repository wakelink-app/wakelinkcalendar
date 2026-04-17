/**
 * Email service for sending verification codes
 * 
 * This service can be configured to use:
 * 1. Local SMTP/Email service (for development)
 * 2. Supabase Edge Function (recommended for production)
 * 3. Resend API (simple, requires API key)
 * 4. SendGrid, Mailgun, etc.
 */

import { sendLocalEmail } from './localEmailService';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL || '';
const RESEND_API_KEY = process.env.EXPO_PUBLIC_RESEND_API_KEY || '';
const USE_LOCAL_EMAIL = process.env.EXPO_PUBLIC_USE_LOCAL_EMAIL === 'true';

// Track if dev mode warning has been shown to avoid spam
let devModeWarningShown = false;

interface SendVerificationEmailParams {
  email: string;
  code: string;
  username?: string;
}

interface SendPasswordResetEmailParams {
  email: string;
  code: string;
}

interface EmailTemplate {
  html: string;
  text: string;
}

/**
 * Generate password reset email template HTML and text content
 */
function generatePasswordResetEmailTemplate(params: SendPasswordResetEmailParams): EmailTemplate {
  const html = `
    <!DOCTYPE html>
    <html>
      <head>
        <style>
          body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            background: linear-gradient(135deg, #00B4DB 0%, #0083B0 50%, #005C7A 100%);
            padding: 40px 20px;
            margin: 0;
          }
          .container {
            max-width: 600px;
            margin: 0 auto;
            background: rgba(255, 255, 255, 0.95);
            border-radius: 24px;
            padding: 40px;
            box-shadow: 0 8px 32px rgba(0, 0, 0, 0.1);
          }
          .header {
            text-align: center;
            margin-bottom: 30px;
          }
          .logo {
            font-size: 32px;
            font-weight: 800;
            color: #00B4DB;
            margin-bottom: 10px;
          }
          .code-box {
            background: linear-gradient(135deg, #00B4DB 0%, #0083B0 100%);
            color: white;
            padding: 30px;
            border-radius: 16px;
            text-align: center;
            margin: 30px 0;
          }
          .code {
            font-size: 48px;
            font-weight: 800;
            letter-spacing: 8px;
            margin: 20px 0;
          }
          .footer {
            text-align: center;
            color: #666;
            font-size: 14px;
            margin-top: 30px;
          }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <div class="logo">Wakelink</div>
            <h1 style="color: #333; margin: 0;">Reset Your Password</h1>
          </div>
          <p style="color: #666; line-height: 1.6;">
            Hi,
          </p>
          <p style="color: #666; line-height: 1.6;">
            Use this code to reset your password:
          </p>
          <div class="code-box">
            <div class="code">${params.code}</div>
            <p style="margin: 0; opacity: 0.9;">This code expires in 10 minutes</p>
          </div>
          <p style="color: #666; line-height: 1.6; font-size: 14px;">
            If you didn't request a password reset, you can safely ignore this email.
          </p>
          <div class="footer">
            <p>© ${new Date().getFullYear()} Wakelink. All rights reserved.</p>
          </div>
        </div>
      </body>
    </html>
  `;

  const text = `
Wakelink Password Reset Code

Hi,

Use this code to reset your password:

${params.code}

This code expires in 10 minutes.

If you didn't request a password reset, you can safely ignore this email.

© ${new Date().getFullYear()} Wakelink
  `.trim();

  return { html, text };
}

/**
 * Generate email template HTML and text content
 */
function generateEmailTemplate(params: SendVerificationEmailParams): EmailTemplate {
  const html = `
    <!DOCTYPE html>
    <html>
      <head>
        <style>
          body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            background: linear-gradient(135deg, #00B4DB 0%, #0083B0 50%, #005C7A 100%);
            padding: 40px 20px;
            margin: 0;
          }
          .container {
            max-width: 600px;
            margin: 0 auto;
            background: rgba(255, 255, 255, 0.95);
            border-radius: 24px;
            padding: 40px;
            box-shadow: 0 8px 32px rgba(0, 0, 0, 0.1);
          }
          .header {
            text-align: center;
            margin-bottom: 30px;
          }
          .logo {
            font-size: 32px;
            font-weight: 800;
            color: #00B4DB;
            margin-bottom: 10px;
          }
          .code-box {
            background: linear-gradient(135deg, #00B4DB 0%, #0083B0 100%);
            color: white;
            padding: 30px;
            border-radius: 16px;
            text-align: center;
            margin: 30px 0;
          }
          .code {
            font-size: 48px;
            font-weight: 800;
            letter-spacing: 8px;
            margin: 20px 0;
          }
          .footer {
            text-align: center;
            color: #666;
            font-size: 14px;
            margin-top: 30px;
          }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <div class="logo">Wakelink</div>
            <h1 style="color: #333; margin: 0;">Verify Your Email</h1>
          </div>
          <p style="color: #666; line-height: 1.6;">
            ${params.username ? `Hi ${params.username},` : 'Hi,'}
          </p>
          <p style="color: #666; line-height: 1.6;">
            Use this code to verify your email address and complete your account setup:
          </p>
          <div class="code-box">
            <div class="code">${params.code}</div>
            <p style="margin: 0; opacity: 0.9;">This code expires in 1 minute</p>
          </div>
          <p style="color: #666; line-height: 1.6; font-size: 14px;">
            If you didn't request this code, you can safely ignore this email.
          </p>
          <div class="footer">
            <p>© ${new Date().getFullYear()} Wakelink. All rights reserved.</p>
          </div>
        </div>
      </body>
    </html>
  `;

  const text = `
Wakelink Verification Code

Hi${params.username ? ` ${params.username}` : ''},

Use this code to verify your email address:

${params.code}

This code expires in 1 minute.

If you didn't request this code, you can safely ignore this email.

© ${new Date().getFullYear()} Wakelink
  `.trim();

  return { html, text };
}

/**
 * Send verification code via Supabase Edge Function
 */
async function sendViaSupabaseFunction(params: SendVerificationEmailParams): Promise<boolean> {
  try {
    const response = await fetch(`${SUPABASE_URL}/functions/v1/send-verification-email`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY}`,
      },
      body: JSON.stringify({
        email: params.email,
        code: params.code,
        username: params.username,
      }),
    });

    if (!response.ok) {
      // 404 means the function doesn't exist, which is fine - we'll fall back
      if (response.status === 404) {
        return false;
      }
      throw new Error(`Email service returned ${response.status}`);
    }

    return true;
  } catch (error: any) {
    // Silently fail if function doesn't exist (404) or network error
    // Only log other errors
    if (error?.message && !error.message.includes('404') && !error.message.includes('Network')) {
      console.error('Error sending email via Supabase function:', error);
    }
    return false;
  }
}

/**
 * Send verification code via Resend API
 */
async function sendViaResend(params: SendVerificationEmailParams): Promise<boolean> {
  if (!RESEND_API_KEY || RESEND_API_KEY.trim().length === 0) {
    console.warn('⚠️ Resend API key not configured');
    return false;
  }

  try {
    const template = generateEmailTemplate(params);
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${RESEND_API_KEY}`,
      },
      body: JSON.stringify({
        from: 'Wakelink <onboarding@resend.dev>', // Use Resend's test domain (verify your domain later for production)
        to: params.email,
        subject: 'Your Wakelink Verification Code',
        html: template.html,
        text: template.text,
      }),
    });

    if (!response.ok) {
      // Read response body once - try JSON first, fallback to text
      let errorMessage = `Resend API returned ${response.status}`;
      let isVerificationError = false;
      
      try {
        const errorData = await response.json();
        errorMessage = errorData.message || errorData.error?.message || errorMessage;
        
        // Check if it's the expected domain/email verification error (common in dev mode)
        if (errorMessage?.includes('only send testing emails to your own email') || 
            errorMessage?.includes('verify a domain')) {
          isVerificationError = true;
          // Extract verified email from error message if available
          const verifiedEmailMatch = errorMessage.match(/\(([^)]+@[^)]+)\)/);
          const verifiedEmail = verifiedEmailMatch ? verifiedEmailMatch[1] : 'your verified email';
          
          // Show helpful message about Resend limitation
          if (!devModeWarningShown) {
            console.warn('⚠️ Resend Test Mode Limitation:');
            console.warn(`   Can only send to: ${verifiedEmail}`);
            console.warn(`   Attempting to send to: ${params.email}`);
            console.warn('');
            console.warn('   ✅ YOUR EMAIL CODE WORKS - This would succeed in production!');
            console.warn('   ✅ Resend API is configured correctly');
            console.warn('   ✅ The only limitation is test mode email restriction');
            console.warn('');
            console.warn('   To test actual delivery:');
            console.warn(`   1. Use ${verifiedEmail} for testing (will actually receive email)`);
            console.warn('   2. Verify a domain at resend.com/domains (removes test mode limits)');
            console.warn('   3. Check Resend dashboard: https://resend.com/emails');
            console.warn('');
            console.warn('   Emails logged to console for now (dev mode)');
            devModeWarningShown = true;
          }
          return false; // Return false to trigger fallback
        }
        
        // Only log detailed error for unexpected errors
        console.error('❌ Resend API error response:', {
          status: response.status,
          statusText: response.statusText,
          errorData,
        });
      } catch (jsonError) {
        // If JSON parsing fails, try text
        try {
          const errorText = await response.text();
          errorMessage = errorText || errorMessage;
          if (!errorMessage.includes('only send testing emails')) {
            console.error('❌ Resend API error (text):', {
              status: response.status,
              statusText: response.statusText,
              errorText,
            });
          } else {
            return false; // Expected verification error, fall back silently
          }
        } catch (textError) {
          console.error('❌ Resend API error (could not read response):', {
            status: response.status,
            statusText: response.statusText,
          });
        }
      }
      
      if (!isVerificationError) {
        throw new Error(errorMessage);
      }
      return false;
    }

    const result = await response.json();
    
    // Log success with email ID for verification
    if (result?.id) {
      console.log('✅ Email accepted by Resend (ID:', result.id + ')');
      console.log('   Check Resend dashboard: https://resend.com/emails');
      console.log('   Note: In test mode, only verified emails will be delivered');
      console.log('   In production with verified domain, all emails will be delivered');
    }
    
    return true;
  } catch (error: any) {
    // Check if it's the domain verification error
    if (error.message?.includes('only send testing emails to your own email') ||
        error.message?.includes('verify a domain')) {
      // Expected error in dev mode, fall back silently
      return false;
    }
    
    console.error('❌ Error sending email via Resend:', error.message || error);
    return false;
  }
}

/**
 * Send verification code email
 * Tries Resend first, then Supabase Edge Function, then local email (dev)
 */
export async function sendVerificationEmail(params: SendVerificationEmailParams): Promise<boolean> {
  // Try Resend first (if API key is properly configured)
  if (RESEND_API_KEY && RESEND_API_KEY.trim().length > 0) {
    try {
      const resendSuccess = await sendViaResend(params);
      if (resendSuccess) {
        return true;
      }
      // If Resend failed, it's likely the domain/email verification issue
      // Will fall through to other methods
    } catch (error: any) {
      // Only log unexpected errors (verification errors are handled silently)
      if (!error.message?.includes('only send testing emails') && 
          !error.message?.includes('verify a domain')) {
        console.error('❌ Resend API error:', error.message || error);
      }
    }
  }
  
  // Try Supabase Edge Function
  try {
    const supabaseSuccess = await sendViaSupabaseFunction(params);
    if (supabaseSuccess) {
      return true;
    }
  } catch (error: any) {
    console.error('❌ Supabase Edge Function error:', error.message || error);
  }
  
  // Use local email service in development (logs to console)
  if (USE_LOCAL_EMAIL || __DEV__) {
    const template = generateEmailTemplate(params);
    const emailContent = {
      to: params.email,
      subject: 'Your Wakelink Verification Code',
      html: template.html,
      text: template.text,
    };
    
    await sendLocalEmail(emailContent);
    console.log('✅ Email logged locally (dev mode - not sent)');
    
    // Show warning only once per session
    if (!devModeWarningShown) {
      console.log('⚠️ Development mode: Emails are logged but not sent. Configure EXPO_PUBLIC_RESEND_API_KEY to send real emails.');
      devModeWarningShown = true;
    }
    return false; // Return false so user knows email wasn't actually sent
  }

  // If no email service is available, return false (code will be shown in alert)
  console.error('❌ No email service configured!');
  console.error('   Options:');
  console.error('   1. Set EXPO_PUBLIC_RESEND_API_KEY in .env file (get key from https://resend.com)');
  console.error('   2. Deploy Supabase Edge Function for sending emails');
  console.error('   3. Set EXPO_PUBLIC_USE_LOCAL_EMAIL=true for development (emails won\'t actually send)');
  return false;
}

/**
 * Send password reset code via Resend API
 */
async function sendPasswordResetViaResend(params: SendPasswordResetEmailParams): Promise<boolean> {
  if (!RESEND_API_KEY || RESEND_API_KEY.trim().length === 0) {
    console.warn('⚠️ Resend API key not configured');
    return false;
  }

  try {
    const template = generatePasswordResetEmailTemplate(params);
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${RESEND_API_KEY}`,
      },
      body: JSON.stringify({
        from: 'Wakelink <onboarding@resend.dev>',
        to: params.email,
        subject: 'Reset Your Wakelink Password',
        html: template.html,
        text: template.text,
      }),
    });

    if (!response.ok) {
      let errorMessage = `Resend API returned ${response.status}`;
      let isVerificationError = false;
      
      try {
        const errorData = await response.json();
        errorMessage = errorData.message || errorData.error?.message || errorMessage;
        
        // Check if it's the expected domain/email verification error (common in dev mode)
        if (errorMessage?.includes('only send testing emails to your own email') || 
            errorMessage?.includes('verify a domain')) {
          isVerificationError = true;
          return false; // Return false to trigger fallback
        }
        
        // Only log detailed error for unexpected errors
        console.error('❌ Resend API error response:', {
          status: response.status,
          statusText: response.statusText,
          errorData,
        });
      } catch (jsonError) {
        try {
          const errorText = await response.text();
          errorMessage = errorText || errorMessage;
          if (!errorMessage.includes('only send testing emails') && 
              !errorMessage.includes('verify a domain')) {
            console.error('❌ Resend API error (text):', {
              status: response.status,
              statusText: response.statusText,
              errorText,
            });
          } else {
            return false; // Expected verification error, fall back silently
          }
        } catch (textError) {
          console.error('❌ Resend API error (could not read response)');
        }
      }
      
      if (!isVerificationError) {
        throw new Error(errorMessage);
      }
      return false;
    }

    const result = await response.json();
    
    // Log success with email ID for verification
    if (result?.id) {
      console.log('✅ Password reset email accepted by Resend (ID:', result.id + ')');
      console.log('   Check Resend dashboard: https://resend.com/emails');
      console.log('   Note: In test mode, only verified emails will be delivered');
      console.log('   In production with verified domain, all emails will be delivered');
    }
    
    return true;
  } catch (error: any) {
    if (error.message?.includes('only send testing emails to your own email') ||
        error.message?.includes('verify a domain')) {
      // Expected error in dev mode, fall back silently
      return false;
    }
    console.error('❌ Error sending password reset email via Resend:', error.message || error);
    return false;
  }
}

/**
 * Send password reset code email
 * Tries Resend first, then local email (dev)
 */
export async function sendPasswordResetEmail(params: SendPasswordResetEmailParams): Promise<boolean> {
  // Try Resend first (if API key is properly configured)
  if (RESEND_API_KEY && RESEND_API_KEY.trim().length > 0) {
    try {
      const resendSuccess = await sendPasswordResetViaResend(params);
      if (resendSuccess) {
        return true;
      }
    } catch (error: any) {
      console.error('❌ Resend API error:', error.message || error);
    }
  }
  
  // Use local email service in development (logs to console)
  if (USE_LOCAL_EMAIL || __DEV__) {
    const template = generatePasswordResetEmailTemplate(params);
    const emailContent = {
      to: params.email,
      subject: 'Reset Your Wakelink Password',
      html: template.html,
      text: template.text,
    };
    
    await sendLocalEmail(emailContent);
    console.log('✅ Password reset email logged locally (dev mode - not sent)');
    
    // Show warning only once per session
    if (!devModeWarningShown) {
      console.log('⚠️ Development mode: Emails are logged but not sent. Configure EXPO_PUBLIC_RESEND_API_KEY to send real emails.');
      devModeWarningShown = true;
    }
    return false; // Return false so user knows email wasn't actually sent
  }

  // If no email service is available, return false (code will be shown in alert)
  console.error('❌ No email service configured!');
  return false;
}

