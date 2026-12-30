-- CAFAAS Production PostgreSQL Schema
-- Matches the runtime SQLite schema used in local development.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone VARCHAR(32) NOT NULL UNIQUE,
  full_name VARCHAR(150) NOT NULL,
  email VARCHAR(150),
  password_hash TEXT,
  role VARCHAR(20) NOT NULL DEFAULT 'passenger' CHECK (role IN ('passenger', 'driver', 'admin')),
  credit_balance NUMERIC(10, 2) NOT NULL DEFAULT 0,
  language VARCHAR(8) NOT NULL DEFAULT 'so',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS otp_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone VARCHAR(32) NOT NULL,
  code_hash TEXT NOT NULL,
  purpose VARCHAR(32) NOT NULL DEFAULT 'login',
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS drivers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'suspended')),
  national_id VARCHAR(80),
  license_no VARCHAR(80),
  city VARCHAR(80),
  experience_years INT NOT NULL DEFAULT 0,
  contact_message TEXT,
  rating_avg NUMERIC(3, 2) NOT NULL DEFAULT 5.00,
  total_trips INT NOT NULL DEFAULT 0,
  earnings_balance NUMERIC(12, 2) NOT NULL DEFAULT 0,
  admin_notes TEXT,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS vehicles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id UUID NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  plate_number VARCHAR(40) NOT NULL UNIQUE,
  vehicle_type VARCHAR(40) NOT NULL,
  make_model VARCHAR(120) NOT NULL,
  color VARCHAR(40),
  total_seats INT NOT NULL CHECK (total_seats BETWEEN 1 AND 80),
  features_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  photo_url TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS routes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  origin_city VARCHAR(80) NOT NULL,
  destination_city VARCHAR(80) NOT NULL,
  pickup_point VARCHAR(160) NOT NULL,
  dropoff_point VARCHAR(160) NOT NULL,
  distance_km INT NOT NULL DEFAULT 0,
  est_duration_min INT NOT NULL DEFAULT 60,
  min_price_usd NUMERIC(10, 2) NOT NULL DEFAULT 1,
  max_price_usd NUMERIC(10, 2) NOT NULL DEFAULT 500,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS trips (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id UUID NOT NULL REFERENCES drivers(id),
  vehicle_id UUID NOT NULL REFERENCES vehicles(id),
  route_id UUID NOT NULL REFERENCES routes(id),
  departure_at TIMESTAMPTZ NOT NULL,
  arrival_est_at TIMESTAMPTZ NOT NULL,
  price_usd NUMERIC(10, 2) NOT NULL,
  terms_text TEXT NOT NULL,
  pickup_details TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'boarding', 'departed', 'delayed', 'completed', 'cancelled')),
  delay_minutes INT NOT NULL DEFAULT 0,
  boarding_closed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pnr_code VARCHAR(24) NOT NULL UNIQUE,
  trip_id UUID NOT NULL REFERENCES trips(id),
  passenger_id UUID NOT NULL REFERENCES users(id),
  passenger_name VARCHAR(150) NOT NULL,
  passenger_phone VARCHAR(32) NOT NULL,
  seat_number INT NOT NULL,
  base_fare_usd NUMERIC(10, 2) NOT NULL,
  rebooking_addon_selected BOOLEAN NOT NULL DEFAULT FALSE,
  rebooking_addon_fee_usd NUMERIC(10, 2) NOT NULL DEFAULT 0,
  credit_used_usd NUMERIC(10, 2) NOT NULL DEFAULT 0,
  amount_paid_usd NUMERIC(10, 2) NOT NULL DEFAULT 0,
  total_price_usd NUMERIC(10, 2) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'PENDING_PAYMENT',
  lock_expires_at TIMESTAMPTZ,
  qr_token TEXT NOT NULL UNIQUE,
  terms_snapshot TEXT NOT NULL,
  fault_type VARCHAR(16) NOT NULL DEFAULT 'none' CHECK (fault_type IN ('none', 'passenger', 'driver')),
  rebook_credit_usd NUMERIC(10, 2) NOT NULL DEFAULT 0,
  penalty_applied_usd NUMERIC(10, 2) NOT NULL DEFAULT 0,
  penalty_percent_used NUMERIC(5, 2) NOT NULL DEFAULT 0,
  rebook_count INT NOT NULL DEFAULT 0,
  rebook_expires_at TIMESTAMPTZ,
  replaced_by_ticket_id UUID REFERENCES tickets(id),
  original_ticket_id UUID REFERENCES tickets(id),
  reminder_sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Prevents double-booking the same active seat on a trip
CREATE UNIQUE INDEX IF NOT EXISTS idx_active_trip_seat
  ON tickets (trip_id, seat_number)
  WHERE status IN ('PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN');

CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id UUID NOT NULL REFERENCES tickets(id),
  user_id UUID NOT NULL REFERENCES users(id),
  provider VARCHAR(32) NOT NULL,
  phone_number VARCHAR(32) NOT NULL,
  idempotency_key VARCHAR(120) NOT NULL UNIQUE,
  external_ref VARCHAR(120) NOT NULL UNIQUE,
  amount_usd NUMERIC(10, 2) NOT NULL,
  currency VARCHAR(8) NOT NULL DEFAULT 'USD',
  status VARCHAR(20) NOT NULL DEFAULT 'INITIATED',
  ussd_code VARCHAR(80),
  dial_uri TEXT,
  raw_response_json JSONB,
  webhook_verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rebooking_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  old_ticket_id UUID NOT NULL REFERENCES tickets(id),
  new_ticket_id UUID REFERENCES tickets(id),
  initiated_by_user_id UUID REFERENCES users(id),
  reason TEXT,
  fault_type VARCHAR(16) NOT NULL,
  addon_was_selected BOOLEAN NOT NULL DEFAULT FALSE,
  penalty_percent NUMERIC(5, 2) NOT NULL DEFAULT 0,
  penalty_usd NUMERIC(10, 2) NOT NULL DEFAULT 0,
  credit_granted_usd NUMERIC(10, 2) NOT NULL DEFAULT 0,
  price_diff_usd NUMERIC(10, 2) NOT NULL DEFAULT 0,
  extra_paid_usd NUMERIC(10, 2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sms_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  to_phone VARCHAR(32) NOT NULL,
  message TEXT NOT NULL,
  template VARCHAR(60) NOT NULL,
  provider_mode VARCHAR(20) NOT NULL DEFAULT 'sandbox',
  status VARCHAR(20) NOT NULL DEFAULT 'SENT',
  external_id VARCHAR(120),
  error_message TEXT,
  related_ticket_id UUID REFERENCES tickets(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id UUID NOT NULL REFERENCES trips(id),
  ticket_id UUID NOT NULL UNIQUE REFERENCES tickets(id),
  driver_id UUID NOT NULL REFERENCES drivers(id),
  passenger_id UUID NOT NULL REFERENCES users(id),
  rating INT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS system_settings (
  key VARCHAR(80) PRIMARY KEY,
  value TEXT NOT NULL,
  value_type VARCHAR(16) NOT NULL DEFAULT 'string',
  category VARCHAR(40) NOT NULL,
  label_so TEXT NOT NULL,
  description_so TEXT,
  updated_by UUID REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID REFERENCES users(id),
  actor_role VARCHAR(20),
  action VARCHAR(100) NOT NULL,
  entity_type VARCHAR(60) NOT NULL,
  entity_id VARCHAR(80),
  details_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS driver_contact_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id),
  driver_id UUID REFERENCES drivers(id),
  sender_name VARCHAR(150) NOT NULL,
  sender_phone VARCHAR(32) NOT NULL,
  subject VARCHAR(160) NOT NULL,
  message TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'replied', 'closed')),
  admin_reply TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
