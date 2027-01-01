import crypto from 'node:crypto';
import { config } from '../config.js';
import { getDb } from '../db/database.js';
import { normalizePhone, randomId } from '../utils/crypto.js';
import { getSettingString, updateSetting } from './settings.js';
import { emitOtpQueued } from './otpEvents.js';
import { readPrivateSetting, writePrivateSetting } from './privateSettings.js';
import { scrubOtpFromText } from './whatsapp.js';

export type SmsMode = 'sandbox' | 'sim_gateway' | 'textbee' | 'live';

export interface SendSmsInput {
  toPhone: string;
  message: string;
  template: string;
  relatedTicketId?: string | null;
  simSlot?: number;
}

export interface SmsRecord {
  id: string;
  to_phone: string;
  message: string;
  template: string;
  provider_mode: string;
  status: string;
  external_id: string | null;
  error_message: string | null;
  related_ticket_id: string | null;
  sim_slot?: number;
  sent_at?: string | null;
  created_at: string;
}

export interface SimDeviceHeartbeat {
  deviceName: string;
  battery: number | null;
  charging: boolean;
  simInfo: string;
  simSlot: number;
  appVersion: string;
  lastSeenAt: string;
}

let lastDeviceHeartbeat: SimDeviceHeartbeat | null = null;
let simSentCounter = 0;
let simFailedCounter = 0;

export function recordSimDeviceHeartbeat(patch: Partial<SimDeviceHeartbeat>): SimDeviceHeartbeat {
  lastDeviceHeartbeat = {
    deviceName: String(patch.deviceName ?? lastDeviceHeartbeat?.deviceName ?? 'Android SIM Phone').slice(0, 80),
    battery:
      patch.battery !== undefined && patch.battery !== null && Number.isFinite(Number(patch.battery))
        ? Math.max(0, Math.min(100, Math.round(Number(patch.battery))))
        : (lastDeviceHeartbeat?.battery ?? null),
    charging: patch.charging ?? lastDeviceHeartbeat?.charging ?? false,
    simInfo: String(patch.simInfo ?? lastDeviceHeartbeat?.simInfo ?? '').slice(0, 120),
    simSlot:
      patch.simSlot !== undefined && (Number(patch.simSlot) === 1 || Number(patch.simSlot) === 2)
        ? Number(patch.simSlot)
        : (lastDeviceHeartbeat?.simSlot ?? 0),
    appVersion: String(patch.appVersion ?? lastDeviceHeartbeat?.appVersion ?? '1.0.0').slice(0, 24),
    lastSeenAt: new Date().toISOString(),
  };
  return lastDeviceHeartbeat;
}

export function incrementSimStats(sent: boolean): void {
  if (sent) simSentCounter += 1;
  else simFailedCounter += 1;
}

export function isSimDeviceOnline(): boolean {
  if (!lastDeviceHeartbeat?.lastSeenAt) return false;
  const ageMs = Date.now() - Date.parse(lastDeviceHeartbeat.lastSeenAt);
  return Number.isFinite(ageMs) && ageMs >= 0 && ageMs < 45_000;
}

export function getActiveSmsMode(): SmsMode {
  const raw = getSettingString('sms_mode', config.sms.defaultMode);
  if (raw === 'sim_gateway' || raw === 'textbee' || raw === 'live') {
    return raw;
  }
  return 'sandbox';
}

export function getStoredSimGatewayKey(): string {
  return readPrivateSetting('sms_sim_gateway_key') || config.sms.simGatewayKey || '';
}

export function generateNewSimGatewayKey(actorUserId?: string | null): string {
  const key = `cafaas_sms_${crypto.randomBytes(18).toString('hex')}`;
  writePrivateSetting('sms_sim_gateway_key', key, actorUserId);
  return key;
}

function maskKeyPreview(key: string): string | null {
  if (!key) return null;
  if (key.length <= 14) return '••••••';
  return `${key.slice(0, 11)}••••${key.slice(-4)}`;
}

export function getEffectiveSmsConfig() {
  const mode = getActiveSmsMode();
  const senderId = getSettingString('sms_sender_id', config.sms.senderId);
  const simSlotRaw = Number(readPrivateSetting('sms_sim_slot') || 0);
  const simSlot = simSlotRaw === 1 || simSlotRaw === 2 ? simSlotRaw : 0; // 0=default, 1=SIM1, 2=SIM2
  const delaySeconds = Math.max(1, Math.min(30, Number(readPrivateSetting('sms_delay_seconds') || 3)));
  const maxPerMinute = Math.max(1, Math.min(40, Number(readPrivateSetting('sms_max_per_minute') || 15)));
  const gatewayKey = getStoredSimGatewayKey();
  const gatewayUrl = readPrivateSetting('sms_gateway_url') || config.sms.gatewayUrl || '';
  const apiKey = readPrivateSetting('sms_api_key') || config.sms.apiKey || '';
  const textbeeDeviceId = readPrivateSetting('sms_textbee_device_id') || config.sms.textbeeDeviceId || '';
  const textbeeApiKey = readPrivateSetting('sms_textbee_api_key') || config.sms.textbeeApiKey || '';
  return {
    mode,
    senderId,
    simSlot,
    delaySeconds,
    maxPerMinute,
    gatewayKey,
    gatewayUrl,
    apiKey,
    textbeeDeviceId,
    textbeeApiKey,
  };
}

export function getSmsGatewayStatus() {
  const eff = getEffectiveSmsConfig();
  const db = getDb();
  const pendingCount = (
    db.prepare("SELECT COUNT(*) AS v FROM sms_logs WHERE status = 'PENDING'").get() as { v: number }
  ).v;
  const sentCount = (
    db.prepare("SELECT COUNT(*) AS v FROM sms_logs WHERE status = 'SENT'").get() as { v: number }
  ).v;
  const failedCount = (
    db.prepare("SELECT COUNT(*) AS v FROM sms_logs WHERE status = 'FAILED'").get() as { v: number }
  ).v;

  return {
    mode: eff.mode,
    senderId: eff.senderId,
    simSlot: eff.simSlot,
    delaySeconds: eff.delaySeconds,
    maxPerMinute: eff.maxPerMinute,
    simGatewayConfigured: Boolean(eff.gatewayKey),
    gatewayKeyPreview: maskKeyPreview(eff.gatewayKey),
    textbeeConfigured: Boolean(eff.textbeeDeviceId && eff.textbeeApiKey),
    httpGatewayConfigured: Boolean(eff.gatewayUrl),
    deviceOnline: isSimDeviceOnline(),
    device: lastDeviceHeartbeat,
    stats: {
      pendingCount,
      sentCount,
      failedCount,
      sessionSent: simSentCounter,
      sessionFailed: simFailedCounter,
    },
  };
}

export function getSmsAdminConfig() {
  const eff = getEffectiveSmsConfig();
  return {
    ...getSmsGatewayStatus(),
    gatewayUrl: eff.gatewayUrl,
    hasApiKey: Boolean(eff.apiKey),
    textbeeDeviceId: eff.textbeeDeviceId,
    hasTextbeeApiKey: Boolean(eff.textbeeApiKey),
  };
}

export function saveSmsAdminConfig(
  input: {
    mode?: SmsMode;
    senderId?: string;
    simSlot?: number;
    delaySeconds?: number;
    maxPerMinute?: number;
    gatewayUrl?: string;
    apiKey?: string;
    textbeeDeviceId?: string;
    textbeeApiKey?: string;
    regenerateGatewayKey?: boolean;
  },
  actorUserId?: string | null,
) {
  let newGatewayKey: string | undefined;

  if (input.mode) {
    updateSetting('sms_mode', input.mode, actorUserId);
  }
  if (input.senderId !== undefined && input.senderId.trim()) {
    updateSetting('sms_sender_id', input.senderId.trim().slice(0, 15), actorUserId);
  }
  if (input.simSlot !== undefined && Number.isFinite(input.simSlot)) {
    const slot = input.simSlot === 1 || input.simSlot === 2 ? input.simSlot : 0;
    writePrivateSetting('sms_sim_slot', String(slot), actorUserId);
  }
  if (input.delaySeconds !== undefined && Number.isFinite(input.delaySeconds)) {
    const d = Math.max(1, Math.min(30, Math.round(input.delaySeconds)));
    writePrivateSetting('sms_delay_seconds', String(d), actorUserId);
  }
  if (input.maxPerMinute !== undefined && Number.isFinite(input.maxPerMinute)) {
    const m = Math.max(1, Math.min(40, Math.round(input.maxPerMinute)));
    writePrivateSetting('sms_max_per_minute', String(m), actorUserId);
  }
  if (input.gatewayUrl !== undefined) {
    writePrivateSetting('sms_gateway_url', input.gatewayUrl.trim(), actorUserId);
  }
  if (typeof input.apiKey === 'string' && input.apiKey.trim().length > 0) {
    writePrivateSetting('sms_api_key', input.apiKey.trim(), actorUserId);
  }
  if (input.textbeeDeviceId !== undefined) {
    writePrivateSetting('sms_textbee_device_id', input.textbeeDeviceId.trim(), actorUserId);
  }
  if (typeof input.textbeeApiKey === 'string' && input.textbeeApiKey.trim().length > 0) {
    writePrivateSetting('sms_textbee_api_key', input.textbeeApiKey.trim(), actorUserId);
  }
  if (input.regenerateGatewayKey === true || (input.mode === 'sim_gateway' && !getStoredSimGatewayKey())) {
    newGatewayKey = generateNewSimGatewayKey(actorUserId);
  }

  return {
    config: getSmsAdminConfig(),
    ...(newGatewayKey ? { newGatewayKey } : {}),
  };
}

export function scrubSmsMessageIfOtp(template: string, message: string): string {
  if (/OTP|FORGOT_PASSWORD/i.test(template)) {
    return scrubOtpFromText(message);
  }
  return message;
}

export function scrubPendingSmsOtps(toPhone: string, templatePrefix?: string): void {
  const db = getDb();
  const norm = normalizePhone(toPhone);
  const rows = db
    .prepare(
      templatePrefix
        ? "SELECT id, template, message FROM sms_logs WHERE to_phone = ? AND status = 'PENDING' AND template = ?"
        : "SELECT id, template, message FROM sms_logs WHERE to_phone = ? AND status = 'PENDING' AND (template LIKE '%OTP%' OR template LIKE '%FORGOT_PASSWORD%')",
    )
    .all(...(templatePrefix ? [norm, templatePrefix] : [norm])) as Array<{
      id: string;
      template: string;
      message: string;
    }>;
  const stmt = db.prepare("UPDATE sms_logs SET status = 'CANCELLED', message = ? WHERE id = ?");
  for (const r of rows) {
    stmt.run(scrubSmsMessageIfOtp(r.template, r.message), r.id);
  }
}

export async function sendSms(input: SendSmsInput): Promise<SmsRecord> {
  const db = getDb();
  const id = randomId();
  const toPhone = normalizePhone(input.toPhone);
  const eff = getEffectiveSmsConfig();
  const mode = eff.mode;
  const senderId = eff.senderId;
  const simSlot =
    input.simSlot === 1 || input.simSlot === 2 ? input.simSlot : eff.simSlot;
  const now = new Date().toISOString();

  let status: 'PENDING' | 'SENT' | 'FAILED' = 'SENT';
  let externalId: string | null = `SBX-${id.slice(0, 8).toUpperCase()}`;
  let errorMessage: string | null = null;
  let sentAt: string | null = null;

  if (mode === 'sim_gateway') {
    // Queue for real-time dispatch by the Admin's Android SIM Card (CAFAAS-SMS-Gateway.apk)
    status = 'PENDING';
    externalId = null;
    if (config.nodeEnv !== 'test') {
      console.log(`[CAFAAS SMS SIM-QUEUE:${toPhone}] (${input.template}, SIM ${simSlot || 'default'})`);
    }
  } else if (mode === 'textbee') {
    if (!eff.textbeeDeviceId || !eff.textbeeApiKey) {
      status = 'FAILED';
      externalId = null;
      errorMessage = 'TextBee Device ID ama API Key wali lama gelin.';
    } else {
      try {
        const url = `https://api.textbee.dev/api/v1/gateway/devices/${encodeURIComponent(eff.textbeeDeviceId)}/send-sms`;
        const response = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': eff.textbeeApiKey,
          },
          body: JSON.stringify({
            recipients: [toPhone],
            message: input.message,
          }),
        });
        const bodyText = await response.text();
        if (!response.ok) {
          status = 'FAILED';
          externalId = null;
          errorMessage = `TextBee HTTP ${response.status}: ${bodyText.slice(0, 220)}`;
        } else {
          let parsedId = `TB-${Date.now()}`;
          try {
            const j = JSON.parse(bodyText) as { data?: { smsBatchId?: string } };
            if (j.data?.smsBatchId) parsedId = j.data.smsBatchId;
          } catch {
            // Keep generated id
          }
          status = 'SENT';
          externalId = parsedId;
          sentAt = now;
        }
      } catch (err) {
        status = 'FAILED';
        externalId = null;
        errorMessage = err instanceof Error ? err.message : 'TextBee gateway error';
      }
    }
  } else if (mode === 'live') {
    if (!eff.gatewayUrl) {
      status = 'FAILED';
      externalId = null;
      errorMessage = 'HTTP SMS Gateway URL wali lama gelin.';
    } else {
      try {
        const response = await fetch(eff.gatewayUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(eff.apiKey ? { Authorization: `Bearer ${eff.apiKey}` } : {}),
          },
          body: JSON.stringify({
            from: senderId,
            to: toPhone,
            message: input.message,
          }),
        });
        const bodyText = await response.text();
        if (!response.ok) {
          status = 'FAILED';
          errorMessage = `HTTP ${response.status}: ${bodyText.slice(0, 240)}`;
          externalId = null;
        } else {
          externalId = `GW-${Date.now()}`;
          sentAt = now;
        }
      } catch (err) {
        status = 'FAILED';
        externalId = null;
        errorMessage = err instanceof Error ? err.message : 'SMS gateway error';
      }
    }
  } else {
    // Sandbox outbox mode: log cleanly without exposing secrets
    sentAt = now;
    if (config.nodeEnv !== 'test') {
      console.log(`[CAFAAS SMS:${senderId}] -> ${toPhone} (${input.template}): ${input.message}`);
    }
  }

  db.prepare(
    `INSERT INTO sms_logs
      (id, to_phone, message, template, provider_mode, status, external_id, error_message, related_ticket_id, sim_slot, sent_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    toPhone,
    status === 'SENT' ? scrubSmsMessageIfOtp(input.template, input.message) : input.message,
    input.template,
    mode,
    status,
    externalId,
    errorMessage,
    input.relatedTicketId ?? null,
    simSlot,
    sentAt,
    now,
  );

  if (status === 'PENDING' && mode === 'sim_gateway') {
    emitOtpQueued({ channel: 'sms', id, purpose: input.template, createdAt: now });
  }

  return db
    .prepare('SELECT * FROM sms_logs WHERE id = ?')
    .get(id) as unknown as SmsRecord;
}

export function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}
