-- ============================================================================
-- CAFAAS MySQL / MariaDB Database Schema + Seed Data
-- For InfinityFree (cafaas.page.gd / if0_43548325) — Import via phpMyAdmin
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';
SET FOREIGN_KEY_CHECKS = 0;

CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(36) PRIMARY KEY,
  phone VARCHAR(32) NOT NULL UNIQUE,
  full_name VARCHAR(150) NOT NULL,
  email VARCHAR(150) NULL,
  password_hash VARCHAR(255) NULL,
  role ENUM('passenger', 'driver', 'admin') NOT NULL DEFAULT 'passenger',
  credit_balance DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  language VARCHAR(8) NOT NULL DEFAULT 'so',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS otp_codes (
  id VARCHAR(36) PRIMARY KEY,
  phone VARCHAR(32) NOT NULL,
  code_hash VARCHAR(128) NOT NULL,
  purpose VARCHAR(32) NOT NULL DEFAULT 'login',
  expires_at DATETIME NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  verified_at DATETIME NULL,
  created_at DATETIME NOT NULL,
  INDEX idx_otp_phone (phone)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS drivers (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NOT NULL UNIQUE,
  status ENUM('pending', 'approved', 'rejected', 'suspended') NOT NULL DEFAULT 'pending',
  national_id VARCHAR(80) NULL,
  license_no VARCHAR(80) NULL,
  city VARCHAR(80) NULL,
  experience_years INT NOT NULL DEFAULT 0,
  contact_message TEXT NULL,
  rating_avg DECIMAL(3,2) NOT NULL DEFAULT 5.00,
  total_trips INT NOT NULL DEFAULT 0,
  earnings_balance DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  admin_notes TEXT NULL,
  approved_at DATETIME NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  CONSTRAINT fk_drivers_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS vehicles (
  id VARCHAR(36) PRIMARY KEY,
  driver_id VARCHAR(36) NOT NULL,
  plate_number VARCHAR(40) NOT NULL UNIQUE,
  vehicle_type VARCHAR(40) NOT NULL,
  make_model VARCHAR(120) NOT NULL,
  color VARCHAR(40) NULL,
  total_seats INT NOT NULL,
  features_json TEXT NOT NULL,
  photo_url TEXT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL,
  CONSTRAINT fk_vehicles_driver FOREIGN KEY (driver_id) REFERENCES drivers(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS routes (
  id VARCHAR(36) PRIMARY KEY,
  origin_city VARCHAR(80) NOT NULL,
  destination_city VARCHAR(80) NOT NULL,
  pickup_point VARCHAR(160) NOT NULL,
  dropoff_point VARCHAR(160) NOT NULL,
  distance_km INT NOT NULL DEFAULT 0,
  est_duration_min INT NOT NULL DEFAULT 60,
  min_price_usd DECIMAL(10,2) NOT NULL DEFAULT 1.00,
  max_price_usd DECIMAL(10,2) NOT NULL DEFAULT 500.00,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS trips (
  id VARCHAR(36) PRIMARY KEY,
  driver_id VARCHAR(36) NOT NULL,
  vehicle_id VARCHAR(36) NOT NULL,
  route_id VARCHAR(36) NOT NULL,
  departure_at DATETIME NOT NULL,
  arrival_est_at DATETIME NOT NULL,
  price_usd DECIMAL(10,2) NOT NULL,
  terms_text TEXT NOT NULL,
  pickup_details TEXT NULL,
  status ENUM('scheduled', 'boarding', 'departed', 'delayed', 'completed', 'cancelled') NOT NULL DEFAULT 'scheduled',
  delay_minutes INT NOT NULL DEFAULT 0,
  boarding_closed_at DATETIME NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  CONSTRAINT fk_trips_driver FOREIGN KEY (driver_id) REFERENCES drivers(id),
  CONSTRAINT fk_trips_vehicle FOREIGN KEY (vehicle_id) REFERENCES vehicles(id),
  CONSTRAINT fk_trips_route FOREIGN KEY (route_id) REFERENCES routes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS tickets (
  id VARCHAR(36) PRIMARY KEY,
  pnr_code VARCHAR(24) NOT NULL UNIQUE,
  trip_id VARCHAR(36) NOT NULL,
  passenger_id VARCHAR(36) NOT NULL,
  passenger_name VARCHAR(150) NOT NULL,
  passenger_phone VARCHAR(32) NOT NULL,
  seat_number INT NOT NULL,
  base_fare_usd DECIMAL(10,2) NOT NULL,
  rebooking_addon_selected TINYINT(1) NOT NULL DEFAULT 0,
  rebooking_addon_fee_usd DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  credit_used_usd DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  amount_paid_usd DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  total_price_usd DECIMAL(10,2) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'PENDING_PAYMENT',
  lock_expires_at DATETIME NULL,
  qr_token VARCHAR(128) NOT NULL UNIQUE,
  terms_snapshot TEXT NOT NULL,
  fault_type ENUM('none', 'passenger', 'driver') NOT NULL DEFAULT 'none',
  rebook_credit_usd DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  penalty_applied_usd DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  penalty_percent_used DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  rebook_count INT NOT NULL DEFAULT 0,
  rebook_expires_at DATETIME NULL,
  replaced_by_ticket_id VARCHAR(36) NULL,
  original_ticket_id VARCHAR(36) NULL,
  reminder_sent_at DATETIME NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  INDEX idx_tickets_trip_seat (trip_id, seat_number, status),
  CONSTRAINT fk_tickets_trip FOREIGN KEY (trip_id) REFERENCES trips(id),
  CONSTRAINT fk_tickets_passenger FOREIGN KEY (passenger_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payments (
  id VARCHAR(36) PRIMARY KEY,
  ticket_id VARCHAR(36) NOT NULL,
  user_id VARCHAR(36) NOT NULL,
  provider VARCHAR(32) NOT NULL,
  phone_number VARCHAR(32) NOT NULL,
  idempotency_key VARCHAR(120) NOT NULL UNIQUE,
  external_ref VARCHAR(120) NOT NULL UNIQUE,
  amount_usd DECIMAL(10,2) NOT NULL,
  currency VARCHAR(8) NOT NULL DEFAULT 'USD',
  status VARCHAR(20) NOT NULL DEFAULT 'INITIATED',
  ussd_code VARCHAR(80) NULL,
  dial_uri TEXT NULL,
  raw_response_json TEXT NULL,
  webhook_verified_at DATETIME NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  CONSTRAINT fk_payments_ticket FOREIGN KEY (ticket_id) REFERENCES tickets(id),
  CONSTRAINT fk_payments_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS rebooking_log (
  id VARCHAR(36) PRIMARY KEY,
  old_ticket_id VARCHAR(36) NOT NULL,
  new_ticket_id VARCHAR(36) NULL,
  initiated_by_user_id VARCHAR(36) NULL,
  reason TEXT NULL,
  fault_type VARCHAR(16) NOT NULL,
  addon_was_selected TINYINT(1) NOT NULL DEFAULT 0,
  penalty_percent DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  penalty_usd DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  credit_granted_usd DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  price_diff_usd DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  extra_paid_usd DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  created_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sms_logs (
  id VARCHAR(36) PRIMARY KEY,
  to_phone VARCHAR(32) NOT NULL,
  message TEXT NOT NULL,
  template VARCHAR(60) NOT NULL,
  provider_mode VARCHAR(20) NOT NULL DEFAULT 'sandbox',
  status VARCHAR(20) NOT NULL DEFAULT 'SENT',
  external_id VARCHAR(120) NULL,
  error_message TEXT NULL,
  related_ticket_id VARCHAR(36) NULL,
  created_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS reviews (
  id VARCHAR(36) PRIMARY KEY,
  trip_id VARCHAR(36) NOT NULL,
  ticket_id VARCHAR(36) NOT NULL UNIQUE,
  driver_id VARCHAR(36) NOT NULL,
  passenger_id VARCHAR(36) NOT NULL,
  rating INT NOT NULL,
  comment TEXT NULL,
  created_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS system_settings (
  `key` VARCHAR(80) PRIMARY KEY,
  `value` TEXT NOT NULL,
  value_type VARCHAR(16) NOT NULL DEFAULT 'string',
  category VARCHAR(40) NOT NULL,
  label_so TEXT NOT NULL,
  description_so TEXT NULL,
  updated_by VARCHAR(36) NULL,
  updated_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_logs (
  id VARCHAR(36) PRIMARY KEY,
  actor_user_id VARCHAR(36) NULL,
  actor_role VARCHAR(20) NULL,
  action VARCHAR(100) NOT NULL,
  entity_type VARCHAR(60) NOT NULL,
  entity_id VARCHAR(80) NULL,
  details_json TEXT NULL,
  created_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS driver_contact_messages (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(36) NULL,
  driver_id VARCHAR(36) NULL,
  sender_name VARCHAR(150) NOT NULL,
  sender_phone VARCHAR(32) NOT NULL,
  subject VARCHAR(160) NOT NULL,
  message TEXT NOT NULL,
  status ENUM('open', 'replied', 'closed') NOT NULL DEFAULT 'open',
  admin_reply TEXT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================================
-- DEFAULT SYSTEM SETTINGS (Admin can edit ALL of these live in /admin)
-- ============================================================================
INSERT IGNORE INTO system_settings (`key`, `value`, value_type, category, label_so, description_so, updated_at) VALUES
('app_name', 'CAFAAS', 'string', 'brand', 'Magaca App-ka', 'Magaca rasmiga ah ee nidaamka.', UTC_TIMESTAMP()),
('tagline', 'Safarkaaga Gobollada Soomaaliya oo Fudud & Amni ah', 'string', 'brand', 'Hal-ku-dhegga Brand-ka', 'Qoraalka kooban ee ka hooseeya loogada CAFAAS.', UTC_TIMESTAMP()),
('support_phone', '+252619232487', 'string', 'brand', 'Lambarka Caawimaadda', 'Lambarka shacabka iyo darawaladu kala soo xiriiraan CAFAAS.', UTC_TIMESTAMP()),
('support_whatsapp', '+252619232487', 'string', 'brand', 'WhatsApp-ka CAFAAS', 'Lambarka WhatsApp ee xarunta CAFAAS.', UTC_TIMESTAMP()),
('support_email', 'support@cafaas.so', 'string', 'brand', 'Email-ka CAFAAS', 'Email-ka taageerada.', UTC_TIMESTAMP()),
('office_address', 'KM4, Wadada Maka Al-Mukarama, Muqdisho, Soomaaliya', 'string', 'brand', 'Cinwaanka Xafiiska', 'Goobta xarunta CAFAAS.', UTC_TIMESTAMP()),
('driver_onboarding_message', 'Ku soo dhawoow CAFAAS! Haddii aad tahay darawal u kala goosha gobollada Soomaaliya, buuxi foomka diiwaangelinta oo la xiriir xarunta CAFAAS si kooxdeennu kuu xaqiijiso.', 'string', 'brand', 'Fariinta Soo Dhaweynta Darawalada', 'Fariinta u muuqata darawalka raba inuu ku biiro CAFAAS.', UTC_TIMESTAMP()),
('rebooking_addon_enabled', 'true', 'boolean', 'rebooking', 'U oggolow Doorashada Badalaadda Hore', 'Rakaabku ma ku darsan karaa badalaadda tikidka markuu goosanayo?', UTC_TIMESTAMP()),
('rebooking_addon_fee_type', 'fixed', 'string', 'rebooking', 'Nooca Khidmada Badalaadda Hore (fixed/percent)', 'fixed ($) ama percent (%).', UTC_TIMESTAMP()),
('rebooking_addon_fee_value', '2', 'number', 'rebooking', 'Qiimaha Badalaadda Hore', 'Lacagta qofku ku darsanayo si uu u helo 0% ganaax.', UTC_TIMESTAMP()),
('no_show_penalty_percent', '20', 'number', 'rebooking', 'Ganaaxa Daahitaanka / Gaari Ka Tagidda (%)', 'Haddii qofku uusan hore u dalban Badalaadda (default 20%).', UTC_TIMESTAMP()),
('driver_fault_penalty_percent', '0', 'number', 'rebooking', 'Ganaaxa Khaladka Darawalka (%)', 'Haddii darawalku baajiyo safarka (0% bilaash).', UTC_TIMESTAMP()),
('early_change_hours', '4', 'number', 'rebooking', 'Saacadaha Beddelaadda Hore ee Bilaashka ah', 'Inta saac ka hor bixitaanka ee qofku si bilaash ah u beddeli karo.', UTC_TIMESTAMP()),
('rebook_window_hours', '48', 'number', 'rebooking', 'Mudada Xulashada Gaariga Kale (Saac)', 'Mudada rakaabku haysto inuu gaari kale u wareego.', UTC_TIMESTAMP()),
('max_rebook_count', '1', 'number', 'rebooking', 'Tirada Beddelaadda Otomaatigga ah', 'Inta jeer ee qofku iskiis ugu beddeli karo.', UTC_TIMESTAMP()),
('grace_period_minutes', '10', 'number', 'rebooking', 'Daqiiqadaha Nasashada Bixitaanka', 'Daqiiqadaha ka dib dhaqaaqa.', UTC_TIMESTAMP()),
('commission_percent', '10', 'number', 'booking', 'Komishanka CAFAAS (%)', 'Boqolleyga CAFAAS ka qaadato tikid kasta.', UTC_TIMESTAMP()),
('seat_lock_minutes', '10', 'number', 'booking', 'Xiridda Kursiga (Daqiiqado)', 'Inta daqiiqo ee kursigu qofka ugu xiran yahay.', UTC_TIMESTAMP()),
('checkin_minutes_before', '45', 'number', 'booking', 'Waqtiga Imaanshaha Boosteejada (Daqiiqado)', 'Waqtiga rakaabka lagu amro inuu yimaado.', UTC_TIMESTAMP()),
('max_baggage_kg', '20', 'number', 'booking', 'Xadka Xamuulka Bilaashka ah (KG)', 'Miisaanka shandadda ee bilaashka ah.', UTC_TIMESTAMP()),
('default_ticket_terms', '1) Fadlan boosteejada ku soo gaar ugu yaraan 45 daqiiqo ka hor waqtiga dhaqaaqa.\n2) Soo qaado aqoonsi sax ah (ID/Teesaro) iyo lambarka taleefanka aad tikidka ku goosatay oo shaqeynaya.\n3) Xadka shandadda bilaashka ah waa 20 KG qofkiiba.\n4) Haddii aad ku darsatay "Badalaadda Hore", waxaad si bilaash ah (0% ganaax) ugu wareegi kartaa gaari kale.\n5) Haddii aadan hore u dalban Badalaadda oo gaarigu kaa tago, waxaa lagaa jarayaa ganaaxa nidaamka (default 20%) inta soo hartayna waxaad ku dooran kartaa gaari kale 48 saac gudahood.\n6) Haddii cillad ka timaado darawalka ama gaariga, waxaa laguu beddelayaa gaari kale oo bilaash ah ama 100% lacag-celin.', 'string', 'terms', 'Shuruudaha Rasmiga ah ee Tikidka', 'Qoraalka ka muuqda tikid kasta.', UTC_TIMESTAMP()),
('payment_mode', 'sandbox', 'string', 'payments', 'Qaabka Lacag-bixinta (sandbox/live)', 'sandbox ama live.', UTC_TIMESTAMP()),
('payment_flow_mode', 'ussd_direct', 'string', 'payments', 'Habka PIN-ka (ussd_direct / waafipay_push / sandbox)', 'ussd_direct = shaashadda madow ee PIN-ka toos u fur; waafipay_push = WaafiPay PIN push; sandbox = xaqiijin degdeg ah.', UTC_TIMESTAMP()),
('payment_receiver_phone', '619232487', 'string', 'payments', 'Lambarka Lacagta Lagu Dirayo (CAFAAS Receiver)', 'Lambarka si otomaatig ah lacagta loogu dirayo.', UTC_TIMESTAMP()),
('payment_receiver_name', 'CAFAAS', 'string', 'payments', 'Magaca Qofka/Shirkadda Lacagta Qaadaysa', 'Magaca u muuqanaya rakaabka.', UTC_TIMESTAMP()),
('payment_ussd_templates', '{"EVC_PLUS":"*712*{phone}*{amount}#","SOMNET":"*812*{phone}*{amount}#","ZAAD":"*880*{phone}*{amount}#","SAHAL":"*883*{phone}*{amount}#","EDAHAB":"*110*{phone}*{amount}#"}', 'json', 'payments', 'Qaabka Koodadka USSD (Multi-Carrier)', 'Hormuud (*712*), Somnet (*812*), ZAAD (*880*), Sahal (*883*), eDahab (*110*).', UTC_TIMESTAMP()),
('enabled_payment_providers', '["EVC_PLUS","SOMNET","ZAAD","SAHAL","EDAHAB","WAAFIPAY"]', 'json', 'payments', 'Adeegyada Lacag-bixinta ee Shaqeynaya', 'Liiska shirkadaha lacag-bixinta.', UTC_TIMESTAMP()),
('sms_mode', 'sandbox', 'string', 'sms', 'Qaabka SMS-ka (sandbox/live)', 'sandbox ama live.', UTC_TIMESTAMP()),
('sms_sender_id', 'CAFAAS', 'string', 'sms', 'Magaca Diraha SMS (Sender ID)', 'Magaca ka soo muuqanaya SMS-ka.', UTC_TIMESTAMP()),
('app_version', '2.0.0', 'string', 'apps', 'Nooca App-ka (Version)', 'Nooca cusub ee ka muuqanaya bogga soo dejinta (Download Portal).', UTC_TIMESTAMP()),
('passenger_apk_url', '/downloads/CAFAAS-Passenger.apk', 'string', 'apps', 'Link-ga APK-ga Rakaabka', 'URL toos ah oo laga soo dejiyo CAFAAS-Passenger.apk.', UTC_TIMESTAMP()),
('driver_apk_url', '/downloads/CAFAAS-Driver.apk', 'string', 'apps', 'Link-ga APK-ga Darawalka', 'URL toos ah oo laga soo dejiyo CAFAAS-Driver.apk.', UTC_TIMESTAMP());

-- ============================================================================
-- SEEDED DEMO ACCOUNTS (CHANGE PASSWORDS IN PRODUCTION!)
-- Admin:     +252610000001 / CafaasAdmin2026!
-- Passenger: +252615123456 / Passenger2026!
-- Driver 1:  +252615111222 / Driver2026!
-- Driver 2:  +252615333444 / Driver2026!
-- Driver 3:  +252634555666 / Driver2026!
-- Driver 4:  +252907777888 / Driver2026!
-- Driver 5:  +252615999000 / Driver2026! (pending)
-- ============================================================================
INSERT IGNORE INTO users (id, phone, full_name, email, password_hash, role, credit_balance, language, is_active, created_at, updated_at) VALUES
('u-admin-001', '+252610000001', 'Maamulaha CAFAAS', 'admin@cafaas.so', '$2y$10$Fxnm19ruYEZZ.FFbIScck.Xavrtnxr21fBLlRHYkkkbZy9wG6XBzm', 'admin', 0.00, 'so', 1, UTC_TIMESTAMP(), UTC_TIMESTAMP()),
('u-pax-001', '+252615123456', 'Aamina Cabdullaahi Maxamed', 'aamina@example.so', '$2y$10$1m0gV2s8QqCGG.upY4conurz6dxCwo1jiyxFW.zFxUjbh5F75rkDO', 'passenger', 0.00, 'so', 1, UTC_TIMESTAMP(), UTC_TIMESTAMP()),
('u-drv-001', '+252615111222', 'Maxamed Cali Xasan', NULL, '$2y$10$O6nF1.gaZLN1HYVgtxYczesgDT29k2fjKmNyoGBXFOSWk4swkOxAK', 'driver', 0.00, 'so', 1, UTC_TIMESTAMP(), UTC_TIMESTAMP()),
('u-drv-002', '+252615333444', 'Axmed Cabdi Nuur', NULL, '$2y$10$O6nF1.gaZLN1HYVgtxYczesgDT29k2fjKmNyoGBXFOSWk4swkOxAK', 'driver', 0.00, 'so', 1, UTC_TIMESTAMP(), UTC_TIMESTAMP()),
('u-drv-003', '+252634555666', 'Cabdiraxmaan Faarax Cilmi', NULL, '$2y$10$O6nF1.gaZLN1HYVgtxYczesgDT29k2fjKmNyoGBXFOSWk4swkOxAK', 'driver', 0.00, 'so', 1, UTC_TIMESTAMP(), UTC_TIMESTAMP()),
('u-drv-004', '+252907777888', 'Faadumo Jaamac Warsame', NULL, '$2y$10$O6nF1.gaZLN1HYVgtxYczesgDT29k2fjKmNyoGBXFOSWk4swkOxAK', 'driver', 0.00, 'so', 1, UTC_TIMESTAMP(), UTC_TIMESTAMP()),
('u-drv-005', '+252615999000', 'Xuseen Maxamuud Shire', NULL, '$2y$10$O6nF1.gaZLN1HYVgtxYczesgDT29k2fjKmNyoGBXFOSWk4swkOxAK', 'driver', 0.00, 'so', 1, UTC_TIMESTAMP(), UTC_TIMESTAMP());

INSERT IGNORE INTO drivers (id, user_id, status, national_id, license_no, city, experience_years, contact_message, rating_avg, total_trips, earnings_balance, approved_at, created_at, updated_at) VALUES
('d-001', 'u-drv-001', 'approved', 'SO-ID-88412', 'DL-MOG-1029', 'Muqdisho', 7, 'Waxaan diyaar u ahay safarrada Muqdisho - Baydhabo.', 4.90, 148, 420.50, UTC_TIMESTAMP(), UTC_TIMESTAMP(), UTC_TIMESTAMP()),
('d-002', 'u-drv-002', 'approved', 'SO-ID-77103', 'DL-MOG-4431', 'Muqdisho', 10, 'Bas Coaster cusub oo AC leh.', 4.70, 210, 890.00, UTC_TIMESTAMP(), UTC_TIMESTAMP(), UTC_TIMESTAMP()),
('d-003', 'u-drv-003', 'approved', 'SL-ID-55219', 'DL-HRG-2280', 'Hargeysa', 6, 'Hargeysa - Berbera maalin kasta.', 4.80, 96, 315.00, UTC_TIMESTAMP(), UTC_TIMESTAMP(), UTC_TIMESTAMP()),
('d-004', 'u-drv-004', 'approved', 'PL-ID-33904', 'DL-GRW-9910', 'Garowe', 8, 'Garowe - Gaalkacyo & Boosaaso.', 4.90, 124, 540.00, UTC_TIMESTAMP(), UTC_TIMESTAMP(), UTC_TIMESTAMP()),
('d-005', 'u-drv-005', 'pending', 'SO-ID-99210', 'DL-KSM-5120', 'Kismaayo', 4, 'Waxaan rabaa inaan ku biiro CAFAAS oo aan u shaqeeyo Kismaayo - Muqdisho. Fadlan ila soo xiriira.', 5.00, 0, 0.00, NULL, UTC_TIMESTAMP(), UTC_TIMESTAMP());

INSERT IGNORE INTO vehicles (id, driver_id, plate_number, vehicle_type, make_model, color, total_seats, features_json, is_active, created_at) VALUES
('v-001', 'd-001', 'SO-BN-4021', 'Hiace', 'Toyota Hiace Super GL', 'Caddaan', 14, '["AC","Boorso 20KG","USB Charger","Biyo"]', 1, UTC_TIMESTAMP()),
('v-002', 'd-002', 'SO-BN-8892', 'Bus', 'Toyota Coaster 2020', 'Caddaan & Buluug', 24, '["AC","Boorso 25KG","Kuraas Raaxo","Biyo"]', 1, UTC_TIMESTAMP()),
('v-003', 'd-003', 'SL-H-1093', 'Noah', 'Toyota Noah Luxury', 'Qalin (Silver)', 8, '["AC","WiFi","Boorso 20KG"]', 1, UTC_TIMESTAMP()),
('v-004', 'd-004', 'PL-G-5541', 'Land Cruiser', 'Toyota Land Cruiser V8', 'Caddaan', 7, '["AC","4x4 Amni","Boorso 20KG","Biyo"]', 1, UTC_TIMESTAMP());

INSERT IGNORE INTO routes (id, origin_city, destination_city, pickup_point, dropoff_point, distance_km, est_duration_min, min_price_usd, max_price_usd, is_active, created_at) VALUES
('r-001', 'Muqdisho', 'Baydhabo', 'Boosteejada KM4 / Ex-Control Afgooye', 'Boosteejada Dhexe ee Baydhabo', 245, 270, 8.00, 40.00, 1, UTC_TIMESTAMP()),
('r-002', 'Muqdisho', 'Baladweyne', 'Boosteejada Suuqa Xoolaha / Ex-Control', 'Boosteejada Xaawo Taako', 330, 360, 10.00, 50.00, 1, UTC_TIMESTAMP()),
('r-003', 'Hargeysa', 'Berbera', 'Boosteejada Dhexe ee Hargeysa', 'Boosteejada Dekedda Berbera', 155, 150, 5.00, 30.00, 1, UTC_TIMESTAMP()),
('r-004', 'Garowe', 'Gaalkacyo', 'Boosteejada Garowe', 'Boosteejada Waqooyiga Gaalkacyo', 220, 210, 8.00, 40.00, 1, UTC_TIMESTAMP()),
('r-005', 'Baydhabo', 'Muqdisho', 'Boosteejada Dhexe ee Baydhabo', 'Boosteejada KM4 Muqdisho', 245, 270, 8.00, 40.00, 1, UTC_TIMESTAMP()),
('r-006', 'Boosaaso', 'Garowe', 'Boosteejada Boosaaso', 'Boosteejada Garowe', 460, 420, 12.00, 60.00, 1, UTC_TIMESTAMP());

INSERT IGNORE INTO trips (id, driver_id, vehicle_id, route_id, departure_at, arrival_est_at, price_usd, terms_text, pickup_details, status, delay_minutes, created_at, updated_at) VALUES
('t-001', 'd-001', 'v-001', 'r-001', DATE_ADD(UTC_TIMESTAMP(), INTERVAL 5 HOUR), DATE_ADD(UTC_TIMESTAMP(), INTERVAL 9 HOUR), 15.00, '1) Boosteejada imow 45 daqiiqo ka hor.\n2) Soo qaado aqoonsi sax ah.\n3) Xadka shandadda: 20 KG.', 'Isu-imaatinka: Dukaanka Barwaaqo, Ex-Control Afgooye', 'scheduled', 0, UTC_TIMESTAMP(), UTC_TIMESTAMP()),
('t-002', 'd-002', 'v-002', 'r-001', DATE_ADD(UTC_TIMESTAMP(), INTERVAL 10 HOUR), DATE_ADD(UTC_TIMESTAMP(), INTERVAL 14 HOUR), 12.00, '1) Boosteejada imow 45 daqiiqo ka hor.\n2) Soo qaado aqoonsi sax ah.\n3) Xadka shandadda: 25 KG.', 'Isu-imaatinka: Boosteejada weyn ee KM4', 'scheduled', 0, UTC_TIMESTAMP(), UTC_TIMESTAMP()),
('t-003', 'd-001', 'v-001', 'r-001', DATE_ADD(UTC_TIMESTAMP(), INTERVAL 28 HOUR), DATE_ADD(UTC_TIMESTAMP(), INTERVAL 32 HOUR), 15.00, '1) Boosteejada imow 45 daqiiqo ka hor.\n2) Soo qaado aqoonsi sax ah.', 'Isu-imaatinka: Ex-Control Afgooye subaxnimo', 'scheduled', 0, UTC_TIMESTAMP(), UTC_TIMESTAMP()),
('t-004', 'd-002', 'v-002', 'r-002', DATE_ADD(UTC_TIMESTAMP(), INTERVAL 8 HOUR), DATE_ADD(UTC_TIMESTAMP(), INTERVAL 14 HOUR), 20.00, '1) Boosteejada imow 45 daqiiqo ka hor.', 'Boosteejada Suuqa Xoolaha', 'scheduled', 0, UTC_TIMESTAMP(), UTC_TIMESTAMP()),
('t-005', 'd-003', 'v-003', 'r-003', DATE_ADD(UTC_TIMESTAMP(), INTERVAL 6 HOUR), DATE_ADD(UTC_TIMESTAMP(), INTERVAL 9 HOUR), 10.00, '1) Boosteejada imow 45 daqiiqo ka hor.', 'Xafiiska CAFAAS ee Hargeysa', 'scheduled', 0, UTC_TIMESTAMP(), UTC_TIMESTAMP()),
('t-006', 'd-004', 'v-004', 'r-004', DATE_ADD(UTC_TIMESTAMP(), INTERVAL 7 HOUR), DATE_ADD(UTC_TIMESTAMP(), INTERVAL 11 HOUR), 18.00, '1) Boosteejada imow 45 daqiiqo ka hor.', 'Xarunta Garowe Express', 'scheduled', 0, UTC_TIMESTAMP(), UTC_TIMESTAMP());

INSERT IGNORE INTO driver_contact_messages (id, user_id, driver_id, sender_name, sender_phone, subject, message, status, created_at, updated_at) VALUES
('m-001', 'u-drv-005', 'd-005', 'Xuseen Maxamuud Shire', '+252615999000', 'Codsi Ku-biirista Darawalada CAFAAS', 'Assalaamu calaykum CAFAAS, waxaan haystaa gaari Noah ah oo Kismaayo iyo Muqdisho u kala goosha. Waxaan soo diray codsigayga, fadlan igala soo xiriira.', 'open', UTC_TIMESTAMP(), UTC_TIMESTAMP());

SET FOREIGN_KEY_CHECKS = 1;
