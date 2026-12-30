import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/database.js';
import { requireAuth } from '../middleware/auth.js';
import {
  confirmTicketPayment,
  initiateAutomaticPayment,
  parseAndConfirmIncomingPaymentSms,
} from '../services/payment.js';
import { config } from '../config.js';
import { fetchExpandedTicket } from './tickets.js';

export const paymentsRouter = Router();

const initiateSchema = z.object({
  ticketId: z.string().min(1),
  provider: z.enum(['EVC_PLUS', 'SOMNET', 'ZAAD', 'SAHAL', 'EDAHAB', 'WAAFIPAY']),
  phoneNumber: z.string().min(6).max(24),
  idempotencyKey: z.string().max(120).optional(),
});

paymentsRouter.post('/initiate', requireAuth, async (req, res) => {
  const parsed = initiateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Xogta lacag-bixinta ma saxna.' });
    return;
  }

  try {
    const result = await initiateAutomaticPayment({
      ticketId: parsed.data.ticketId,
      userId: req.authUser!.sub,
      provider: parsed.data.provider,
      phoneNumber: parsed.data.phoneNumber,
      idempotencyKey: parsed.data.idempotencyKey,
    });
    res.json({
      ...result,
      ticket: fetchExpandedTicket(parsed.data.ticketId),
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Lacag-bixintu way fashilantay.',
    });
  }
});

// Automated payment webhook callback (for WaafiPay / telecom aggregators)
paymentsRouter.post('/webhook/:provider', async (req, res) => {
  const secret = req.headers['x-cafaas-webhook-secret'];
  if (config.isProduction && secret !== config.payment.webhookSecret) {
    res.status(401).json({ error: 'Unauthorized webhook' });
    return;
  }

  const externalRef = String(req.body?.externalRef ?? req.body?.referenceId ?? '');
  const status = String(req.body?.status ?? '').toUpperCase();
  if (!externalRef) {
    res.status(400).json({ error: 'externalRef missing' });
    return;
  }

  const db = getDb();
  const payment = db
    .prepare('SELECT id FROM payments WHERE external_ref = ?')
    .get(externalRef) as { id: string } | undefined;
  if (!payment) {
    res.status(404).json({ error: 'Payment not found' });
    return;
  }

  if (status === 'SUCCEEDED' || status === 'APPROVED' || status === 'SUCCESS') {
    const confirmed = await confirmTicketPayment(payment.id, req.body);
    res.json({ ok: true, ...confirmed });
    return;
  }

  db.prepare("UPDATE payments SET status = 'FAILED', raw_response_json = ?, updated_at = ? WHERE id = ?").run(
    JSON.stringify(req.body ?? {}),
    new Date().toISOString(),
    payment.id,
  );
  res.json({ ok: true, status: 'FAILED' });
});

// Automated payment status check (polled by Passenger App right after auto-launching USSD PIN screen!)
paymentsRouter.get('/:id/status', requireAuth, (req, res) => {
  const db = getDb();
  const payment = db
    .prepare('SELECT * FROM payments WHERE id = ?')
    .get(String(req.params.id)) as Record<string, unknown> | undefined;
  if (!payment) {
    res.status(404).json({ error: 'Lacag-bixinta lama helin.' });
    return;
  }
  if (req.authUser!.role !== 'admin' && payment.user_id !== req.authUser!.sub) {
    res.status(403).json({ error: 'Awood uma lihid.' });
    return;
  }
  const ticket = fetchExpandedTicket(String(payment.ticket_id));
  res.json({ payment, ticketStatus: ticket?.status ?? 'PENDING_PAYMENT', ticket });
});

// Sandbox confirmation helper (disabled in production) to test full USSD -> Confirmed -> SMS loop
paymentsRouter.post('/:id/confirm-sandbox', requireAuth, async (req, res) => {
  if (config.isProduction) {
    res.status(403).json({ error: 'Disabled in production.' });
    return;
  }
  const db = getDb();
  const payment = db
    .prepare('SELECT id, user_id FROM payments WHERE id = ?')
    .get(String(req.params.id)) as { id: string; user_id: string } | undefined;
  if (!payment) {
    res.status(404).json({ error: 'Lacag-bixinta lama helin.' });
    return;
  }
  if (req.authUser!.role !== 'admin' && payment.user_id !== req.authUser!.sub) {
    res.status(403).json({ error: 'Awood uma lihid.' });
    return;
  }
  try {
    const confirmed = await confirmTicketPayment(payment.id, {
      mode: 'sandbox_ussd_confirmed',
      note: 'User tapped sandbox confirm after PIN prompt preview',
    });
    res.json({
      ok: true,
      ...confirmed,
      ticket: fetchExpandedTicket(confirmed.payment.ticket_id),
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Khalad' });
  }
});

// Incoming SMS forwarder bridge from the CAFAAS receiver SIM phone (e.g. 619232487)
// Automatically matches EVC Plus / ZAAD / Sahal / eDahab receipt SMS -> confirms ticket + sends QR SMS!
paymentsRouter.post('/incoming-sms', async (req, res) => {
  const secret = req.headers['x-cafaas-webhook-secret'];
  if (config.isProduction && secret !== config.payment.webhookSecret) {
    res.status(401).json({ error: 'Unauthorized SMS webhook' });
    return;
  }
  const body = String(req.body?.body ?? req.body?.text ?? req.body?.message ?? '');
  const sender = String(req.body?.sender ?? req.body?.from ?? 'telecom_sms');
  if (!body.trim()) {
    res.status(400).json({ error: 'SMS body is required' });
    return;
  }
  try {
    const result = await parseAndConfirmIncomingPaymentSms({ sender, body });
    res.json({ ok: result.matched, ...result });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'SMS parsing error' });
  }
});

paymentsRouter.get('/mine', requireAuth, (req, res) => {
  const db = getDb();
  const payments = db
    .prepare(
      `SELECT p.*, tk.pnr_code, r.origin_city, r.destination_city
       FROM payments p
       JOIN tickets tk ON tk.id = p.ticket_id
       JOIN trips tr ON tr.id = tk.trip_id
       JOIN routes r ON r.id = tr.route_id
       WHERE p.user_id = ?
       ORDER BY p.created_at DESC`,
    )
    .all(req.authUser!.sub);
  res.json({ payments });
});
