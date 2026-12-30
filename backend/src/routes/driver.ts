import { Router } from 'express';
import { z } from 'zod';
import { getDb, writeAuditLog } from '../db/database.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { randomId } from '../utils/crypto.js';
import { getSettingNumber, getSettingString } from '../services/settings.js';
import { sendSms } from '../services/sms.js';

export const driverRouter = Router();

driverRouter.use(requireAuth, requireRole('driver', 'admin'));

// Driver dashboard summary + profile + vehicles + trips
driverRouter.get('/me', (req, res) => {
  const db = getDb();
  const driver = db
    .prepare(
      `SELECT d.*, u.full_name, u.phone, u.email
       FROM drivers d JOIN users u ON u.id = d.user_id
       WHERE d.user_id = ?`,
    )
    .get(req.authUser!.sub) as Record<string, unknown> | undefined;

  if (!driver) {
    res.status(404).json({ error: 'Xogta darawalka lama helin.' });
    return;
  }

  const vehicles = db
    .prepare('SELECT * FROM vehicles WHERE driver_id = ? ORDER BY created_at DESC')
    .all(driver.id as string);

  const trips = db
    .prepare(
      `SELECT tr.*, r.origin_city, r.destination_city, r.pickup_point, r.dropoff_point,
              v.plate_number, v.make_model, v.vehicle_type, v.total_seats,
              (SELECT COUNT(*) FROM tickets tk
               WHERE tk.trip_id = tr.id AND tk.status IN ('CONFIRMED', 'CHECKED_IN', 'PENDING_PAYMENT')) AS booked_seats,
              (SELECT COUNT(*) FROM tickets tk
               WHERE tk.trip_id = tr.id AND tk.status = 'CHECKED_IN') AS checked_in_seats
       FROM trips tr
       JOIN routes r ON r.id = tr.route_id
       JOIN vehicles v ON v.id = tr.vehicle_id
       WHERE tr.driver_id = ?
       ORDER BY tr.departure_at DESC`,
    )
    .all(driver.id as string);

  const messages = db
    .prepare(
      `SELECT * FROM driver_contact_messages WHERE driver_id = ? ORDER BY created_at DESC`,
    )
    .all(driver.id as string);

  res.json({
    driver,
    vehicles,
    trips,
    messages,
    commissionPercent: getSettingNumber('commission_percent', 10),
    cafaasContact: {
      phone: getSettingString('support_phone'),
      whatsapp: getSettingString('support_whatsapp'),
      email: getSettingString('support_email'),
      officeAddress: getSettingString('office_address'),
    },
  });
});

// Add a new vehicle
const vehicleSchema = z.object({
  plateNumber: z.string().min(2).max(40),
  vehicleType: z.string().min(2).max(40),
  makeModel: z.string().min(2).max(120),
  color: z.string().max(40).optional(),
  totalSeats: z.coerce.number().int().min(1).max(80),
  features: z.array(z.string()).default(['AC']),
});

driverRouter.post('/vehicles', (req, res) => {
  const parsed = vehicleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Xogta gaariga ma saxna.' });
    return;
  }

  const db = getDb();
  const driver = db
    .prepare('SELECT id FROM drivers WHERE user_id = ?')
    .get(req.authUser!.sub) as { id: string } | undefined;
  if (!driver) {
    res.status(404).json({ error: 'Xogta darawalka lama helin.' });
    return;
  }

  const plate = parsed.data.plateNumber.trim().toUpperCase();
  const exists = db.prepare('SELECT id FROM vehicles WHERE plate_number = ?').get(plate);
  if (exists) {
    res.status(409).json({ error: 'Taargadan horay ayaa loo diiwaangeliyay.' });
    return;
  }

  const id = randomId();
  db.prepare(
    `INSERT INTO vehicles (id, driver_id, plate_number, vehicle_type, make_model, color, total_seats, features_json, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
  ).run(
    id,
    driver.id,
    plate,
    parsed.data.vehicleType.trim(),
    parsed.data.makeModel.trim(),
    parsed.data.color?.trim() ?? null,
    parsed.data.totalSeats,
    JSON.stringify(parsed.data.features),
    new Date().toISOString(),
  );

  writeAuditLog({
    actorUserId: req.authUser!.sub,
    actorRole: req.authUser!.role,
    action: 'VEHICLE_ADDED',
    entityType: 'vehicle',
    entityId: id,
    details: { plate, totalSeats: parsed.data.totalSeats },
  });

  res.status(201).json({ vehicle: db.prepare('SELECT * FROM vehicles WHERE id = ?').get(id) });
});

// Driver sends message directly to CAFAAS admin/team
const msgSchema = z.object({
  subject: z.string().min(2).max(160),
  message: z.string().min(3).max(1500),
});

driverRouter.post('/contact', async (req, res) => {
  const parsed = msgSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Fadlan qor mawduuca iyo fariinta.' });
    return;
  }
  const db = getDb();
  const driver = db
    .prepare('SELECT id FROM drivers WHERE user_id = ?')
    .get(req.authUser!.sub) as { id: string } | undefined;
  const user = db
    .prepare('SELECT full_name, phone FROM users WHERE id = ?')
    .get(req.authUser!.sub) as { full_name: string; phone: string };

  const id = randomId();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO driver_contact_messages (id, user_id, driver_id, sender_name, sender_phone, subject, message, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
  ).run(
    id,
    req.authUser!.sub,
    driver?.id ?? null,
    user.full_name,
    user.phone,
    parsed.data.subject.trim(),
    parsed.data.message.trim(),
    now,
    now,
  );

  await sendSms({
    toPhone: user.phone,
    template: 'DRIVER_CONTACT_CONFIRM',
    message: `${getSettingString('app_name', 'CAFAAS')}: Fariintaada "${parsed.data.subject.trim()}" waa nala soo gaarsiiyay. Maamulka ayaa kula soo xiriiri doona.`,
  });

  res.status(201).json({
    id,
    message: 'Fariintaada waa loo diray maamulka CAFAAS.',
  });
});
