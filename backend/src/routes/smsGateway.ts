import { Router, type Request, type Response, type NextFunction } from 'express';
import { getDb, writeAuditLog } from '../db/database.js';
import { onOtpQueued } from '../services/otpEvents.js';
import { safeCompareSecret } from '../services/privateSettings.js';
import {
  getEffectiveSmsConfig,
  getStoredSimGatewayKey,
  incrementSimStats,
  recordSimDeviceHeartbeat,
  scrubSmsMessageIfOtp,
} from '../services/sms.js';

export const smsGatewayRouter = Router();

function extractGatewayKey(req: Request): string {
  const headerKey = req.headers['x-gateway-key'];
  if (typeof headerKey === 'string' && headerKey.trim()) return headerKey.trim();
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

function requireGatewayKey(req: Request, res: Response, next: NextFunction): void {
  const configured = getStoredSimGatewayKey();
  const provided = extractGatewayKey(req);
  if (!configured || !safeCompareSecret(provided, configured)) {
    res.status(401).json({ error: 'Gateway API Key ma saxna ama lama dejin.' });
    return;
  }
  next();
}

function updateHeartbeatFromReq(req: Request): void {
  const q = req.query ?? {};
  const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const deviceName = (b.deviceName ?? q.deviceName ?? req.headers['x-device-name']) as string | undefined;
  const batteryRaw = b.battery ?? q.battery;
  const chargingRaw = b.charging ?? q.charging;
  const simInfo = (b.simInfo ?? q.simInfo) as string | undefined;
  const simSlotRaw = b.simSlot ?? q.simSlot;
  const appVersion = (b.appVersion ?? q.appVersion) as string | undefined;

  recordSimDeviceHeartbeat({
    ...(deviceName ? { deviceName: String(deviceName) } : {}),
    ...(batteryRaw !== undefined && batteryRaw !== '' ? { battery: Number(batteryRaw) } : {}),
    ...(chargingRaw !== undefined
      ? { charging: chargingRaw === true || chargingRaw === 'true' || chargingRaw === '1' }
      : {}),
    ...(simInfo !== undefined ? { simInfo: String(simInfo) } : {}),
    ...(simSlotRaw !== undefined && simSlotRaw !== '' ? { simSlot: Number(simSlotRaw) } : {}),
    ...(appVersion ? { appVersion: String(appVersion) } : {}),
  });
}

smsGatewayRouter.use(requireGatewayKey);

smsGatewayRouter.get('/ping', (req, res) => {
  updateHeartbeatFromReq(req);
  const eff = getEffectiveSmsConfig();
  res.json({
    ok: true,
    mode: eff.mode,
    simSlot: eff.simSlot,
    delaySeconds: eff.delaySeconds,
    maxPerMinute: eff.maxPerMinute,
    serverTime: new Date().toISOString(),
  });
});

smsGatewayRouter.post('/heartbeat', (req, res) => {
  updateHeartbeatFromReq(req);
  const eff = getEffectiveSmsConfig();
  res.json({
    ok: true,
    mode: eff.mode,
    simSlot: eff.simSlot,
    delaySeconds: eff.delaySeconds,
    maxPerMinute: eff.maxPerMinute,
  });
});

// Returns oldest pending SIM SMS messages for dispatch
smsGatewayRouter.get('/pending', (req, res) => {
  updateHeartbeatFromReq(req);
  const db = getDb();
  const eff = getEffectiveSmsConfig();
  const items = db
    .prepare(
      `SELECT id, to_phone, message, template, sim_slot, created_at
       FROM sms_logs
       WHERE status = 'PENDING' AND provider_mode = 'sim_gateway'
       ORDER BY created_at ASC LIMIT 10`,
    )
    .all() as Array<{
      id: string;
      to_phone: string;
      message: string;
      template: string;
      sim_slot: number;
      created_at: string;
    }>;

  res.json({
    ok: true,
    mode: eff.mode,
    defaultSimSlot: eff.simSlot,
    delaySeconds: eff.delaySeconds,
    maxPerMinute: eff.maxPerMinute,
    items,
  });
});

// Real-time Server-Sent Events stream — wakes the Android SIM phone instantly (0ms delay!)
smsGatewayRouter.get('/stream', (req, res) => {
  updateHeartbeatFromReq(req);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, time: new Date().toISOString() })}\n\n`);

  const unsubscribe = onOtpQueued((ev) => {
    if (ev.channel === 'sms') {
      res.write(`event: sms_queued\ndata: ${JSON.stringify(ev)}\n\n`);
    }
  });

  const heartbeat = setInterval(() => {
    recordSimDeviceHeartbeat({});
    res.write(': ping\n\n');
  }, 20_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
});

smsGatewayRouter.post('/ack/:id', (req, res) => {
  updateHeartbeatFromReq(req);
  const db = getDb();
  const row = db
    .prepare('SELECT id, to_phone, template, message, status FROM sms_logs WHERE id = ?')
    .get(String(req.params.id)) as
    | { id: string; to_phone: string; template: string; message: string; status: string }
    | undefined;

  if (!row) {
    res.status(404).json({ error: 'Fariinta SMS lama helin.' });
    return;
  }

  const ok = req.body?.status === 'SENT' || req.body?.ok === true;
  const now = new Date().toISOString();
  const safeMsg = scrubSmsMessageIfOtp(row.template, row.message);

  if (ok) {
    const extId = String(req.body?.externalId ?? `SIM-${Date.now()}`).slice(0, 120);
    db.prepare(
      `UPDATE sms_logs
       SET status = 'SENT', message = ?, external_id = ?, error_message = NULL, sent_at = ?
       WHERE id = ?`,
    ).run(safeMsg, extId, now, row.id);
    incrementSimStats(true);
    writeAuditLog({
      actorRole: 'system',
      action: 'SIM_SMS_SENT',
      entityType: 'sms_logs',
      entityId: row.id,
      details: { toPhone: row.to_phone, template: row.template, simSlot: req.body?.simSlot ?? 0 },
    });
  } else {
    const errMsg = String(req.body?.errorMessage ?? 'SIM send failed').slice(0, 360);
    db.prepare(
      `UPDATE sms_logs
       SET status = 'FAILED', message = ?, error_message = ?
       WHERE id = ?`,
    ).run(safeMsg, errMsg, row.id);
    incrementSimStats(false);
    writeAuditLog({
      actorRole: 'system',
      action: 'SIM_SMS_FAILED',
      entityType: 'sms_logs',
      entityId: row.id,
      details: { toPhone: row.to_phone, template: row.template, errorMessage: errMsg },
    });
  }

  res.json({ ok: true });
});
