import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import nodemailer from 'nodemailer';
import type { Request } from 'express';
import { db, getCentralDb } from './db.ts';

export type EmailType = 'account_activation' | 'temporary_password' | 'password_reset' | 'test_email';
export type EmailDeliveryStatus = 'SENT' | 'FAILED' | 'NOT_CONFIGURED';
export type EmailConfigSource = 'database' | 'environment' | 'none';

export interface EmailDeliveryResult {
  sent: boolean;
  status: EmailDeliveryStatus;
  error?: string;
  messageId?: string;
}

export interface EffectiveEmailConfig {
  source: EmailConfigSource;
  configured: boolean;
  configIssue?: string;
  providerPreset: string;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  fromEmail: string;
  fromName: string;
  from: string;
  appBaseUrl: string;
  tempPasswordExpiryHours: number;
}

export interface AdminEmailSettingsDto {
  configured: boolean;
  configIssue?: string;
  source: EmailConfigSource;
  providerPreset: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  hasPassword: boolean;
  smtpFromEmail: string;
  smtpFromName: string;
  smtpFrom: string;
  appBaseUrl: string;
  tempPasswordExpiryHours: number;
  updatedBy: string;
  updatedAt: string | null;
}

interface EmailSettingsRow {
  id: number;
  enabled: number;
  provider_preset: string;
  smtp_host: string;
  smtp_port: number;
  smtp_secure: number;
  smtp_user: string;
  smtp_pass_enc: string;
  smtp_from: string;
  app_base_url: string;
  temp_password_expiry_hours: number;
  updated_by: string;
  updated_at: string;
}

let cachedFallbackKey: Buffer | null = null;

function getEncryptionKey(): Buffer {
  const envKey = (process.env.SMTP_ENCRYPTION_KEY || process.env.SESSION_SECRET || '').trim();
  if (envKey) {
    return crypto.createHash('sha256').update(envKey).digest();
  }
  if (cachedFallbackKey) return cachedFallbackKey;

  const keyFile = path.join(os.homedir(), '.learnpredict-smtp.key');
  try {
    if (fs.existsSync(keyFile)) {
      const hex = fs.readFileSync(keyFile, 'utf8').trim();
      if (/^[a-f0-9]{64}$/i.test(hex)) {
        cachedFallbackKey = Buffer.from(hex, 'hex');
        return cachedFallbackKey;
      }
    }
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(keyFile, generated.toString('hex'), { mode: 0o600 });
    cachedFallbackKey = generated;
    return cachedFallbackKey;
  } catch {
    cachedFallbackKey = crypto.randomBytes(32);
    return cachedFallbackKey;
  }
}

function encryptSecret(plaintext: string): string {
  if (!plaintext) return '';
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptSecret(encoded: string): string {
  if (!encoded) return '';
  if (!encoded.startsWith('v1:')) return '';
  const parts = encoded.split(':');
  if (parts.length !== 4) return '';
  try {
    const [, ivHex, tagHex, dataHex] = parts;
    const key = getEncryptionKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return '';
  }
}

function getDbSettingsRow(): EmailSettingsRow | undefined {
  try {
    const centralDb = getCentralDb();
    return centralDb.prepare('SELECT * FROM email_settings WHERE id = 1').get() as EmailSettingsRow | undefined;
  } catch {
    return undefined;
  }
}

function sanitizeHeaderValue(value: string): string {
  return String(value || '').replace(/[\r\n]+/g, ' ').trim();
}

function parseFromParts(rawFrom: string, fallbackEmail: string, fallbackName = 'LearnPredict'): {
  fromName: string;
  fromEmail: string;
  from: string;
} {
  const cleaned = sanitizeHeaderValue(rawFrom);
  if (cleaned) {
    const angleMatch = cleaned.match(/^(?:"?([^"]*?)"?\s*)?<([^>\s]+@[^>\s]+)>$/);
    if (angleMatch) {
      const name = sanitizeHeaderValue(angleMatch[1] || fallbackName) || fallbackName;
      const email = sanitizeHeaderValue(angleMatch[2]);
      return { fromName: name, fromEmail: email, from: `${name} <${email}>` };
    }
    if (cleaned.includes('@') && !cleaned.includes(' ')) {
      return {
        fromName: fallbackName,
        fromEmail: cleaned,
        from: `${fallbackName} <${cleaned}>`,
      };
    }
  }
  const safeEmail = sanitizeHeaderValue(fallbackEmail) || 'no-reply@learnpredict.edu';
  const safeName = sanitizeHeaderValue(fallbackName) || 'LearnPredict';
  return {
    fromName: safeName,
    fromEmail: safeEmail,
    from: `${safeName} <${safeEmail}>`,
  };
}

function isLocalSmtpHost(host: string): boolean {
  const h = host.trim().toLowerCase();
  return h === '127.0.0.1' || h === 'localhost' || h === '::1';
}

function validateSmtpCredentialsComplete(params: {
  host: string;
  user: string;
  pass: string;
}): string | undefined {
  const host = params.host.trim();
  if (!host) {
    return 'SMTP_HOST is missing. Configure Gmail (Recommended) or another SMTP provider in Admin Portal → Email & SMTP Settings or server environment variables.';
  }
  if (!isLocalSmtpHost(host)) {
    if (!params.user.trim() && !params.pass) {
      return `SMTP username and password are missing for ${host}. Enter your SMTP credentials (for Gmail, use your Gmail address and a 16-character App Password).`;
    }
    if (!params.user.trim()) {
      return `SMTP username (SMTP_USERNAME) is missing for ${host}.`;
    }
    if (!params.pass) {
      return `SMTP password (SMTP_PASSWORD) is missing for ${host}.`;
    }
  } else if (params.user.trim() && !params.pass) {
    return `SMTP password is missing for user "${params.user.trim()}".`;
  }
  return undefined;
}

export function resolveEffectiveEmailConfig(): EffectiveEmailConfig {
  const row = getDbSettingsRow();
  const envExpiry = Number(process.env.TEMP_PASSWORD_EXPIRY_HOURS || 24);
  const normalizedEnvExpiry =
    Number.isFinite(envExpiry) && envExpiry >= 1 ? Math.min(Math.round(envExpiry), 168) : 24;

  if (row && Number(row.enabled) === 1 && row.smtp_host.trim()) {
    const host = sanitizeHeaderValue(row.smtp_host);
    const port = Number(row.smtp_port || 587);
    const secure = Boolean(row.smtp_secure) || port === 465;
    const user = sanitizeHeaderValue(row.smtp_user);
    const pass = decryptSecret(row.smtp_pass_enc);
    const { fromEmail, fromName, from } = parseFromParts(row.smtp_from, user);
    const expiry = Number(row.temp_password_expiry_hours || normalizedEnvExpiry);
    const configIssue = validateSmtpCredentialsComplete({ host, user, pass });
    return {
      source: 'database',
      configured: !configIssue,
      configIssue,
      providerPreset: row.provider_preset || 'custom',
      host,
      port: Number.isFinite(port) && port > 0 ? port : 587,
      secure,
      user,
      pass,
      fromEmail,
      fromName,
      from,
      appBaseUrl: (row.app_base_url || '').trim(),
      tempPasswordExpiryHours: Number.isFinite(expiry) && expiry >= 1 ? Math.min(Math.round(expiry), 168) : 24,
    };
  }

  const envHost = sanitizeHeaderValue(process.env.SMTP_HOST || '');
  if (envHost) {
    const port = Number(process.env.SMTP_PORT || 587);
    const secure = String(process.env.SMTP_SECURE || '').toLowerCase() === 'true' || port === 465;
    const user = sanitizeHeaderValue(process.env.SMTP_USERNAME || process.env.SMTP_USER || '');
    const pass = (process.env.SMTP_PASSWORD || process.env.SMTP_PASS || '').trim();
    const envFromEmail = sanitizeHeaderValue(process.env.SMTP_FROM_EMAIL || '');
    const envFromName = sanitizeHeaderValue(process.env.SMTP_FROM_NAME || 'LearnPredict') || 'LearnPredict';
    const rawFrom = envFromEmail
      ? `${envFromName} <${envFromEmail}>`
      : sanitizeHeaderValue(process.env.SMTP_FROM || '');
    const { fromEmail, fromName, from } = parseFromParts(rawFrom, envFromEmail || user, envFromName);
    const configIssue = validateSmtpCredentialsComplete({ host: envHost, user, pass });
    return {
      source: 'environment',
      configured: !configIssue,
      configIssue,
      providerPreset: envHost.toLowerCase().includes('gmail') ? 'gmail' : 'environment',
      host: envHost,
      port: Number.isFinite(port) && port > 0 ? port : 587,
      secure,
      user,
      pass,
      fromEmail,
      fromName,
      from,
      appBaseUrl: '',
      tempPasswordExpiryHours: normalizedEnvExpiry,
    };
  }

  return {
    source: 'none',
    configured: false,
    configIssue: 'SMTP_HOST is not configured yet.',
    providerPreset: row?.provider_preset || 'gmail',
    host: '',
    port: 587,
    secure: false,
    user: '',
    pass: '',
    fromEmail: '',
    fromName: 'LearnPredict',
    from: '',
    appBaseUrl: (row?.app_base_url || '').trim(),
    tempPasswordExpiryHours: row?.temp_password_expiry_hours || normalizedEnvExpiry,
  };
}

export function getAdminEmailSettingsView(): AdminEmailSettingsDto {
  const row = getDbSettingsRow();
  const effective = resolveEffectiveEmailConfig();
  return {
    configured: effective.configured,
    ...(effective.configIssue ? { configIssue: effective.configIssue } : {}),
    source: effective.source,
    providerPreset: effective.source !== 'none' ? effective.providerPreset : row?.provider_preset || 'gmail',
    smtpHost: effective.host,
    smtpPort: effective.port,
    smtpSecure: effective.secure,
    smtpUser: effective.user,
    hasPassword: Boolean(effective.pass),
    smtpFromEmail: effective.fromEmail,
    smtpFromName: effective.fromName,
    smtpFrom: effective.from,
    appBaseUrl: effective.appBaseUrl,
    tempPasswordExpiryHours: effective.tempPasswordExpiryHours,
    updatedBy: row?.updated_by || '',
    updatedAt: row?.updated_at || null,
  };
}

export function saveAdminEmailSettings(params: {
  providerPreset: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPass?: string;
  smtpFromEmail?: string;
  smtpFromName?: string;
  smtpFrom?: string;
  appBaseUrl?: string;
  tempPasswordExpiryHours: number;
  updatedBy: string;
}): AdminEmailSettingsDto {
  const centralDb = getCentralDb();
  const existing = getDbSettingsRow();

  const nextPassEnc =
    params.smtpPass && params.smtpPass.trim()
      ? encryptSecret(params.smtpPass.trim())
      : existing?.smtp_pass_enc || '';

  const safeUser = sanitizeHeaderValue(params.smtpUser);
  const safeFromEmail = sanitizeHeaderValue(params.smtpFromEmail || '');
  const safeFromName = sanitizeHeaderValue(params.smtpFromName || 'LearnPredict') || 'LearnPredict';
  const combinedFrom = safeFromEmail
    ? `${safeFromName} <${safeFromEmail}>`
    : parseFromParts(params.smtpFrom || '', safeUser, safeFromName).from;

  centralDb
    .prepare(`
      INSERT INTO email_settings (
        id, enabled, provider_preset, smtp_host, smtp_port, smtp_secure,
        smtp_user, smtp_pass_enc, smtp_from, app_base_url,
        temp_password_expiry_hours, updated_by, updated_at
      ) VALUES (1, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(id) DO UPDATE SET
        enabled = 1,
        provider_preset = excluded.provider_preset,
        smtp_host = excluded.smtp_host,
        smtp_port = excluded.smtp_port,
        smtp_secure = excluded.smtp_secure,
        smtp_user = excluded.smtp_user,
        smtp_pass_enc = excluded.smtp_pass_enc,
        smtp_from = excluded.smtp_from,
        app_base_url = excluded.app_base_url,
        temp_password_expiry_hours = excluded.temp_password_expiry_hours,
        updated_by = excluded.updated_by,
        updated_at = datetime('now')
    `)
    .run(
      params.providerPreset || 'gmail',
      sanitizeHeaderValue(params.smtpHost),
      params.smtpPort,
      params.smtpSecure ? 1 : 0,
      safeUser,
      nextPassEnc,
      combinedFrom,
      (params.appBaseUrl || '').trim().replace(/\/+$/, ''),
      params.tempPasswordExpiryHours,
      params.updatedBy
    );

  return getAdminEmailSettingsView();
}

export function clearAdminEmailSettings(): AdminEmailSettingsDto {
  const centralDb = getCentralDb();
  centralDb.prepare('DELETE FROM email_settings WHERE id = 1').run();
  return getAdminEmailSettingsView();
}

export function isEmailConfigured(): boolean {
  return resolveEffectiveEmailConfig().configured;
}

export function getTempPasswordExpiryHours(): number {
  return resolveEffectiveEmailConfig().tempPasswordExpiryHours;
}

export function resolveAppBaseUrl(req?: Request): string {
  const effective = resolveEffectiveEmailConfig();
  if (effective.appBaseUrl && (effective.appBaseUrl.startsWith('http://') || effective.appBaseUrl.startsWith('https://'))) {
    return effective.appBaseUrl.replace(/\/+$/, '');
  }

  const envUrl = (process.env.APP_URL || '').trim();
  if (envUrl && envUrl !== 'MY_APP_URL' && (envUrl.startsWith('http://') || envUrl.startsWith('https://'))) {
    return envUrl.replace(/\/+$/, '');
  }

  if (req) {
    const originHeader = String(req.get('origin') || '').trim();
    if (originHeader && (originHeader.startsWith('http://') || originHeader.startsWith('https://'))) {
      return originHeader.replace(/\/+$/, '');
    }
    const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
    const host = forwardedHost || req.get('host') || '';
    if (host) {
      const proto = forwardedProto || (host.includes('localhost') || host.startsWith('127.') ? req.protocol : 'https');
      return `${proto}://${host}`.replace(/\/+$/, '');
    }
  }
  return 'http://localhost:3000';
}

function escapeHtml(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function recordEmailLog(params: {
  recipientUserId: number | null;
  recipientEmail: string;
  emailType: EmailType;
  subject: string;
  status: EmailDeliveryStatus;
  errorMessage?: string;
  providerMessageId?: string;
}): void {
  db.prepare(`
    INSERT INTO email_delivery_logs (
      recipient_user_id, recipient_email, email_type, subject, status, error_message, provider_message_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    params.recipientUserId,
    params.recipientEmail,
    params.emailType,
    params.subject,
    params.status,
    params.errorMessage || '',
    params.providerMessageId || ''
  );
}

function formatFriendlySmtpError(err: unknown, host: string): string {
  const raw = err instanceof Error ? err.message : 'SMTP delivery failed.';
  const lower = raw.toLowerCase();
  const normHost = host.toLowerCase();

  if (
    normHost.includes('gmail') &&
    (lower.includes('535') ||
      lower.includes('534') ||
      lower.includes('username and password not accepted') ||
      lower.includes('invalid login') ||
      lower.includes('application-specific password'))
  ) {
    return 'Gmail authentication failed (535). Use your full Gmail address as SMTP Username and a 16-character Google App Password (with 2-Step Verification enabled) instead of your regular Gmail password.';
  }
  if (lower.includes('535') || lower.includes('534') || lower.includes('authentication failed') || lower.includes('invalid login')) {
    return `SMTP authentication failed on "${host}". Verify your SMTP Username and Password/API key (${raw}).`;
  }
  if (lower.includes('550') || lower.includes('553') || lower.includes('554') || lower.includes('relay access denied') || lower.includes('sender')) {
    return `Email provider "${host}" rejected the message or sender address (${raw}). Ensure your From Email is authorized/verified by your SMTP provider.`;
  }
  if (lower.includes('econnrefused') || lower.includes('etimedout') || lower.includes('enotfound')) {
    return `Could not reach SMTP server "${host}" (${raw}). Verify the SMTP host, port (587 STARTTLS or 465 SSL), and firewall settings.`;
  }
  if (lower.includes('self signed') || lower.includes('wrong version number')) {
    return `TLS/SSL handshake failed for "${host}" (${raw}). Try switching port/security between 587 (STARTTLS) and 465 (SSL/TLS).`;
  }
  return raw;
}

function createSmtpTransporter(cfg: {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
}) {
  const isLocalRelay = isLocalSmtpHost(cfg.host);
  return nodemailer.createTransport({
    host: cfg.host,
    port: Number.isFinite(cfg.port) && cfg.port > 0 ? cfg.port : 587,
    secure: cfg.secure,
    ...(cfg.user && cfg.pass ? { auth: { user: cfg.user, pass: cfg.pass } } : {}),
    ...(isLocalRelay ? { tls: { rejectUnauthorized: false }, ignoreTLS: !cfg.secure } : {}),
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 12000,
  });
}

async function deliverEmail(params: {
  recipientUserId: number | null;
  recipientEmail: string;
  emailType: EmailType;
  subject: string;
  text: string;
  html: string;
}): Promise<EmailDeliveryResult> {
  const cfg = resolveEffectiveEmailConfig();
  if (!cfg.configured || !cfg.host) {
    const error =
      cfg.configIssue ||
      'SMTP email delivery is not configured yet. Open Admin Portal → Email & SMTP Settings or configure SMTP_HOST, SMTP_USERNAME, and SMTP_PASSWORD.';
    recordEmailLog({
      recipientUserId: params.recipientUserId,
      recipientEmail: params.recipientEmail,
      emailType: params.emailType,
      subject: params.subject,
      status: 'NOT_CONFIGURED',
      errorMessage: error,
    });
    return { sent: false, status: 'NOT_CONFIGURED', error };
  }

  const transporter = createSmtpTransporter(cfg);

  try {
    const info = await transporter.sendMail({
      from: cfg.from,
      to: params.recipientEmail,
      subject: params.subject,
      text: params.text,
      html: params.html,
    });

    recordEmailLog({
      recipientUserId: params.recipientUserId,
      recipientEmail: params.recipientEmail,
      emailType: params.emailType,
      subject: params.subject,
      status: 'SENT',
      providerMessageId: info.messageId || '',
    });

    return {
      sent: true,
      status: 'SENT',
      messageId: info.messageId || '',
    };
  } catch (err) {
    const errorMessage = formatFriendlySmtpError(err, cfg.host);
    recordEmailLog({
      recipientUserId: params.recipientUserId,
      recipientEmail: params.recipientEmail,
      emailType: params.emailType,
      subject: params.subject,
      status: 'FAILED',
      errorMessage,
    });
    return {
      sent: false,
      status: 'FAILED',
      error: errorMessage,
    };
  }
}

export interface DraftSmtpConfig {
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPass?: string;
  smtpFromEmail?: string;
  smtpFromName?: string;
  smtpFrom?: string;
}

function resolveCandidateConfig(draftConfig?: DraftSmtpConfig) {
  const effective = resolveEffectiveEmailConfig();
  const host = sanitizeHeaderValue(draftConfig?.smtpHost ?? effective.host);
  const port = Number(draftConfig?.smtpPort ?? effective.port ?? 587);
  const secure =
    draftConfig?.smtpSecure !== undefined ? Boolean(draftConfig.smtpSecure) : effective.secure;
  const user = sanitizeHeaderValue(draftConfig?.smtpUser ?? effective.user);
  const pass =
    draftConfig?.smtpPass && draftConfig.smtpPass.trim()
      ? draftConfig.smtpPass.trim()
      : effective.pass;

  const draftFromEmail = sanitizeHeaderValue(draftConfig?.smtpFromEmail || '');
  const draftFromName = sanitizeHeaderValue(draftConfig?.smtpFromName || effective.fromName || 'LearnPredict') || 'LearnPredict';
  const rawFrom = draftFromEmail
    ? `${draftFromName} <${draftFromEmail}>`
    : sanitizeHeaderValue(draftConfig?.smtpFrom ?? effective.from);
  const { from } = parseFromParts(rawFrom, draftFromEmail || user, draftFromName);
  const issue = validateSmtpCredentialsComplete({ host, user, pass });
  return { host, port, secure, user, pass, from, issue };
}

export async function verifyEmailConnection(draftConfig?: DraftSmtpConfig): Promise<{
  ok: boolean;
  status: EmailDeliveryStatus;
  message: string;
  error?: string;
}> {
  const candidate = resolveCandidateConfig(draftConfig);
  if (candidate.issue) {
    return {
      ok: false,
      status: 'NOT_CONFIGURED',
      message: candidate.issue,
      error: candidate.issue,
    };
  }

  const transporter = createSmtpTransporter({
    host: candidate.host,
    port: candidate.port,
    secure: candidate.secure,
    user: candidate.user,
    pass: candidate.pass,
  });

  try {
    await transporter.verify();
    return {
      ok: true,
      status: 'SENT',
      message: `SMTP connection and authentication verified successfully for ${candidate.host}:${candidate.port}.`,
    };
  } catch (err) {
    const errorMessage = formatFriendlySmtpError(err, candidate.host);
    return {
      ok: false,
      status: 'FAILED',
      message: errorMessage,
      error: errorMessage,
    };
  }
}

export async function testEmailConnectionAndSend(params: {
  recipientUserId: number;
  recipientEmail: string;
  adminName: string;
  draftConfig?: DraftSmtpConfig;
}): Promise<EmailDeliveryResult> {
  const { host, port, secure, user, pass, from, issue } = resolveCandidateConfig(params.draftConfig);

  if (issue) {
    return { sent: false, status: 'NOT_CONFIGURED', error: issue };
  }

  const subject = 'LearnPredict SMTP Verification Test Email';
  const text = [
    `Hello ${params.adminName},`,
    '',
    'This is a verification email from LearnPredict confirming your SMTP configuration is working.',
    `SMTP Host: ${host}:${port}`,
    `Sent At: ${new Date().toISOString()}`,
    '',
    'Activation links, temporary passwords, and password reset emails are ready to deliver.',
  ].join('\n');

  const html = `
    <div style="font-family: Arial, Helvetica, sans-serif; color: #0f172a; max-width: 560px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden;">
      <div style="background-color: #0b1426; color: #ffffff; padding: 18px 22px;">
        <div style="font-size: 17px; font-weight: 700;">LearnPredict</div>
        <div style="font-size: 12px; color: #93c5fd;">SMTP Email Verification</div>
      </div>
      <div style="padding: 22px; font-size: 14px; line-height: 1.6;">
        <p style="margin-top: 0;">Hello <strong>${escapeHtml(params.adminName)}</strong>,</p>
        <p>Your LearnPredict SMTP connection is configured and working properly.</p>
        <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 14px; font-size: 12px;">
          <div><strong>SMTP Server:</strong> ${escapeHtml(host)}:${port} (${secure ? 'SSL/TLS' : 'STARTTLS/Plain'})</div>
          <div><strong>Sender:</strong> ${escapeHtml(from)}</div>
        </div>
        <p style="font-size: 12px; color: #64748b; margin-bottom: 0; margin-top: 16px;">
          Account activation emails, temporary passwords, and password reset links will be sent using this configuration.
        </p>
      </div>
    </div>
  `;

  const transporter = createSmtpTransporter({ host, port, secure, user, pass });
  try {
    await transporter.verify();
    const info = await transporter.sendMail({
      from,
      to: params.recipientEmail,
      subject,
      text,
      html,
    });
    recordEmailLog({
      recipientUserId: params.recipientUserId,
      recipientEmail: params.recipientEmail,
      emailType: 'test_email',
      subject,
      status: 'SENT',
      providerMessageId: info.messageId || '',
    });
    return { sent: true, status: 'SENT', messageId: info.messageId || '' };
  } catch (err) {
    const errorMessage = formatFriendlySmtpError(err, host);
    recordEmailLog({
      recipientUserId: params.recipientUserId,
      recipientEmail: params.recipientEmail,
      emailType: 'test_email',
      subject,
      status: 'FAILED',
      errorMessage,
    });
    return { sent: false, status: 'FAILED', error: errorMessage };
  }
}

function formatRoleLabel(role: string): string {
  if (role === 'admin') return 'ADMIN';
  if (role === 'faculty') return 'FACULTY';
  return 'STUDENT';
}

export async function sendAccountCreatedActivationEmail(params: {
  userId: number;
  name: string;
  email: string;
  role: string;
  departmentName?: string;
  activationUrl: string;
  expiryHours?: number;
}): Promise<EmailDeliveryResult> {
  const expiryHours = params.expiryHours ?? 24;
  const roleLabel = formatRoleLabel(params.role);
  const subject = 'Your LearnPredict Account Has Been Created';

  const text = [
    `Hello ${params.name},`,
    '',
    'Your LearnPredict account has been created by the administrator.',
    '',
    'Account Details:',
    `Institution / System: LearnPredict – Smart Learning Analytics System`,
    `Email / Login ID: ${params.email}`,
    `Role: ${roleLabel}`,
    params.departmentName ? `Department: ${params.departmentName}` : null,
    '',
    'Please activate your account and set your password using the link below:',
    params.activationUrl,
    '',
    `This single-use link expires in ${expiryHours} hours. You must set your password before signing in to your portal.`,
    '',
    'Regards,',
    'LearnPredict Administration',
  ]
    .filter((line): line is string => line !== null)
    .join('\n');

  const html = `
    <div style="font-family: Arial, Helvetica, sans-serif; color: #0f172a; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden;">
      <div style="background-color: #0b1426; color: #ffffff; padding: 20px 24px;">
        <div style="font-size: 18px; font-weight: 700;">LearnPredict</div>
        <div style="font-size: 12px; color: #93c5fd;">Smart Learning Analytics System</div>
      </div>
      <div style="padding: 24px; line-height: 1.6; font-size: 14px;">
        <p style="margin-top: 0;">Hello <strong>${escapeHtml(params.name)}</strong>,</p>
        <p>Your <strong>LearnPredict</strong> account has been created by the administrator.</p>
        <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px 16px; margin: 16px 0;">
          <div><strong>Email / Login ID:</strong> ${escapeHtml(params.email)}</div>
          <div><strong>Role:</strong> ${escapeHtml(roleLabel)}</div>
          ${params.departmentName ? `<div><strong>Department:</strong> ${escapeHtml(params.departmentName)}</div>` : ''}
        </div>
        <p>Please activate your account and set your own password using the button below:</p>
        <p style="margin: 22px 0;">
          <a href="${escapeHtml(params.activationUrl)}" style="background-color: #2563eb; color: #ffffff; text-decoration: none; padding: 11px 20px; border-radius: 8px; font-weight: 600; display: inline-block;">
            Activate Your Account
          </a>
        </p>
        <p style="font-size: 12px; color: #475569;">
          Or copy and paste this link into your browser:<br />
          <a href="${escapeHtml(params.activationUrl)}" style="color: #2563eb; word-break: break-all;">${escapeHtml(params.activationUrl)}</a>
        </p>
        <p style="font-size: 12px; color: #64748b; border-top: 1px solid #e2e8f0; padding-top: 14px; margin-bottom: 0;">
          This secure activation link is single-use and expires in <strong>${expiryHours} hours</strong>.
        </p>
      </div>
    </div>
  `;

  return deliverEmail({
    recipientUserId: params.userId,
    recipientEmail: params.email,
    emailType: 'account_activation',
    subject,
    text,
    html,
  });
}

export async function sendTemporaryPasswordEmail(params: {
  userId: number;
  name: string;
  email: string;
  role: string;
  departmentName?: string;
  temporaryPassword: string;
  loginUrl: string;
  expiryHours: number;
}): Promise<EmailDeliveryResult> {
  const roleLabel = formatRoleLabel(params.role);
  const subject = 'Your LearnPredict Account Temporary Password';

  const text = [
    `Hello ${params.name},`,
    '',
    'Your LearnPredict account has been created by the administrator with a temporary one-time password.',
    '',
    'Account Details:',
    `Email / Login ID: ${params.email}`,
    `Role: ${roleLabel}`,
    params.departmentName ? `Department: ${params.departmentName}` : null,
    `Temporary Password: ${params.temporaryPassword}`,
    '',
    `Login URL: ${params.loginUrl}`,
    `This temporary password expires in ${params.expiryHours} hours. You will be required to set a new permanent password immediately after signing in.`,
    '',
    'Regards,',
    'LearnPredict Administration',
  ]
    .filter((line): line is string => line !== null)
    .join('\n');

  const html = `
    <div style="font-family: Arial, Helvetica, sans-serif; color: #0f172a; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden;">
      <div style="background-color: #0b1426; color: #ffffff; padding: 20px 24px;">
        <div style="font-size: 18px; font-weight: 700;">LearnPredict</div>
        <div style="font-size: 12px; color: #93c5fd;">Smart Learning Analytics System</div>
      </div>
      <div style="padding: 24px; line-height: 1.6; font-size: 14px;">
        <p style="margin-top: 0;">Hello <strong>${escapeHtml(params.name)}</strong>,</p>
        <p>Your <strong>LearnPredict</strong> account has been created by the administrator.</p>
        <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px 16px; margin: 16px 0;">
          <div><strong>Email / Login ID:</strong> ${escapeHtml(params.email)}</div>
          <div><strong>Role:</strong> ${escapeHtml(roleLabel)}</div>
          ${params.departmentName ? `<div><strong>Department:</strong> ${escapeHtml(params.departmentName)}</div>` : ''}
          <div style="margin-top: 8px;"><strong>Temporary Password:</strong> <code style="background: #e2e8f0; padding: 2px 6px; border-radius: 4px; font-size: 13px;">${escapeHtml(params.temporaryPassword)}</code></div>
        </div>
        <p style="margin: 20px 0;">
          <a href="${escapeHtml(params.loginUrl)}" style="background-color: #2563eb; color: #ffffff; text-decoration: none; padding: 11px 20px; border-radius: 8px; font-weight: 600; display: inline-block;">
            Sign In to LearnPredict
          </a>
        </p>
        <p style="font-size: 12px; color: #64748b; border-top: 1px solid #e2e8f0; padding-top: 14px; margin-bottom: 0;">
          For your security, this temporary password expires in <strong>${params.expiryHours} hours</strong> and you must set a new permanent password on your first login.
        </p>
      </div>
    </div>
  `;

  return deliverEmail({
    recipientUserId: params.userId,
    recipientEmail: params.email,
    emailType: 'temporary_password',
    subject,
    text,
    html,
  });
}

export async function sendPasswordResetEmail(params: {
  userId: number;
  name: string;
  email: string;
  role: string;
  resetUrl: string;
  expiryMinutes?: number;
}): Promise<EmailDeliveryResult> {
  const expiryMinutes = params.expiryMinutes ?? 30;
  const roleLabel = formatRoleLabel(params.role);
  const subject = 'LearnPredict Password Reset Request';

  const text = [
    `Hello ${params.name},`,
    '',
    `We received a request to reset the password for your LearnPredict ${roleLabel} account (${params.email}).`,
    '',
    'Click the link below to set a new password:',
    params.resetUrl,
    '',
    `This link is single-use and expires in ${expiryMinutes} minutes.`,
    'If you did not request a password reset, you can safely ignore this message.',
    '',
    'Regards,',
    'LearnPredict Administration',
  ].join('\n');

  const html = `
    <div style="font-family: Arial, Helvetica, sans-serif; color: #0f172a; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden;">
      <div style="background-color: #0b1426; color: #ffffff; padding: 20px 24px;">
        <div style="font-size: 18px; font-weight: 700;">LearnPredict</div>
        <div style="font-size: 12px; color: #93c5fd;">Password Reset Request</div>
      </div>
      <div style="padding: 24px; line-height: 1.6; font-size: 14px;">
        <p style="margin-top: 0;">Hello <strong>${escapeHtml(params.name)}</strong>,</p>
        <p>We received a request to reset the password for your <strong>LearnPredict</strong> (${escapeHtml(roleLabel)}) account.</p>
        <p style="margin: 22px 0;">
          <a href="${escapeHtml(params.resetUrl)}" style="background-color: #2563eb; color: #ffffff; text-decoration: none; padding: 11px 20px; border-radius: 8px; font-weight: 600; display: inline-block;">
            Reset Your Password
          </a>
        </p>
        <p style="font-size: 12px; color: #475569;">
          Or copy and paste this link into your browser:<br />
          <a href="${escapeHtml(params.resetUrl)}" style="color: #2563eb; word-break: break-all;">${escapeHtml(params.resetUrl)}</a>
        </p>
        <p style="font-size: 12px; color: #64748b; border-top: 1px solid #e2e8f0; padding-top: 14px; margin-bottom: 0;">
          This secure link is single-use and expires in <strong>${expiryMinutes} minutes</strong>. If you did not request a password reset, please ignore this email.
        </p>
      </div>
    </div>
  `;

  return deliverEmail({
    recipientUserId: params.userId,
    recipientEmail: params.email,
    emailType: 'password_reset',
    subject,
    text,
    html,
  });
}
