import { Router } from 'express';
import { z } from 'zod';
import { getDb, releaseExpiredSeatLocks, withTransaction, writeAuditLog } from '../db/database.js';
import { requireAuth } from '../middleware/auth.js';
import {
  generatePnr,
  generateQrToken,
  normalizePhone,
  randomId,
  roundMoney,
} from '../utils/crypto.js';
import {
  computeRebookingAddonFee,
  getSettingNumber,
  getSettingString,
} from '../services/settings.js';
import { initiateAutomaticPayment, type PaymentProvider } from '../services/payment.js';
import { calculateRebookQuote, executeRebook } from '../services/rebooking.js';

export const ticketsRouter = Router();

const bookTicketSchema = z.object({
  tripId: z.string().min(1),
  seatNumber: z.coerce.number().int().min(1).max(80),
  passengerName: z.string().min(2).max(120),
  passengerPhone: z.string().min(6).max(24),
  // Optional pre-purchase rebooking protection ("Badalaad Hore")!
  rebookingAddonSelected: z.boolean().default(false),
  useWalletCredit: z.boolean().default(false),
  // Optional immediate automatic payment inside booking step
  autoPayProvider: z
    .enum(['EVC_PLUS', 'SOMNET', 'ZAAD', 'SAHAL', 'EDAHAB', 'WAAFIPAY'])
    .optional(),
  paymentPhone: z.string().optional(),
  idempotencyKey: z.string().optional(),
});

ticketsRouter.post('/book', requireAuth, async (req, res) => {
  const parsed = bookTicketSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Xogta tikidka ma saxna.', details: parsed.error.flatten() });
    return;
  }

  releaseExpiredSeatLocks();
  const db = getDb();
  const data = parsed.data;
  const userId = req.authUser!.sub;

  let createdTicket: Record<string, unknown>;
  try {
    createdTicket = withTransaction(() => {
      const trip = db
        .prepare(
          `SELECT tr.*, v.total_seats, r.origin_city, r.destination_city
           FROM trips tr
           JOIN vehicles v ON v.id = tr.vehicle_id
           JOIN routes r ON r.id = tr.route_id
           WHERE tr.id = ?`,
        )
        .get(data.tripId) as
        | {
            id: string;
            price_usd: number;
            status: string;
            terms_text: string;
            total_seats: number;
          }
        | undefined;

      if (!trip) {
        throw new Error('Safarkan lama helin.');
      }
      if (!['scheduled', 'boarding', 'delayed'].includes(trip.status)) {
        throw new Error('Safarkan hadda lama goosan karo.');
      }
      if (data.seatNumber < 1 || data.seatNumber > trip.total_seats) {
        throw new Error(`Kursigu waa inuu u dhexeeyaa 1 ilaa ${trip.total_seats}.`);
      }

      const taken = db
        .prepare(
          `SELECT id FROM tickets
           WHERE trip_id = ? AND seat_number = ?
             AND status IN ('PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN')`,
        )
        .get(trip.id, data.seatNumber);
      if (taken) {
        throw new Error(`Kursiga #${data.seatNumber} horay ayaa loo qabsaday.`);
      }

      const baseFare = roundMoney(trip.price_usd);
      const addonFee = data.rebookingAddonSelected
        ? computeRebookingAddonFee(baseFare)
        : 0;
      const totalPrice = roundMoney(baseFare + addonFee);

      let creditUsed = 0;
      if (data.useWalletCredit) {
        const user = db.prepare('SELECT credit_balance FROM users WHERE id = ?').get(userId) as
          | { credit_balance: number }
          | undefined;
        creditUsed = roundMoney(Math.min(user?.credit_balance ?? 0, totalPrice));
        if (creditUsed > 0) {
          db.prepare(
            'UPDATE users SET credit_balance = ROUND(credit_balance - ?, 2), updated_at = ? WHERE id = ?',
          ).run(creditUsed, new Date().toISOString(), userId);
        }
      }

      const ticketId = randomId();
      const pnr = generatePnr();
      const qrToken = generateQrToken(pnr);
      const now = new Date().toISOString();
      const lockMinutes = getSettingNumber('seat_lock_minutes', 10);
      const lockExpiresAt = new Date(Date.now() + lockMinutes * 60_000).toISOString();

      const penaltyPct = getSettingNumber('no_show_penalty_percent', 20);
      const protectionLine = data.rebookingAddonSelected
        ? `Badalaadda Hore: WAA LA KU DARAY ($${addonFee.toFixed(2)}) — 0% ganaax haddii gaarigu kaa tago.`
        : `Badalaadda Hore: LAMA KU DARIN — Ganaax ${penaltyPct}% ayaa la jarayaa haddii gaarigu kaa tago oo aad gaari kale u wareegto.`;
      const termsSnapshot = `${trip.terms_text || getSettingString('default_ticket_terms')}\n\n${protectionLine}`;

      db.prepare(
        `INSERT INTO tickets (
          id, pnr_code, trip_id, passenger_id, passenger_name, passenger_phone,
          seat_number, base_fare_usd, rebooking_addon_selected, rebooking_addon_fee_usd,
          credit_used_usd, amount_paid_usd, total_price_usd, status, lock_expires_at,
          qr_token, terms_snapshot, fault_type, rebook_credit_usd, penalty_applied_usd,
          penalty_percent_used, rebook_count, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'PENDING_PAYMENT', ?, ?, ?, 'none', 0, 0, 0, 0, ?, ?)`,
      ).run(
        ticketId,
        pnr,
        trip.id,
        userId,
        data.passengerName.trim(),
        normalizePhone(data.passengerPhone),
        data.seatNumber,
        baseFare,
        data.rebookingAddonSelected ? 1 : 0,
        addonFee,
        creditUsed,
        totalPrice,
        lockExpiresAt,
        qrToken,
        termsSnapshot,
        now,
        now,
      );

      writeAuditLog({
        actorUserId: userId,
        actorRole: req.authUser!.role,
        action: 'TICKET_LOCKED',
        entityType: 'ticket',
        entityId: ticketId,
        details: {
          pnr,
          tripId: trip.id,
          seatNumber: data.seatNumber,
          rebookingAddonSelected: data.rebookingAddonSelected,
          addonFee,
          totalPrice,
        },
      });

      return db.prepare('SELECT * FROM tickets WHERE id = ?').get(ticketId) as Record<
        string,
        unknown
      >;
    });
  } catch (err) {
    res.status(409).json({
      error: err instanceof Error ? err.message : 'Kursigan hadda lama qabsan karo.',
    });
    return;
  }

  // Optional automatic payment in the same flow!
  let paymentResult: unknown = null;
  if (data.autoPayProvider || Number(createdTicket.credit_used_usd) >= Number(createdTicket.total_price_usd)) {
    const provider: PaymentProvider =
      Number(createdTicket.credit_used_usd) >= Number(createdTicket.total_price_usd)
        ? 'CREDIT'
        : data.autoPayProvider!;
    try {
      paymentResult = await initiateAutomaticPayment({
        ticketId: createdTicket.id as string,
        userId,
        provider,
        phoneNumber: data.paymentPhone || data.passengerPhone,
        idempotencyKey: data.idempotencyKey,
      });
    } catch (err) {
      res.status(402).json({
        ticket: fetchExpandedTicket(createdTicket.id as string),
        error: err instanceof Error ? err.message : 'Lacag-bixintu way fashilantay.',
      });
      return;
    }
  }

  res.status(201).json({
    ticket: fetchExpandedTicket(createdTicket.id as string),
    payment: paymentResult,
  });
});

// List passenger's own tickets
ticketsRouter.get('/mine', requireAuth, (req, res) => {
  releaseExpiredSeatLocks();
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT tk.*,
              tr.departure_at, tr.arrival_est_at, tr.status AS trip_status, tr.pickup_details, tr.route_id, tr.delay_minutes,
              r.origin_city, r.destination_city, r.pickup_point, r.dropoff_point,
              u.full_name AS driver_name, u.phone AS driver_phone,
              d.rating_avg AS driver_rating,
              v.plate_number, v.vehicle_type, v.make_model, v.color
       FROM tickets tk
       JOIN trips tr ON tr.id = tk.trip_id
       JOIN routes r ON r.id = tr.route_id
       JOIN drivers d ON d.id = tr.driver_id
       JOIN users u ON u.id = d.user_id
       JOIN vehicles v ON v.id = tr.vehicle_id
       WHERE tk.passenger_id = ?
       ORDER BY tk.created_at DESC`,
    )
    .all(req.authUser!.sub);

  res.json({ tickets: rows });
});

// Single ticket details
ticketsRouter.get('/:id', requireAuth, (req, res) => {
  const tk = fetchExpandedTicket(String(req.params.id));
  if (!tk) {
    res.status(404).json({ error: 'Tikidka lama helin.' });
    return;
  }
  if (req.authUser!.role !== 'admin' && tk.passenger_id !== req.authUser!.sub) {
    res.status(403).json({ error: 'Awood uma lihid aragtida tikidkan.' });
    return;
  }
  res.json({ ticket: tk });
});

// Preview missed-trip / voluntary rebooking quote (with 0% if addon bought vs Admin penalty default 20%)
ticketsRouter.get('/:id/rebook-quote', requireAuth, (req, res) => {
  const db = getDb();
  const tk = db.prepare('SELECT id, passenger_id FROM tickets WHERE id = ?').get(String(req.params.id)) as
    | { id: string; passenger_id: string }
    | undefined;
  if (!tk) {
    res.status(404).json({ error: 'Tikidka lama helin.' });
    return;
  }
  if (req.authUser!.role !== 'admin' && tk.passenger_id !== req.authUser!.sub) {
    res.status(403).json({ error: 'Awood uma lihid.' });
    return;
  }

  const newTripId = req.query.newTripId ? String(req.query.newTripId) : undefined;
  const quote = calculateRebookQuote({
    ticketId: tk.id,
    newTripId,
    isAdminOverride: req.authUser!.role === 'admin',
    waivePenalty: req.query.waivePenalty === 'true' && req.authUser!.role === 'admin',
  });

  // Also list alternative trips on the same route with available seats
  const alternatives = db
    .prepare(
      `SELECT tr.*, r.origin_city, r.destination_city, r.pickup_point,
              u.full_name AS driver_name, u.phone AS driver_phone,
              d.rating_avg AS driver_rating,
              v.plate_number, v.vehicle_type, v.make_model, v.total_seats,
              (SELECT COUNT(*) FROM tickets t2
               WHERE t2.trip_id = tr.id AND t2.status IN ('PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN')) AS booked_seats
       FROM trips tr
       JOIN routes r ON r.id = tr.route_id
       JOIN drivers d ON d.id = tr.driver_id
       JOIN users u ON u.id = d.user_id
       JOIN vehicles v ON v.id = tr.vehicle_id
       WHERE tr.route_id = (SELECT t0.route_id FROM trips t0 JOIN tickets tk0 ON tk0.trip_id = t0.id WHERE tk0.id = ?)
         AND tr.id != (SELECT trip_id FROM tickets WHERE id = ?)
         AND tr.status IN ('scheduled', 'boarding', 'delayed')
       ORDER BY tr.departure_at ASC`,
    )
    .all(tk.id, tk.id) as Array<Record<string, unknown>>;

  res.json({
    quote,
    alternativeTrips: alternatives
      .map((a) => ({
        ...a,
        available_seats: Math.max(0, Number(a.total_seats) - Number(a.booked_seats)),
      }))
      .filter((a) => a.available_seats > 0),
  });
});

// Switch / Transfer ticket to another vehicle!
const rebookSchema = z.object({
  newTripId: z.string().min(1),
  newSeatNumber: z.coerce.number().int().min(1).max(80),
  reason: z.string().max(400).optional(),
  autoPayProvider: z
    .enum(['EVC_PLUS', 'SOMNET', 'ZAAD', 'SAHAL', 'EDAHAB', 'WAAFIPAY'])
    .optional(),
  paymentPhone: z.string().optional(),
});

ticketsRouter.post('/:id/rebook', requireAuth, async (req, res) => {
  const parsed = rebookSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Fadlan dooro gaariga iyo kursiga cusub.' });
    return;
  }

  try {
    const result = await executeRebook({
      ticketId: String(req.params.id),
      newTripId: parsed.data.newTripId,
      newSeatNumber: parsed.data.newSeatNumber,
      actorUserId: req.authUser!.sub,
      actorRole: req.authUser!.role,
      reason: parsed.data.reason,
      waivePenalty: false,
    });

    let paymentResult: unknown = null;
    if (result.amountDue > 0 && parsed.data.autoPayProvider) {
      paymentResult = await initiateAutomaticPayment({
        ticketId: result.newTicket.id,
        userId: result.newTicket.passenger_id,
        provider: parsed.data.autoPayProvider,
        phoneNumber: parsed.data.paymentPhone || result.newTicket.passenger_phone,
      });
    }

    res.status(201).json({
      quote: result.quote,
      amountDueUsd: result.amountDue,
      excessCreditUsd: result.excessCredit,
      newTicket: fetchExpandedTicket(result.newTicket.id),
      payment: paymentResult,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Beddelaadda safarku way fashilantay.',
    });
  }
});

// Rate driver after trip
const reviewSchema = z.object({
  rating: z.coerce.number().int().min(1).max(5),
  comment: z.string().max(500).optional(),
});

ticketsRouter.post('/:id/review', requireAuth, (req, res) => {
  const parsed = reviewSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Qiimeyntu waa inay u dhexeysaa 1 ilaa 5.' });
    return;
  }
  const db = getDb();
  const tk = db
    .prepare(
      `SELECT tk.id, tk.passenger_id, tk.trip_id, tk.status, tr.driver_id
       FROM tickets tk JOIN trips tr ON tr.id = tk.trip_id
       WHERE tk.id = ?`,
    )
    .get(String(req.params.id)) as
    | { id: string; passenger_id: string; trip_id: string; status: string; driver_id: string }
    | undefined;
  if (!tk || tk.passenger_id !== req.authUser!.sub) {
    res.status(404).json({ error: 'Tikidka lama helin.' });
    return;
  }
  if (!['CHECKED_IN', 'COMPLETED', 'CONFIRMED'].includes(tk.status)) {
    res.status(400).json({ error: 'Tikidkan laguma qiimeyn karo xaaladdiisa.' });
    return;
  }

  const existing = db.prepare('SELECT id FROM reviews WHERE ticket_id = ?').get(tk.id);
  if (existing) {
    res.status(409).json({ error: 'Horay ayaad u qiimeysay safarkan.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO reviews (id, trip_id, ticket_id, driver_id, passenger_id, rating, comment, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(randomId(), tk.trip_id, tk.id, tk.driver_id, req.authUser!.sub, parsed.data.rating, parsed.data.comment ?? null, now);

  const avgRow = db
    .prepare('SELECT AVG(rating) AS avg_rating FROM reviews WHERE driver_id = ?')
    .get(tk.driver_id) as { avg_rating: number };
  db.prepare('UPDATE drivers SET rating_avg = ?, updated_at = ? WHERE id = ?').run(
    roundMoney(avgRow.avg_rating || 5),
    now,
    tk.driver_id,
  );

  res.status(201).json({ ok: true, ratingAvg: roundMoney(avgRow.avg_rating || 5) });
});

export function fetchExpandedTicket(ticketId: string): Record<string, unknown> | undefined {
  const db = getDb();
  return db
    .prepare(
      `SELECT tk.*,
              tr.departure_at, tr.arrival_est_at, tr.status AS trip_status, tr.pickup_details, tr.route_id, tr.delay_minutes,
              r.origin_city, r.destination_city, r.pickup_point, r.dropoff_point,
              u.full_name AS driver_name, u.phone AS driver_phone,
              d.rating_avg AS driver_rating, d.total_trips AS driver_total_trips,
              v.plate_number, v.vehicle_type, v.make_model, v.color, v.total_seats
       FROM tickets tk
       JOIN trips tr ON tr.id = tk.trip_id
       JOIN routes r ON r.id = tr.route_id
       JOIN drivers d ON d.id = tr.driver_id
       JOIN users u ON u.id = d.user_id
       JOIN vehicles v ON v.id = tr.vehicle_id
       WHERE tk.id = ?`,
    )
    .get(ticketId) as Record<string, unknown> | undefined;
}
