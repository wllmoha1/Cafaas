import { getDb, releaseExpiredSeatLocks, withTransaction, writeAuditLog } from '../db/database.js';
import { generatePnr, generateQrToken, randomId, roundMoney } from '../utils/crypto.js';
import { getSettingNumber, getSettingString } from './settings.js';
import { formatShortDate, sendSms } from './sms.js';
import { getTicketSmsSummary } from './payment.js';

export interface TicketRow {
  id: string;
  pnr_code: string;
  trip_id: string;
  passenger_id: string;
  passenger_name: string;
  passenger_phone: string;
  seat_number: number;
  base_fare_usd: number;
  rebooking_addon_selected: number;
  rebooking_addon_fee_usd: number;
  credit_used_usd: number;
  amount_paid_usd: number;
  total_price_usd: number;
  status: string;
  lock_expires_at: string | null;
  qr_token: string;
  terms_snapshot: string;
  fault_type: 'none' | 'passenger' | 'driver';
  rebook_credit_usd: number;
  penalty_applied_usd: number;
  penalty_percent_used: number;
  rebook_count: number;
  rebook_expires_at: string | null;
  replaced_by_ticket_id: string | null;
  original_ticket_id: string | null;
}

export interface RebookQuote {
  eligible: boolean;
  reason:
    | 'addon_protected'
    | 'driver_fault'
    | 'early_change'
    | 'no_show_penalty'
    | 'admin_waived'
    | 'not_eligible';
  addonSelected: boolean;
  originalFareUsd: number;
  penaltyPercent: number;
  penaltyUsd: number;
  creditUsd: number;
  newTripPriceUsd: number | null;
  amountDueUsd: number | null;
  excessCreditUsd: number | null;
  messageSo: string;
}

export function calculateRebookQuote(params: {
  ticketId: string;
  newTripId?: string;
  waivePenalty?: boolean;
  isAdminOverride?: boolean;
}): RebookQuote {
  const db = getDb();
  const ticket = db
    .prepare(
      `SELECT tk.*, tr.departure_at, tr.status AS trip_status
       FROM tickets tk
       JOIN trips tr ON tr.id = tk.trip_id
       WHERE tk.id = ?`,
    )
    .get(params.ticketId) as (TicketRow & { departure_at: string; trip_status: string }) | undefined;

  if (!ticket) {
    throw new Error('Tikidka lama helin.');
  }

  const maxRebooks = getSettingNumber('max_rebook_count', 1);
  const earlyHours = getSettingNumber('early_change_hours', 4);
  const noShowPenaltyPct = getSettingNumber('no_show_penalty_percent', 20);
  const driverFaultPenaltyPct = getSettingNumber('driver_fault_penalty_percent', 0);

  const allowedStatuses = ['CONFIRMED', 'REBOOK_ELIGIBLE', 'NO_SHOW'];
  if (!allowedStatuses.includes(ticket.status) && !params.isAdminOverride) {
    return {
      eligible: false,
      reason: 'not_eligible',
      addonSelected: ticket.rebooking_addon_selected === 1,
      originalFareUsd: ticket.base_fare_usd,
      penaltyPercent: 0,
      penaltyUsd: 0,
      creditUsd: 0,
      newTripPriceUsd: null,
      amountDueUsd: null,
      excessCreditUsd: null,
      messageSo: `Tikidkan laguma beddeli karo xaaladdiisa hadda (${ticket.status}).`,
    };
  }

  if (ticket.rebook_count >= maxRebooks && !params.isAdminOverride) {
    return {
      eligible: false,
      reason: 'not_eligible',
      addonSelected: ticket.rebooking_addon_selected === 1,
      originalFareUsd: ticket.base_fare_usd,
      penaltyPercent: 0,
      penaltyUsd: 0,
      creditUsd: 0,
      newTripPriceUsd: null,
      amountDueUsd: null,
      excessCreditUsd: null,
      messageSo: `Waxaad gaartay xadka beddelaadda otomaatigga ah (${maxRebooks} jeer). Fadlan la xiriir maamulka CAFAAS.`,
    };
  }

  if (
    ticket.rebook_expires_at &&
    new Date(ticket.rebook_expires_at).getTime() < Date.now() &&
    !params.isAdminOverride
  ) {
    return {
      eligible: false,
      reason: 'not_eligible',
      addonSelected: ticket.rebooking_addon_selected === 1,
      originalFareUsd: ticket.base_fare_usd,
      penaltyPercent: 0,
      penaltyUsd: 0,
      creditUsd: 0,
      newTripPriceUsd: null,
      amountDueUsd: null,
      excessCreditUsd: null,
      messageSo: 'Waqtigii laguu qabtay inaad gaari kale u wareegto wuu dhammaaday.',
    };
  }

  const addonSelected = ticket.rebooking_addon_selected === 1;
  const hoursUntilDeparture =
    (new Date(ticket.departure_at).getTime() - Date.now()) / (1000 * 60 * 60);

  let reason: RebookQuote['reason'];
  let penaltyPercent: number;
  let messageSo: string;

  if (params.waivePenalty && params.isAdminOverride) {
    reason = 'admin_waived';
    penaltyPercent = 0;
    messageSo = 'Maamulka CAFAAS ayaa kaa dhaafay ganaaxa (0%).';
  } else if (ticket.fault_type === 'driver' || ticket.trip_status === 'cancelled') {
    reason = 'driver_fault';
    penaltyPercent = driverFaultPenaltyPct;
    messageSo =
      penaltyPercent === 0
        ? 'Cilladda waxay ka timid gaariga/darawalka — beddelaaddaadu waa BILAASH (0% ganaax).'
        : `Cillad gaari/darawal — ganaax ${penaltyPercent}%.`;
  } else if (addonSelected) {
    reason = 'addon_protected';
    penaltyPercent = 0;
    messageSo =
      'Waxaad hore u soo dalbatay "Badalaadda Hore" — waxaa lagugu beddelayaa gaari kale oo BILAASH ah (0% ganaax)!';
  } else if (ticket.status === 'CONFIRMED' && hoursUntilDeparture >= earlyHours) {
    reason = 'early_change';
    penaltyPercent = 0;
    messageSo = `Waxaad beddelka dalbatay ugu yaraan ${earlyHours} saac ka hor bixitaanka — beddelaaddaadu waa BILAASH (0% ganaax).`;
  } else {
    reason = 'no_show_penalty';
    penaltyPercent = noShowPenaltyPct;
    messageSo = `Maadaama aadan hore u soo dalban "Badalaadda Hore", waxaa lagaa jarayaa ganaax ${penaltyPercent}% ah, inta soo hartayna waxaad ku goosan kartaa gaari kale.`;
  }

  const originalFareUsd = roundMoney(ticket.base_fare_usd);
  const penaltyUsd = roundMoney((originalFareUsd * penaltyPercent) / 100);
  const creditUsd = roundMoney(Math.max(0, originalFareUsd - penaltyUsd));

  let newTripPriceUsd: number | null = null;
  let amountDueUsd: number | null = null;
  let excessCreditUsd: number | null = null;

  if (params.newTripId) {
    const newTrip = db
      .prepare('SELECT price_usd FROM trips WHERE id = ?')
      .get(params.newTripId) as { price_usd: number } | undefined;
    if (newTrip) {
      newTripPriceUsd = roundMoney(newTrip.price_usd);
      amountDueUsd = roundMoney(Math.max(0, newTripPriceUsd - creditUsd));
      excessCreditUsd = roundMoney(Math.max(0, creditUsd - newTripPriceUsd));
    }
  }

  return {
    eligible: true,
    reason,
    addonSelected,
    originalFareUsd,
    penaltyPercent,
    penaltyUsd,
    creditUsd,
    newTripPriceUsd,
    amountDueUsd,
    excessCreditUsd,
    messageSo,
  };
}

export async function executeRebook(params: {
  ticketId: string;
  newTripId: string;
  newSeatNumber: number;
  actorUserId: string;
  actorRole: 'passenger' | 'driver' | 'admin';
  reason?: string;
  waivePenalty?: boolean;
}) {
  releaseExpiredSeatLocks();
  const db = getDb();
  const isAdmin = params.actorRole === 'admin';

  const result = withTransaction(() => {
    const oldTicket = db
      .prepare('SELECT * FROM tickets WHERE id = ?')
      .get(params.ticketId) as TicketRow | undefined;
    if (!oldTicket) {
      throw new Error('Tikidka hore lama helin.');
    }
    if (!isAdmin && oldTicket.passenger_id !== params.actorUserId) {
      throw new Error('Awood uma lihid inaad beddesho tikidkan.');
    }

    const quote = calculateRebookQuote({
      ticketId: oldTicket.id,
      newTripId: params.newTripId,
      waivePenalty: params.waivePenalty,
      isAdminOverride: isAdmin,
    });
    if (!quote.eligible) {
      throw new Error(quote.messageSo);
    }

    const newTrip = db
      .prepare(
        `SELECT tr.*, v.total_seats
         FROM trips tr
         JOIN vehicles v ON v.id = tr.vehicle_id
         WHERE tr.id = ?`,
      )
      .get(params.newTripId) as
      | { id: string; status: string; price_usd: number; terms_text: string; total_seats: number }
      | undefined;
    if (!newTrip) {
      throw new Error('Gaariga/safarka cusub lama helin.');
    }
    if (!['scheduled', 'boarding', 'delayed'].includes(newTrip.status)) {
      throw new Error('Safarkan cusub hadda lama goosan karo.');
    }
    if (params.newSeatNumber < 1 || params.newSeatNumber > newTrip.total_seats) {
      throw new Error(`Kursiga waa inuu u dhexeeyaa 1 ilaa ${newTrip.total_seats}.`);
    }
    if (oldTicket.trip_id === newTrip.id && oldTicket.seat_number === params.newSeatNumber) {
      throw new Error('Fadlan dooro gaari ama kursi kale.');
    }

    const seatTaken = db
      .prepare(
        `SELECT id FROM tickets
         WHERE trip_id = ? AND seat_number = ?
           AND status IN ('PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN')`,
      )
      .get(newTrip.id, params.newSeatNumber) as { id: string } | undefined;
    if (seatTaken) {
      throw new Error(`Kursiga #${params.newSeatNumber} horay ayaa loo qabsaday.`);
    }

    const now = new Date().toISOString();
    const lockMin = getSettingNumber('seat_lock_minutes', 10);
    const amountDue = roundMoney(quote.amountDueUsd ?? 0);
    const excessCredit = roundMoney(quote.excessCreditUsd ?? 0);
    const newTicketStatus = amountDue === 0 ? 'CONFIRMED' : 'PENDING_PAYMENT';
    const newTicketId = randomId();
    const newPnr = generatePnr();
    const newQr = generateQrToken(newPnr);
    const creditUsed = roundMoney(Math.min(quote.creditUsd, newTrip.price_usd));

    db.prepare(
      `INSERT INTO tickets (
        id, pnr_code, trip_id, passenger_id, passenger_name, passenger_phone,
        seat_number, base_fare_usd, rebooking_addon_selected, rebooking_addon_fee_usd,
        credit_used_usd, amount_paid_usd, total_price_usd, status, lock_expires_at,
        qr_token, terms_snapshot, fault_type, rebook_credit_usd, penalty_applied_usd,
        penalty_percent_used, rebook_count, original_ticket_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, 'none', 0, 0, 0, ?, ?, ?, ?)`,
    ).run(
      newTicketId,
      newPnr,
      newTrip.id,
      oldTicket.passenger_id,
      oldTicket.passenger_name,
      oldTicket.passenger_phone,
      params.newSeatNumber,
      roundMoney(newTrip.price_usd),
      oldTicket.rebooking_addon_selected,
      creditUsed,
      0,
      roundMoney(newTrip.price_usd),
      newTicketStatus,
      newTicketStatus === 'PENDING_PAYMENT'
        ? new Date(Date.now() + lockMin * 60_000).toISOString()
        : null,
      newQr,
      newTrip.terms_text || getSettingString('default_ticket_terms'),
      oldTicket.rebook_count + 1,
      oldTicket.original_ticket_id ?? oldTicket.id,
      now,
      now,
    );

    // Mark old ticket as TRANSFERRED
    db.prepare(
      `UPDATE tickets
       SET status = 'TRANSFERRED',
           replaced_by_ticket_id = ?,
           penalty_applied_usd = ?,
           penalty_percent_used = ?,
           rebook_credit_usd = ?,
           updated_at = ?
       WHERE id = ?`,
    ).run(
      newTicketId,
      quote.penaltyUsd,
      quote.penaltyPercent,
      quote.creditUsd,
      now,
      oldTicket.id,
    );

    // Return excess credit to passenger's wallet balance
    if (excessCredit > 0) {
      db.prepare(
        'UPDATE users SET credit_balance = ROUND(credit_balance + ?, 2), updated_at = ? WHERE id = ?',
      ).run(excessCredit, now, oldTicket.passenger_id);
    }

    // If free/fully covered transfer, credit new driver net share
    if (newTicketStatus === 'CONFIRMED') {
      const commissionPct = getSettingNumber('commission_percent', 10);
      const driverNet = roundMoney(newTrip.price_usd * (1 - commissionPct / 100));
      db.prepare(
        `UPDATE drivers
         SET earnings_balance = ROUND(earnings_balance + ?, 2), updated_at = ?
         WHERE id = (SELECT driver_id FROM trips WHERE id = ?)`,
      ).run(driverNet, now, newTrip.id);
    }

    db.prepare(
      `INSERT INTO rebooking_log (
        id, old_ticket_id, new_ticket_id, initiated_by_user_id, reason,
        fault_type, addon_was_selected, penalty_percent, penalty_usd,
        credit_granted_usd, price_diff_usd, extra_paid_usd, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomId(),
      oldTicket.id,
      newTicketId,
      params.actorUserId,
      params.reason ?? quote.reason,
      oldTicket.fault_type === 'driver' ? 'driver' : 'passenger',
      oldTicket.rebooking_addon_selected,
      quote.penaltyPercent,
      quote.penaltyUsd,
      quote.creditUsd,
      roundMoney(newTrip.price_usd - oldTicket.base_fare_usd),
      amountDue,
      now,
    );

    writeAuditLog({
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      action: 'TICKET_REBOOKED',
      entityType: 'ticket',
      entityId: newTicketId,
      details: {
        oldTicketId: oldTicket.id,
        newTripId: newTrip.id,
        penaltyPercent: quote.penaltyPercent,
        penaltyUsd: quote.penaltyUsd,
        creditUsd: quote.creditUsd,
        amountDue,
        excessCredit,
      },
    });

    const newTicket = db
      .prepare('SELECT * FROM tickets WHERE id = ?')
      .get(newTicketId) as unknown as TicketRow;

    return { newTicket, quote, amountDue, excessCredit };
  });

  // Notify passenger & new driver by SMS
  const info = getTicketSmsSummary(result.newTicket.id);
  if (info) {
    const payNote =
      result.amountDue > 0
        ? `Fadlan bixi faraqa: $${result.amountDue.toFixed(2)} si tikidka loo xaqiijiyo.`
        : result.excessCredit > 0
          ? `Waxaa jeebkaaga lagu celiyay $${result.excessCredit.toFixed(2)} oo baaqi ah.`
          : 'Tikidkaaga cusub wuu diyaarsan yahay!';
    await sendSms({
      toPhone: info.passenger_phone,
      template: 'TICKET_REBOOKED',
      relatedTicketId: info.id,
      message: `${getSettingString('app_name', 'CAFAAS')}: Safarkaagii waa la beddelay! PNR cusub: ${info.pnr_code}. Gaari: ${info.make_model} (${info.plate_number}), Kursi #${info.seat_number}. Baxitaan: ${formatShortDate(info.departure_at)}. Ganaax: ${result.quote.penaltyPercent}% ($${result.quote.penaltyUsd.toFixed(2)}). ${payNote}`,
    });

    await sendSms({
      toPhone: info.driver_phone,
      template: 'DRIVER_REBOOKED_PASSENGER',
      relatedTicketId: info.id,
      message: `${getSettingString('app_name', 'CAFAAS')}: Rakaab loo soo wareejiyay gaarigaaga! ${info.passenger_name} (${info.passenger_phone}), Kursi #${info.seat_number}, PNR: ${info.pnr_code}.`,
    });
  }

  return result;
}
