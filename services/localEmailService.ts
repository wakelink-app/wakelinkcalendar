/**
 * Local email service for development
 * Uses local SMTP server or logs emails to console
 */

interface SendEmailParams {
  to: string;
  subject: string;
  html: string;
  text: string;
}

/**
 * Send email via local SMTP server (MailHog, MailCatcher, etc.)
 * Default: localhost:1025 (MailHog default port)
 */
export async function sendViaLocalSMTP(params: SendEmailParams): Promise<boolean> {
  const SMTP_HOST = process.env.LOCAL_SMTP_HOST || 'localhost';
  const SMTP_FROM = process.env.LOCAL_SMTP_FROM || 'wakelink@localhost';

  try {
    // For local development, we'll use a simple HTTP API if MailHog is running
    // MailHog has a web UI at http://localhost:8025
    const mailhogUrl = `http://${SMTP_HOST}:8025/api/v2/messages`;
    
    const response = await fetch(mailhogUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        From: SMTP_FROM,
        To: [params.to],
        Subject: params.subject,
        HTMLBody: params.html,
        TextBody: params.text,
      }),
    });

    if (response.ok) {
      console.log(`✅ Email sent to local SMTP (${SMTP_HOST})`);
      console.log(`📧 View emails at: http://localhost:8025`);
      return true;
    }

    // If MailHog API doesn't work, try direct SMTP (requires nodemailer in Node.js)
    // For React Native, we'll just log it
    return false;
  } catch (error) {
    console.log('Local SMTP not available, logging email instead');
    return false;
  }
}

/**
 * Log email to console (for local development without SMTP)
 */
export function logEmailToConsole(params: SendEmailParams): void {
  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('📧 LOCAL EMAIL (Not actually sent)');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`To: ${params.to}`);
  console.log(`Subject: ${params.subject}`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('HTML Content:');
  console.log(params.html);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('Text Content:');
  console.log(params.text);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
}

/**
 * Send email locally (tries SMTP, falls back to console logging)
 */
export async function sendLocalEmail(params: SendEmailParams): Promise<boolean> {
  // Try local SMTP first
  const smtpSuccess = await sendViaLocalSMTP(params);
  if (smtpSuccess) {
    return true;
  }

  // Fallback: log to console
  logEmailToConsole(params);
  return true; // Return true so the app continues
}

