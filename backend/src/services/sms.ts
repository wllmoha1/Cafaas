import { config } from '../config.js';
import { getDb } from '../db/database.js';
import { normalizePhone, randomId } from '../utils/crypto.js';
import { getSettingString } from './settings.js';

export interface SendSmsInput {
  toPhone: string;
  message: string;
  template: string;
  relatedTicketId?: string | null;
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
  created_at: string;
}

export async function sendSms(input: SendSmsInput): Promise<SmsRecord> {
  const db = getDb();
  const id = randomId();
  const toPhone = normalizePhone(input.toPhone);
  const mode = getSettingString('sms_mode', config.sms.defaultMode);
  const senderId = getSettingString('sms_sender_id', config.sms.senderId);
  const now = new Date().toISOString();

  let status: 'SENT' | 'FAILED' = 'SENT';
  let externalId: string | null = `SBX-${id.slice(0, 8).toUpperCase()}`;
  let errorMessage: string | null = null;

  if (mode === 'live' && config.sms.gatewayUrl) {
    try {
      const response = await fetch(config.sms.gatewayUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(config.sms.apiKey
            ? { Authorization: `Bearer ${config.sms.apiKey}` }
            : {}),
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
      }
    } catch (err) {
      status = 'FAILED';
      externalId = null;
      errorMessage = err instanceof Error ? err.message : 'SMS gateway error';
    }
  } else {
    // Sandbox outbox mode: log cleanly without exposing secrets
    if (config.nodeEnv !== 'test') {
      console.log(`[CAFAAS SMS:${senderId}] -> ${toPhone} (${input.template}): ${input.message}`);
    }
  }

  db.prepare(
    `INSERT INTO sms_logs
      (id, to_phone, message, template, provider_mode, status, external_id, error_message, related_ticket_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    toPhone,
    input.message,
    input.template,
    mode,
    status,
    externalId,
    errorMessage,
    input.relatedTicketId ?? null,
    now,
  );

  return db
    .prepare('SELECT * FROM sms_logs WHERE id = ?')
    .get(id) as unknown as SmsRecord;
}

export function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}
