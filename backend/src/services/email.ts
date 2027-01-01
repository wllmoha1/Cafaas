import nodemailer from 'nodemailer';
import { config } from '../config.js';
import { getDb } from '../db/database.js';
import { randomId } from '../utils/crypto.js';
import { getSettingString } from './settings.js';
import { scrubOtpFromText } from './whatsapp.js';
import { emitOtpQueued } from './otpEvents.js';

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
  const configured = getSettingString('email_from', '').trim();
  const fallbackEmail =
    config.email.smtpUser.trim() || getSettingString('support_email', 'noreply@cafaas.so').trim();
  if (!configured) return config.email.from || `CAFAAS <${fallbackEmail}>`;
  // Avoid nodemailer "Invalid sender" if only a display name like "CAFAAS" is configured
  if (!configured.includes('@')) return `${configured} <${fallbackEmail}>`;
  return configured;
}

export function getEmailGatewayStatus() {
  return {
    mode: getActiveEmailMode(),
    fromEmail: getEmailFromAddress(),
    webhookConfigured: Boolean(config.email.webhookUrl),
    resendConfigured: Boolean(config.email.resendApiKey),
    brevoConfigured: Boolean(config.email.brevoApiKey),
    smtpConfigured: Boolean(config.email.smtpHost && config.email.smtpUser && config.email.smtpPass),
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
  try {
    // 0) Google Apps Script / HTTPS Webhook (uses your own Gmail directly, port 443, 0 new accounts!)
    if (params.mode === 'webhook' && config.email.webhookUrl) {
      const sender = parseFromHeader(params.fromEmail);
      const res = await fetch(config.email.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        redirect: 'follow',
        body: JSON.stringify({
          secret: config.email.webhookSecret,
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
    if (params.mode === 'resend' && config.email.resendApiKey) {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.email.resendApiKey}`,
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
    if (params.mode === 'brevo' && config.email.brevoApiKey) {
      const sender = parseFromHeader(params.fromEmail);
      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'api-key': config.email.brevoApiKey,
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
    if (params.mode === 'smtp' && config.email.smtpHost && config.email.smtpUser && config.email.smtpPass) {
      const transporter = nodemailer.createTransport({
        host: config.email.smtpHost,
        port: config.email.smtpPort,
        secure: config.email.smtpSecure,
        auth: {
          user: config.email.smtpUser,
          pass: config.email.smtpPass,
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
    return {
      handled: true,
      status: 'FAILED',
      externalId: null,
      errorMessage: err instanceof Error ? err.message : 'Email gateway error',
    };
  }

  return { handled: false, status: 'PENDING', externalId: null, errorMessage: null };
}

function buildOtpHtml(params: {
  appName: string;
  greeting: string;
  purposeText: string;
  code: string;
  mins: number;
}): string {
  return `<!DOCTYPE html>
<html lang="so">
<body style="margin:0;padding:24px;background:#f4f7f5;font-family:Arial,Helvetica,sans-serif;color:#102a1d;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #d9e6df;">
    <div style="background:#0B6B43;color:#ffffff;padding:20px 24px;">
      <div style="font-size:20px;font-weight:700;letter-spacing:0.6px;">${escapeHtml(params.appName)}</div>
      <div style="font-size:12px;opacity:0.88;margin-top:4px;">Xaqiijinta Amniga Akoonka (OTP)</div>
    </div>
    <div style="padding:24px;">
      <p style="margin:0 0 12px;font-size:15px;">${escapeHtml(params.greeting)}</p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.5;color:#355244;">
        Koodkaaga OTP ee <strong>${escapeHtml(params.purposeText)}</strong> waa:
      </p>
      <div style="background:#eef7f2;border:1px dashed #0B6B43;border-radius:10px;padding:16px;text-align:center;font-size:32px;font-weight:800;letter-spacing:8px;color:#0B6B43;">
        ${escapeHtml(params.code)}
      </div>
      <p style="margin:18px 0 0;font-size:13px;line-height:1.5;color:#5a7064;">
        Koodkani wuxuu dhacayaa <strong>${params.mins} daqiiqo</strong> gudahood. Ha la wadaagin qof kale.
      </p>
    </div>
    <div style="padding:12px 24px;background:#f7faf8;font-size:12px;color:#6c8276;border-top:1px solid #e7f0eb;">
      — Kooxda ${escapeHtml(params.appName)}
    </div>
  </div>
</body>
</html>`;
}

export async function sendEmailOtp(params: {
  toEmail: string;
  recipientName?: string | null;
  userPhone?: string | null;
  code: string;
  purpose: 'login' | 'reset_password' | 'driver_register';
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
  const htmlBody = `<div style="font-family:Arial,sans-serif;padding:20px;color:#102a1d;max-width:520px;border:1px solid #d9e6df;border-radius:12px;"><h3 style="margin:0 0 10px;color:#0B6B43;">${escapeHtml(appName)}</h3><p style="font-size:14px;line-height:1.5;margin:0;">${escapeHtml(params.textBody).replace(/\n/g, '<br/>')}</p></div>`;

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
