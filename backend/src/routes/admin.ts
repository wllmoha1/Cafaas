import { Router } from 'express';
import { z } from 'zod';
import { getDb, writeAuditLog } from '../db/database.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { hashPassword, normalizePhone, randomId, roundMoney } from '../utils/crypto.js';
import {
  getSettingNumber,
  getSettingString,
  listAllSettings,
  updateSetting,
} from '../services/settings.js';
import {
  getSmsAdminConfig,
  getSmsGatewayStatus,
  saveSmsAdminConfig,
  scrubSmsMessageIfOtp,
  sendSms,
  type SmsMode,
} from '../services/sms.js';
import { emitOtpQueued } from '../services/otpEvents.js';
import { executeRebook } from '../services/rebooking.js';
import { runReminderSweep } from '../services/scheduler.js';
import { confirmTicketPayment } from '../services/payment.js';
import { fetchExpandedTicket } from './tickets.js';
import {
  drainPendingEmbeddedWhatsapp,
  expireOldWhatsappOtps,
  getActiveWhatsappMode,
  getWhatsappGatewayStatus,
  getWhatsappSenderPhone,
  scrubOtpFromText,
  sendWhatsAppNotice,
} from '../services/whatsapp.js';
import {
  getEmbeddedWhatsappStatus,
  logoutEmbeddedWhatsapp,
  sendEmbeddedWhatsappText,
  startEmbeddedWhatsapp,
} from '../services/whatsappEmbedded.js';
import {
  expireOldEmailOtps,
  getActiveEmailMode,
  getEmailAdminConfig,
  getEmailFromAddress,
  getEmailGatewayStatus,
  saveEmailAdminConfig,
  sendEmailNotice,
  type EmailMode,
} from '../services/email.js';
import { onOtpQueued } from '../services/otpEvents.js';
import { config } from '../config.js';

export const adminRouter = Router();

// Every admin route requires authenticated admin role
adminRouter.use(requireAuth, requireRole('admin'));

// ── Real-time Server-Sent Events (SSE) push stream for Desktop Auto-Sender ──
adminRouter.get('/otp-stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, time: new Date().toISOString() })}\n\n`);

  const unsubscribe = onOtpQueued((ev) => {
    res.write(`event: otp_queued\ndata: ${JSON.stringify(ev)}\n\n`);
  });

  const heartbeat = setInterval(() => {
    res.write(': ping\n\n');
  }, 20_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
});

// ── Single-request Admin Bootstrap (avoids exhausting shared MySQL limits) ──
adminRouter.get('/bootstrap', (req, res) => {
  const db = getDb();
  const count = (sql: string) => (db.prepare(sql).get() as { v: number }).v ?? 0;
  const meRow = db
    .prepare('SELECT id, phone, full_name, email, role, credit_balance, language FROM users WHERE id = ?')
    .get(req.authUser!.sub) as Record<string, unknown> | undefined;

  res.json({
    me: meRow
      ? {
          id: meRow.id,
          phone: meRow.phone,
          fullName: meRow.full_name,
          email: meRow.email,
          role: meRow.role,
          creditBalance: meRow.credit_balance,
        }
      : { id: req.authUser!.sub, phone: req.authUser!.phone, fullName: req.authUser!.name, role: req.authUser!.role },
    overview: {
      metrics: {
        totalUsers: count('SELECT COUNT(*) AS v FROM users'),
        totalPassengers: count("SELECT COUNT(*) AS v FROM users WHERE role = 'passenger'"),
        totalDrivers: count('SELECT COUNT(*) AS v FROM drivers'),
        pendingDrivers: count("SELECT COUNT(*) AS v FROM drivers WHERE status = 'pending'"),
        approvedDrivers: count("SELECT COUNT(*) AS v FROM drivers WHERE status = 'approved'"),
        activeTrips: count("SELECT COUNT(*) AS v FROM trips WHERE status IN ('scheduled', 'boarding', 'delayed')"),
        totalTickets: count('SELECT COUNT(*) AS v FROM tickets'),
        confirmedTickets: count("SELECT COUNT(*) AS v FROM tickets WHERE status IN ('CONFIRMED', 'CHECKED_IN', 'COMPLETED')"),
        rebookEligibleTickets: count("SELECT COUNT(*) AS v FROM tickets WHERE status = 'REBOOK_ELIGIBLE'"),
        transferredTickets: count("SELECT COUNT(*) AS v FROM tickets WHERE status = 'TRANSFERRED'"),
        totalRevenueUsd: roundMoney(
          count("SELECT COALESCE(SUM(amount_usd), 0) AS v FROM payments WHERE status = 'SUCCEEDED'"),
        ),
        addonRevenueUsd: roundMoney(
          count("SELECT COALESCE(SUM(rebooking_addon_fee_usd), 0) AS v FROM tickets WHERE rebooking_addon_selected = 1 AND status != 'CANCELLED'"),
        ),
        penaltyCollectedUsd: roundMoney(
          count('SELECT COALESCE(SUM(penalty_applied_usd), 0) AS v FROM tickets'),
        ),
        totalSmsSent: count('SELECT COUNT(*) AS v FROM sms_logs'),
        pendingSms: count("SELECT COUNT(*) AS v FROM sms_logs WHERE status = 'PENDING'"),
        pendingWhatsappOtp: count("SELECT COUNT(*) AS v FROM whatsapp_outbox WHERE status = 'PENDING'"),
        pendingEmailOtp: count("SELECT COUNT(*) AS v FROM email_outbox WHERE status = 'PENDING'"),
        openContactMessages: count("SELECT COUNT(*) AS v FROM driver_contact_messages WHERE status = 'open'"),
      },
      activePolicy: {
        noShowPenaltyPercent: getSettingNumber('no_show_penalty_percent', 20),
        addonEnabled: getSettingString('rebooking_addon_enabled', 'true') === 'true',
        addonFeeType: getSettingString('rebooking_addon_fee_type', 'fixed'),
        addonFeeValue: getSettingNumber('rebooking_addon_fee_value', 2),
        commissionPercent: getSettingNumber('commission_percent', 10),
        rebookWindowHours: getSettingNumber('rebook_window_hours', 48),
        paymentMode: getSettingString('payment_mode', 'sandbox'),
        smsMode: getSettingString('sms_mode', 'sandbox'),
      },
    },
    settings: listAllSettings(),
    drivers: db
      .prepare(
        `SELECT d.*, u.full_name, u.phone, u.email, u.is_active,
                (SELECT COUNT(*) FROM vehicles v WHERE v.driver_id = d.id) AS vehicle_count,
                (SELECT COUNT(*) FROM trips tr WHERE tr.driver_id = d.id) AS trip_count
         FROM drivers d
         JOIN users u ON u.id = d.user_id
         ORDER BY CASE d.status WHEN 'pending' THEN 0 ELSE 1 END, d.created_at DESC`,
      )
      .all(),
    routes: db.prepare('SELECT * FROM routes ORDER BY origin_city, destination_city').all(),
    trips: db
      .prepare(
        `SELECT tr.*, r.origin_city, r.destination_city, r.pickup_point,
                u.full_name AS driver_name, u.phone AS driver_phone,
                v.plate_number, v.make_model, v.total_seats,
                (SELECT COUNT(*) FROM tickets tk
                 WHERE tk.trip_id = tr.id AND tk.status IN ('PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN')) AS booked_seats
         FROM trips tr
         JOIN routes r ON r.id = tr.route_id
         JOIN drivers d ON d.id = tr.driver_id
         JOIN users u ON u.id = d.user_id
         JOIN vehicles v ON v.id = tr.vehicle_id
         ORDER BY tr.departure_at DESC`,
      )
      .all(),
    tickets: db
      .prepare(
        `SELECT tk.*, r.origin_city, r.destination_city, tr.departure_at,
                u.full_name AS driver_name, v.plate_number
         FROM tickets tk
         JOIN trips tr ON tr.id = tk.trip_id
         JOIN routes r ON r.id = tr.route_id
         JOIN drivers d ON d.id = tr.driver_id
         JOIN users u ON u.id = d.user_id
         JOIN vehicles v ON v.id = tr.vehicle_id
         ORDER BY tk.created_at DESC LIMIT 200`,
      )
      .all(),
    users: db
      .prepare(
        `SELECT id, phone, full_name, email, role, credit_balance, language, is_active, created_at
         FROM users ORDER BY created_at DESC`,
      )
      .all(),
    payments: db
      .prepare(
        `SELECT p.*, tk.pnr_code, u.full_name AS passenger_name
         FROM payments p
         JOIN tickets tk ON tk.id = p.ticket_id
         JOIN users u ON u.id = p.user_id
         ORDER BY p.created_at DESC LIMIT 200`,
      )
      .all(),
    smsLogs: db
      .prepare(
        `SELECT * FROM sms_logs
         ORDER BY CASE status WHEN 'PENDING' THEN 0 ELSE 1 END, created_at DESC LIMIT 200`,
      )
      .all(),
    smsMeta: getSmsGatewayStatus(),
    whatsappOutbox: (() => {
      expireOldWhatsappOtps();
      return db
        .prepare(
          `SELECT * FROM whatsapp_outbox
           ORDER BY CASE status WHEN 'PENDING' THEN 0 ELSE 1 END, created_at DESC LIMIT 200`,
        )
        .all();
    })(),
    whatsappMeta: getWhatsappGatewayStatus(),
    emailOutbox: (() => {
      expireOldEmailOtps();
      return db
        .prepare(
          `SELECT * FROM email_outbox
           ORDER BY CASE status WHEN 'PENDING' THEN 0 ELSE 1 END, created_at DESC LIMIT 200`,
        )
        .all();
    })(),
    emailMeta: getEmailGatewayStatus(),
    messages: db.prepare('SELECT * FROM driver_contact_messages ORDER BY created_at DESC LIMIT 200').all(),
    rebookLogs: db
      .prepare(
        `SELECT rl.*, oldt.pnr_code AS old_pnr, newt.pnr_code AS new_pnr, oldt.passenger_name
         FROM rebooking_log rl
         LEFT JOIN tickets oldt ON oldt.id = rl.old_ticket_id
         LEFT JOIN tickets newt ON newt.id = rl.new_ticket_id
         ORDER BY rl.created_at DESC LIMIT 200`,
      )
      .all(),
    auditLogs: db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 200').all(),
  });
});

// ── Dashboard Overview KPIs ─────────────────────────────────────────────
adminRouter.get('/overview', (_req, res) => {
  const db = getDb();
  const count = (sql: string) => (db.prepare(sql).get() as { v: number }).v ?? 0;

  res.json({
    metrics: {
      totalUsers: count('SELECT COUNT(*) AS v FROM users'),
      totalPassengers: count("SELECT COUNT(*) AS v FROM users WHERE role = 'passenger'"),
      totalDrivers: count('SELECT COUNT(*) AS v FROM drivers'),
      pendingDrivers: count("SELECT COUNT(*) AS v FROM drivers WHERE status = 'pending'"),
      approvedDrivers: count("SELECT COUNT(*) AS v FROM drivers WHERE status = 'approved'"),
      activeTrips: count("SELECT COUNT(*) AS v FROM trips WHERE status IN ('scheduled', 'boarding', 'delayed')"),
      totalTickets: count('SELECT COUNT(*) AS v FROM tickets'),
      confirmedTickets: count("SELECT COUNT(*) AS v FROM tickets WHERE status IN ('CONFIRMED', 'CHECKED_IN', 'COMPLETED')"),
      rebookEligibleTickets: count("SELECT COUNT(*) AS v FROM tickets WHERE status = 'REBOOK_ELIGIBLE'"),
      transferredTickets: count("SELECT COUNT(*) AS v FROM tickets WHERE status = 'TRANSFERRED'"),
      totalRevenueUsd: roundMoney(
        count("SELECT COALESCE(SUM(amount_usd), 0) AS v FROM payments WHERE status = 'SUCCEEDED'"),
      ),
      addonRevenueUsd: roundMoney(
        count("SELECT COALESCE(SUM(rebooking_addon_fee_usd), 0) AS v FROM tickets WHERE rebooking_addon_selected = 1 AND status != 'CANCELLED'"),
      ),
      penaltyCollectedUsd: roundMoney(
        count('SELECT COALESCE(SUM(penalty_applied_usd), 0) AS v FROM tickets'),
      ),
      totalSmsSent: count('SELECT COUNT(*) AS v FROM sms_logs'),
      pendingSms: count("SELECT COUNT(*) AS v FROM sms_logs WHERE status = 'PENDING'"),
      pendingWhatsappOtp: count("SELECT COUNT(*) AS v FROM whatsapp_outbox WHERE status = 'PENDING'"),
      pendingEmailOtp: count("SELECT COUNT(*) AS v FROM email_outbox WHERE status = 'PENDING'"),
      openContactMessages: count("SELECT COUNT(*) AS v FROM driver_contact_messages WHERE status = 'open'"),
    },
    activePolicy: {
      noShowPenaltyPercent: getSettingNumber('no_show_penalty_percent', 20),
      addonEnabled: getSettingString('rebooking_addon_enabled', 'true') === 'true',
      addonFeeType: getSettingString('rebooking_addon_fee_type', 'fixed'),
      addonFeeValue: getSettingNumber('rebooking_addon_fee_value', 2),
      commissionPercent: getSettingNumber('commission_percent', 10),
      rebookWindowHours: getSettingNumber('rebook_window_hours', 48),
      paymentMode: getSettingString('payment_mode', 'sandbox'),
      smsMode: getSettingString('sms_mode', 'sandbox'),
    },
  });
});

// ── FULL SYSTEM SETTINGS (Admin can edit EVERYTHING dynamically) ────────
adminRouter.get('/settings', (_req, res) => {
  res.json({ settings: listAllSettings() });
});

adminRouter.put('/settings', (req, res) => {
  const updates = req.body?.settings ?? req.body;
  if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
    res.status(400).json({ error: 'Fadlan soo dir qaabka settings-ka oo sax ah.' });
    return;
  }

  try {
    const saved = [];
    for (const [key, value] of Object.entries(updates as Record<string, unknown>)) {
      saved.push(updateSetting(key, value, req.authUser!.sub));
    }
    writeAuditLog({
      actorUserId: req.authUser!.sub,
      actorRole: 'admin',
      action: 'SETTINGS_UPDATED',
      entityType: 'system_settings',
      details: updates as Record<string, unknown>,
    });
    res.json({ ok: true, updated: saved, settings: listAllSettings() });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Khalad ayaa ka dhacay cusbooneysiinta settings-ka.',
    });
  }
});

adminRouter.put('/settings/:key', (req, res) => {
  try {
    const updated = updateSetting(req.params.key, req.body?.value, req.authUser!.sub);
    writeAuditLog({
      actorUserId: req.authUser!.sub,
      actorRole: 'admin',
      action: 'SETTING_UPDATED',
      entityType: 'system_settings',
      entityId: req.params.key,
      details: { value: req.body?.value },
    });
    res.json({ ok: true, setting: updated });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Khalad ayaa dhacay.',
    });
  }
});

// ── Drivers Management (Approve / Reject / Suspend / Edit) ──────────────
adminRouter.get('/drivers', (_req, res) => {
  const db = getDb();
  const drivers = db
    .prepare(
      `SELECT d.*, u.full_name, u.phone, u.email, u.is_active,
              (SELECT COUNT(*) FROM vehicles v WHERE v.driver_id = d.id) AS vehicle_count,
              (SELECT COUNT(*) FROM trips tr WHERE tr.driver_id = d.id) AS trip_count
       FROM drivers d
       JOIN users u ON u.id = d.user_id
       ORDER BY CASE d.status WHEN 'pending' THEN 0 ELSE 1 END, d.created_at DESC`,
    )
    .all();
  res.json({ drivers });
});

const patchDriverSchema = z.object({
  status: z.enum(['pending', 'approved', 'rejected', 'suspended']).optional(),
  adminNotes: z.string().max(1000).optional(),
  ratingAvg: z.coerce.number().min(1).max(5).optional(),
  licenseNo: z.string().max(80).optional(),
  city: z.string().max(80).optional(),
});

adminRouter.patch('/drivers/:id', async (req, res) => {
  const parsed = patchDriverSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Xogta darawalka ma saxna.' });
    return;
  }
  const db = getDb();
  const driver = db
    .prepare(
      `SELECT d.*, u.phone, u.full_name FROM drivers d JOIN users u ON u.id = d.user_id WHERE d.id = ?`,
    )
    .get(req.params.id) as
    | { id: string; status: string; phone: string; full_name: string; admin_notes: string | null; rating_avg: number; license_no: string | null; city: string | null }
    | undefined;
  if (!driver) {
    res.status(404).json({ error: 'Darawalka lama helin.' });
    return;
  }

  const now = new Date().toISOString();
  const newStatus = parsed.data.status ?? driver.status;
  db.prepare(
    `UPDATE drivers
     SET status = ?,
         admin_notes = ?,
         rating_avg = ?,
         license_no = ?,
         city = ?,
         approved_at = CASE WHEN ? = 'approved' THEN COALESCE(approved_at, ?) ELSE approved_at END,
         updated_at = ?
     WHERE id = ?`,
  ).run(
    newStatus,
    parsed.data.adminNotes ?? driver.admin_notes,
    parsed.data.ratingAvg ?? driver.rating_avg,
    parsed.data.licenseNo ?? driver.license_no,
    parsed.data.city ?? driver.city,
    newStatus,
    now,
    now,
    driver.id,
  );

  if (parsed.data.status && parsed.data.status !== driver.status) {
    const statusMsg =
      newStatus === 'approved'
        ? `Hambalyo! Akoonkaaga darawalnimo ee ${getSettingString('app_name', 'CAFAAS')} WAA LA ANSIXIYAY. Hadda waad soo gelin kartaa safaradaada.`
        : newStatus === 'rejected'
          ? `Waan ka xunnahay, codsigaaga darawalnimo lama ansixin. La xiriir ${getSettingString('support_phone')} wixii faahfaahin ah.`
          : newStatus === 'suspended'
            ? `Akoonkaaga darawalnimo si ku-meel-gaar ah ayaa loo hakiyay. Fadlan la xiriir ${getSettingString('support_phone')}.`
            : `Xaaladda akoonkaaga darawalnimo waa la cusbooneysiiyay: ${newStatus}.`;

    await sendSms({
      toPhone: driver.phone,
      template: 'DRIVER_STATUS_CHANGED',
      message: `${statusMsg} ${parsed.data.adminNotes ? `Faallo: ${parsed.data.adminNotes}` : ''}`.trim(),
    });
  }

  writeAuditLog({
    actorUserId: req.authUser!.sub,
    actorRole: 'admin',
    action: 'DRIVER_UPDATED',
    entityType: 'driver',
    entityId: driver.id,
    details: parsed.data,
  });

  res.json({ ok: true, driver: db.prepare('SELECT * FROM drivers WHERE id = ?').get(driver.id) });
});

// ── Routes Management (Full CRUD) ───────────────────────────────────────
adminRouter.get('/routes', (_req, res) => {
  const db = getDb();
  res.json({ routes: db.prepare('SELECT * FROM routes ORDER BY origin_city, destination_city').all() });
});

const routeSchema = z.object({
  originCity: z.string().min(2).max(80),
  destinationCity: z.string().min(2).max(80),
  pickupPoint: z.string().min(2).max(160),
  dropoffPoint: z.string().min(2).max(160),
  distanceKm: z.coerce.number().int().min(0).default(0),
  estDurationMin: z.coerce.number().int().min(10).default(120),
  minPriceUsd: z.coerce.number().min(0).default(1),
  maxPriceUsd: z.coerce.number().min(1).default(500),
  isActive: z.boolean().default(true),
});

adminRouter.post('/routes', (req, res) => {
  const parsed = routeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Xogta waddada ma saxna.' });
    return;
  }
  const db = getDb();
  const id = randomId();
  const d = parsed.data;
  db.prepare(
    `INSERT INTO routes (id, origin_city, destination_city, pickup_point, dropoff_point, distance_km, est_duration_min, min_price_usd, max_price_usd, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    d.originCity.trim(),
    d.destinationCity.trim(),
    d.pickupPoint.trim(),
    d.dropoffPoint.trim(),
    d.distanceKm,
    d.estDurationMin,
    d.minPriceUsd,
    d.maxPriceUsd,
    d.isActive ? 1 : 0,
    new Date().toISOString(),
  );
  res.status(201).json({ route: db.prepare('SELECT * FROM routes WHERE id = ?').get(id) });
});

adminRouter.patch('/routes/:id', (req, res) => {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM routes WHERE id = ?').get(req.params.id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Waddada lama helin.' });
    return;
  }
  const b = req.body ?? {};
  db.prepare(
    `UPDATE routes
     SET origin_city = ?, destination_city = ?, pickup_point = ?, dropoff_point = ?,
         distance_km = ?, est_duration_min = ?, min_price_usd = ?, max_price_usd = ?, is_active = ?
     WHERE id = ?`,
  ).run(
    String(b.originCity ?? existing.origin_city),
    String(b.destinationCity ?? existing.destination_city),
    String(b.pickupPoint ?? existing.pickup_point),
    String(b.dropoffPoint ?? existing.dropoff_point),
    Number(b.distanceKm ?? existing.distance_km),
    Number(b.estDurationMin ?? existing.est_duration_min),
    Number(b.minPriceUsd ?? existing.min_price_usd),
    Number(b.maxPriceUsd ?? existing.max_price_usd),
    b.isActive === undefined ? Number(existing.is_active) : b.isActive ? 1 : 0,
    String(req.params.id),
  );
  res.json({ route: db.prepare('SELECT * FROM routes WHERE id = ?').get(req.params.id) });
});

// ── Trips Management (Admin can edit ANY trip) ──────────────────────────
adminRouter.get('/trips', (_req, res) => {
  const db = getDb();
  const trips = db
    .prepare(
      `SELECT tr.*, r.origin_city, r.destination_city, r.pickup_point,
              u.full_name AS driver_name, u.phone AS driver_phone,
              v.plate_number, v.make_model, v.total_seats,
              (SELECT COUNT(*) FROM tickets tk
               WHERE tk.trip_id = tr.id AND tk.status IN ('PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN')) AS booked_seats
       FROM trips tr
       JOIN routes r ON r.id = tr.route_id
       JOIN drivers d ON d.id = tr.driver_id
       JOIN users u ON u.id = d.user_id
       JOIN vehicles v ON v.id = tr.vehicle_id
       ORDER BY tr.departure_at DESC`,
    )
    .all();
  res.json({ trips });
});

adminRouter.patch('/trips/:id', (req, res) => {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM trips WHERE id = ?').get(req.params.id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Safarka lama helin.' });
    return;
  }
  const b = req.body ?? {};
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE trips
     SET price_usd = ?, departure_at = ?, pickup_details = ?, terms_text = ?,
         status = ?, delay_minutes = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    b.priceUsd !== undefined ? roundMoney(Number(b.priceUsd)) : Number(existing.price_usd),
    String(b.departureAt ?? existing.departure_at),
    String(b.pickupDetails ?? existing.pickup_details ?? ''),
    String(b.termsText ?? existing.terms_text),
    String(b.status ?? existing.status),
    b.delayMinutes !== undefined ? Number(b.delayMinutes) : Number(existing.delay_minutes),
    now,
    String(req.params.id),
  );
  writeAuditLog({
    actorUserId: req.authUser!.sub,
    actorRole: 'admin',
    action: 'ADMIN_TRIP_EDITED',
    entityType: 'trip',
    entityId: req.params.id,
    details: b,
  });
  res.json({ trip: db.prepare('SELECT * FROM trips WHERE id = ?').get(req.params.id) });
});

// ── Tickets Management & Override Actions ───────────────────────────────
adminRouter.get('/tickets', (_req, res) => {
  const db = getDb();
  const tickets = db
    .prepare(
      `SELECT tk.*, r.origin_city, r.destination_city, tr.departure_at,
              u.full_name AS driver_name, v.plate_number
       FROM tickets tk
       JOIN trips tr ON tr.id = tk.trip_id
       JOIN routes r ON r.id = tr.route_id
       JOIN drivers d ON d.id = tr.driver_id
       JOIN users u ON u.id = d.user_id
       JOIN vehicles v ON v.id = tr.vehicle_id
       ORDER BY tk.created_at DESC LIMIT 200`,
    )
    .all();
  res.json({ tickets });
});

adminRouter.post('/tickets/:id/mark-no-show', async (req, res) => {
  const db = getDb();
  const tk = db
    .prepare(
      `SELECT tk.*, r.origin_city, r.destination_city
       FROM tickets tk JOIN trips tr ON tr.id = tk.trip_id JOIN routes r ON r.id = tr.route_id
       WHERE tk.id = ?`,
    )
    .get(req.params.id) as
    | {
        id: string;
        pnr_code: string;
        passenger_phone: string;
        base_fare_usd: number;
        rebooking_addon_selected: number;
        origin_city: string;
        destination_city: string;
      }
    | undefined;
  if (!tk) {
    res.status(404).json({ error: 'Tikidka lama helin.' });
    return;
  }

  const now = new Date().toISOString();
  const windowHours = getSettingNumber('rebook_window_hours', 48);
  const penaltyPct =
    tk.rebooking_addon_selected === 1 ? 0 : getSettingNumber('no_show_penalty_percent', 20);
  const penaltyUsd = roundMoney((tk.base_fare_usd * penaltyPct) / 100);
  const creditUsd = roundMoney(Math.max(0, tk.base_fare_usd - penaltyUsd));
  const expiresAt = new Date(Date.now() + windowHours * 3600_000).toISOString();

  db.prepare(
    `UPDATE tickets
     SET status = 'REBOOK_ELIGIBLE', fault_type = 'passenger',
         penalty_percent_used = ?, penalty_applied_usd = ?, rebook_credit_usd = ?,
         rebook_expires_at = ?, updated_at = ?
     WHERE id = ?`,
  ).run(penaltyPct, penaltyUsd, creditUsd, expiresAt, now, tk.id);

  await sendSms({
    toPhone: tk.passenger_phone,
    template: 'ADMIN_MARKED_NO_SHOW',
    relatedTicketId: tk.id,
    message: `${getSettingString('app_name', 'CAFAAS')}: Tikidkaaga ${tk.pnr_code} (${tk.origin_city} -> ${tk.destination_city}) waxaa loo calaamadeeyay gaari ka tagid. Ganaax: ${penaltyPct}% ($${penaltyUsd.toFixed(2)}). Credit: $${creditUsd.toFixed(2)}. Waad u wareegi kartaa gaari kale ${windowHours} saac gudahood.`,
  });

  writeAuditLog({
    actorUserId: req.authUser!.sub,
    actorRole: 'admin',
    action: 'ADMIN_MARKED_NO_SHOW',
    entityType: 'ticket',
    entityId: tk.id,
    details: { penaltyPct, penaltyUsd, creditUsd },
  });

  res.json({ ok: true, ticket: fetchExpandedTicket(tk.id) });
});

const overrideRebookSchema = z.object({
  newTripId: z.string().min(1),
  newSeatNumber: z.coerce.number().int().min(1).max(80),
  waivePenalty: z.boolean().default(false),
  reason: z.string().max(400).optional(),
});

adminRouter.post('/tickets/:id/override-rebook', async (req, res) => {
  const parsed = overrideRebookSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Xogta beddelaadda ma saxna.' });
    return;
  }
  try {
    const result = await executeRebook({
      ticketId: req.params.id,
      newTripId: parsed.data.newTripId,
      newSeatNumber: parsed.data.newSeatNumber,
      actorUserId: req.authUser!.sub,
      actorRole: 'admin',
      waivePenalty: parsed.data.waivePenalty,
      reason: parsed.data.reason ?? 'admin_override',
    });
    res.json({
      ok: true,
      quote: result.quote,
      newTicket: fetchExpandedTicket(result.newTicket.id),
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Beddelaadda ma suuragelin.',
    });
  }
});

adminRouter.post('/tickets/:id/refund', async (req, res) => {
  const db = getDb();
  const tk = db.prepare('SELECT * FROM tickets WHERE id = ?').get(req.params.id) as
    | { id: string; pnr_code: string; passenger_id: string; passenger_phone: string; amount_paid_usd: number; credit_used_usd: number; status: string }
    | undefined;
  if (!tk) {
    res.status(404).json({ error: 'Tikidka lama helin.' });
    return;
  }
  const refundAmount = roundMoney(
    req.body?.amountUsd !== undefined
      ? Number(req.body.amountUsd)
      : tk.amount_paid_usd + tk.credit_used_usd,
  );
  const now = new Date().toISOString();
  db.prepare("UPDATE tickets SET status = 'REFUNDED', updated_at = ? WHERE id = ?").run(now, tk.id);
  db.prepare(
    'UPDATE users SET credit_balance = ROUND(credit_balance + ?, 2), updated_at = ? WHERE id = ?',
  ).run(refundAmount, now, tk.passenger_id);

  await sendSms({
    toPhone: tk.passenger_phone,
    template: 'TICKET_REFUNDED',
    relatedTicketId: tk.id,
    message: `${getSettingString('app_name', 'CAFAAS')}: Tikidkaaga ${tk.pnr_code} lacagtiisii ($${refundAmount.toFixed(2)}) waxaa laguugu soo celiyay jeebkaaga (CAFAAS Credit).`,
  });

  writeAuditLog({
    actorUserId: req.authUser!.sub,
    actorRole: 'admin',
    action: 'ADMIN_REFUNDED_TICKET',
    entityType: 'ticket',
    entityId: tk.id,
    details: { refundAmount },
  });

  res.json({ ok: true, refundAmount });
});

// ── Users Management (Full Admin Power: Create / Edit / Reset Password / Delete) ──
adminRouter.get('/users', (_req, res) => {
  const db = getDb();
  const users = db
    .prepare(
      `SELECT id, phone, full_name, email, role, credit_balance, language, is_active, created_at
       FROM users ORDER BY created_at DESC`,
    )
    .all();
  res.json({ users });
});

const createUserSchema = z.object({
  fullName: z.string().min(2).max(120),
  phone: z.string().min(6).max(24),
  email: z.string().email().optional().or(z.literal('')),
  password: z.string().min(6).max(100),
  role: z.enum(['passenger', 'driver', 'admin']).default('passenger'),
  creditBalance: z.coerce.number().min(0).default(0),
});

adminRouter.post('/users', (req, res) => {
  const parsed = createUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Fadlan buuxi magaca, lambarka, iyo furaha sirta ah (min 6 xaraf).' });
    return;
  }
  const db = getDb();
  const phone = normalizePhone(parsed.data.phone);
  const exists = db.prepare('SELECT id FROM users WHERE phone = ?').get(phone);
  if (exists) {
    res.status(409).json({ error: 'Lambarkan horay ayaa loo diiwaangeliyay.' });
    return;
  }
  const id = randomId();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO users (id, phone, full_name, email, password_hash, role, credit_balance, language, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'so', 1, ?, ?)`,
  ).run(
    id,
    phone,
    parsed.data.fullName.trim(),
    parsed.data.email?.trim() || null,
    hashPassword(parsed.data.password),
    parsed.data.role,
    roundMoney(parsed.data.creditBalance),
    now,
    now,
  );
  writeAuditLog({
    actorUserId: req.authUser!.sub,
    actorRole: 'admin',
    action: 'ADMIN_USER_CREATED',
    entityType: 'user',
    entityId: id,
    details: { phone, role: parsed.data.role },
  });
  res.status(201).json({
    ok: true,
    user: db
      .prepare('SELECT id, phone, full_name, email, role, credit_balance, is_active, created_at FROM users WHERE id = ?')
      .get(id),
  });
});

adminRouter.patch('/users/:id', (req, res) => {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Isticmaalaha lama helin.' });
    return;
  }
  const b = req.body ?? {};
  const newPhone = b.phone ? normalizePhone(String(b.phone)) : String(existing.phone);
  const newEmail =
    b.email === undefined ? (existing.email as string | null) : String(b.email).trim() || null;
  const now = new Date().toISOString();
  try {
    db.prepare(
      `UPDATE users SET full_name = ?, phone = ?, email = ?, role = ?, is_active = ?, credit_balance = ?, updated_at = ? WHERE id = ?`,
    ).run(
      String(b.fullName ?? existing.full_name),
      newPhone,
      newEmail,
      String(b.role ?? existing.role),
      b.isActive === undefined ? Number(existing.is_active) : b.isActive ? 1 : 0,
      b.creditBalance !== undefined ? roundMoney(Number(b.creditBalance)) : Number(existing.credit_balance),
      now,
      String(req.params.id),
    );
  } catch (err) {
    res.status(409).json({
      error: err instanceof Error && err.message.includes('UNIQUE')
        ? 'Lambarkaas horay ayaa loo isticmaalay.'
        : 'Xogta lama cusbooneysiin karin.',
    });
    return;
  }

  let passwordReset = false;
  if (typeof b.newPassword === 'string' && b.newPassword.length > 0) {
    if (b.newPassword.length < 6) {
      res.status(400).json({ error: 'Furaha sirta ah ee cusub waa inuu ugu yaraan 6 xaraf noqdaa.' });
      return;
    }
    db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
      hashPassword(b.newPassword),
      now,
      String(req.params.id),
    );
    passwordReset = true;
  }

  writeAuditLog({
    actorUserId: req.authUser!.sub,
    actorRole: 'admin',
    action: passwordReset ? 'ADMIN_USER_UPDATED_WITH_PASSWORD' : 'ADMIN_USER_UPDATED',
    entityType: 'user',
    entityId: req.params.id,
    details: { role: b.role ?? existing.role, isActive: b.isActive, passwordReset },
  });
  res.json({
    ok: true,
    user: db
      .prepare('SELECT id, phone, full_name, email, role, credit_balance, is_active FROM users WHERE id = ?')
      .get(req.params.id),
  });
});

adminRouter.post('/users/:id/reset-password', async (req, res) => {
  const newPassword = String(req.body?.newPassword ?? '');
  const notifySms = req.body?.notifySms === true;
  if (newPassword.length < 6) {
    res.status(400).json({ error: 'Furaha sirta ah ee cusub waa inuu ugu yaraan 6 xaraf noqdaa.' });
    return;
  }
  const db = getDb();
  const user = db.prepare('SELECT id, phone, full_name, role FROM users WHERE id = ?').get(req.params.id) as
    | { id: string; phone: string; full_name: string; role: string }
    | undefined;
  if (!user) {
    res.status(404).json({ error: 'Isticmaalaha lama helin.' });
    return;
  }
  db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
    hashPassword(newPassword),
    new Date().toISOString(),
    user.id,
  );
  if (notifySms) {
    await sendSms({
      toPhone: user.phone,
      template: 'ADMIN_PASSWORD_RESET',
      message: `${getSettingString('app_name', 'CAFAAS')}: Maamulka ayaa cusbooneysiiyay furahaaga sirta ah. Fadlan ku soo gal furaha cusub oo marka aad gasho beddel.`,
    });
  }
  writeAuditLog({
    actorUserId: req.authUser!.sub,
    actorRole: 'admin',
    action: 'ADMIN_RESET_USER_PASSWORD',
    entityType: 'user',
    entityId: user.id,
    details: { targetPhone: user.phone, notifySms },
  });
  res.json({ ok: true, message: `Furaha sirta ah ee ${user.full_name} si guul ah ayaa loo beddelay.` });
});

adminRouter.delete('/users/:id', (req, res) => {
  const targetId = String(req.params.id);
  if (targetId === req.authUser!.sub) {
    res.status(400).json({ error: 'Ma tirtiri kartid akoonkaaga admin-ka.' });
    return;
  }
  const db = getDb();
  const existing = db.prepare('SELECT id, phone FROM users WHERE id = ?').get(targetId) as
    | { id: string; phone: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Isticmaalaha lama helin.' });
    return;
  }
  try {
    db.prepare('DELETE FROM users WHERE id = ?').run(targetId);
  } catch {
    db.prepare('UPDATE users SET is_active = 0, updated_at = ? WHERE id = ?').run(new Date().toISOString(), targetId);
    res.json({ ok: true, deactivated: true, message: 'Isticmaalaha xog tikidyo ah ayaa ku xiran, sidaas darteed waa la xiray (deactivated).' });
    return;
  }
  writeAuditLog({
    actorUserId: req.authUser!.sub,
    actorRole: 'admin',
    action: 'ADMIN_USER_DELETED',
    entityType: 'user',
    entityId: targetId,
    details: { phone: existing.phone },
  });
  res.json({ ok: true });
});

adminRouter.delete('/routes/:id', (req, res) => {
  const db = getDb();
  const used = db.prepare('SELECT COUNT(*) AS v FROM trips WHERE route_id = ?').get(req.params.id) as { v: number };
  if (used.v > 0) {
    res.status(409).json({ error: 'Waddadan safarro ayaa ku xiran. Halkii tirtiri lahayd, xir (deactivate).' });
    return;
  }
  db.prepare('DELETE FROM routes WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

adminRouter.delete('/trips/:id', (req, res) => {
  const db = getDb();
  const used = db.prepare('SELECT COUNT(*) AS v FROM tickets WHERE trip_id = ?').get(req.params.id) as { v: number };
  if (used.v > 0) {
    res.status(409).json({ error: 'Safarkan tikidyo ayaa ku xiran. Halkii tirtiri lahayd, baaji (cancel).' });
    return;
  }
  db.prepare('DELETE FROM trips WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ── Payments, SMS Outbox, Contact Inbox, Logs ───────────────────────────
adminRouter.get('/payments', (_req, res) => {
  const db = getDb();
  const payments = db
    .prepare(
      `SELECT p.*, tk.pnr_code, u.full_name AS passenger_name
       FROM payments p
       JOIN tickets tk ON tk.id = p.ticket_id
       JOIN users u ON u.id = p.user_id
       ORDER BY p.created_at DESC LIMIT 200`,
    )
    .all();
  res.json({ payments });
});

adminRouter.post('/payments/:id/approve', async (req, res) => {
  try {
    const confirmed = await confirmTicketPayment(String(req.params.id), {
      mode: 'admin_manual_approve',
      approvedBy: req.authUser!.sub,
    });
    writeAuditLog({
      actorUserId: req.authUser!.sub,
      actorRole: 'admin',
      action: 'ADMIN_PAYMENT_APPROVED',
      entityType: 'payment',
      entityId: String(req.params.id),
      details: { ticketId: confirmed.payment.ticket_id, amountUsd: confirmed.payment.amount_usd },
    });
    res.json({ ok: true, ...confirmed });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Khalad' });
  }
});

adminRouter.get('/sms-logs', (_req, res) => {
  const db = getDb();
  res.json({
    logs: db
      .prepare(
        `SELECT * FROM sms_logs
         ORDER BY CASE status WHEN 'PENDING' THEN 0 ELSE 1 END, created_at DESC LIMIT 200`,
      )
      .all(),
    ...getSmsGatewayStatus(),
  });
});

adminRouter.get('/sms/config', (_req, res) => {
  res.json(getSmsAdminConfig());
});

adminRouter.put('/sms/config', (req, res) => {
  const b = req.body ?? {};
  const allowed = new Set(['sandbox', 'sim_gateway', 'textbee', 'live']);
  const mode = b.mode && allowed.has(String(b.mode)) ? (String(b.mode) as SmsMode) : undefined;
  const saved = saveSmsAdminConfig(
    {
      mode,
      senderId: b.senderId !== undefined ? String(b.senderId) : undefined,
      simSlot: b.simSlot !== undefined ? Number(b.simSlot) : undefined,
      delaySeconds: b.delaySeconds !== undefined ? Number(b.delaySeconds) : undefined,
      maxPerMinute: b.maxPerMinute !== undefined ? Number(b.maxPerMinute) : undefined,
      gatewayUrl: b.gatewayUrl !== undefined ? String(b.gatewayUrl) : undefined,
      apiKey: b.apiKey !== undefined ? String(b.apiKey) : undefined,
      textbeeDeviceId: b.textbeeDeviceId !== undefined ? String(b.textbeeDeviceId) : undefined,
      textbeeApiKey: b.textbeeApiKey !== undefined ? String(b.textbeeApiKey) : undefined,
      regenerateGatewayKey: b.regenerateGatewayKey === true,
    },
    req.authUser!.sub,
  );
  writeAuditLog({
    actorUserId: req.authUser!.sub,
    actorRole: 'admin',
    action: 'SMS_CONFIG_UPDATED',
    entityType: 'private_settings',
    details: { mode: saved.config.mode, simSlot: saved.config.simSlot, regenerated: Boolean(saved.newGatewayKey) },
  });
  res.json({ ok: true, ...saved });
});

adminRouter.post('/sms/test', async (req, res) => {
  const toPhone = String(req.body?.toPhone ?? '').trim();
  if (toPhone.replace(/\D/g, '').length < 7) {
    res.status(400).json({ error: 'Fadlan geli lambar taleefan oo sax ah.' });
    return;
  }
  const appName = getSettingString('app_name', 'CAFAAS');
  const log = await sendSms({
    toPhone,
    template: 'ADMIN_TEST',
    message: `${appName}: Tijaabo toos ah oo SIM Card SMS Gateway ah (${getSmsGatewayStatus().mode}). Haddii aad fariintan heshay, SMS-yadu si otomaatig ah ayay u baxayaan!`,
  });
  res.json({
    ok: log.status === 'SENT' || log.status === 'PENDING',
    status: log.status,
    mode: log.provider_mode,
    log,
    message:
      log.status === 'SENT'
        ? `SMS-ka tijaabada ah si guul ah ayaa loogu diray ${log.to_phone}!`
        : log.status === 'PENDING'
          ? `SMS-ku wuxuu ku jiraa liiska sugaya — taleefanka SIM-ka (CAFAAS SMS Gateway) ayaa hadda si otomaatig ah u diraya!`
          : `Dirista SMS-ku way fashilantay: ${log.error_message ?? 'error'}`,
  });
});

adminRouter.post('/sms/send', async (req, res) => {
  const toPhone = String(req.body?.toPhone ?? '');
  const message = String(req.body?.message ?? '');
  if (!toPhone || !message) {
    res.status(400).json({ error: 'Fadlan geli lambarka iyo fariinta SMS-ka.' });
    return;
  }
  const simSlot = req.body?.simSlot !== undefined ? Number(req.body.simSlot) : undefined;
  const log = await sendSms({
    toPhone,
    message,
    template: 'ADMIN_MANUAL',
    simSlot,
  });
  res.status(201).json({
    log,
    message:
      log.status === 'SENT'
        ? `SMS-ka si guul ah ayaa loo diray ${log.to_phone}!`
        : log.status === 'PENDING'
          ? `SMS-ka waxaa loo gudbiyay taleefanka SIM-ka — ilbiriqsiyo gudahood ayuu u baxayaa!`
          : `Dirista SMS-ku way fashilantay: ${log.error_message ?? 'error'}`,
  });
});

adminRouter.post('/sms/outbox/:id/mark-sent', (req, res) => {
  const db = getDb();
  const row = db
    .prepare('SELECT id, template, message FROM sms_logs WHERE id = ?')
    .get(String(req.params.id)) as { id: string; template: string; message: string } | undefined;
  if (!row) {
    res.status(404).json({ error: 'SMS-ka lama helin.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare("UPDATE sms_logs SET status = 'SENT', message = ?, sent_at = ?, error_message = NULL WHERE id = ?").run(
    scrubSmsMessageIfOtp(row.template, row.message),
    now,
    row.id,
  );
  res.json({ ok: true });
});

adminRouter.post('/sms/outbox/:id/cancel', (req, res) => {
  const db = getDb();
  const row = db
    .prepare('SELECT id, template, message FROM sms_logs WHERE id = ?')
    .get(String(req.params.id)) as { id: string; template: string; message: string } | undefined;
  if (!row) {
    res.status(404).json({ error: 'SMS-ka lama helin.' });
    return;
  }
  db.prepare("UPDATE sms_logs SET status = 'CANCELLED', message = ? WHERE id = ?").run(
    scrubSmsMessageIfOtp(row.template, row.message),
    row.id,
  );
  res.json({ ok: true });
});

adminRouter.post('/sms/outbox/:id/retry', (req, res) => {
  const db = getDb();
  const row = db
    .prepare('SELECT id, template FROM sms_logs WHERE id = ?')
    .get(String(req.params.id)) as { id: string; template: string } | undefined;
  if (!row) {
    res.status(404).json({ error: 'SMS-ka lama helin.' });
    return;
  }
  db.prepare(
    "UPDATE sms_logs SET status = 'PENDING', provider_mode = 'sim_gateway', error_message = NULL WHERE id = ?",
  ).run(row.id);
  emitOtpQueued({ channel: 'sms', id: row.id, purpose: row.template, createdAt: new Date().toISOString() });
  res.json({ ok: true });
});

adminRouter.post('/sms/run-reminders', async (_req, res) => {
  const result = await runReminderSweep();
  res.json({ ok: true, ...result });
});

adminRouter.get('/contact-messages', (_req, res) => {
  const db = getDb();
  res.json({
    messages: db
      .prepare('SELECT * FROM driver_contact_messages ORDER BY created_at DESC LIMIT 200')
      .all(),
  });
});

adminRouter.patch('/contact-messages/:id', async (req, res) => {
  const db = getDb();
  const msg = db
    .prepare('SELECT * FROM driver_contact_messages WHERE id = ?')
    .get(req.params.id) as
    | { id: string; sender_phone: string; subject: string; status: string; admin_reply: string | null }
    | undefined;
  if (!msg) {
    res.status(404).json({ error: 'Fariinta lama helin.' });
    return;
  }
  const reply = req.body?.adminReply !== undefined ? String(req.body.adminReply) : msg.admin_reply;
  const status = String(req.body?.status ?? (reply ? 'replied' : msg.status));
  db.prepare(
    'UPDATE driver_contact_messages SET admin_reply = ?, status = ?, updated_at = ? WHERE id = ?',
  ).run(reply, status, new Date().toISOString(), msg.id);

  if (req.body?.adminReply) {
    await sendSms({
      toPhone: msg.sender_phone,
      template: 'ADMIN_CONTACT_REPLY',
      message: `${getSettingString('app_name', 'CAFAAS')} Jawaab (${msg.subject}): ${reply}`,
    });
  }

  res.json({ ok: true });
});

adminRouter.get('/rebooking-logs', (_req, res) => {
  const db = getDb();
  res.json({
    logs: db
      .prepare(
        `SELECT rl.*, oldt.pnr_code AS old_pnr, newt.pnr_code AS new_pnr, oldt.passenger_name
         FROM rebooking_log rl
         LEFT JOIN tickets oldt ON oldt.id = rl.old_ticket_id
         LEFT JOIN tickets newt ON newt.id = rl.new_ticket_id
         ORDER BY rl.created_at DESC LIMIT 200`,
      )
      .all(),
  });
});

adminRouter.get('/audit-logs', (_req, res) => {
  const db = getDb();
  res.json({
    logs: db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 200').all(),
  });
});

// ── Embedded 24/7 Cloud WhatsApp (QR directly inside the server!) ──────────
adminRouter.get('/whatsapp/embedded/status', (_req, res) => {
  res.json({
    mode: getActiveWhatsappMode(),
    ...getEmbeddedWhatsappStatus(),
  });
});

adminRouter.post('/whatsapp/embedded/start', async (_req, res) => {
  const st = await startEmbeddedWhatsapp();
  res.json({ ok: true, mode: getActiveWhatsappMode(), ...st });
});

adminRouter.post('/whatsapp/embedded/logout', async (_req, res) => {
  const st = await logoutEmbeddedWhatsapp();
  res.json({ ok: true, mode: getActiveWhatsappMode(), ...st });
});

adminRouter.post('/whatsapp/embedded/drain', async (_req, res) => {
  const result = await drainPendingEmbeddedWhatsapp();
  res.json({ ok: true, ...result });
});

adminRouter.post('/whatsapp/embedded/set-mode', async (req, res) => {
  const mode = String(req.body?.mode ?? 'embedded_qr');
  if (mode !== 'embedded_qr' && mode !== 'admin_queue') {
    res.status(400).json({ error: 'Mode-ku waa inuu noqdaa embedded_qr ama admin_queue.' });
    return;
  }
  updateSetting('whatsapp_mode', mode, req.authUser!.sub);
  if (mode === 'embedded_qr') {
    await startEmbeddedWhatsapp();
    drainPendingEmbeddedWhatsapp().catch(() => {});
  }
  writeAuditLog({
    actorUserId: req.authUser!.sub,
    actorRole: 'admin',
    action: 'WHATSAPP_MODE_SWITCHED',
    entityType: 'system_settings',
    entityId: 'whatsapp_mode',
    details: { mode },
  });
  res.json({
    ok: true,
    mode,
    ...getEmbeddedWhatsappStatus(),
  });
});

adminRouter.post('/whatsapp/embedded/test', async (req, res) => {
  const toPhone = String(req.body?.toPhone ?? getWhatsappSenderPhone()).trim();
  try {
    const appName = getSettingString('app_name', 'CAFAAS');
    const sent = await sendEmbeddedWhatsappText(
      toPhone,
      `${appName} 24/7 Cloud WhatsApp: Tijaabo toos ah oo server-ka dhexdiisa ah! Hadda xitaa haddii kombiyuutarku dansan yahay, OTP-yadu si otomaatig ah ayay u baxayaan.`,
    );
    res.json({
      ok: true,
      externalId: sent.externalId,
      message: `Fariinta tijaabada ah server-ka dhexdiisa ayaa looga diray ${toPhone}!`,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Diristu way fashilantay.',
    });
  }
});

// ── WhatsApp OTP Outbox (Admin mobile app & web panel dispatcher from +252619232487) ──
adminRouter.get('/whatsapp/outbox', (_req, res) => {
  expireOldWhatsappOtps();
  const db = getDb();
  const items = db
    .prepare(
      `SELECT * FROM whatsapp_outbox
       ORDER BY CASE status WHEN 'PENDING' THEN 0 ELSE 1 END, created_at DESC LIMIT 200`,
    )
    .all() as Array<{ status: string }>;
  const pendingCount = items.filter((i) => i.status === 'PENDING').length;
  res.json({
    items,
    pendingCount,
    ...getWhatsappGatewayStatus(),
  });
});

adminRouter.post('/whatsapp/test', async (req, res) => {
  const toPhone = String(req.body?.toPhone ?? getWhatsappSenderPhone()).trim();
  if (toPhone.replace(/\D/g, '').length < 7) {
    res.status(400).json({ error: 'Fadlan geli lambar WhatsApp oo sax ah.' });
    return;
  }
  const appName = getSettingString('app_name', 'CAFAAS');
  const row = await sendWhatsAppNotice({
    toPhone,
    recipientName: 'Tijaabo Admin',
    purpose: 'admin_test',
    message: `${appName}: Tijaabo toos ah oo WhatsApp Gateway ah (${getActiveWhatsappMode()}). Haddii aad fariintan heshay, OTP-yada si 100% otomaatig ah ayay u baxayaan!`,
  });
  res.json({
    ok: row.status === 'SENT',
    status: row.status,
    mode: row.delivery_mode,
    senderPhone: row.from_phone,
    error: row.error_message,
    waLink: row.wa_link,
    message:
      row.status === 'SENT'
        ? `Fariinta tijaabada ah si otomaatig ah ayaa loogu diray ${row.to_phone}!`
        : row.status === 'PENDING'
          ? 'Gateway otomaatig ah wali lama xirin (admin_queue). Fariintu waxay ku jirtaa liiska sugaya.'
          : `Dirista way fashilantay: ${row.error_message ?? 'error'}`,
  });
});

adminRouter.post('/whatsapp/outbox/:id/mark-sent', (req, res) => {
  const db = getDb();
  const row = db
    .prepare('SELECT id, to_phone, message, purpose FROM whatsapp_outbox WHERE id = ?')
    .get(req.params.id) as
    | { id: string; to_phone: string; message: string; purpose: string }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Fariinta WhatsApp lama helin.' });
    return;
  }
  const now = new Date().toISOString();
  // Security: scrub plaintext 6-digit OTP once dispatched so history never leaks codes
  db.prepare(
    `UPDATE whatsapp_outbox
     SET status = 'SENT', message = ?, wa_link = NULL,
         dispatched_by_user_id = ?, dispatched_at = ?, updated_at = ?
     WHERE id = ?`,
  ).run(scrubOtpFromText(row.message), req.authUser!.sub, now, now, row.id);

  writeAuditLog({
    actorUserId: req.authUser!.sub,
    actorRole: 'admin',
    action: 'ADMIN_WHATSAPP_OTP_SENT',
    entityType: 'whatsapp_outbox',
    entityId: row.id,
    details: { toPhone: row.to_phone, purpose: row.purpose },
  });

  res.json({ ok: true });
});

adminRouter.post('/whatsapp/outbox/:id/mark-failed', (req, res) => {
  const db = getDb();
  const row = db
    .prepare('SELECT id, to_phone, message, purpose FROM whatsapp_outbox WHERE id = ?')
    .get(req.params.id) as
    | { id: string; to_phone: string; message: string; purpose: string }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Fariinta WhatsApp lama helin.' });
    return;
  }
  const errorMessage = String(req.body?.errorMessage ?? 'Delivery failed').slice(0, 400);
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE whatsapp_outbox
     SET status = 'FAILED', error_message = ?, message = ?, wa_link = NULL, updated_at = ?
     WHERE id = ?`,
  ).run(errorMessage, scrubOtpFromText(row.message), now, row.id);

  writeAuditLog({
    actorUserId: req.authUser!.sub,
    actorRole: 'admin',
    action: 'ADMIN_WHATSAPP_OTP_FAILED',
    entityType: 'whatsapp_outbox',
    entityId: row.id,
    details: { toPhone: row.to_phone, purpose: row.purpose, errorMessage },
  });

  res.json({ ok: true });
});

adminRouter.post('/whatsapp/outbox/:id/cancel', (req, res) => {
  const db = getDb();
  const row = db
    .prepare('SELECT id, message FROM whatsapp_outbox WHERE id = ?')
    .get(req.params.id) as { id: string; message: string } | undefined;
  if (!row) {
    res.status(404).json({ error: 'Fariinta WhatsApp lama helin.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE whatsapp_outbox
     SET status = 'CANCELLED', message = ?, wa_link = NULL, updated_at = ?
     WHERE id = ?`,
  ).run(scrubOtpFromText(row.message), now, row.id);

  res.json({ ok: true });
});

// ── Email OTP Outbox & Encrypted In-Panel Gateway Config ─────────────────
adminRouter.get('/email/config', (_req, res) => {
  res.json(getEmailAdminConfig());
});

adminRouter.put('/email/config', (req, res) => {
  const b = req.body ?? {};
  const allowedModes = new Set(['admin_queue', 'webhook', 'resend', 'brevo', 'smtp']);
  const mode = b.mode && allowedModes.has(String(b.mode)) ? (String(b.mode) as EmailMode) : undefined;
  const saved = saveEmailAdminConfig(
    {
      mode,
      fromEmail: b.fromEmail !== undefined ? String(b.fromEmail) : undefined,
      smtpHost: b.smtpHost !== undefined ? String(b.smtpHost) : undefined,
      smtpPort: b.smtpPort !== undefined ? Number(b.smtpPort) : undefined,
      smtpSecure: b.smtpSecure !== undefined ? Boolean(b.smtpSecure) : undefined,
      smtpUser: b.smtpUser !== undefined ? String(b.smtpUser) : undefined,
      smtpPass: b.smtpPass !== undefined ? String(b.smtpPass) : undefined,
      clearSmtpPass: b.clearSmtpPass === true,
      webhookUrl: b.webhookUrl !== undefined ? String(b.webhookUrl) : undefined,
      webhookSecret: b.webhookSecret !== undefined ? String(b.webhookSecret) : undefined,
      brevoApiKey: b.brevoApiKey !== undefined ? String(b.brevoApiKey) : undefined,
      resendApiKey: b.resendApiKey !== undefined ? String(b.resendApiKey) : undefined,
    },
    req.authUser!.sub,
  );
  writeAuditLog({
    actorUserId: req.authUser!.sub,
    actorRole: 'admin',
    action: 'EMAIL_CONFIG_UPDATED',
    entityType: 'private_settings',
    details: { mode: saved.mode, smtpHost: saved.smtpHost, smtpPort: saved.smtpPort },
  });
  res.json({ ok: true, config: saved });
});

adminRouter.get('/email/outbox', (_req, res) => {
  expireOldEmailOtps();
  const db = getDb();
  const items = db
    .prepare(
      `SELECT * FROM email_outbox
       ORDER BY CASE status WHEN 'PENDING' THEN 0 ELSE 1 END, created_at DESC LIMIT 200`,
    )
    .all() as Array<{ status: string }>;
  const pendingCount = items.filter((i) => i.status === 'PENDING').length;
  res.json({
    items,
    pendingCount,
    ...getEmailGatewayStatus(),
  });
});

adminRouter.post('/email/test', async (req, res) => {
  const toEmail = String(req.body?.toEmail ?? getSettingString('support_email', '')).trim().toLowerCase();
  if (!toEmail || !toEmail.includes('@')) {
    res.status(400).json({ error: 'Fadlan geli cinwaan email oo sax ah.' });
    return;
  }
  const appName = getSettingString('app_name', 'CAFAAS');
  const row = await sendEmailNotice({
    toEmail,
    recipientName: 'Tijaabo Admin',
    purpose: 'admin_test',
    subject: `${appName} — Tijaabo Email OTP Gateway`,
    textBody: `${appName}: Tijaabo toos ah oo Email OTP Gateway ah (${getActiveEmailMode()}). Haddii aad email-kan heshay, OTP-yada si otomaatig ah ayay u baxayaan!`,
  });
  res.json({
    ok: row.status === 'SENT',
    status: row.status,
    mode: row.delivery_mode,
    fromEmail: getEmailFromAddress(),
    error: row.error_message,
    message:
      row.status === 'SENT'
        ? `Email-ka tijaabada ah si otomaatig ah ayaa loogu diray ${row.to_email}!`
        : row.status === 'PENDING'
          ? 'Email gateway server-side wali lama xirin (admin_queue). Email-ku wuxuu ku jiraa liiska sugaya ee Desktop Sender-ka.'
          : `Dirista email-ka way fashilantay: ${row.error_message ?? 'error'}`,
  });
});

adminRouter.post('/email/outbox/:id/mark-sent', (req, res) => {
  const db = getDb();
  const row = db
    .prepare('SELECT id, to_email, text_body, html_body, purpose FROM email_outbox WHERE id = ?')
    .get(req.params.id) as
    | { id: string; to_email: string; text_body: string; html_body: string; purpose: string }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Email-ka lama helin.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE email_outbox
     SET status = 'SENT', text_body = ?, html_body = ?,
         external_id = COALESCE(external_id, ?),
         dispatched_by_user_id = ?, dispatched_at = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    scrubOtpFromText(row.text_body),
    scrubOtpFromText(row.html_body),
    req.body?.externalId ? String(req.body.externalId).slice(0, 200) : null,
    req.authUser!.sub,
    now,
    now,
    row.id,
  );

  writeAuditLog({
    actorUserId: req.authUser!.sub,
    actorRole: 'admin',
    action: 'ADMIN_EMAIL_OTP_SENT',
    entityType: 'email_outbox',
    entityId: row.id,
    details: { toEmail: row.to_email, purpose: row.purpose },
  });

  res.json({ ok: true });
});

adminRouter.post('/email/outbox/:id/mark-failed', (req, res) => {
  const db = getDb();
  const row = db
    .prepare('SELECT id, to_email, text_body, html_body, purpose FROM email_outbox WHERE id = ?')
    .get(req.params.id) as
    | { id: string; to_email: string; text_body: string; html_body: string; purpose: string }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Email-ka lama helin.' });
    return;
  }
  const errorMessage = String(req.body?.errorMessage ?? 'SMTP delivery failed').slice(0, 400);
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE email_outbox
     SET status = 'FAILED', error_message = ?, text_body = ?, html_body = ?, updated_at = ?
     WHERE id = ?`,
  ).run(errorMessage, scrubOtpFromText(row.text_body), scrubOtpFromText(row.html_body), now, row.id);

  writeAuditLog({
    actorUserId: req.authUser!.sub,
    actorRole: 'admin',
    action: 'ADMIN_EMAIL_OTP_FAILED',
    entityType: 'email_outbox',
    entityId: row.id,
    details: { toEmail: row.to_email, purpose: row.purpose, errorMessage },
  });

  res.json({ ok: true });
});

adminRouter.post('/email/outbox/:id/cancel', (req, res) => {
  const db = getDb();
  const row = db
    .prepare('SELECT id, text_body, html_body FROM email_outbox WHERE id = ?')
    .get(req.params.id) as { id: string; text_body: string; html_body: string } | undefined;
  if (!row) {
    res.status(404).json({ error: 'Email-ka lama helin.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE email_outbox
     SET status = 'CANCELLED', text_body = ?, html_body = ?, updated_at = ?
     WHERE id = ?`,
  ).run(scrubOtpFromText(row.text_body), scrubOtpFromText(row.html_body), now, row.id);

  res.json({ ok: true });
});
