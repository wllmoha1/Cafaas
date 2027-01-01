import { config } from '../config.js';
import { getDb } from '../db/database.js';
import { normalizePhone, randomId } from '../utils/crypto.js';
import { getSettingString } from './settings.js';
import { emitOtpQueued } from './otpEvents.js';
import {
  canEmbeddedSendNow,
  getEmbeddedWhatsappStatus,
  isEmbeddedWhatsappConnected,
  sendEmbeddedWhatsappText,
  type EmbeddedSendError,
} from './whatsappEmbedded.js';

export type WhatsappMode =
  | 'admin_queue'
  | 'embedded_qr'
  | 'cloud_api'
  | 'ultramsg'
  | 'greenapi'
  | 'evolution'
  | 'webhook';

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

export function getActiveWhatsappMode(): WhatsappMode {
  const raw = getSettingString('whatsapp_mode', config.whatsapp.defaultMode);
  if (
    raw === 'embedded_qr' ||
    raw === 'cloud_api' ||
    raw === 'ultramsg' ||
    raw === 'greenapi' ||
    raw === 'evolution' ||
    raw === 'webhook'
  ) {
    return raw;
  }
  return 'admin_queue';
}

export function getWhatsappGatewayStatus() {
  const embedded = getEmbeddedWhatsappStatus();
  return {
    mode: getActiveWhatsappMode(),
    senderPhone: getWhatsappSenderPhone(),
    embeddedConfigured: embedded.connected,
    embeddedState: embedded.state,
    embeddedPhone: embedded.phone,
    cloudApiConfigured: Boolean(config.whatsapp.phoneNumberId && config.whatsapp.accessToken),
    ultramsgConfigured: Boolean(config.whatsapp.ultramsgInstanceId && config.whatsapp.ultramsgToken),
    greenApiConfigured: Boolean(config.whatsapp.greenApiInstanceId && config.whatsapp.greenApiToken),
    evolutionConfigured: Boolean(
      config.whatsapp.evolutionBaseUrl &&
        config.whatsapp.evolutionInstance &&
        config.whatsapp.evolutionApiKey,
    ),
    webhookConfigured: Boolean(config.whatsapp.webhookUrl),
  };
}

export function getWhatsappSenderPhone(): string {
  const configured = getSettingString('whatsapp_sender_phone', '').trim();
  const supportWa = getSettingString('support_whatsapp', '').trim();
  return normalizePhone(configured || supportWa || config.whatsapp.senderPhone);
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

interface DispatchResult {
  handled: boolean;
  status: 'SENT' | 'FAILED' | 'PENDING';
  externalId: string | null;
  errorMessage: string | null;
}

/**
 * Dispatches a WhatsApp text message automatically (zero-tap) via whichever
 * server-side gateway is configured in `whatsapp_mode` + environment variables.
 */
async function dispatchViaGateway(params: {
  mode: WhatsappMode;
  fromPhone: string;
  toPhone: string;
  recipientName?: string | null;
  purpose: string;
  message: string;
}): Promise<DispatchResult> {
  const toDigits = params.toPhone.replace(/\D/g, '');
  const appName = getSettingString('app_name', 'CAFAAS');

  try {
    // 0) Embedded 24/7 Cloud QR (Baileys running directly inside this server — PC can be OFF!)
    if (params.mode === 'embedded_qr') {
      if (!isEmbeddedWhatsappConnected() || !canEmbeddedSendNow()) {
        // Leave PENDING so it auto-drains immediately once QR connects or rate window resets
        return { handled: false, status: 'PENDING', externalId: null, errorMessage: null };
      }
      try {
        const sent = await sendEmbeddedWhatsappText(params.toPhone, params.message);
        return {
          handled: true,
          status: 'SENT',
          externalId: sent.externalId,
          errorMessage: null,
        };
      } catch (err) {
        const e = err as EmbeddedSendError;
        if (e.permanent) {
          return {
            handled: true,
            status: 'FAILED',
            externalId: null,
            errorMessage: e.message,
          };
        }
        return {
          handled: false,
          status: 'PENDING',
          externalId: null,
          errorMessage: e.message,
        };
      }
    }

    // 1) Official Meta WhatsApp Cloud API
    if (
      params.mode === 'cloud_api' &&
      config.whatsapp.phoneNumberId &&
      config.whatsapp.accessToken
    ) {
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
          text: { body: params.message },
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        messages?: Array<{ id?: string }>;
        error?: { message?: string };
      };
      if (res.ok) {
        return {
          handled: true,
          status: 'SENT',
          externalId: json.messages?.[0]?.id ?? `WA-CLOUD-${Date.now()}`,
          errorMessage: null,
        };
      }
      return {
        handled: true,
        status: 'FAILED',
        externalId: null,
        errorMessage: json.error?.message ?? `Cloud API HTTP ${res.status}`,
      };
    }

    // 2) UltraMsg (link personal +252619232487 via QR code -> zero-tap send!)
    if (
      params.mode === 'ultramsg' &&
      config.whatsapp.ultramsgInstanceId &&
      config.whatsapp.ultramsgToken
    ) {
      const url = `https://api.ultramsg.com/${config.whatsapp.ultramsgInstanceId}/messages/chat`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: config.whatsapp.ultramsgToken,
          to: params.toPhone,
          body: params.message,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { id?: string | number; sent?: string; error?: string };
      if (res.ok && String(json.sent ?? 'true') !== 'false') {
        return {
          handled: true,
          status: 'SENT',
          externalId: String(json.id ?? `UM-${Date.now()}`),
          errorMessage: null,
        };
      }
      return {
        handled: true,
        status: 'FAILED',
        externalId: null,
        errorMessage: json.error ?? `UltraMsg HTTP ${res.status}`,
      };
    }

    // 3) Green API (link personal +252619232487 via QR code -> zero-tap send!)
    if (
      params.mode === 'greenapi' &&
      config.whatsapp.greenApiInstanceId &&
      config.whatsapp.greenApiToken
    ) {
      const base = config.whatsapp.greenApiUrl.replace(/\/+$/, '');
      const url = `${base}/waInstance${config.whatsapp.greenApiInstanceId}/sendMessage/${config.whatsapp.greenApiToken}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chatId: `${toDigits}@c.us`,
          message: params.message,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { idMessage?: string; message?: string };
      if (res.ok && json.idMessage) {
        return {
          handled: true,
          status: 'SENT',
          externalId: json.idMessage,
          errorMessage: null,
        };
      }
      return {
        handled: true,
        status: 'FAILED',
        externalId: null,
        errorMessage: json.message ?? `Green API HTTP ${res.status}`,
      };
    }

    // 4) Evolution API (self-hosted QR-linked WhatsApp gateway -> zero-tap send!)
    if (
      params.mode === 'evolution' &&
      config.whatsapp.evolutionBaseUrl &&
      config.whatsapp.evolutionInstance &&
      config.whatsapp.evolutionApiKey
    ) {
      const base = config.whatsapp.evolutionBaseUrl.replace(/\/+$/, '');
      const url = `${base}/message/sendText/${encodeURIComponent(config.whatsapp.evolutionInstance)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: config.whatsapp.evolutionApiKey,
        },
        body: JSON.stringify({
          number: toDigits,
          text: params.message,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { key?: { id?: string }; message?: string };
      if (res.ok) {
        return {
          handled: true,
          status: 'SENT',
          externalId: json.key?.id ?? `EVO-${Date.now()}`,
          errorMessage: null,
        };
      }
      return {
        handled: true,
        status: 'FAILED',
        externalId: null,
        errorMessage: json.message ?? `Evolution HTTP ${res.status}`,
      };
    }

    // 5) Generic HTTP Webhook Gateway
    if (params.mode === 'webhook' && config.whatsapp.webhookUrl) {
      const res = await fetch(config.whatsapp.webhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(config.whatsapp.webhookToken
            ? { Authorization: `Bearer ${config.whatsapp.webhookToken}` }
            : {}),
        },
        body: JSON.stringify({
          from: params.fromPhone,
          to: params.toPhone,
          toDigits,
          recipientName: params.recipientName ?? null,
          purpose: params.purpose,
          message: params.message,
          appName,
        }),
      });
      const txt = await res.text();
      if (res.ok) {
        return {
          handled: true,
          status: 'SENT',
          externalId: `WA-WH-${Date.now()}`,
          errorMessage: null,
        };
      }
      return {
        handled: true,
        status: 'FAILED',
        externalId: null,
        errorMessage: `Webhook HTTP ${res.status}: ${txt.slice(0, 200)}`,
      };
    }
  } catch (err) {
    return {
      handled: true,
      status: 'FAILED',
      externalId: null,
      errorMessage: err instanceof Error ? err.message : 'WhatsApp gateway error',
    };
  }

  return { handled: false, status: 'PENDING', externalId: null, errorMessage: null };
}

export async function sendWhatsAppOtp(params: {
  toPhone: string;
  recipientName?: string | null;
  code: string;
  purpose: 'login' | 'reset_password' | 'register' | 'driver_register';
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
        : params.purpose === 'register'
          ? 'xaqiijinta abuurista akoonkaaga cusub'
          : 'soo galitaanka akoonkaaga';

  const message =
    `${greeting}\n\n` +
    `*${appName}* — Koodkaaga OTP ee ${purposeText}:\n\n` +
    `*${params.code}*\n\n` +
    `Koodkani wuxuu dhacayaa ${mins} daqiiqo gudahood. Ha la wadaagin qof kale.\n` +
    `— ${appName} (${fromPhone})`;

  const otpMasked = `${params.code.slice(0, 2)}••••`;
  const waLink = buildWaMeLink(toPhone, message);

  const dispatched = await dispatchViaGateway({
    mode,
    fromPhone,
    toPhone,
    recipientName: params.recipientName ?? null,
    purpose: params.purpose,
    message,
  });

  const status = dispatched.handled ? dispatched.status : 'PENDING';
  const storedMessage = status === 'SENT' ? scrubOtpFromText(message) : message;
  const storedWaLink = status === 'SENT' ? null : waLink;
  const dispatchedAt = status === 'SENT' ? nowIso : null;

  if (!dispatched.handled && config.nodeEnv !== 'test') {
    console.log(`[CAFAAS WA OTP QUEUED:${fromPhone}] -> ${toPhone} (${params.purpose})`);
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
    dispatched.externalId,
    dispatched.errorMessage,
    dispatchedAt,
    expiresAt,
    nowIso,
    nowIso,
  );

  const createdRow = db
    .prepare('SELECT * FROM whatsapp_outbox WHERE id = ?')
    .get(id) as unknown as WhatsappOutboxRow;
  if (createdRow.status === 'PENDING') {
    emitOtpQueued({ channel: 'whatsapp', id, purpose: params.purpose, createdAt: nowIso });
  }
  return createdRow;
}

export async function sendWhatsAppNotice(params: {
  toPhone: string;
  recipientName?: string | null;
  purpose: string;
  message: string;
}): Promise<WhatsappOutboxRow> {
  const db = getDb();
  const id = randomId();
  const toPhone = normalizePhone(params.toPhone);
  const fromPhone = getWhatsappSenderPhone();
  const mode = getActiveWhatsappMode();
  const nowIso = new Date().toISOString();
  const waLink = buildWaMeLink(toPhone, params.message);

  const dispatched = await dispatchViaGateway({
    mode,
    fromPhone,
    toPhone,
    recipientName: params.recipientName ?? null,
    purpose: params.purpose,
    message: params.message,
  });

  const status = dispatched.handled ? dispatched.status : 'PENDING';
  const dispatchedAt = status === 'SENT' ? nowIso : null;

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
    dispatched.externalId,
    dispatched.errorMessage,
    dispatchedAt,
    nowIso,
    nowIso,
  );

  const noticeRow = db
    .prepare('SELECT * FROM whatsapp_outbox WHERE id = ?')
    .get(id) as unknown as WhatsappOutboxRow;
  if (noticeRow.status === 'PENDING') {
    emitOtpQueued({ channel: 'whatsapp', id, purpose: params.purpose, createdAt: nowIso });
  }
  return noticeRow;
}

let drainRunning = false;

export async function drainPendingEmbeddedWhatsapp(): Promise<{ sent: number; failed: number }> {
  if (drainRunning || !isEmbeddedWhatsappConnected()) {
    return { sent: 0, failed: 0 };
  }
  if (getActiveWhatsappMode() !== 'embedded_qr') {
    return { sent: 0, failed: 0 };
  }
  drainRunning = true;
  let sent = 0;
  let failed = 0;
  try {
    expireOldWhatsappOtps();
    const db = getDb();
    const pending = db
      .prepare(
        `SELECT id, to_phone, message FROM whatsapp_outbox
         WHERE status = 'PENDING' ORDER BY created_at ASC LIMIT 20`,
      )
      .all() as Array<{ id: string; to_phone: string; message: string }>;

    for (let i = 0; i < pending.length; i++) {
      if (!isEmbeddedWhatsappConnected() || !canEmbeddedSendNow()) break;
      const item = pending[i];
      const nowIso = new Date().toISOString();
      try {
        const res = await sendEmbeddedWhatsappText(item.to_phone, item.message);
        db.prepare(
          `UPDATE whatsapp_outbox
           SET status = 'SENT', message = ?, wa_link = NULL, external_id = ?,
               error_message = NULL, dispatched_at = ?, updated_at = ?
           WHERE id = ?`,
        ).run(scrubOtpFromText(item.message), res.externalId, nowIso, nowIso, item.id);
        sent += 1;
        if (i < pending.length - 1) {
          await new Promise((r) => setTimeout(r, 2500));
        }
      } catch (err) {
        const e = err as EmbeddedSendError;
        if (e.permanent) {
          db.prepare(
            `UPDATE whatsapp_outbox
             SET status = 'FAILED', error_message = ?, message = ?, wa_link = NULL, updated_at = ?
             WHERE id = ?`,
          ).run(e.message.slice(0, 400), scrubOtpFromText(item.message), nowIso, item.id);
          failed += 1;
        }
      }
    }
  } finally {
    drainRunning = false;
  }
  return { sent, failed };
}
