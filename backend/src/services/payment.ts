import { config } from '../config.js';
import { getDb, withTransaction, writeAuditLog } from '../db/database.js';
import { normalizePhone, randomId, roundMoney } from '../utils/crypto.js';
import { getSettingJson, getSettingNumber, getSettingString } from './settings.js';
import { formatShortDate, sendSms } from './sms.js';

export type PaymentProvider =
  | 'EVC_PLUS'
  | 'SOMNET'
  | 'ZAAD'
  | 'SAHAL'
  | 'EDAHAB'
  | 'WAAFIPAY'
  | 'CREDIT';

export interface InitiatePaymentInput {
  ticketId: string;
  userId: string;
  provider: PaymentProvider;
  phoneNumber: string;
  idempotencyKey?: string;
}

export interface PaymentRow {
  id: string;
  ticket_id: string;
  user_id: string;
  provider: string;
  phone_number: string;
  idempotency_key: string;
  external_ref: string;
  amount_usd: number;
  currency: string;
  status: string;
  ussd_code: string | null;
  dial_uri: string | null;
  raw_response_json: string | null;
  webhook_verified_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface UssdLaunchInfo {
  flowMode: 'ussd_direct' | 'waafipay_push' | 'sandbox';
  ussdCode: string | null;
  dialUri: string | null;
  receiverPhone: string;
  receiverName: string;
  amountUsd: number;
  instructionsSo: string;
}

export function formatUssdAmount(amountUsd: number): string {
  const rounded = roundMoney(amountUsd);
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/0$/, '');
}

export function buildUssdLaunchInfo(provider: PaymentProvider, amountUsd: number): UssdLaunchInfo {
  const receiverRaw = getSettingString('payment_receiver_phone', '619232487');
  const receiverLocal = receiverRaw.replace(/^\+?252/, '').replace(/^0/, '');
  const receiverName = getSettingString('payment_receiver_name', 'CAFAAS');
  const templates = getSettingJson<Record<string, string>>('payment_ussd_templates', {
    EVC_PLUS: '*712*{phone}*{amount}#',
    SOMNET: '*812*{phone}*{amount}#',
    ZAAD: '*880*{phone}*{amount}#',
    SAHAL: '*883*{phone}*{amount}#',
    EDAHAB: '*110*{phone}*{amount}#',
  });
  const template = templates[provider] ?? templates.EVC_PLUS ?? '*712*{phone}*{amount}#';
  const amountStr = formatUssdAmount(amountUsd);
  const ussdCode = template
    .replaceAll('{phone}', receiverLocal)
    .replaceAll('{amount}', amountStr);
  // '#' MUST be encoded as %23 in tel: URIs so Android/iOS keep the full USSD code
  const dialUri = `tel:${ussdCode.replaceAll('#', '%23')}`;
  const rawMode = getSettingString('payment_flow_mode', 'ussd_direct');
  const flowMode =
    rawMode === 'waafipay_push' || rawMode === 'sandbox' ? rawMode : 'ussd_direct';

  return {
    flowMode,
    ussdCode,
    dialUri,
    receiverPhone: receiverLocal,
    receiverName,
    amountUsd: roundMoney(amountUsd),
    instructionsSo: `Geli PIN-kaaga shaashadda kuu soo baxday (${receiverName} - ${receiverLocal}, $${amountStr}). Tikidkaagu si otomaatig ah ayuu u xaqiijismayaa.`,
  };
}

interface TicketSummaryForSms {
  id: string;
  pnr_code: string;
  passenger_name: string;
  passenger_phone: string;
  seat_number: number;
  total_price_usd: number;
  amount_paid_usd: number;
  rebooking_addon_selected: number;
  trip_id: string;
  departure_at: string;
  origin_city: string;
  destination_city: string;
  pickup_point: string;
  driver_name: string;
  driver_phone: string;
  plate_number: string;
  make_model: string;
}

export function getTicketSmsSummary(ticketId: string): TicketSummaryForSms | undefined {
  const db = getDb();
  return db
    .prepare(
      `SELECT tk.id, tk.pnr_code, tk.passenger_name, tk.passenger_phone,
              tk.seat_number, tk.total_price_usd, tk.amount_paid_usd,
              tk.rebooking_addon_selected, tk.trip_id,
              tr.departure_at, r.origin_city, r.destination_city, r.pickup_point,
              u.full_name AS driver_name, u.phone AS driver_phone,
              v.plate_number, v.make_model
       FROM tickets tk
       JOIN trips tr ON tr.id = tk.trip_id
       JOIN routes r ON r.id = tr.route_id
       JOIN drivers d ON d.id = tr.driver_id
       JOIN users u ON u.id = d.user_id
       JOIN vehicles v ON v.id = tr.vehicle_id
       WHERE tk.id = ?`,
    )
    .get(ticketId) as TicketSummaryForSms | undefined;
}

export async function confirmTicketPayment(
  paymentId: string,
  webhookPayload?: Record<string, unknown>,
): Promise<{ payment: PaymentRow; ticketStatus: string; alreadyConfirmed: boolean }> {
  const db = getDb();
  const now = new Date().toISOString();

  const txResult = withTransaction(() => {
    const payment = db
      .prepare('SELECT * FROM payments WHERE id = ?')
      .get(paymentId) as PaymentRow | undefined;

    if (!payment) {
      throw new Error('Lacag-bixinta lama helin.');
    }
    if (payment.status === 'SUCCEEDED') {
      const tk = db
        .prepare('SELECT status FROM tickets WHERE id = ?')
        .get(payment.ticket_id) as { status: string } | undefined;
      return {
        payment,
        ticketStatus: tk?.status ?? 'CONFIRMED',
        alreadyConfirmed: true,
      };
    }

    const ticket = db
      .prepare('SELECT * FROM tickets WHERE id = ?')
      .get(payment.ticket_id) as
      | {
          id: string;
          status: string;
          trip_id: string;
          amount_paid_usd: number;
          base_fare_usd: number;
        }
      | undefined;

    if (!ticket) {
      throw new Error('Tikidka lama helin.');
    }

    if (ticket.status !== 'PENDING_PAYMENT') {
      throw new Error(`Tikidkan laguma bixin karo xaaladdiisa: ${ticket.status}`);
    }

    const updatedPaid = roundMoney(ticket.amount_paid_usd + payment.amount_usd);

    db.prepare(
      `UPDATE payments
       SET status = 'SUCCEEDED', webhook_verified_at = ?, raw_response_json = ?, updated_at = ?
       WHERE id = ?`,
    ).run(now, JSON.stringify(webhookPayload ?? { mode: 'sandbox_auto' }), now, payment.id);

    db.prepare(
      `UPDATE tickets
       SET status = 'CONFIRMED', amount_paid_usd = ?, lock_expires_at = NULL, updated_at = ?
       WHERE id = ?`,
    ).run(updatedPaid, now, ticket.id);

    // Credit driver's pending earnings (minus platform commission)
    const commissionPct = getSettingNumber('commission_percent', 10);
    const driverNet = roundMoney(ticket.base_fare_usd * (1 - commissionPct / 100));
    db.prepare(
      `UPDATE drivers
       SET earnings_balance = ROUND(earnings_balance + ?, 2), updated_at = ?
       WHERE id = (SELECT driver_id FROM trips WHERE id = ?)`,
    ).run(driverNet, now, ticket.trip_id);

    writeAuditLog({
      actorUserId: payment.user_id,
      actorRole: 'system',
      action: 'PAYMENT_CONFIRMED',
      entityType: 'ticket',
      entityId: ticket.id,
      details: {
        paymentId: payment.id,
        provider: payment.provider,
        amountUsd: payment.amount_usd,
        driverNet,
      },
    });

    const refreshed = db
      .prepare('SELECT * FROM payments WHERE id = ?')
      .get(payment.id) as unknown as PaymentRow;

    return { payment: refreshed, ticketStatus: 'CONFIRMED', alreadyConfirmed: false };
  });

  if (!txResult.alreadyConfirmed) {
    const info = getTicketSmsSummary(txResult.payment.ticket_id);
    if (info) {
      const checkinMin = getSettingNumber('checkin_minutes_before', 45);
      const penaltyPct = getSettingNumber('no_show_penalty_percent', 20);
      const protectionText = info.rebooking_addon_selected
        ? 'Badalaad Hore: HAA (0% ganaax).'
        : `Badalaad Hore: MAYA (Ganaax ${penaltyPct}% haddii gaarigu kaa tago).`;
      await sendSms({
        toPhone: info.passenger_phone,
        template: 'TICKET_CONFIRMED',
        relatedTicketId: info.id,
        message: `${getSettingString('app_name', 'CAFAAS')}: Tikidkaagii waa la xaqiijiyay! PNR: ${info.pnr_code}. Safar: ${info.origin_city} -> ${info.destination_city}. Kursi #${info.seat_number}. Baxitaan: ${formatShortDate(info.departure_at)} (${info.pickup_point}). Gaari: ${info.make_model} (${info.plate_number}). Darawal: ${info.driver_name} ${info.driver_phone}. ${protectionText} Fadlan imow ${checkinMin} daqiiqo ka hor.`,
      });

      await sendSms({
        toPhone: info.driver_phone,
        template: 'DRIVER_NEW_PASSENGER',
        relatedTicketId: info.id,
        message: `${getSettingString('app_name', 'CAFAAS')}: Rakaab cusub! ${info.passenger_name} (${info.passenger_phone}) ayaa goostay Kursi #${info.seat_number} safarka ${info.origin_city} -> ${info.destination_city} (${info.pnr_code}).`,
      });
    }
  }

  return txResult;
}

export async function initiateAutomaticPayment(
  input: InitiatePaymentInput,
): Promise<{
  payment: PaymentRow;
  ticketStatus: string;
  sandboxAutoConfirmed: boolean;
  launch: UssdLaunchInfo;
}> {
  const db = getDb();
  const idempotencyKey = input.idempotencyKey ?? `pay:${input.ticketId}:${input.provider}`;

  // Return existing payment if idempotent retry
  const existing = db
    .prepare('SELECT * FROM payments WHERE idempotency_key = ?')
    .get(idempotencyKey) as PaymentRow | undefined;
  if (existing) {
    const tk = db
      .prepare('SELECT status FROM tickets WHERE id = ?')
      .get(existing.ticket_id) as { status: string } | undefined;
    const launch = buildUssdLaunchInfo(input.provider, existing.amount_usd);
    return {
      payment: existing,
      ticketStatus: tk?.status ?? 'PENDING_PAYMENT',
      sandboxAutoConfirmed: existing.status === 'SUCCEEDED',
      launch: {
        ...launch,
        ussdCode: existing.ussd_code ?? launch.ussdCode,
        dialUri: existing.dial_uri ?? launch.dialUri,
      },
    };
  }

  const ticket = db
    .prepare('SELECT * FROM tickets WHERE id = ?')
    .get(input.ticketId) as
    | {
        id: string;
        passenger_id: string;
        status: string;
        total_price_usd: number;
        credit_used_usd: number;
        amount_paid_usd: number;
      }
    | undefined;

  if (!ticket) {
    throw new Error('Tikidka lama helin.');
  }
  if (ticket.passenger_id !== input.userId) {
    throw new Error('Awood uma lihid inaad bixiso tikidkan.');
  }
  if (ticket.status !== 'PENDING_PAYMENT') {
    throw new Error(`Tikidkan horay ayaa loo xalliyay (${ticket.status}).`);
  }

  const amountDue = roundMoney(
    Math.max(0, ticket.total_price_usd - ticket.credit_used_usd - ticket.amount_paid_usd),
  );
  const paymentId = randomId();
  const externalRef = `CFP-${Date.now()}-${paymentId.slice(0, 6).toUpperCase()}`;
  const mode = getSettingString('payment_mode', config.payment.defaultMode);
  const flowModeRaw = getSettingString('payment_flow_mode', 'ussd_direct');
  const flowMode: UssdLaunchInfo['flowMode'] =
    flowModeRaw === 'waafipay_push' || flowModeRaw === 'sandbox' ? flowModeRaw : 'ussd_direct';
  const now = new Date().toISOString();
  const normalizedPhone = normalizePhone(input.phoneNumber);
  const launch = buildUssdLaunchInfo(input.provider, amountDue);

  db.prepare(
    `INSERT INTO payments
      (id, ticket_id, user_id, provider, phone_number, idempotency_key, external_ref, amount_usd, currency, status, ussd_code, dial_uri, raw_response_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'USD', 'PENDING', ?, ?, ?, ?, ?)`,
  ).run(
    paymentId,
    ticket.id,
    input.userId,
    input.provider,
    normalizedPhone,
    idempotencyKey,
    externalRef,
    amountDue,
    launch.ussdCode,
    launch.dialUri,
    JSON.stringify({ mode, flowMode, receiverPhone: launch.receiverPhone }),
    now,
    now,
  );

  if (amountDue === 0) {
    const confirmed = await confirmTicketPayment(paymentId, {
      mode: 'credit_only',
      note: 'Paid fully by CAFAAS credit',
    });
    return {
      payment: confirmed.payment,
      ticketStatus: confirmed.ticketStatus,
      sandboxAutoConfirmed: true,
      launch: { ...launch, flowMode: 'sandbox', ussdCode: null, dialUri: null },
    };
  }

  // MODE 1: Live WaafiPay API Push (pushes native "Fadlan Geli PIN-kaaga" directly onto Android & iOS!)
  if (
    (flowMode === 'waafipay_push' || mode === 'live') &&
    config.payment.waafipayMerchantUid &&
    config.payment.waafipayApiUserId &&
    config.payment.waafipayApiKey
  ) {
    const payload = {
      schemaVersion: '1.0',
      requestId: externalRef,
      timestamp: now,
      channelName: 'WEB',
      serviceName: 'API_PURCHASE',
      serviceParams: {
        merchantUid: config.payment.waafipayMerchantUid,
        apiUserId: config.payment.waafipayApiUserId,
        apiKey: config.payment.waafipayApiKey,
        paymentMethod: 'MWALLET_ACCOUNT',
        payerInfo: { accountNo: normalizedPhone.replace('+', '') },
        transactionInfo: {
          referenceId: externalRef,
          invoiceId: ticket.id,
          amount: amountDue.toFixed(2),
          currency: 'USD',
          description: `CAFAAS Ticket Payment (${input.provider})`,
        },
      },
    };

    try {
      const response = await fetch(config.payment.waafipayBaseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await response.json()) as Record<string, unknown>;
      if (json.responseCode === '2001') {
        const confirmed = await confirmTicketPayment(paymentId, json);
        return {
          payment: confirmed.payment,
          ticketStatus: confirmed.ticketStatus,
          sandboxAutoConfirmed: false,
          launch: { ...launch, flowMode: 'waafipay_push' },
        };
      }
      db.prepare(
        `UPDATE payments SET status = 'FAILED', raw_response_json = ?, updated_at = ? WHERE id = ?`,
      ).run(JSON.stringify(json), new Date().toISOString(), paymentId);
      throw new Error('Lacag-bixinta mobile money way fashilantay. Fadlan hubi lambarka ama baaqigaaga.');
    } catch (err) {
      if (err instanceof Error && err.message.includes('fashilantay')) throw err;
      db.prepare(
        `UPDATE payments SET status = 'FAILED', raw_response_json = ?, updated_at = ? WHERE id = ?`,
      ).run(
        JSON.stringify({ error: err instanceof Error ? err.message : 'gateway_error' }),
        new Date().toISOString(),
        paymentId,
      );
      throw new Error('Xiriirka adeegga lacag-bixinta wuu go\'ay. Fadlan mar kale isku day.');
    }
  }

  // MODE 2: USSD Direct Auto-Dial (opens *812*<receiver>*<amount># straight to "Fadlan Geli PIN-kaaga"!)
  // Ticket stays PENDING_PAYMENT until auto-confirmed by incoming SMS bridge, webhook, Admin approve, or sandbox button.
  if (flowMode === 'ussd_direct') {
    const payment = db
      .prepare('SELECT * FROM payments WHERE id = ?')
      .get(paymentId) as unknown as PaymentRow;
    return {
      payment,
      ticketStatus: 'PENDING_PAYMENT',
      sandboxAutoConfirmed: false,
      launch,
    };
  }

  // MODE 3: Sandbox Instant Auto-Confirm (useful for automated tests & quick demos)
  const confirmed = await confirmTicketPayment(paymentId, {
    mode: 'sandbox_automatic',
    provider: input.provider,
    phoneNumber: normalizedPhone,
    confirmedAt: new Date().toISOString(),
  });

  return {
    payment: confirmed.payment,
    ticketStatus: confirmed.ticketStatus,
    sandboxAutoConfirmed: true,
    launch,
  };
}

/**
 * Parses incoming Hormuud EVC Plus / ZAAD / Sahal / eDahab receipt SMS forwarded from the CAFAAS
 * receiver phone (e.g. "[-EVCPlus-] Waxaad $15 ka heshay 615123456...") and auto-confirms the
 * matching PENDING payment + triggers QR ticket & passenger/driver SMS.
 */
export async function parseAndConfirmIncomingPaymentSms(params: {
  sender?: string;
  body: string;
}): Promise<{
  matched: boolean;
  amountUsd: number | null;
  payerDigits: string | null;
  paymentId?: string;
  ticketStatus?: string;
  reason?: string;
}> {
  const text = params.body ?? '';
  // Match "$15", "$15.50", "USD 15", "15 USD", "15$"
  const amountMatch =
    text.match(/\$\s*(\d+(?:\.\d{1,2})?)/) ??
    text.match(/(\d+(?:\.\d{1,2})?)\s*(?:\$|USD)/i) ??
    text.match(/USD\s*(\d+(?:\.\d{1,2})?)/i);

  if (!amountMatch) {
    return { matched: false, amountUsd: null, payerDigits: null, reason: 'No amount found in SMS' };
  }
  const amountUsd = roundMoney(Number(amountMatch[1]));

  // Extract a Somali phone number inside the SMS (6/7/9 prefix, 8-9 digits, optional 252)
  const phoneMatch = text.match(/(?:\+?252|0)?([679]\d{7,8})\b/);
  const payerDigits = phoneMatch ? phoneMatch[1] : null;

  const db = getDb();
  const pendingRows = db
    .prepare(
      `SELECT p.*, tk.passenger_phone
       FROM payments p
       JOIN tickets tk ON tk.id = p.ticket_id
       WHERE p.status = 'PENDING' AND ABS(p.amount_usd - ?) < 0.01
       ORDER BY p.created_at DESC`,
    )
    .all(amountUsd) as unknown as Array<PaymentRow & { passenger_phone: string }>;

  if (pendingRows.length === 0) {
    return {
      matched: false,
      amountUsd,
      payerDigits,
      reason: 'No matching PENDING payment for that amount',
    };
  }

  // Prefer matching payer phone suffix (last 7 digits), else fall back to most recent exact-amount pending payment
  const suffix = payerDigits ? payerDigits.slice(-7) : null;
  const target =
    (suffix
      ? pendingRows.find(
          (r) =>
            r.phone_number.replace(/\D/g, '').endsWith(suffix) ||
            r.passenger_phone.replace(/\D/g, '').endsWith(suffix),
        )
      : undefined) ?? (pendingRows.length === 1 ? pendingRows[0] : undefined);

  if (!target) {
    return {
      matched: false,
      amountUsd,
      payerDigits,
      reason: 'Multiple pending payments with same amount; could not uniquely match payer phone',
    };
  }

  const confirmed = await confirmTicketPayment(target.id, {
    mode: 'incoming_sms_auto_confirm',
    sender: params.sender ?? 'telecom_sms',
    smsExcerpt: text.slice(0, 240),
    receivedAt: new Date().toISOString(),
  });

  return {
    matched: true,
    amountUsd,
    payerDigits,
    paymentId: confirmed.payment.id,
    ticketStatus: confirmed.ticketStatus,
  };
}
