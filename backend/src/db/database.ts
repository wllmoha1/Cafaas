import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../config.js';
import { randomId } from '../utils/crypto.js';

let _db: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (_db) return _db;
  if (config.databasePath !== ':memory:') {
    fs.mkdirSync(path.dirname(config.databasePath), { recursive: true });
  }
  const db = new DatabaseSync(config.databasePath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  initSchema(db);
  _db = db;
  return db;
}

export function resetDbForTests(): DatabaseSync {
  if (_db) {
    _db.close();
    _db = null;
  }
  return getDb();
}

export function withTransaction<T>(fn: () => T): T {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // Ignore rollback error if transaction already closed
    }
    throw err;
  }
}

export function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      phone TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      email TEXT,
      password_hash TEXT,
      role TEXT NOT NULL DEFAULT 'passenger' CHECK (role IN ('passenger', 'driver', 'admin')),
      credit_balance REAL NOT NULL DEFAULT 0,
      language TEXT NOT NULL DEFAULT 'so',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS otp_codes (
      id TEXT PRIMARY KEY,
      phone TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      purpose TEXT NOT NULL DEFAULT 'login',
      expires_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      verified_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS drivers (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'suspended')),
      national_id TEXT,
      license_no TEXT,
      city TEXT,
      experience_years INTEGER NOT NULL DEFAULT 0,
      contact_message TEXT,
      rating_avg REAL NOT NULL DEFAULT 5.0,
      total_trips INTEGER NOT NULL DEFAULT 0,
      earnings_balance REAL NOT NULL DEFAULT 0,
      admin_notes TEXT,
      approved_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS vehicles (
      id TEXT PRIMARY KEY,
      driver_id TEXT NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
      plate_number TEXT NOT NULL UNIQUE,
      vehicle_type TEXT NOT NULL,
      make_model TEXT NOT NULL,
      color TEXT,
      total_seats INTEGER NOT NULL CHECK (total_seats BETWEEN 1 AND 80),
      features_json TEXT NOT NULL DEFAULT '[]',
      photo_url TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS routes (
      id TEXT PRIMARY KEY,
      origin_city TEXT NOT NULL,
      destination_city TEXT NOT NULL,
      pickup_point TEXT NOT NULL,
      dropoff_point TEXT NOT NULL,
      distance_km INTEGER NOT NULL DEFAULT 0,
      est_duration_min INTEGER NOT NULL DEFAULT 60,
      min_price_usd REAL NOT NULL DEFAULT 1,
      max_price_usd REAL NOT NULL DEFAULT 500,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS trips (
      id TEXT PRIMARY KEY,
      driver_id TEXT NOT NULL REFERENCES drivers(id),
      vehicle_id TEXT NOT NULL REFERENCES vehicles(id),
      route_id TEXT NOT NULL REFERENCES routes(id),
      departure_at TEXT NOT NULL,
      arrival_est_at TEXT NOT NULL,
      price_usd REAL NOT NULL,
      terms_text TEXT NOT NULL,
      pickup_details TEXT,
      status TEXT NOT NULL DEFAULT 'scheduled'
        CHECK (status IN ('scheduled', 'boarding', 'departed', 'delayed', 'completed', 'cancelled')),
      delay_minutes INTEGER NOT NULL DEFAULT 0,
      boarding_closed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tickets (
      id TEXT PRIMARY KEY,
      pnr_code TEXT NOT NULL UNIQUE,
      trip_id TEXT NOT NULL REFERENCES trips(id),
      passenger_id TEXT NOT NULL REFERENCES users(id),
      passenger_name TEXT NOT NULL,
      passenger_phone TEXT NOT NULL,
      seat_number INTEGER NOT NULL,
      base_fare_usd REAL NOT NULL,
      rebooking_addon_selected INTEGER NOT NULL DEFAULT 0,
      rebooking_addon_fee_usd REAL NOT NULL DEFAULT 0,
      credit_used_usd REAL NOT NULL DEFAULT 0,
      amount_paid_usd REAL NOT NULL DEFAULT 0,
      total_price_usd REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING_PAYMENT',
      lock_expires_at TEXT,
      qr_token TEXT NOT NULL UNIQUE,
      terms_snapshot TEXT NOT NULL,
      fault_type TEXT NOT NULL DEFAULT 'none' CHECK (fault_type IN ('none', 'passenger', 'driver')),
      rebook_credit_usd REAL NOT NULL DEFAULT 0,
      penalty_applied_usd REAL NOT NULL DEFAULT 0,
      penalty_percent_used REAL NOT NULL DEFAULT 0,
      rebook_count INTEGER NOT NULL DEFAULT 0,
      rebook_expires_at TEXT,
      replaced_by_ticket_id TEXT REFERENCES tickets(id),
      original_ticket_id TEXT REFERENCES tickets(id),
      reminder_sent_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_active_trip_seat
      ON tickets (trip_id, seat_number)
      WHERE status IN ('PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN');

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      ticket_id TEXT NOT NULL REFERENCES tickets(id),
      user_id TEXT NOT NULL REFERENCES users(id),
      provider TEXT NOT NULL,
      phone_number TEXT NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE,
      external_ref TEXT NOT NULL UNIQUE,
      amount_usd REAL NOT NULL,
      currency TEXT NOT NULL DEFAULT 'USD',
      status TEXT NOT NULL DEFAULT 'INITIATED',
      ussd_code TEXT,
      dial_uri TEXT,
      raw_response_json TEXT,
      webhook_verified_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rebooking_log (
      id TEXT PRIMARY KEY,
      old_ticket_id TEXT NOT NULL REFERENCES tickets(id),
      new_ticket_id TEXT REFERENCES tickets(id),
      initiated_by_user_id TEXT REFERENCES users(id),
      reason TEXT,
      fault_type TEXT NOT NULL,
      addon_was_selected INTEGER NOT NULL DEFAULT 0,
      penalty_percent REAL NOT NULL DEFAULT 0,
      penalty_usd REAL NOT NULL DEFAULT 0,
      credit_granted_usd REAL NOT NULL DEFAULT 0,
      price_diff_usd REAL NOT NULL DEFAULT 0,
      extra_paid_usd REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sms_logs (
      id TEXT PRIMARY KEY,
      to_phone TEXT NOT NULL,
      message TEXT NOT NULL,
      template TEXT NOT NULL,
      provider_mode TEXT NOT NULL DEFAULT 'sandbox',
      status TEXT NOT NULL DEFAULT 'SENT',
      external_id TEXT,
      error_message TEXT,
      related_ticket_id TEXT REFERENCES tickets(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reviews (
      id TEXT PRIMARY KEY,
      trip_id TEXT NOT NULL REFERENCES trips(id),
      ticket_id TEXT NOT NULL UNIQUE REFERENCES tickets(id),
      driver_id TEXT NOT NULL REFERENCES drivers(id),
      passenger_id TEXT NOT NULL REFERENCES users(id),
      rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
      comment TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      value_type TEXT NOT NULL DEFAULT 'string',
      category TEXT NOT NULL,
      label_so TEXT NOT NULL,
      description_so TEXT,
      updated_by TEXT REFERENCES users(id),
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_user_id TEXT REFERENCES users(id),
      actor_role TEXT,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      details_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS driver_contact_messages (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id),
      driver_id TEXT REFERENCES drivers(id),
      sender_name TEXT NOT NULL,
      sender_phone TEXT NOT NULL,
      subject TEXT NOT NULL,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'replied', 'closed')),
      admin_reply TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS whatsapp_outbox (
      id TEXT PRIMARY KEY,
      to_phone TEXT NOT NULL,
      from_phone TEXT NOT NULL,
      recipient_name TEXT,
      purpose TEXT NOT NULL DEFAULT 'login',
      message TEXT NOT NULL,
      otp_masked TEXT,
      delivery_mode TEXT NOT NULL DEFAULT 'admin_queue',
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SENT', 'FAILED', 'EXPIRED', 'CANCELLED')),
      wa_link TEXT,
      external_id TEXT,
      error_message TEXT,
      dispatched_by_user_id TEXT REFERENCES users(id),
      dispatched_at TEXT,
      expires_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS email_outbox (
      id TEXT PRIMARY KEY,
      to_email TEXT NOT NULL,
      from_email TEXT NOT NULL,
      recipient_name TEXT,
      user_phone TEXT,
      purpose TEXT NOT NULL DEFAULT 'login',
      subject TEXT NOT NULL,
      text_body TEXT NOT NULL,
      html_body TEXT NOT NULL,
      otp_masked TEXT,
      delivery_mode TEXT NOT NULL DEFAULT 'admin_queue',
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SENT', 'FAILED', 'EXPIRED', 'CANCELLED')),
      external_id TEXT,
      error_message TEXT,
      dispatched_by_user_id TEXT REFERENCES users(id),
      dispatched_at TEXT,
      expires_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS private_settings (
      key TEXT PRIMARY KEY,
      value_enc TEXT NOT NULL,
      updated_by TEXT REFERENCES users(id),
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pending_registrations (
      id TEXT PRIMARY KEY,
      role TEXT NOT NULL CHECK (role IN ('passenger', 'driver')),
      phone TEXT NOT NULL,
      email TEXT,
      full_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      payload_json TEXT,
      channel TEXT NOT NULL CHECK (channel IN ('whatsapp', 'email', 'sms')),
      code_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      resend_count INTEGER NOT NULL DEFAULT 0,
      last_sent_at TEXT NOT NULL,
      verified_at TEXT,
      created_at TEXT NOT NULL
    );
  `);

  // Safe additive column migrations for existing SQLite databases
  const payCols = db.prepare('PRAGMA table_info(payments)').all() as Array<{ name: string }>;
  const colNames = new Set(payCols.map((c) => c.name));
  if (!colNames.has('ussd_code')) {
    db.exec('ALTER TABLE payments ADD COLUMN ussd_code TEXT;');
  }
  if (!colNames.has('dial_uri')) {
    db.exec('ALTER TABLE payments ADD COLUMN dial_uri TEXT;');
  }

  const smsCols = db.prepare('PRAGMA table_info(sms_logs)').all() as Array<{ name: string }>;
  const smsColNames = new Set(smsCols.map((c) => c.name));
  if (!smsColNames.has('sim_slot')) {
    db.exec('ALTER TABLE sms_logs ADD COLUMN sim_slot INTEGER NOT NULL DEFAULT 0;');
  }
  if (!smsColNames.has('sent_at')) {
    db.exec('ALTER TABLE sms_logs ADD COLUMN sent_at TEXT;');
  }

  const userCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  const userColNames = new Set(userCols.map((c) => c.name));
  if (!userColNames.has('phone_verified_at')) {
    db.exec('ALTER TABLE users ADD COLUMN phone_verified_at TEXT;');
  }
  if (!userColNames.has('email_verified_at')) {
    db.exec('ALTER TABLE users ADD COLUMN email_verified_at TEXT;');
  }
}

export function writeAuditLog(params: {
  actorUserId?: string | null;
  actorRole?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: Record<string, unknown>;
}): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO audit_logs (id, actor_user_id, actor_role, action, entity_type, entity_id, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    randomId(),
    params.actorUserId ?? null,
    params.actorRole ?? null,
    params.action,
    params.entityType,
    params.entityId ?? null,
    JSON.stringify(params.details ?? {}),
    new Date().toISOString(),
  );
}

export function releaseExpiredSeatLocks(): number {
  const db = getDb();
  const now = new Date().toISOString();
  const res = db
    .prepare(
      `UPDATE tickets
       SET status = 'CANCELLED', updated_at = ?
       WHERE status = 'PENDING_PAYMENT'
         AND lock_expires_at IS NOT NULL
         AND lock_expires_at < ?`,
    )
    .run(now, now);
  return Number(res.changes ?? 0);
}
