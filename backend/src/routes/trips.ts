import { Router } from 'express';
import { z } from 'zod';
import { getDb, releaseExpiredSeatLocks, writeAuditLog } from '../db/database.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { randomId, roundMoney } from '../utils/crypto.js';
import {
  computeRebookingAddonFee,
  getSettingNumber,
  getSettingString,
} from '../services/settings.js';
import { formatShortDate, sendSms } from '../services/sms.js';

export const tripsRouter = Router();

// Public routes list (cities & stations)
tripsRouter.get('/routes', (_req, res) => {
  const db = getDb();
  const routes = db
    .prepare('SELECT * FROM routes WHERE is_active = 1 ORDER BY origin_city, destination_city')
    .all();
  res.json({ routes });
});

// Public search trips with driver + vehicle + seat counts
tripsRouter.get('/', (req, res) => {
  releaseExpiredSeatLocks();
  const db = getDb();
  const origin = String(req.query.origin ?? '').trim();
  const destination = String(req.query.destination ?? '').trim();
  const date = String(req.query.date ?? '').trim();
  const routeId = String(req.query.routeId ?? '').trim();
  const includeAllStatuses = req.query.all === 'true';

  const conditions: string[] = ['d.status = \'approved\''];
  const params: Array<string | number> = [];

  if (!includeAllStatuses) {
    conditions.push("tr.status IN ('scheduled', 'boarding', 'delayed')");
  }
  if (origin) {
    conditions.push('LOWER(r.origin_city) LIKE LOWER(?)');
    params.push(`%${origin}%`);
  }
  if (destination) {
    conditions.push('LOWER(r.destination_city) LIKE LOWER(?)');
    params.push(`%${destination}%`);
  }
  if (routeId) {
    conditions.push('tr.route_id = ?');
    params.push(routeId);
  }
  if (date) {
    conditions.push('substr(tr.departure_at, 1, 10) = ?');
    params.push(date);
  }

  const rows = db
    .prepare(
      `SELECT tr.*,
              r.origin_city, r.destination_city, r.pickup_point, r.dropoff_point,
              r.distance_km, r.est_duration_min,
              u.full_name AS driver_name, u.phone AS driver_phone,
              d.rating_avg AS driver_rating, d.total_trips AS driver_total_trips, d.city AS driver_city,
              v.plate_number, v.vehicle_type, v.make_model, v.color, v.total_seats, v.features_json,
              (SELECT COUNT(*) FROM tickets tk
               WHERE tk.trip_id = tr.id AND tk.status IN ('PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN')) AS booked_seats
       FROM trips tr
       JOIN routes r ON r.id = tr.route_id
       JOIN drivers d ON d.id = tr.driver_id
       JOIN users u ON u.id = d.user_id
       JOIN vehicles v ON v.id = tr.vehicle_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY tr.departure_at ASC`,
    )
    .all(...params) as Array<Record<string, unknown>>;

  const trips = rows.map((row) => {
    const totalSeats = Number(row.total_seats ?? 0);
    const bookedSeats = Number(row.booked_seats ?? 0);
    const priceUsd = Number(row.price_usd ?? 0);
    return {
      ...row,
      features: safeJsonParse(row.features_json as string, []),
      available_seats: Math.max(0, totalSeats - bookedSeats),
      rebooking_addon_fee_usd: computeRebookingAddonFee(priceUsd),
      no_show_penalty_percent: getSettingNumber('no_show_penalty_percent', 20),
    };
  });

  res.json({ trips });
});

// Public single trip details + interactive seat map
tripsRouter.get('/:id', (req, res) => {
  releaseExpiredSeatLocks();
  const db = getDb();
  const row = db
    .prepare(
      `SELECT tr.*,
              r.origin_city, r.destination_city, r.pickup_point, r.dropoff_point,
              r.distance_km, r.est_duration_min,
              u.full_name AS driver_name, u.phone AS driver_phone,
              d.rating_avg AS driver_rating, d.total_trips AS driver_total_trips, d.experience_years,
              v.plate_number, v.vehicle_type, v.make_model, v.color, v.total_seats, v.features_json
       FROM trips tr
       JOIN routes r ON r.id = tr.route_id
       JOIN drivers d ON d.id = tr.driver_id
       JOIN users u ON u.id = d.user_id
       JOIN vehicles v ON v.id = tr.vehicle_id
       WHERE tr.id = ?`,
    )
    .get(String(req.params.id)) as Record<string, unknown> | undefined;

  if (!row) {
    res.status(404).json({ error: 'Safarka lama helin.' });
    return;
  }

  const occupiedRows = db
    .prepare(
      `SELECT seat_number, status FROM tickets
       WHERE trip_id = ? AND status IN ('PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN')`,
    )
    .all(req.params.id) as Array<{ seat_number: number; status: string }>;

  const occupiedMap = new Map(occupiedRows.map((o) => [o.seat_number, o.status]));
  const totalSeats = Number(row.total_seats);
  const seats = Array.from({ length: totalSeats }, (_, idx) => {
    const seatNumber = idx + 1;
    const status = occupiedMap.get(seatNumber);
    return {
      seatNumber,
      status: status === 'PENDING_PAYMENT' ? 'locked' : status ? 'booked' : 'available',
    };
  });

  const reviews = db
    .prepare(
      `SELECT rv.rating, rv.comment, rv.created_at, u.full_name AS passenger_name
       FROM reviews rv
       JOIN users u ON u.id = rv.passenger_id
       WHERE rv.driver_id = ?
       ORDER BY rv.created_at DESC LIMIT 10`,
    )
    .all(row.driver_id as string);

  res.json({
    trip: {
      ...row,
      features: safeJsonParse(row.features_json as string, []),
      available_seats: seats.filter((s) => s.status === 'available').length,
      rebooking_addon_fee_usd: computeRebookingAddonFee(Number(row.price_usd)),
      no_show_penalty_percent: getSettingNumber('no_show_penalty_percent', 20),
      checkin_minutes_before: getSettingNumber('checkin_minutes_before', 45),
      seats,
      reviews,
    },
  });
});

// Driver creates a new trip ("Diyaar baan ahay")
const createTripSchema = z.object({
  vehicleId: z.string().min(1),
  routeId: z.string().min(1),
  departureAt: z.string().min(10),
  priceUsd: z.coerce.number().positive().max(1000),
  pickupDetails: z.string().max(300).optional(),
  termsText: z.string().max(2000).optional(),
});

tripsRouter.post('/', requireAuth, requireRole('driver', 'admin'), (req, res) => {
  const parsed = createTripSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Xogta safarka ma dhammeystirna.', details: parsed.error.flatten() });
    return;
  }

  const db = getDb();
  const data = parsed.data;
  const driver =
    req.authUser!.role === 'admin'
      ? (db
          .prepare('SELECT id, status FROM drivers WHERE id = (SELECT driver_id FROM vehicles WHERE id = ?)')
          .get(data.vehicleId) as { id: string; status: string } | undefined)
      : (db
          .prepare('SELECT id, status FROM drivers WHERE user_id = ?')
          .get(req.authUser!.sub) as { id: string; status: string } | undefined);

  if (!driver) {
    res.status(404).json({ error: 'Xogta darawalka lama helin.' });
    return;
  }
  if (req.authUser!.role !== 'admin' && driver.status !== 'approved') {
    res.status(403).json({
      error: 'Akoonkaaga darawalnimo wali lama ansixin. Fadlan la xiriir maamulka CAFAAS.',
    });
    return;
  }

  const vehicle = db
    .prepare('SELECT id, driver_id, is_active FROM vehicles WHERE id = ?')
    .get(data.vehicleId) as { id: string; driver_id: string; is_active: number } | undefined;
  if (!vehicle || !vehicle.is_active || (req.authUser!.role !== 'admin' && vehicle.driver_id !== driver.id)) {
    res.status(400).json({ error: 'Gaarigan kuuma diiwaangashana ama ma shaqeynayo.' });
    return;
  }

  const route = db
    .prepare('SELECT * FROM routes WHERE id = ? AND is_active = 1')
    .get(data.routeId) as
    | { id: string; est_duration_min: number; min_price_usd: number; max_price_usd: number; pickup_point: string }
    | undefined;
  if (!route) {
    res.status(404).json({ error: 'Waddadan lama helin.' });
    return;
  }

  if (data.priceUsd < route.min_price_usd || data.priceUsd > route.max_price_usd) {
    res.status(400).json({
      error: `Qiimaha waddadan waa inuu u dhexeeyaa $${route.min_price_usd} ilaa $${route.max_price_usd}.`,
    });
    return;
  }

  const depDate = new Date(data.departureAt);
  if (Number.isNaN(depDate.getTime())) {
    res.status(400).json({ error: 'Waqtiga dhaqaaqa ma saxna.' });
    return;
  }
  const arrDate = new Date(depDate.getTime() + route.est_duration_min * 60_000);
  const id = randomId();
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO trips (id, driver_id, vehicle_id, route_id, departure_at, arrival_est_at, price_usd, terms_text, pickup_details, status, delay_minutes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', 0, ?, ?)`,
  ).run(
    id,
    driver.id,
    vehicle.id,
    route.id,
    depDate.toISOString(),
    arrDate.toISOString(),
    roundMoney(data.priceUsd),
    data.termsText?.trim() || getSettingString('default_ticket_terms'),
    data.pickupDetails?.trim() || route.pickup_point,
    now,
    now,
  );

  writeAuditLog({
    actorUserId: req.authUser!.sub,
    actorRole: req.authUser!.role,
    action: 'TRIP_CREATED',
    entityType: 'trip',
    entityId: id,
    details: { routeId: route.id, priceUsd: data.priceUsd, departureAt: depDate.toISOString() },
  });

  const trip = db.prepare('SELECT * FROM trips WHERE id = ?').get(id);
  res.status(201).json({ trip });
});

// Driver views passenger manifest for their trip
tripsRouter.get('/:id/passengers', requireAuth, requireRole('driver', 'admin'), (req, res) => {
  const db = getDb();
  const trip = db.prepare('SELECT id, driver_id FROM trips WHERE id = ?').get(String(req.params.id)) as
    | { id: string; driver_id: string }
    | undefined;
  if (!trip) {
    res.status(404).json({ error: 'Safarka lama helin.' });
    return;
  }

  if (req.authUser!.role !== 'admin') {
    const driver = db.prepare('SELECT id FROM drivers WHERE user_id = ?').get(req.authUser!.sub) as
      | { id: string }
      | undefined;
    if (!driver || driver.id !== trip.driver_id) {
      res.status(403).json({ error: 'Awood uma lihid aragtida rakaabka safarkan.' });
      return;
    }
  }

  const passengers = db
    .prepare(
      `SELECT id, pnr_code, passenger_name, passenger_phone, seat_number,
              base_fare_usd, total_price_usd, rebooking_addon_selected, status, qr_token, created_at
       FROM tickets
       WHERE trip_id = ? AND status NOT IN ('CANCELLED')
       ORDER BY seat_number ASC`,
    )
    .all(trip.id);

  res.json({ passengers });
});

// Driver updates trip status / delay notice (sends SMS to booked passengers!)
const updateStatusSchema = z.object({
  status: z.enum(['scheduled', 'boarding', 'departed', 'delayed', 'completed']),
  delayMinutes: z.coerce.number().int().min(0).max(600).optional(),
  message: z.string().max(400).optional(),
});

tripsRouter.patch('/:id/status', requireAuth, requireRole('driver', 'admin'), async (req, res) => {
  const parsed = updateStatusSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Xaaladda safarka ma saxna.' });
    return;
  }
  const db = getDb();
  const trip = db
    .prepare(
      `SELECT tr.*, r.origin_city, r.destination_city
       FROM trips tr JOIN routes r ON r.id = tr.route_id
       WHERE tr.id = ?`,
    )
    .get(String(req.params.id)) as
    | { id: string; driver_id: string; origin_city: string; destination_city: string }
    | undefined;
  if (!trip) {
    res.status(404).json({ error: 'Safarka lama helin.' });
    return;
  }
  if (req.authUser!.role !== 'admin') {
    const driver = db.prepare('SELECT id FROM drivers WHERE user_id = ?').get(req.authUser!.sub) as
      | { id: string }
      | undefined;
    if (!driver || driver.id !== trip.driver_id) {
      res.status(403).json({ error: 'Awood uma lihid beddelaadda safarkan.' });
      return;
    }
  }

  const now = new Date().toISOString();
  db.prepare('UPDATE trips SET status = ?, delay_minutes = ?, updated_at = ? WHERE id = ?').run(
    parsed.data.status,
    parsed.data.delayMinutes ?? 0,
    now,
    trip.id,
  );

  if (parsed.data.status === 'completed') {
    db.prepare(
      `UPDATE tickets SET status = 'COMPLETED', updated_at = ?
       WHERE trip_id = ? AND status = 'CHECKED_IN'`,
    ).run(now, trip.id);
    db.prepare(
      'UPDATE drivers SET total_trips = total_trips + 1, updated_at = ? WHERE id = ?',
    ).run(now, trip.driver_id);
  }

  if (['boarding', 'delayed', 'departed'].includes(parsed.data.status) || parsed.data.message) {
    const activePassengers = db
      .prepare(
        `SELECT id, passenger_phone, pnr_code FROM tickets
         WHERE trip_id = ? AND status IN ('CONFIRMED', 'CHECKED_IN')`,
      )
      .all(trip.id) as Array<{ id: string; passenger_phone: string; pnr_code: string }>;

    const statusLabel =
      parsed.data.status === 'boarding'
        ? 'Gaarigu wuu diyaar yahay oo rakaabku way fuulayaan!'
        : parsed.data.status === 'delayed'
          ? `Gaarigu wuu daahay (${parsed.data.delayMinutes ?? 15} daqiiqo).`
          : parsed.data.status === 'departed'
            ? 'Gaarigii wuu dhaqaaqay.'
            : 'Cusbooneysiin safar.';

    for (const p of activePassengers) {
      await sendSms({
        toPhone: p.passenger_phone,
        template: 'TRIP_STATUS_UPDATE',
        relatedTicketId: p.id,
        message: `${getSettingString('app_name', 'CAFAAS')} (${p.pnr_code}): ${trip.origin_city} -> ${trip.destination_city}. ${statusLabel} ${parsed.data.message ?? ''}`.trim(),
      });
    }
  }

  res.json({ ok: true, status: parsed.data.status });
});

// Driver QR / PNR Check-in
const checkInSchema = z.object({
  qrToken: z.string().optional(),
  pnrCode: z.string().optional(),
});

tripsRouter.post('/:id/check-in', requireAuth, requireRole('driver', 'admin'), (req, res) => {
  const parsed = checkInSchema.safeParse(req.body);
  if (!parsed.success || (!parsed.data.qrToken && !parsed.data.pnrCode)) {
    res.status(400).json({ error: 'Fadlan scan-garee QR code ama geli lambarka PNR.' });
    return;
  }

  const db = getDb();
  const trip = db.prepare('SELECT id, driver_id FROM trips WHERE id = ?').get(String(req.params.id)) as
    | { id: string; driver_id: string }
    | undefined;
  if (!trip) {
    res.status(404).json({ error: 'Safarka lama helin.' });
    return;
  }
  if (req.authUser!.role !== 'admin') {
    const driver = db.prepare('SELECT id FROM drivers WHERE user_id = ?').get(req.authUser!.sub) as
      | { id: string }
      | undefined;
    if (!driver || driver.id !== trip.driver_id) {
      res.status(403).json({ error: 'Awood uma lihid xaqiijinta tikidka safarkan.' });
      return;
    }
  }

  const ticket = parsed.data.qrToken
    ? (db
        .prepare('SELECT * FROM tickets WHERE trip_id = ? AND qr_token = ?')
        .get(trip.id, parsed.data.qrToken.trim()) as Record<string, unknown> | undefined)
    : (db
        .prepare('SELECT * FROM tickets WHERE trip_id = ? AND UPPER(pnr_code) = UPPER(?)')
        .get(trip.id, parsed.data.pnrCode!.trim()) as Record<string, unknown> | undefined);

  if (!ticket) {
    res.status(404).json({ error: 'Tikidkan lagama helin safarkan!' });
    return;
  }
  if (ticket.status === 'CHECKED_IN') {
    res.json({ ok: true, alreadyCheckedIn: true, ticket });
    return;
  }
  if (ticket.status !== 'CONFIRMED') {
    res.status(400).json({ error: `Tikidkan lama xaqiijin karo (${ticket.status}).` });
    return;
  }

  const now = new Date().toISOString();
  db.prepare("UPDATE tickets SET status = 'CHECKED_IN', updated_at = ? WHERE id = ?").run(
    now,
    ticket.id as string,
  );

  res.json({
    ok: true,
    ticket: db.prepare('SELECT * FROM tickets WHERE id = ?').get(ticket.id as string),
    message: 'Rakaabka waa la xaqiijiyay!',
  });
});

// Close boarding -> marks remaining CONFIRMED tickets as REBOOK_ELIGIBLE (No-Show) & sends SMS!
tripsRouter.post('/:id/close-boarding', requireAuth, requireRole('driver', 'admin'), async (req, res) => {
  const db = getDb();
  const trip = db
    .prepare(
      `SELECT tr.*, r.origin_city, r.destination_city
       FROM trips tr JOIN routes r ON r.id = tr.route_id
       WHERE tr.id = ?`,
    )
    .get(String(req.params.id)) as
    | {
        id: string;
        driver_id: string;
        departure_at: string;
        origin_city: string;
        destination_city: string;
      }
    | undefined;
  if (!trip) {
    res.status(404).json({ error: 'Safarka lama helin.' });
    return;
  }
  if (req.authUser!.role !== 'admin') {
    const driver = db.prepare('SELECT id FROM drivers WHERE user_id = ?').get(req.authUser!.sub) as
      | { id: string }
      | undefined;
    if (!driver || driver.id !== trip.driver_id) {
      res.status(403).json({ error: 'Awood uma lihid xiridda bixitaanka safarkan.' });
      return;
    }
  }

  const now = new Date().toISOString();
  const rebookWindowHours = getSettingNumber('rebook_window_hours', 48);
  const noShowPenaltyPct = getSettingNumber('no_show_penalty_percent', 20);
  const rebookExpiresAt = new Date(Date.now() + rebookWindowHours * 3600_000).toISOString();

  const missedTickets = db
    .prepare(
      `SELECT id, pnr_code, passenger_phone, base_fare_usd, rebooking_addon_selected
       FROM tickets WHERE trip_id = ? AND status = 'CONFIRMED'`,
    )
    .all(trip.id) as Array<{
    id: string;
    pnr_code: string;
    passenger_phone: string;
    base_fare_usd: number;
    rebooking_addon_selected: number;
  }>;

  db.prepare(
    `UPDATE trips SET status = 'departed', boarding_closed_at = ?, updated_at = ? WHERE id = ?`,
  ).run(now, now, trip.id);

  for (const tk of missedTickets) {
    const penaltyPct = tk.rebooking_addon_selected === 1 ? 0 : noShowPenaltyPct;
    const penaltyUsd = roundMoney((tk.base_fare_usd * penaltyPct) / 100);
    const creditUsd = roundMoney(Math.max(0, tk.base_fare_usd - penaltyUsd));

    db.prepare(
      `UPDATE tickets
       SET status = 'REBOOK_ELIGIBLE',
           fault_type = 'passenger',
           penalty_percent_used = ?,
           penalty_applied_usd = ?,
           rebook_credit_usd = ?,
           rebook_expires_at = ?,
           updated_at = ?
       WHERE id = ?`,
    ).run(penaltyPct, penaltyUsd, creditUsd, rebookExpiresAt, now, tk.id);

    const detailMsg =
      tk.rebooking_addon_selected === 1
        ? `Waxaad hore u soo dalbatay Badalaadda Hore — gaari kale ayaad ku wareegi kartaa BILAASH (0% ganaax)!`
        : `Maadaama aadan hore u dalban Badalaadda, ganaaxa waa ${penaltyPct}% ($${penaltyUsd.toFixed(2)}). Waxaad haysataa $${creditUsd.toFixed(2)} oo credit ah.`;

    await sendSms({
      toPhone: tk.passenger_phone,
      template: 'MISSED_TRIP_REBOOK',
      relatedTicketId: tk.id,
      message: `${getSettingString('app_name', 'CAFAAS')}: Gaarigaagii (${trip.origin_city} -> ${trip.destination_city}, ${tk.pnr_code}) wuu dhaqaaqay. ${detailMsg} Fadlan gal app-ka si aad gaari kale ugu beddesho ${rebookWindowHours} saac gudahood (ama la xiriir ${getSettingString('support_phone')}).`,
    });
  }

  writeAuditLog({
    actorUserId: req.authUser!.sub,
    actorRole: req.authUser!.role,
    action: 'BOARDING_CLOSED',
    entityType: 'trip',
    entityId: trip.id,
    details: { missedCount: missedTickets.length, noShowPenaltyPct },
  });

  res.json({
    ok: true,
    missedCount: missedTickets.length,
    rebookWindowHours,
    message: `Bixitaanka waa la xiray. ${missedTickets.length} rakaab maqan ayaa loo diray SMS beddelaadda safarka.`,
  });
});

// Cancel trip (Driver fault -> 0% penalty, 100% credit for every passenger!)
tripsRouter.post('/:id/cancel', requireAuth, requireRole('driver', 'admin'), async (req, res) => {
  const db = getDb();
  const trip = db
    .prepare(
      `SELECT tr.*, r.origin_city, r.destination_city
       FROM trips tr JOIN routes r ON r.id = tr.route_id
       WHERE tr.id = ?`,
    )
    .get(String(req.params.id)) as
    | { id: string; driver_id: string; origin_city: string; destination_city: string }
    | undefined;
  if (!trip) {
    res.status(404).json({ error: 'Safarka lama helin.' });
    return;
  }
  if (req.authUser!.role !== 'admin') {
    const driver = db.prepare('SELECT id FROM drivers WHERE user_id = ?').get(req.authUser!.sub) as
      | { id: string }
      | undefined;
    if (!driver || driver.id !== trip.driver_id) {
      res.status(403).json({ error: 'Awood uma lihid joojinta safarkan.' });
      return;
    }
  }

  const now = new Date().toISOString();
  const penaltyPct = getSettingNumber('driver_fault_penalty_percent', 0);
  const rebookWindowHours = Math.max(72, getSettingNumber('rebook_window_hours', 48));
  const expiresAt = new Date(Date.now() + rebookWindowHours * 3600_000).toISOString();

  const affected = db
    .prepare(
      `SELECT id, pnr_code, passenger_phone, base_fare_usd FROM tickets
       WHERE trip_id = ? AND status IN ('CONFIRMED', 'CHECKED_IN')`,
    )
    .all(trip.id) as Array<{
    id: string;
    pnr_code: string;
    passenger_phone: string;
    base_fare_usd: number;
  }>;

  db.prepare("UPDATE trips SET status = 'cancelled', updated_at = ? WHERE id = ?").run(now, trip.id);

  for (const tk of affected) {
    const penaltyUsd = roundMoney((tk.base_fare_usd * penaltyPct) / 100);
    const creditUsd = roundMoney(tk.base_fare_usd - penaltyUsd);
    db.prepare(
      `UPDATE tickets
       SET status = 'REBOOK_ELIGIBLE',
           fault_type = 'driver',
           penalty_percent_used = ?,
           penalty_applied_usd = ?,
           rebook_credit_usd = ?,
           rebook_expires_at = ?,
           updated_at = ?
       WHERE id = ?`,
    ).run(penaltyPct, penaltyUsd, creditUsd, expiresAt, now, tk.id);

    await sendSms({
      toPhone: tk.passenger_phone,
      template: 'TRIP_CANCELLED_DRIVER_FAULT',
      relatedTicketId: tk.id,
      message: `${getSettingString('app_name', 'CAFAAS')}: Waan ka xunnahay! Safarkaaga ${trip.origin_city} -> ${trip.destination_city} (${tk.pnr_code}) waa la joojiyay cillad gaari/darawal awgeed. Waxaad si BILAASH ah (${penaltyPct}% ganaax) ugu wareegi kartaa gaari kale ama lacag-celin buuxda ayaad codsan kartaa.`,
    });
  }

  writeAuditLog({
    actorUserId: req.authUser!.sub,
    actorRole: req.authUser!.role,
    action: 'TRIP_CANCELLED',
    entityType: 'trip',
    entityId: trip.id,
    details: { affectedTickets: affected.length, reason: req.body?.reason ?? 'driver_fault' },
  });

  res.json({ ok: true, affectedTickets: affected.length });
});

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
