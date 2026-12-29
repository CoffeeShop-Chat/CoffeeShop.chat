import { lockdownTitles, spikeLimit, spikeWindowSeconds, type LockdownAlert } from "@shared/adminLockdown";
import { receiptMinutes, longReviewHours, type ReviewTrendAlert, type ShortageNotice, type EmergencyStage, type EmergencyStatus } from "@shared/incidentFollowUps";
import { z } from 'zod';
import { Resend } from 'resend';
import { adminPanelPath } from './adminPanelPath';

/**
 * Email service using Resend for sending emails
 * Free tier: 3,000 emails/month, 100 emails/day
 */

/** Mask an email for logging: keep first local char + domain, never log full PII. */
export function maskEmail(email: unknown): string {
  if (typeof email !== "string") return "***";
  const at = email.indexOf("@");
  if (at < 1) return "***";
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (!domain) return "***";
  const head = local.length > 1 ? `${local[0]}***` : "*";
  return `${head}@${domain}`;
}

// Email configuration from environment variables
const RESEND_API_KEY = process.env.RESEND_API_KEY || '';
const FROM_EMAIL = process.env.FROM_EMAIL || 'noreply@yourdomain.com';
const APP_URL = process.env.APP_URL || 'http://localhost:5000';

let resend: Resend | null = null;

/**
 * Initialize the Resend client
 * @returns Resend client instance
 */
function getResendClient(): Resend {
  if (!resend && RESEND_API_KEY) {
    resend = new Resend(RESEND_API_KEY);
  }
  if (!resend) {
    console.error('⚠️  Resend API key not configured. Email functionality will not work.');
    console.error('   Please set RESEND_API_KEY and FROM_EMAIL environment variables.');
    throw new Error('Resend not configured');
  }
  return resend;
}

/**
 * Check if email service is properly configured
 * @returns true if Resend API key is set, false otherwise
 */
export function isEmailConfigured(): boolean {
  return !!RESEND_API_KEY;
}

/**
 * Send email verification to user
 * @param to - Recipient email address
 * @param token - Verification token
 * @param username - User's username
 * @returns Promise resolving to success boolean
 */
export async function sendVerificationEmail(
  to: string,
  token: string,
  username: string
): Promise<boolean> {
  if (!isEmailConfigured()) {
    console.error('❌ Cannot send verification email: Resend not configured');
    return false;
  }

  const verifyUrl = `${APP_URL}/verify-email/${token}`;

  const htmlContent = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Verify Your Email</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px; background-color: #f5f3ef;">
  <div style="background: linear-gradient(135deg, #8B4513 0%, #6B3410 100%); border-radius: 16px; padding: 40px 30px; margin: 20px 0; box-shadow: 0 4px 6px rgba(0,0,0,0.1);">
    <h1 style="color: #fff; margin-top: 0; font-size: 28px; font-weight: 600;">Welcome to Coffee Shop! ☕</h1>

    <div style="background-color: #fff; border-radius: 12px; padding: 30px; margin: 20px 0;">
      <p style="font-size: 16px; margin: 0 0 20px 0;">Hello <strong>${username}</strong>,</p>

      <p style="font-size: 16px; margin: 0 0 20px 0;">Thank you for linking your email address to your Coffee Shop account! To complete the process and verify your email, please click the button below:</p>

      <div style="text-align: center; margin: 35px 0;">
        <a href="${verifyUrl}" style="background: linear-gradient(135deg, #8B4513 0%, #6B3410 100%); color: white; padding: 16px 40px; text-decoration: none; border-radius: 8px; display: inline-block; font-weight: 600; font-size: 16px; box-shadow: 0 2px 4px rgba(0,0,0,0.2);">Verify Email Address</a>
      </div>

      <p style="color: #666; font-size: 14px; margin: 20px 0 10px 0;">Or copy and paste this link into your browser:</p>
      <p style="background-color: #f5f3ef; padding: 12px; border-radius: 6px; word-break: break-all; font-size: 13px; color: #555; border-left: 4px solid #8B4513;">
        ${verifyUrl}
      </p>

      <div style="border-top: 2px solid #f0f0f0; margin-top: 30px; padding-top: 20px;">
        <p style="color: #e74c3c; font-weight: 600; margin: 0 0 10px 0;">⚠️ Important:</p>
        <ul style="color: #666; font-size: 14px; margin-top: 10px; padding-left: 20px;">
          <li>This link will expire in <strong>24 hours</strong></li>
          <li>If you didn't request this, you can safely ignore this email</li>
          <li>Your anonymous account will continue to work without email verification</li>
        </ul>
      </div>
    </div>

    <p style="color: rgba(255,255,255,0.8); font-size: 12px; margin: 20px 0 0 0; text-align: center;">
      This email was sent by Coffee Shop. Please do not reply to this email.
    </p>
  </div>
</body>
</html>
  `;

  const textContent = `
Welcome to Coffee Shop!

Hello ${username},

Thank you for linking your email address to your Coffee Shop account! To complete the process and verify your email, please visit this link:

${verifyUrl}

IMPORTANT:
- This link will expire in 24 hours
- If you didn't request this, you can safely ignore this email
- Your anonymous account will continue to work without email verification

This email was sent by Coffee Shop.
  `;

  try {
    const client = getResendClient();
    const { data, error } = await client.emails.send({
      from: `Coffee Shop <${FROM_EMAIL}>`,
      to,
      subject: 'Verify your Coffee Shop email',
      html: htmlContent,
      text: textContent,
    });

    if (error) {
      console.error('❌ Error sending verification email:', error);
      return false;
    }

    console.log(`✅ Verification email sent to ${maskEmail(to)}. Message ID: ${data?.id}`);
    return true;
  } catch (error) {
    console.error('❌ Error sending verification email:', error);
    return false;
  }
}

/**
 * Send magic link for passwordless login
 * @param to - Recipient email address
 * @param token - Magic link token
 * @param username - User's username
 * @returns Promise resolving to success boolean
 */
export async function sendMagicLinkEmail(
  to: string,
  token: string,
  username: string
): Promise<boolean> {
  if (!isEmailConfigured()) {
    console.error('❌ Cannot send magic link email: Resend not configured');
    return false;
  }

  const magicLinkUrl = `${APP_URL}/magic-link/${token}`;

  const htmlContent = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Your Login Link</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px; background-color: #f5f3ef;">
  <div style="background: linear-gradient(135deg, #8B4513 0%, #6B3410 100%); border-radius: 16px; padding: 40px 30px; margin: 20px 0; box-shadow: 0 4px 6px rgba(0,0,0,0.1);">
    <h1 style="color: #fff; margin-top: 0; font-size: 28px; font-weight: 600;">Your Login Link ☕</h1>

    <div style="background-color: #fff; border-radius: 12px; padding: 30px; margin: 20px 0;">
      <p style="font-size: 16px; margin: 0 0 20px 0;">Hello <strong>${username}</strong>,</p>

      <p style="font-size: 16px; margin: 0 0 20px 0;">Someone requested a login link for your Coffee Shop account. Click the button below to log in instantly:</p>

      <div style="text-align: center; margin: 35px 0;">
        <a href="${magicLinkUrl}" style="background: linear-gradient(135deg, #8B4513 0%, #6B3410 100%); color: white; padding: 16px 40px; text-decoration: none; border-radius: 8px; display: inline-block; font-weight: 600; font-size: 16px; box-shadow: 0 2px 4px rgba(0,0,0,0.2);">Log In to Coffee Shop</a>
      </div>

      <p style="color: #666; font-size: 14px; margin: 20px 0 10px 0;">Or copy and paste this link into your browser:</p>
      <p style="background-color: #f5f3ef; padding: 12px; border-radius: 6px; word-break: break-all; font-size: 13px; color: #555; border-left: 4px solid #8B4513;">
        ${magicLinkUrl}
      </p>

      <div style="border-top: 2px solid #f0f0f0; margin-top: 30px; padding-top: 20px;">
        <p style="color: #e74c3c; font-weight: 600; margin: 0 0 10px 0;">⚠️ Security Notice:</p>
        <ul style="color: #666; font-size: 14px; margin-top: 10px; padding-left: 20px;">
          <li>This link will expire in <strong>15 minutes</strong></li>
          <li>It can only be used once</li>
          <li>If you didn't request this, please ignore this email</li>
          <li>Never share this link with anyone</li>
        </ul>
      </div>
    </div>

    <p style="color: rgba(255,255,255,0.8); font-size: 12px; margin: 20px 0 0 0; text-align: center;">
      This email was sent by Coffee Shop. Please do not reply to this email.
    </p>
  </div>
</body>
</html>
  `;

  const textContent = `
Your Login Link

Hello ${username},

Someone requested a login link for your Coffee Shop account. Visit this link to log in instantly:

${magicLinkUrl}

SECURITY NOTICE:
- This link will expire in 15 minutes
- It can only be used once
- If you didn't request this, please ignore this email
- Never share this link with anyone

This email was sent by Coffee Shop.
  `;

  try {
    const client = getResendClient();
    const { data, error } = await client.emails.send({
      from: `Coffee Shop <${FROM_EMAIL}>`,
      to,
      subject: 'Your Coffee Shop login link',
      html: htmlContent,
      text: textContent,
    });

    if (error) {
      console.error('❌ Error sending magic link email:', error);
      return false;
    }

    console.log(`✅ Magic link email sent to ${maskEmail(to)}. Message ID: ${data?.id}`);
    return true;
  } catch (error) {
    console.error('❌ Error sending magic link email:', error);
    return false;
  }
}

/**
 * Send password reset email to user
 * @param to - Recipient email address
 * @param token - Password reset token
 * @param username - User's username
 * @returns Promise resolving to success boolean
 */
/**
 * Build the absolute password-reset URL for an emailed link. `resetPath` must be
 * a route the client router actually serves: `/password-reset` for users (the
 * default) or `${adminPanelPath()}/reset-password` for admins. A bare
 * `/reset-password` matches neither route and 404s.
 */
export function buildPasswordResetUrl(token: string, resetPath: string = '/password-reset'): string {
  return `${APP_URL}${resetPath}/${token}`;
}

export async function sendPasswordResetEmail(
  to: string,
  token: string,
  username: string,
  resetPath?: string
): Promise<boolean> {
  if (!isEmailConfigured()) {
    console.error('❌ Cannot send password reset email: Resend not configured');
    return false;
  }

  const resetUrl = buildPasswordResetUrl(token, resetPath);

  const htmlContent = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Reset Your Password</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px; background-color: #f5f3ef;">
  <div style="background: linear-gradient(135deg, #8B4513 0%, #6B3410 100%); border-radius: 16px; padding: 40px 30px; margin: 20px 0; box-shadow: 0 4px 6px rgba(0,0,0,0.1);">
    <h1 style="color: #fff; margin-top: 0; font-size: 28px; font-weight: 600;">Reset Your Password 🔒</h1>

    <div style="background-color: #fff; border-radius: 12px; padding: 30px; margin: 20px 0;">
      <p style="font-size: 16px; margin: 0 0 20px 0;">Hello <strong>${username}</strong>,</p>

      <p style="font-size: 16px; margin: 0 0 20px 0;">We received a request to reset the password for your Coffee Shop account. Click the button below to create a new password:</p>

      <div style="text-align: center; margin: 35px 0;">
        <a href="${resetUrl}" style="background: linear-gradient(135deg, #8B4513 0%, #6B3410 100%); color: white; padding: 16px 40px; text-decoration: none; border-radius: 8px; display: inline-block; font-weight: 600; font-size: 16px; box-shadow: 0 2px 4px rgba(0,0,0,0.2);">Reset Password</a>
      </div>

      <p style="color: #666; font-size: 14px; margin: 20px 0 10px 0;">Or copy and paste this link into your browser:</p>
      <p style="background-color: #f5f3ef; padding: 12px; border-radius: 6px; word-break: break-all; font-size: 13px; color: #555; border-left: 4px solid #8B4513;">
        ${resetUrl}
      </p>

      <div style="border-top: 2px solid #f0f0f0; margin-top: 30px; padding-top: 20px;">
        <p style="color: #e74c3c; font-weight: 600; margin: 0 0 10px 0;">⚠️ Security Notice:</p>
        <ul style="color: #666; font-size: 14px; margin-top: 10px; padding-left: 20px;">
          <li>This link will expire in <strong>1 hour</strong></li>
          <li>It can only be used once</li>
          <li>If you didn't request this, please ignore this email and contact support if concerned</li>
          <li>Your password will remain unchanged until you complete the reset process</li>
        </ul>
      </div>
    </div>

    <p style="color: rgba(255,255,255,0.8); font-size: 12px; margin: 20px 0 0 0; text-align: center;">
      This email was sent by Coffee Shop. Please do not reply to this email.
    </p>
  </div>
</body>
</html>
  `;

  const textContent = `
Reset Your Password

Hello ${username},

We received a request to reset the password for your Coffee Shop account. Visit this link to create a new password:

${resetUrl}

SECURITY NOTICE:
- This link will expire in 1 hour
- It can only be used once
- If you didn't request this, please ignore this email and contact support if concerned
- Your password will remain unchanged until you complete the reset process

This email was sent by Coffee Shop.
  `;

  try {
    const client = getResendClient();
    const { data, error } = await client.emails.send({
      from: `Coffee Shop <${FROM_EMAIL}>`,
      to,
      subject: 'Reset your Coffee Shop password',
      html: htmlContent,
      text: textContent,
    });

    if (error) {
      console.error('❌ Error sending password reset email:', error);
      return false;
    }

    console.log(`✅ Password reset email sent to ${to}. Message ID: ${data?.id}`);
    return true;
  } catch (error) {
    console.error('❌ Error sending password reset email:', error);
    return false;
  }
}

/**
 * Send welcome email after email verification
 * @param to - Recipient email address
 * @param username - User's username
 * @returns Promise resolving to success boolean
 */
export async function sendWelcomeEmail(
  to: string,
  username: string
): Promise<boolean> {
  if (!isEmailConfigured()) {
    console.error('❌ Cannot send welcome email: Resend not configured');
    return false;
  }

  const htmlContent = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Welcome to Coffee Shop!</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px; background-color: #f5f3ef;">
  <div style="background: linear-gradient(135deg, #8B4513 0%, #6B3410 100%); border-radius: 16px; padding: 40px 30px; margin: 20px 0; box-shadow: 0 4px 6px rgba(0,0,0,0.1);">
    <h1 style="color: #fff; margin-top: 0; font-size: 32px; font-weight: 600;">Welcome to Coffee Shop! ☕🎉</h1>

    <div style="background-color: #fff; border-radius: 12px; padding: 30px; margin: 20px 0;">
      <p style="font-size: 16px; margin: 0 0 20px 0;">Hello <strong>${username}</strong>,</p>

      <p style="font-size: 16px; margin: 0 0 20px 0;">Congratulations! Your email has been successfully verified. Your Coffee Shop account is now fully set up and ready to use.</p>

      <div style="background-color: #f8f5ef; border-left: 4px solid #8B4513; padding: 20px; margin: 25px 0; border-radius: 6px;">
        <h3 style="margin-top: 0; color: #8B4513; font-size: 18px;">What's unlocked:</h3>
        <ul style="margin: 10px 0; padding-left: 20px; color: #555;">
          <li style="margin: 8px 0;">✅ <strong>Cross-device login</strong> - Access your account from any device</li>
          <li style="margin: 8px 0;">✅ <strong>Account recovery</strong> - Reset your password if you forget it</li>
          <li style="margin: 8px 0;">✅ <strong>Magic link login</strong> - Passwordless sign-in via email</li>
          <li style="margin: 8px 0;">✅ <strong>Secure account</strong> - Your profile is now protected</li>
        </ul>
      </div>

      <p style="font-size: 16px; margin: 20px 0;">Start connecting with people who share your interests and discover new conversations in your area!</p>

      <div style="text-align: center; margin: 30px 0 20px 0;">
        <a href="${APP_URL}" style="background: linear-gradient(135deg, #8B4513 0%, #6B3410 100%); color: white; padding: 16px 40px; text-decoration: none; border-radius: 8px; display: inline-block; font-weight: 600; font-size: 16px; box-shadow: 0 2px 4px rgba(0,0,0,0.2);">Start Exploring</a>
      </div>

      <div style="border-top: 2px solid #f0f0f0; margin-top: 30px; padding-top: 20px;">
        <p style="color: #666; font-size: 14px; margin: 0 0 10px 0;">Need help? Check out these resources:</p>
        <ul style="color: #666; font-size: 14px; margin-top: 10px; padding-left: 20px;">
          <li>Contact support: support@coffeeshop.chat</li>
          <li>Read our Terms of Service</li>
          <li>Learn about Privacy & Safety</li>
        </ul>
      </div>
    </div>

    <p style="color: rgba(255,255,255,0.8); font-size: 12px; margin: 20px 0 0 0; text-align: center;">
      This email was sent by Coffee Shop. Please do not reply to this email.
    </p>
  </div>
</body>
</html>
  `;

  const textContent = `
Welcome to Coffee Shop!

Hello ${username},

Congratulations! Your email has been successfully verified. Your Coffee Shop account is now fully set up and ready to use.

What's unlocked:
✅ Cross-device login - Access your account from any device
✅ Account recovery - Reset your password if you forget it
✅ Magic link login - Passwordless sign-in via email
✅ Secure account - Your profile is now protected

Start connecting with people who share your interests and discover new conversations in your area!

Visit: ${APP_URL}

Need help?
- Contact support: support@coffeeshop.chat
- Read our Terms of Service
- Learn about Privacy & Safety

This email was sent by Coffee Shop.
  `;

  try {
    const client = getResendClient();
    const { data, error } = await client.emails.send({
      from: `Coffee Shop <${FROM_EMAIL}>`,
      to,
      subject: 'Welcome to Coffee Shop! 🎉',
      html: htmlContent,
      text: textContent,
    });

    if (error) {
      console.error('❌ Error sending welcome email:', error);
      return false;
    }

    console.log(`✅ Welcome email sent to ${to}. Message ID: ${data?.id}`);
    return true;
  } catch (error) {
    console.error('❌ Error sending welcome email:', error);
    return false;
  }
}

/**
 * Send invite code email
 * @param to - Recipient email address
 * @param code - Invitation code (8-char normalized form)
 * @returns Promise resolving to success boolean
 */
export async function sendInviteCodeEmail(
  to: string,
  code: string
): Promise<boolean> {
  if (!isEmailConfigured()) {
    console.error('❌ Cannot send invite code email: Resend not configured');
    return false;
  }

  const displayCode = `${code.slice(0, 4)}-${code.slice(4)}`;

  const htmlContent = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Your Coffee Shop invitation</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px; background-color: #f5f3ef;">
  <div style="background: linear-gradient(135deg, #8B4513 0%, #6B3410 100%); border-radius: 16px; padding: 40px 30px; margin: 20px 0; box-shadow: 0 4px 6px rgba(0,0,0,0.1);">
    <h1 style="color: #fff; margin-top: 0; font-size: 32px; font-weight: 600;">You're invited! ☕</h1>

    <div style="background-color: #fff; border-radius: 12px; padding: 30px; margin: 20px 0;">
      <p style="font-size: 16px; margin: 0 0 20px 0;">Your request to join Coffee Shop has been approved. Here is your personal invitation code:</p>

      <div style="background-color: #f8f5ef; border-left: 4px solid #8B4513; padding: 20px; margin: 25px 0; border-radius: 6px; text-align: center;">
        <span style="font-family: 'SF Mono', Menlo, Consolas, monospace; font-size: 28px; letter-spacing: 4px; font-weight: 700; color: #6B3410;">${displayCode}</span>
      </div>

      <p style="font-size: 16px; margin: 0 0 20px 0;">Enter it on the invite screen to create your account. The code is single-use and personal to you — please don't share it.</p>

      <p style="font-size: 14px; color: #777; margin: 0;">Reminder: Coffee Shop is for adults (18+) only.</p>
    </div>

    <p style="color: rgba(255,255,255,0.9); font-size: 14px; margin: 20px 0 0 0;">Get started: <a href="${APP_URL}" style="color: #fff;">${APP_URL}</a></p>
  </div>
</body>
</html>
  `;

  const textContent = `
You're invited to Coffee Shop!

Your request has been approved. Your personal invitation code:

    ${displayCode}

Enter it on the invite screen to create your account. The code is single-use
and personal to you — please don't share it.

Reminder: Coffee Shop is for adults (18+) only.

Get started: ${APP_URL}

This email was sent by Coffee Shop.
  `;

  try {
    const client = getResendClient();
    const { data, error } = await client.emails.send({
      from: `Coffee Shop <${FROM_EMAIL}>`,
      to,
      subject: 'Your Coffee Shop invitation ☕',
      html: htmlContent,
      text: textContent,
    });

    if (error) {
      console.error(`❌ Error sending invite code email to ${maskEmail(to)}:`, error);
      return false;
    }

    console.log(`✅ Invite code email sent to ${maskEmail(to)}. Message ID: ${data?.id}`);
    return true;
  } catch (error) {
    console.error(`❌ Error sending invite code email to ${maskEmail(to)}:`, error);
    return false;
  }
}

/**
 * Send a short plain-text email to a person with an account (for example the
 * post-removal notice, server/postRemovalEmail.ts). Text only: nothing to
 * render, nothing to track. Returns false instead of throwing.
 */
export async function sendPlainEmail(to: string, subject: string, text: string): Promise<boolean> {
  if (!isEmailConfigured()) return false;
  try {
    const { data, error } = await getResendClient().emails.send({
      from: `Coffee Shop <${FROM_EMAIL}>`,
      to,
      subject,
      text,
    });
    if (error || !data?.id) {
      console.error(`❌ Error sending email to ${maskEmail(to)}:`, error?.name ?? 'no message id');
      return false;
    }
    return true;
  } catch (error) {
    console.error(`❌ Error sending email to ${maskEmail(to)}:`, error instanceof Error ? error.name : 'unknown error');
    return false;
  }
}

// Keep admin email functions for backward compatibility
/**
 * Send the admin-account welcome email. Deliberately does NOT contain the
 * temporary password — that is printed once by scripts/createAdmin.ts in the
 * terminal where the account was created (email is not a safe channel for
 * credentials). The `_temporaryPassword` parameter is kept for signature
 * compatibility and intentionally unused.
 */
export async function sendAdminWelcomeEmail(
  to: string,
  adminName: string,
  _temporaryPassword: string
): Promise<boolean> {
  if (!isEmailConfigured()) {
    console.error('❌ Cannot send admin welcome email: Resend not configured');
    return false;
  }

  const loginUrl = `${APP_URL}${adminPanelPath()}/login`;

  const htmlContent = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Your Coffee Shop admin account</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px; background-color: #f5f3ef;">
  <div style="background: linear-gradient(135deg, #8B4513 0%, #6B3410 100%); border-radius: 16px; padding: 40px 30px; margin: 20px 0; box-shadow: 0 4px 6px rgba(0,0,0,0.1);">
    <h1 style="color: #fff; margin-top: 0; font-size: 28px; font-weight: 600;">Admin account created 🔑</h1>

    <div style="background-color: #fff; border-radius: 12px; padding: 30px; margin: 20px 0;">
      <p style="font-size: 16px; margin: 0 0 20px 0;">Hello <strong>${adminName}</strong>,</p>

      <p style="font-size: 16px; margin: 0 0 20px 0;">An administrator account for Coffee Shop has been created with this email address.</p>

      <div style="text-align: center; margin: 35px 0;">
        <a href="${loginUrl}" style="background: linear-gradient(135deg, #8B4513 0%, #6B3410 100%); color: white; padding: 16px 40px; text-decoration: none; border-radius: 8px; display: inline-block; font-weight: 600; font-size: 16px; box-shadow: 0 2px 4px rgba(0,0,0,0.2);">Log in to the admin panel</a>
      </div>

      <p style="color: #666; font-size: 14px; margin: 20px 0 10px 0;">Or copy and paste this link into your browser:</p>
      <p style="background-color: #f5f3ef; padding: 12px; border-radius: 6px; word-break: break-all; font-size: 13px; color: #555; border-left: 4px solid #8B4513;">
        ${loginUrl}
      </p>

      <div style="border-top: 2px solid #f0f0f0; margin-top: 30px; padding-top: 20px;">
        <ul style="color: #666; font-size: 14px; margin-top: 10px; padding-left: 20px;">
          <li>Your temporary password was shown in the terminal where the account was created — it is never sent by email.</li>
          <li>You will be required to change it on first login.</li>
          <li>If you did not expect this account, contact support immediately.</li>
        </ul>
      </div>
    </div>

    <p style="color: rgba(255,255,255,0.8); font-size: 12px; margin: 20px 0 0 0; text-align: center;">
      This email was sent by Coffee Shop. Please do not reply to this email.
    </p>
  </div>
</body>
</html>
  `;

  const textContent = `
Admin account created

Hello ${adminName},

An administrator account for Coffee Shop has been created with this email address.

Log in: ${loginUrl}

- Your temporary password was shown in the terminal where the account was created — it is never sent by email.
- You will be required to change it on first login.
- If you did not expect this account, contact support immediately.

This email was sent by Coffee Shop.
  `;

  try {
    const client = getResendClient();
    const { data, error } = await client.emails.send({
      from: `Coffee Shop <${FROM_EMAIL}>`,
      to,
      subject: 'Your Coffee Shop admin account',
      html: htmlContent,
      text: textContent,
    });

    if (error) {
      console.error(`❌ Error sending admin welcome email to ${maskEmail(to)}:`, error);
      return false;
    }

    console.log(`✅ Admin welcome email sent to ${maskEmail(to)}. Message ID: ${data?.id}`);
    return true;
  } catch (error) {
    console.error(`❌ Error sending admin welcome email to ${maskEmail(to)}:`, error);
    return false;
  }
}

/**
 * Verify email configuration by sending a test
 * @returns Promise resolving to success boolean
 */
export async function verifyEmailConfiguration(): Promise<boolean> {
  if (!isEmailConfigured()) {
    console.error('❌ Resend not configured');
    return false;
  }

  try {
    const client = getResendClient();
    console.log('✅ Resend client initialized successfully');
    return true;
  } catch (error) {
    console.error('❌ Resend initialization failed:', error);
    return false;
  }
}

// Never include a localhost fallback, a URL with credentials, or a query
// string in an operator alert. Counts can still be delivered without a link.
function moderationOrigin() {
  try {
    const url = new URL(process.env.APP_URL ?? "");
    if (url.protocol === "https:" && !url.username && !url.password &&
        !url.search && !url.hash && url.pathname === "/") return url.origin;
  } catch { /* optional link */ }
}

export function moderationMailStatus() {
  const email = z.string().email();
  const provider = !!RESEND_API_KEY.trim();
  const sender = email.safeParse(process.env.FROM_EMAIL).success;
  const recipient = email.safeParse(process.env.MODERATION_ALERT_EMAIL).success;
  return { provider, sender, recipient, queueLink: !!moderationOrigin(), enabled: provider && sender && recipient };
}

// Moderation mail is counts only. Never include reports, evidence, or usernames.
export async function sendModerationEmail(subject: string, summary: string) {
  if (!moderationMailStatus().enabled) throw new Error("Moderation mail is not configured");
  const origin = moderationOrigin();
  const { data, error } = await getResendClient().emails.send({
    from: "Coffee Shop <" + process.env.FROM_EMAIL + ">",
    to: process.env.MODERATION_ALERT_EMAIL!,
    subject,
    text: origin ? summary + "\n\nOpen the moderation queue at " + origin + adminPanelPath() : summary,
  });
  if (error || !data?.id) throw new Error("Moderation email failed");
}

// Sent to the moderator's staff address only. Never email the private panel
// path or a sign-in link. The installation's general alert inbox is separate.
export function staffMailEnabled() {
  return !!RESEND_API_KEY.trim() && z.string().email().safeParse(process.env.FROM_EMAIL).success;
}

export const inactivityMailEnabled = staffMailEnabled;

export async function sendInactivityWarning(to: string, deadline: Date, key: string) {
  if (!inactivityMailEnabled() || !z.string().email().safeParse(to).success)
    throw new Error("Moderator warning email unavailable");
  const {data,error} = await getResendClient().emails.send({
    from: "Coffee Shop <" + process.env.FROM_EMAIL + ">",
    to,
    subject: "Your Coffee Shop moderator access is due for suspension",
    text: [
      "Your moderator access will be suspended for inactivity on " + deadline.toUTCString() + ".",
      "If you still need access, complete two-step sign-in through your usual admin panel before then.",
      "If access is suspended or awaiting review, contact a super admin. Your regular member account is unaffected.",
    ].join("\n\n"),
  }, {idempotencyKey:key});
  if(error || !data?.id) throw new Error("Moderator warning delivery failed");
}

export type AccessAlertStage = "pending" | "soon" | "rejected";

export async function sendAccessAlert(
  to: string,
  stage: AccessAlertStage,
  deadline: Date,
  key: string
) {
  if (!staffMailEnabled() || !z.string().email().safeParse(to).success)
    throw new Error("Access alert email unavailable");
  const subject = {
    pending: "Sensitive access request awaiting review",
    soon: "Sensitive access request expiring soon",
    rejected: "Your sensitive access request was rejected",
  }[stage];
  const text =
    stage === "rejected"
      ? "Your request was rejected. Access is unchanged. Open Moderator access in your usual admin panel to review the decision."
      : "A sensitive access request needs independent review by " +
        deadline.toUTCString() +
        ". Open Moderator access in your usual admin panel to review the changes.";
  const { data, error } = await getResendClient().emails.send(
    {
      from: "Coffee Shop <" + process.env.FROM_EMAIL + ">",
      to,
      subject,
      text,
    },
    { idempotencyKey: key }
  );
  if (error || !data?.id) throw new Error("Access alert delivery failed");
}

export async function sendLockdownAlert(
  to: string,
  alert: LockdownAlert & { ackDueAt?: string | null },
  key: string,
  reminder = false
) {
  if (!staffMailEnabled() || !z.string().email().safeParse(to).success)
    throw new Error("Lockdown alert email unavailable");
  const title = lockdownTitles[alert.kind];
  const subject = reminder ? "Acknowledgment needed — " + title : title;
  const lines = [title + " at " + new Date(alert.occurredAt).toUTCString() + "."];
  if (alert.deadline)
    lines.push("Scheduled end at that time was " + new Date(alert.deadline).toUTCString() + ".");
  if (alert.kind === "spike")
    lines.push("At least " + spikeLimit + " requests were blocked in " + spikeWindowSeconds + " seconds. Repeated requests count separately.");
  if (reminder)
    lines.push("This critical alert still needs acknowledgment. Review it in your usual admin panel and acknowledge it for the team.");
  else if (alert.ackDueAt)
    lines.push("One super admin should acknowledge this alert by " + new Date(alert.ackDueAt).toUTCString() + ". Check its status in your usual admin panel.");
  else
    lines.push("Check the current status and incident reports in your usual admin panel.");
  const { data, error } = await getResendClient().emails.send(
    {
      from: "Coffee Shop <" + process.env.FROM_EMAIL + ">",
      to,
      subject,
      text: lines.join("\n\n"),
    },
    { idempotencyKey: key }
  );
  if (error || !data?.id) throw new Error("Lockdown alert delivery failed");
}

export async function sendReviewTrendAlert(to: string, alert: ReviewTrendAlert, key: string) {
  if (!staffMailEnabled() || !z.string().email().safeParse(to).success)
    throw new Error("Weekly review email unavailable");
  const { data, error } = await getResendClient().emails.send(
    {
      from: "Coffee Shop <" + process.env.FROM_EMAIL + ">",
      to,
      subject: "Weekly high-risk review trends need attention",
      text: [
        "Weekly review report for the week starting " + alert.weekStart + " UTC.",
        alert.slower && "The median time to a review decision increased.",
        alert.recurringGaps && "Submissions waited without an eligible independent reviewer in consecutive weeks.",
        "Open Incident follow-ups in your usual admin panel and select View weekly trends to investigate.",
      ].filter(Boolean).join("\n\n"),
    },
    { idempotencyKey: key }
  );
  if (error || !data?.id) throw new Error("Weekly review email failed");
}

// Only the explicitly designated server mailbox can receive these messages.
export function reviewerEmergencyContact(): {status: EmergencyStatus; email?: string} {
  const raw = process.env.REVIEWER_EMERGENCY_EMAIL;
  if (!raw?.trim()) return {status:"unset"};
  const parsed = z.string().max(254).email().safeParse(raw);
  if (!parsed.success) return {status:"invalid"};
  if (!staffMailEnabled()) return {status:"mailDisabled"};
  return {status:"ready",email:parsed.data};
}

export async function sendReviewerEmergencyTest(to: string, id: string, receipt: string) {
  if (!to || reviewerEmergencyContact().email !== to)
    throw new Error("Emergency operator email unavailable");
  const {data,error} = await getResendClient().emails.send(
    {
      from: "Coffee Shop <" + process.env.FROM_EMAIL + ">",
      to,
      subject: "[TEST] Emergency operator email check",
      text: [
        "This is a test of emergency operator notifications. No recovery action is required.",
        "Test reference " + id.slice(0,8).toUpperCase(),
        "Receipt code " + receipt,
        "If you expected this test, give the reference and receipt code to your super admin through a trusted channel within " + receiptMinutes + " minutes.",
        "This code only confirms receipt. Never share sign-in or backup codes. Ignore unexpected tests.",
      ].join("\n\n")
    },
    {idempotencyKey: "lockdown/operator-test/" + id}
  );
  if (error || !data?.id) throw new Error("Emergency test email failed");
}

export async function sendReviewerEmergencyAlert(to: string, stage: EmergencyStage, key: string) {
  if (!to || reviewerEmergencyContact().email !== to)
    throw new Error("Emergency operator email unavailable");
  const subject = {
    alert: "No eligible super admins remain",
    reminder: "No eligible super admins for 24 hours",
    recovery: "Super admin access is available again",
  }[stage];
  const text = stage === "recovery"
    ? "At least one super admin is eligible again. Independent review may still require another super admin."
    : "No active super admin has two-step sign-in set up. Use your usual recovery process to restore authorized access. This message grants no access.";
  const {data,error} = await getResendClient().emails.send(
    {from: "Coffee Shop <" + process.env.FROM_EMAIL + ">", to, subject, text},
    {idempotencyKey:key}
  );
  if (error || !data?.id) throw new Error("Emergency operator email failed");
}

export async function sendReviewerShortageAlert(to: string, stage: ShortageNotice, key: string) {
  if (!staffMailEnabled() || !z.string().email().safeParse(to).success)
    throw new Error("Reviewer shortage email unavailable");
  const subject = {
    warning: "Only one independent reviewer available",
    critical: "Critical reviewer shortage",
    escalation: "Reviewer shortage unresolved after 24 hours",
    recovered: "Independent review coverage restored",
  }[stage];
  const summary = {
    warning: "High-risk follow-ups have no backup reviewer.",
    critical: "Independent review is unavailable for at least one current or new high-risk assignment.",
    escalation: "Independent review coverage has been below two reviewers for at least 24 hours.",
    recovered: "Current and new high-risk assignments have at least two eligible independent reviewers.",
  }[stage];
  const { data, error } = await getResendClient().emails.send(
    {
      from: "Coffee Shop <" + process.env.FROM_EMAIL + ">",
      to,
      subject,
      text: [
        summary,
        stage !== "recovered" && "Ask the server operator to arrange another authorized super admin with two-step sign-in.",
        "Open Incident follow-ups in your usual admin panel and select Reviewer readiness.",
      ].filter(Boolean).join("\n\n"),
    },
    { idempotencyKey: key }
  );
  if (error || !data?.id) throw new Error("Reviewer shortage email failed");
}

export async function sendReviewerCoverageAlert(to: string, key: string) {
  if (!staffMailEnabled() || !z.string().email().safeParse(to).success)
    throw new Error("Reviewer coverage email unavailable");
  const { data, error } = await getResendClient().emails.send(
    {
      from: "Coffee Shop <" + process.env.FROM_EMAIL + ">",
      to,
      subject: "Independent reviewer needed for a high-risk follow-up",
      text: [
        "A high-risk submission has no eligible independent reviewer.",
        "Ask the server operator to arrange another active super admin with two-step sign-in. The submitter cannot approve their own work.",
        "Open Incident follow-ups in your usual admin panel and select View blocked reviews.",
      ].join("\n\n"),
    },
    { idempotencyKey: key }
  );
  if (error || !data?.id) throw new Error("Reviewer coverage email failed");
}

export async function sendFollowUpReminder(
  to: string,
  dueAt: Date,
  unassigned: boolean,
  key: string,
  reviewing: boolean | "escalated" = false
) {
  if (!staffMailEnabled() || !z.string().email().safeParse(to).success)
    throw new Error("Incident reminder email unavailable");
  const escalated = reviewing === "escalated";
  const subject = escalated
    ? "High-risk follow-up needs independent review"
    : reviewing ? "Overdue incident follow-up needs independent review"
    : unassigned ? "Overdue incident follow-up needs an owner" : "Incident follow-up overdue";
  const summary = escalated
    ? `A high-risk submission has waited at least ${longReviewHours} hours for independent review.`
    : reviewing ? "A high-risk completion is awaiting review by another super admin."
    : unassigned ? "An overdue follow-up needs reassignment." : "An incident follow-up assigned to you is overdue.";
  const { data, error } = await getResendClient().emails.send(
    {
      from: "Coffee Shop <" + process.env.FROM_EMAIL + ">",
      to,
      subject,
      text: [
        summary,
        (escalated ? "Task deadline · " : "The deadline was ") + dueAt.toUTCString() + ".",
        escalated
          ? "Open Incident follow-ups in your usual admin panel and select View escalations."
          : "Open Incident follow-ups in your usual admin panel to review the task.",
      ].join("\n\n"),
    },
    { idempotencyKey: key }
  );
  if (error || !data?.id) throw new Error("Incident reminder delivery failed");
}
