import { config } from '../config.js';
import { getDb } from '../db/database.js';
import { normalizePhone, randomId } from '../utils/crypto.js';
import { getSettingString } from './settings.js';

export interface WhatsappOutboxRow {
  id: string;
  to_phone: string;
  from_phone: string;
  recipient_name: string | null;
  purpose: string;
  message: string;
  otp_masked: string | null;
  delivery_mode: string;
  status: 'PENDING' | 'SENT' | 'FAILED' | 'EXPIRED' | 'CANCELLED';
  wa_link: string | null;
  external_id: string | null;
  error_message: string | null;
  dispatched_by_user_id: string | null;
  dispatched_at: string | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
}

export function buildWaMeLink(toPhone: string, message: string): string {
  const digits = normalizePhone(toPhone).replace(/\D/g, '');
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export function scrubOtpFromText(text: string): string {
  return text.replace(/\b\d{6}\b/g, '••••••');
}

export function getActiveWhatsappMode(): 'admin_queue' | 'cloud_api' | 'webhook' {
  const raw = getSettingString('whatsapp_mode', config.whatsapp.defaultMode);
  if (raw === 'cloud_api' || raw === 'webhook') return raw;
  return 'admin_queue';
}

export function getWhatsappSenderPhone(): string {
  return normalizePhone(
    getSettingString('whatsapp_sender_phone', config.whatsapp.senderPhone),
  );
}

export function expireOldWhatsappOtps(): number {
  const db = getDb();
  const now = new Date().toISOString();
  const rows = db
    .prepare(
      `SELECT id, message FROM whatsapp_outbox
       WHERE status = 'PENDING' AND expires_at IS NOT NULL AND expires_at < ?`,
    )
    .all(now) as Array<{ id: string; message: string }>;

  const stmt = db.prepare(
    `UPDATE whatsapp_outbox
     SET status = 'EXPIRED', message = ?, wa_link = NULL, updated_at = ?
     WHERE id = ?`,
  );
  for (const r of rows) {
    stmt.run(scrubOtpFromText(r.message), now, r.id);
  }
  return rows.length;
}

export function scrubPendingWhatsappOtps(toPhone: string, purpose: string): void {
  const db = getDb();
  const norm = normalizePhone(toPhone);
  const now = new Date().toISOString();
  const rows = db
    .prepare(
      `SELECT id, message FROM whatsapp_outbox
       WHERE to_phone = ? AND purpose = ? AND status = 'PENDING'`,
    )
    .all(norm, purpose) as Array<{ id: string; message: string }>;

  const stmt = db.prepare(
    `UPDATE whatsapp_outbox
     SET status = 'SENT', message = ?, wa_link = NULL, dispatched_at = COALESCE(dispatched_at, ?), updated_at = ?
     WHERE id = ?`,
  );
  for (const r of rows) {
    stmt.run(scrubOtpFromText(r.message), now, now, r.id);
  }
}

export async function sendWhatsAppOtp(params: {
  toPhone: string;
  recipientName?: string | null;
  code: string;
  purpose: 'login' | 'reset_password' | 'driver_register';
  expiresMinutes?: number;
}): Promise<WhatsappOutboxRow> {
  expireOldWhatsappOtps();
  const db = getDb();
  const id = randomId();
  const toPhone = normalizePhone(params.toPhone);
  const fromPhone = getWhatsappSenderPhone();
  const mode = getActiveWhatsappMode();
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

  const message =
    `${greeting}\n\n` +
    `*${appName}* — Koodkaaga OTP ee ${purposeText}:\n\n` +
    `*${params.code}*\n\n` +
    `Koodkani wuxuu dhacayaa ${mins} daqiiqo gudahood. Ha la wadaagin qof kale.\n` +
    `— ${appName} (${fromPhone})`;

  const otpMasked = `${params.code.slice(0, 2)}••••`;
  const waLink = buildWaMeLink(toPhone, message);

  let status: WhatsappOutboxRow['status'] = 'PENDING';
  let externalId: string | null = null;
  let errorMessage: string | null = null;
  let storedMessage = message;
  let storedWaLink: string | null = waLink;
  let dispatchedAt: string | null = null;

  // 1) Official Meta WhatsApp Cloud API (zero-tap automatic server send)
  if (
    mode === 'cloud_api' &&
    config.whatsapp.phoneNumberId &&
    config.whatsapp.accessToken
  ) {
    try {
      const toDigits = toPhone.replace(/\D/g, '');
      const url = `${config.whatsapp.cloudApiUrl.replace(/\/+$/, '')}/${config.whatsapp.phoneNumberId}/messages`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.whatsapp.accessToken}`,
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: toDigits,
          type: 'text',
          text: { body: message },
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        messages?: Array<{ id?: string }>;
        error?: { message?: string };
      };
      if (res.ok) {
        status = 'SENT';
        externalId = json.messages?.[0]?.id ?? `WA-CLOUD-${Date.now()}`;
        dispatchedAt = nowIso;
        storedMessage = scrubOtpFromText(message);
        storedWaLink = null;
      } else {
        status = 'FAILED';
        errorMessage = json.error?.message ?? `Cloud API HTTP ${res.status}`;
      }
    } catch (err) {
      status = 'FAILED';
      errorMessage = err instanceof Error ? err.message : 'WhatsApp Cloud API error';
    }
  }
  // 2) Linked personal-number HTTP Webhook Gateway (UltraMsg / Green API / Evolution API / custom)
  else if (mode === 'webhook' && config.whatsapp.webhookUrl) {
    try {
      const res = await fetch(config.whatsapp.webhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(config.whatsapp.webhookToken
            ? { Authorization: `Bearer ${config.whatsapp.webhookToken}` }
            : {}),
        },
        body: JSON.stringify({
          from: fromPhone,
          to: toPhone,
          toDigits: toPhone.replace(/\D/g, ''),
          recipientName: params.recipientName ?? null,
          purpose: params.purpose,
          message,
          appName,
        }),
      });
      const txt = await res.text();
      if (res.ok) {
        status = 'SENT';
        externalId = `WA-WH-${Date.now()}`;
        dispatchedAt = nowIso;
        storedMessage = scrubOtpFromText(message);
        storedWaLink = null;
      } else {
        status = 'FAILED';
        errorMessage = `Webhook HTTP ${res.status}: ${txt.slice(0, 200)}`;
      }
    } catch (err) {
      status = 'FAILED';
      errorMessage = err instanceof Error ? err.message : 'WhatsApp webhook error';
    }
  }
  // 3) Admin Queue (Admin's mobile app / web panel dispatches personally from +252619232487)
  else {
    status = 'PENDING';
    if (config.nodeEnv !== 'test') {
      console.log(`[CAFAAS WA OTP QUEUED:${fromPhone}] -> ${toPhone} (${params.purpose})`);
    }
  }

  db.prepare(
    `INSERT INTO whatsapp_outbox
      (id, to_phone, from_phone, recipient_name, purpose, message, otp_masked, delivery_mode, status, wa_link, external_id, error_message, dispatched_at, expires_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    toPhone,
    fromPhone,
    params.recipientName ?? null,
    params.purpose,
    storedMessage,
    otpMasked,
    mode,
    status,
    storedWaLink,
    externalId,
    errorMessage,
    dispatchedAt,
    expiresAt,
    nowIso,
    nowIso,
  );

  return db
    .prepare('SELECT * FROM whatsapp_outbox WHERE id = ?')
    .get(id) as unknown as WhatsappOutboxRow;
}

export async function sendWhatsAppNotice(params: {
  toPhone: string;
  recipientName?: string | null;
  purpose: string;
  message: string;
}): Promise<void> {
  const db = getDb();
  const id = randomId();
  const toPhone = normalizePhone(params.toPhone);
  const fromPhone = getWhatsappSenderPhone();
  const mode = getActiveWhatsappMode();
  const nowIso = new Date().toISOString();
  const waLink = buildWaMeLink(toPhone, params.message);

  let status: WhatsappOutboxRow['status'] = 'PENDING';
  let externalId: string | null = null;
  let errorMessage: string | null = null;
  let dispatchedAt: string | null = null;

  if (mode === 'cloud_api' && config.whatsapp.phoneNumberId && config.whatsapp.accessToken) {
    try {
      const url = `${config.whatsapp.cloudApiUrl.replace(/\/+$/, '')}/${config.whatsapp.phoneNumberId}/messages`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.whatsapp.accessToken}`,
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: toPhone.replace(/\D/g, ''),
          type: 'text',
          text: { body: params.message },
        }),
      });
      if (res.ok) {
        status = 'SENT';
        externalId = `WA-CLOUD-${Date.now()}`;
        dispatchedAt = nowIso;
      } else {
        status = 'FAILED';
        errorMessage = `HTTP ${res.status}`;
      }
    } catch (err) {
      status = 'FAILED';
      errorMessage = err instanceof Error ? err.message : 'Cloud API error';
    }
  } else if (mode === 'webhook' && config.whatsapp.webhookUrl) {
    try {
      const res = await fetch(config.whatsapp.webhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(config.whatsapp.webhookToken
            ? { Authorization: `Bearer ${config.whatsapp.webhookToken}` }
            : {}),
        },
        body: JSON.stringify({
          from: fromPhone,
          to: toPhone,
          toDigits: toPhone.replace(/\D/g, ''),
          purpose: params.purpose,
          message: params.message,
        }),
      });
      if (res.ok) {
        status = 'SENT';
        externalId = `WA-WH-${Date.now()}`;
        dispatchedAt = nowIso;
      } else {
        status = 'FAILED';
        errorMessage = `HTTP ${res.status}`;
      }
    } catch (err) {
      status = 'FAILED';
      errorMessage = err instanceof Error ? err.message : 'Webhook error';
    }
  }

  db.prepare(
    `INSERT INTO whatsapp_outbox
      (id, to_phone, from_phone, recipient_name, purpose, message, otp_masked, delivery_mode, status, wa_link, external_id, error_message, dispatched_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    toPhone,
    fromPhone,
    params.recipientName ?? null,
    params.purpose,
    params.message,
    mode,
    status,
    status === 'PENDING' ? waLink : null,
    externalId,
    errorMessage,
    dispatchedAt,
    nowIso,
    nowIso,
  );
}
