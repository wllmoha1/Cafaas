import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { config } from '../config.js';
import { getDb } from '../db/database.js';
import { randomId } from '../utils/crypto.js';
import { getSettingString, updateSetting } from './settings.js';
import { scrubOtpFromText } from './whatsapp.js';
import { emitOtpQueued } from './otpEvents.js';

function getSecretCipherKey(): Buffer {
  return crypto.createHash('sha256').update(`${config.jwtSecret}:cafaas-private-v1`).digest();
}

function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getSecretCipherKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

function decryptSecret(encoded: string): string {
  try {
    const [ivHex, tagHex, dataHex] = encoded.split(':');
    if (!ivHex || !tagHex || !dataHex) return '';
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      getSecretCipherKey(),
      Buffer.from(ivHex, 'hex'),
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]);
    return dec.toString('utf8');
  } catch {
    return '';
  }
}

function readPrivateSetting(key: string): string {
  const db = getDb();
  const row = db
    .prepare('SELECT value_enc FROM private_settings WHERE key = ?')
    .get(key) as { value_enc: string } | undefined;
  if (!row?.value_enc) return '';
  return decryptSecret(row.value_enc);
}

function writePrivateSetting(key: string, value: string, actorUserId?: string | null): void {
  const db = getDb();
  const now = new Date().toISOString();
  if (!value) {
    db.prepare('DELETE FROM private_settings WHERE key = ?').run(key);
    return;
  }
  db.prepare(
    `INSERT INTO private_settings (key, value_enc, updated_by, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_enc = excluded.value_enc, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
  ).run(key, encryptSecret(value), actorUserId ?? null, now);
}

export interface EffectiveEmailConfig {
  mode: EmailMode;
  fromEmail: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPass: string;
  webhookUrl: string;
  webhookSecret: string;
  brevoApiKey: string;
  resendApiKey: string;
}

export function getEffectiveEmailConfig(): EffectiveEmailConfig {
  const mode = getActiveEmailMode();
  const smtpHost = readPrivateSetting('email_smtp_host') || config.email.smtpHost || 'smtp.gmail.com';
  const portRaw = readPrivateSetting('email_smtp_port');
  const smtpPort = Number(portRaw || config.email.smtpPort || 465) || 465;
  const secureRaw = readPrivateSetting('email_smtp_secure');
  const smtpSecure = secureRaw ? secureRaw === 'true' : smtpPort === 465 ? true : config.email.smtpSecure;
  const smtpUser = readPrivateSetting('email_smtp_user') || config.email.smtpUser || '';
  const smtpPass = readPrivateSetting('email_smtp_pass') || config.email.smtpPass || '';
  const webhookUrl = readPrivateSetting('email_webhook_url') || config.email.webhookUrl || '';
  const webhookSecret = readPrivateSetting('email_webhook_secret') || config.email.webhookSecret || '';
  const brevoApiKey = readPrivateSetting('email_brevo_api_key') || config.email.brevoApiKey || '';
  const resendApiKey = readPrivateSetting('email_resend_api_key') || config.email.resendApiKey || '';
  const rawFrom = getSettingString('email_from', '').trim();
  const fallbackEmail = smtpUser.trim() || getSettingString('support_email', 'noreply@cafaas.so').trim();
  const fromEmail = !rawFrom
    ? (smtpUser ? `CAFAAS <${smtpUser}>` : config.email.from || `CAFAAS <${fallbackEmail}>`)
    : rawFrom.includes('@')
      ? rawFrom
      : `${rawFrom} <${fallbackEmail}>`;

  return {
    mode,
    fromEmail,
    smtpHost,
    smtpPort,
    smtpSecure,
    smtpUser,
    smtpPass,
    webhookUrl,
    webhookSecret,
    brevoApiKey,
    resendApiKey,
  };
}

export function getEmailAdminConfig() {
  const eff = getEffectiveEmailConfig();
  return {
    mode: eff.mode,
    fromEmail: eff.fromEmail,
    smtpHost: eff.smtpHost,
    smtpPort: eff.smtpPort,
    smtpSecure: eff.smtpSecure,
    smtpUser: eff.smtpUser,
    hasSmtpPass: Boolean(eff.smtpPass),
    webhookUrl: eff.webhookUrl,
    hasWebhookSecret: Boolean(eff.webhookSecret),
    hasBrevoApiKey: Boolean(eff.brevoApiKey),
    hasResendApiKey: Boolean(eff.resendApiKey),
  };
}

export function saveEmailAdminConfig(
  input: {
    mode?: EmailMode;
    fromEmail?: string;
    smtpHost?: string;
    smtpPort?: number;
    smtpSecure?: boolean;
    smtpUser?: string;
    smtpPass?: string;
    clearSmtpPass?: boolean;
    webhookUrl?: string;
    webhookSecret?: string;
    brevoApiKey?: string;
    resendApiKey?: string;
  },
  actorUserId?: string | null,
) {
  if (input.mode) {
    updateSetting('email_mode', input.mode, actorUserId);
  }
  if (input.fromEmail !== undefined) {
    const clean = input.fromEmail.trim();
    const userEmail = (input.smtpUser ?? readPrivateSetting('email_smtp_user') ?? config.email.smtpUser).trim();
    const finalFrom = !clean
      ? (userEmail ? `CAFAAS <${userEmail}>` : config.email.from)
      : clean.includes('@')
        ? clean
        : `${clean} <${userEmail || getSettingString('support_email', 'noreply@cafaas.so')}>`;
    updateSetting('email_from', finalFrom, actorUserId);
  }
  if (input.smtpHost !== undefined) {
    writePrivateSetting('email_smtp_host', input.smtpHost.trim(), actorUserId);
  }
  if (input.smtpPort !== undefined && Number.isFinite(input.smtpPort)) {
    const port = Math.max(1, Math.min(65535, Number(input.smtpPort)));
    writePrivateSetting('email_smtp_port', String(port), actorUserId);
    writePrivateSetting('email_smtp_secure', port === 465 ? 'true' : String(Boolean(input.smtpSecure)), actorUserId);
  } else if (input.smtpSecure !== undefined) {
    writePrivateSetting('email_smtp_secure', String(Boolean(input.smtpSecure)), actorUserId);
  }
  if (input.smtpUser !== undefined) {
    writePrivateSetting('email_smtp_user', input.smtpUser.trim(), actorUserId);
  }
  if (input.clearSmtpPass === true) {
    writePrivateSetting('email_smtp_pass', '', actorUserId);
  } else if (typeof input.smtpPass === 'string' && input.smtpPass.trim().length > 0) {
    // Strip spaces from pasted 16-char Gmail App Passwords
    writePrivateSetting('email_smtp_pass', input.smtpPass.replace(/\s+/g, ''), actorUserId);
  }
  if (input.webhookUrl !== undefined) {
    writePrivateSetting('email_webhook_url', input.webhookUrl.trim(), actorUserId);
  }
  if (typeof input.webhookSecret === 'string' && input.webhookSecret.trim().length > 0) {
    writePrivateSetting('email_webhook_secret', input.webhookSecret.trim(), actorUserId);
  }
  if (typeof input.brevoApiKey === 'string' && input.brevoApiKey.trim().length > 0) {
    writePrivateSetting('email_brevo_api_key', input.brevoApiKey.trim(), actorUserId);
  }
  if (typeof input.resendApiKey === 'string' && input.resendApiKey.trim().length > 0) {
    writePrivateSetting('email_resend_api_key', input.resendApiKey.trim(), actorUserId);
  }
  return getEmailAdminConfig();
}

export type EmailMode = 'admin_queue' | 'webhook' | 'resend' | 'brevo' | 'smtp';

export interface EmailOutboxRow {
  id: string;
  to_email: string;
  from_email: string;
  recipient_name: string | null;
  user_phone: string | null;
  purpose: string;
  subject: string;
  text_body: string;
  html_body: string;
  otp_masked: string | null;
  delivery_mode: string;
  status: 'PENDING' | 'SENT' | 'FAILED' | 'EXPIRED' | 'CANCELLED';
  external_id: string | null;
  error_message: string | null;
  dispatched_by_user_id: string | null;
  dispatched_at: string | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
}

export function maskEmail(email: string): string {
  const clean = email.trim().toLowerCase();
  const [local, domain] = clean.split('@');
  if (!local || !domain) return '***';
  const visible = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function parseFromHeader(fromHeader: string): { name: string; email: string } {
  const m = fromHeader.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  if (m) {
    return { name: m[1].trim() || 'CAFAAS', email: m[2].trim() };
  }
  return { name: 'CAFAAS', email: fromHeader.trim() };
}

export function getActiveEmailMode(): EmailMode {
  const raw = getSettingString('email_mode', config.email.defaultMode);
  if (raw === 'webhook' || raw === 'resend' || raw === 'brevo' || raw === 'smtp') {
    return raw;
  }
  return 'admin_queue';
}

export function getEmailFromAddress(): string {
  return getEffectiveEmailConfig().fromEmail;
}

export function getEmailGatewayStatus() {
  const eff = getEffectiveEmailConfig();
  return {
    mode: eff.mode,
    fromEmail: eff.fromEmail,
    webhookConfigured: Boolean(eff.webhookUrl),
    resendConfigured: Boolean(eff.resendApiKey),
    brevoConfigured: Boolean(eff.brevoApiKey),
    smtpConfigured: Boolean(eff.smtpHost && eff.smtpUser && eff.smtpPass),
  };
}

export function expireOldEmailOtps(): number {
  const db = getDb();
  const now = new Date().toISOString();
  const rows = db
    .prepare(
      `SELECT id, text_body, html_body FROM email_outbox
       WHERE status = 'PENDING' AND expires_at IS NOT NULL AND expires_at < ?`,
    )
    .all(now) as Array<{ id: string; text_body: string; html_body: string }>;

  const stmt = db.prepare(
    `UPDATE email_outbox
     SET status = 'EXPIRED', text_body = ?, html_body = ?, updated_at = ?
     WHERE id = ?`,
  );
  for (const r of rows) {
    stmt.run(scrubOtpFromText(r.text_body), scrubOtpFromText(r.html_body), now, r.id);
  }
  return rows.length;
}

export function scrubPendingEmailOtps(toEmail: string, purpose: string): void {
  const db = getDb();
  const norm = toEmail.trim().toLowerCase();
  const now = new Date().toISOString();
  const rows = db
    .prepare(
      `SELECT id, text_body, html_body FROM email_outbox
       WHERE LOWER(to_email) = ? AND purpose = ? AND status = 'PENDING'`,
    )
    .all(norm, purpose) as Array<{ id: string; text_body: string; html_body: string }>;

  const stmt = db.prepare(
    `UPDATE email_outbox
     SET status = 'SENT', text_body = ?, html_body = ?, dispatched_at = COALESCE(dispatched_at, ?), updated_at = ?
     WHERE id = ?`,
  );
  for (const r of rows) {
    stmt.run(scrubOtpFromText(r.text_body), scrubOtpFromText(r.html_body), now, now, r.id);
  }
}

interface DispatchResult {
  handled: boolean;
  status: 'SENT' | 'FAILED' | 'PENDING';
  externalId: string | null;
  errorMessage: string | null;
}

async function dispatchViaEmailGateway(params: {
  mode: EmailMode;
  fromEmail: string;
  toEmail: string;
  recipientName?: string | null;
  subject: string;
  textBody: string;
  htmlBody: string;
}): Promise<DispatchResult> {
  const eff = getEffectiveEmailConfig();
  try {
    // 0) Google Apps Script / HTTPS Webhook (uses your own Gmail directly, port 443, 0 new accounts!)
    if (params.mode === 'webhook' && eff.webhookUrl) {
      const sender = parseFromHeader(params.fromEmail);
      const res = await fetch(eff.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        redirect: 'follow',
        body: JSON.stringify({
          secret: eff.webhookSecret,
          to: params.toEmail,
          subject: params.subject,
          text: params.textBody,
          html: params.htmlBody,
          fromName: sender.name || 'CAFAAS',
        }),
      });
      const rawText = await res.text();
      let parsed: { ok?: boolean; error?: string; id?: string } = {};
      try {
        parsed = JSON.parse(rawText) as { ok?: boolean; error?: string; id?: string };
      } catch {
        // Apps Script HTML error page (e.g. bad permissions)
        if (!res.ok || rawText.includes('<html') || rawText.includes('<!DOCTYPE')) {
          return {
            handled: true,
            status: 'FAILED',
            externalId: null,
            errorMessage: `Webhook error HTTP ${res.status} (hubi deploy: Execute as Me, Access: Anyone).`,
          };
        }
      }
      if (res.ok && parsed.ok !== false) {
        return {
          handled: true,
          status: 'SENT',
          externalId: parsed.id ?? `GMAIL-SCRIPT-${Date.now()}`,
          errorMessage: null,
        };
      }
      return {
        handled: true,
        status: 'FAILED',
        externalId: null,
        errorMessage: parsed.error ?? `Webhook HTTP ${res.status}`,
      };
    }

    // 1) Resend REST API (free tier: 3,000 emails/month)
    if (params.mode === 'resend' && eff.resendApiKey) {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${eff.resendApiKey}`,
        },
        body: JSON.stringify({
          from: params.fromEmail,
          to: [params.toEmail],
          subject: params.subject,
          text: params.textBody,
          html: params.htmlBody,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
      if (res.ok) {
        return {
          handled: true,
          status: 'SENT',
          externalId: json.id ?? `RESEND-${Date.now()}`,
          errorMessage: null,
        };
      }
      return {
        handled: true,
        status: 'FAILED',
        externalId: null,
        errorMessage: json.message ?? `Resend HTTP ${res.status}`,
      };
    }

    // 2) Brevo REST API (free tier: 300 emails/day)
    if (params.mode === 'brevo' && eff.brevoApiKey) {
      const sender = parseFromHeader(params.fromEmail);
      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'api-key': eff.brevoApiKey,
        },
        body: JSON.stringify({
          sender: { name: sender.name, email: sender.email },
          to: [{ email: params.toEmail, name: params.recipientName || undefined }],
          subject: params.subject,
          textContent: params.textBody,
          htmlContent: params.htmlBody,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { messageId?: string; message?: string };
      if (res.ok) {
        return {
          handled: true,
          status: 'SENT',
          externalId: json.messageId ?? `BREVO-${Date.now()}`,
          errorMessage: null,
        };
      }
      return {
        handled: true,
        status: 'FAILED',
        externalId: null,
        errorMessage: json.message ?? `Brevo HTTP ${res.status}`,
      };
    }

    // 3) Direct SMTP (Gmail App Password, Hostinger, Zoho, etc.)
    if (params.mode === 'smtp' && eff.smtpHost && eff.smtpUser && eff.smtpPass) {
      const transporter = nodemailer.createTransport({
        host: eff.smtpHost,
        port: eff.smtpPort,
        secure: eff.smtpPort === 465 ? true : eff.smtpSecure,
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 15_000,
        auth: {
          user: eff.smtpUser,
          pass: eff.smtpPass,
        },
      });
      const info = await transporter.sendMail({
        from: params.fromEmail,
        to: params.toEmail,
        subject: params.subject,
        text: params.textBody,
        html: params.htmlBody,
      });
      return {
        handled: true,
        status: 'SENT',
        externalId: info.messageId ?? `SMTP-${Date.now()}`,
        errorMessage: null,
      };
    }
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Email gateway error';
    const isSmtpBlocked =
      params.mode === 'smtp' && /timeout|timed out|ECONNREFUSED|ENETUNREACH|ETIMEDOUT/i.test(rawMsg);
    return {
      handled: true,
      status: 'FAILED',
      externalId: null,
      errorMessage: isSmtpBlocked
        ? `Railway Free/Trial wuu xiraa port ${eff.smtpPort} (${rawMsg}). Isla sanduuqan ka dooro "Gmail Apps Script (HTTPS)" ama "Brevo API" (port 443 — wuu shaqeynayaa!), ama u gudub Railway Pro.`
        : rawMsg,
    };
  }

  return { handled: false, status: 'PENDING', externalId: null, errorMessage: null };
}

function getEmailLogoUrl(): string {
  const configured = getSettingString('email_logo_url', '').trim();
  if (configured) return configured;
  return `${config.publicBaseUrl}/brand/cafaas_icon.jpg`;
}

function buildBrandedEmailShell(params: {
  appName: string;
  subtitle: string;
  bodyHtml: string;
  logoUrl: string;
}): string {
  return `<!DOCTYPE html>
<html lang="so">
<body style="margin:0;padding:24px;background:#f4f7f5;font-family:Arial,Helvetica,sans-serif;color:#102a1d;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #d9e6df;">
    <div style="background:#0B6B43;color:#ffffff;padding:18px 24px;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
        <tr>
          <td style="vertical-align:middle;padding-right:12px;">
            <img src="${escapeHtml(params.logoUrl)}" alt="${escapeHtml(params.appName)}" width="44" height="44" style="display:block;width:44px;height:44px;border-radius:10px;border:2px solid rgba(255,255,255,0.35);object-fit:cover;background:#ffffff;" />
          </td>
          <td style="vertical-align:middle;">
            <div style="font-size:20px;font-weight:800;letter-spacing:0.6px;line-height:1.15;">${escapeHtml(params.appName)}</div>
            <div style="font-size:12px;opacity:0.9;margin-top:3px;">${escapeHtml(params.subtitle)}</div>
          </td>
        </tr>
      </table>
    </div>
    <div style="padding:24px;">
      ${params.bodyHtml}
    </div>
    <div style="padding:12px 24px;background:#f7faf8;font-size:12px;color:#6c8276;border-top:1px solid #e7f0eb;">
      — Kooxda ${escapeHtml(params.appName)}
    </div>
  </div>
</body>
</html>`;
}

function buildOtpHtml(params: {
  appName: string;
  greeting: string;
  purposeText: string;
  code: string;
  mins: number;
}): string {
  const bodyHtml = `
      <p style="margin:0 0 12px;font-size:15px;">${escapeHtml(params.greeting)}</p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.5;color:#355244;">
        Koodkaaga OTP ee <strong>${escapeHtml(params.purposeText)}</strong> waa:
      </p>
      <div style="background:#eef7f2;border:1px dashed #0B6B43;border-radius:10px;padding:16px;text-align:center;font-size:32px;font-weight:800;letter-spacing:8px;color:#0B6B43;">
        ${escapeHtml(params.code)}
      </div>
      <p style="margin:18px 0 0;font-size:13px;line-height:1.5;color:#5a7064;">
        Koodkani wuxuu dhacayaa <strong>${params.mins} daqiiqo</strong> gudahood. Ha la wadaagin qof kale.
      </p>`;
  return buildBrandedEmailShell({
    appName: params.appName,
    subtitle: 'Xaqiijinta Amniga Akoonka (OTP)',
    bodyHtml,
    logoUrl: getEmailLogoUrl(),
  });
}

export async function sendEmailOtp(params: {
  toEmail: string;
  recipientName?: string | null;
  userPhone?: string | null;
  code: string;
  purpose: 'login' | 'reset_password' | 'register' | 'driver_register';
  expiresMinutes?: number;
}): Promise<EmailOutboxRow> {
  expireOldEmailOtps();
  const db = getDb();
  const id = randomId();
  const toEmail = params.toEmail.trim().toLowerCase();
  const fromEmail = getEmailFromAddress();
  const mode = getActiveEmailMode();
  const appName = getSettingString('app_name', 'CAFAAS');
  const mins = params.expiresMinutes ?? 10;
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + mins * 60_000).toISOString();
  const greeting = params.recipientName?.trim()
    ? `Salaan ${params.recipientName.trim()},`
    : 'Salaan,';

  const purposeText =
    params.purpose === 'reset_password'
      ? 'codsiga dib-u-dejinta furaha sirta ah (Forgot Password)'
      : params.purpose === 'driver_register'
        ? 'xaqiijinta diiwaangelinta darawalka'
        : params.purpose === 'register'
          ? 'xaqiijinta abuurista akoonkaaga cusub'
          : 'soo galitaanka akoonkaaga';

  const subject =
    params.purpose === 'reset_password'
      ? `${appName} — Koodka Dib-u-dejinta Furaha (OTP)`
      : `${appName} — Koodkaaga Xaqiijinta (OTP)`;

  const textBody =
    `${greeting}\n\n` +
    `${appName} — Koodkaaga OTP ee ${purposeText}:\n\n` +
    `${params.code}\n\n` +
    `Koodkani wuxuu dhacayaa ${mins} daqiiqo gudahood. Ha la wadaagin qof kale.\n` +
    `— ${appName}`;

  const htmlBody = buildOtpHtml({ appName, greeting, purposeText, code: params.code, mins });
  const otpMasked = `${params.code.slice(0, 2)}••••`;

  const dispatched = await dispatchViaEmailGateway({
    mode,
    fromEmail,
    toEmail,
    recipientName: params.recipientName ?? null,
    subject,
    textBody,
    htmlBody,
  });

  const status = dispatched.handled ? dispatched.status : 'PENDING';
  const storedText = status === 'SENT' ? scrubOtpFromText(textBody) : textBody;
  const storedHtml = status === 'SENT' ? scrubOtpFromText(htmlBody) : htmlBody;
  const dispatchedAt = status === 'SENT' ? nowIso : null;

  if (!dispatched.handled && config.nodeEnv !== 'test') {
    console.log(`[CAFAAS EMAIL OTP QUEUED] -> ${maskEmail(toEmail)} (${params.purpose})`);
  }

  db.prepare(
    `INSERT INTO email_outbox
      (id, to_email, from_email, recipient_name, user_phone, purpose, subject, text_body, html_body, otp_masked, delivery_mode, status, external_id, error_message, dispatched_at, expires_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    toEmail,
    fromEmail,
    params.recipientName ?? null,
    params.userPhone ?? null,
    params.purpose,
    subject,
    storedText,
    storedHtml,
    otpMasked,
    mode,
    status,
    dispatched.externalId,
    dispatched.errorMessage,
    dispatchedAt,
    expiresAt,
    nowIso,
    nowIso,
  );

  const createdRow = db
    .prepare('SELECT * FROM email_outbox WHERE id = ?')
    .get(id) as unknown as EmailOutboxRow;
  if (createdRow.status === 'PENDING') {
    emitOtpQueued({ channel: 'email', id, purpose: params.purpose, createdAt: nowIso });
  }
  return createdRow;
}

export async function sendEmailNotice(params: {
  toEmail: string;
  recipientName?: string | null;
  userPhone?: string | null;
  purpose: string;
  subject: string;
  textBody: string;
}): Promise<EmailOutboxRow> {
  const db = getDb();
  const id = randomId();
  const toEmail = params.toEmail.trim().toLowerCase();
  const fromEmail = getEmailFromAddress();
  const mode = getActiveEmailMode();
  const appName = getSettingString('app_name', 'CAFAAS');
  const nowIso = new Date().toISOString();
  const htmlBody = buildBrandedEmailShell({
    appName,
    subtitle: 'Ogeysiis Rasmi ah',
    bodyHtml: `<p style="font-size:14px;line-height:1.6;margin:0;color:#274235;">${escapeHtml(params.textBody).replace(/\n/g, '<br/>')}</p>`,
    logoUrl: getEmailLogoUrl(),
  });

  const dispatched = await dispatchViaEmailGateway({
    mode,
    fromEmail,
    toEmail,
    recipientName: params.recipientName ?? null,
    subject: params.subject,
    textBody: params.textBody,
    htmlBody,
  });

  const status = dispatched.handled ? dispatched.status : 'PENDING';
  const dispatchedAt = status === 'SENT' ? nowIso : null;

  db.prepare(
    `INSERT INTO email_outbox
      (id, to_email, from_email, recipient_name, user_phone, purpose, subject, text_body, html_body, otp_masked, delivery_mode, status, external_id, error_message, dispatched_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    toEmail,
    fromEmail,
    params.recipientName ?? null,
    params.userPhone ?? null,
    params.purpose,
    params.subject,
    params.textBody,
    htmlBody,
    mode,
    status,
    dispatched.externalId,
    dispatched.errorMessage,
    dispatchedAt,
    nowIso,
    nowIso,
  );

  const noticeRow = db
    .prepare('SELECT * FROM email_outbox WHERE id = ?')
    .get(id) as unknown as EmailOutboxRow;
  if (noticeRow.status === 'PENDING') {
    emitOtpQueued({ channel: 'email', id, purpose: params.purpose, createdAt: nowIso });
  }
  return noticeRow;
}
