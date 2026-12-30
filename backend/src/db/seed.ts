import { getDb } from './database.js';
import { hashPassword, randomId } from '../utils/crypto.js';
import { ensureDefaultSettings, getSettingString } from '../services/settings.js';

export function seedDatabase(): void {
  const db = getDb();
  ensureDefaultSettings();

  const existingUsers = db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
  if (existingUsers.cnt > 0) {
    return;
  }

  const now = new Date().toISOString();
  const terms = getSettingString('default_ticket_terms');

  const insertUser = db.prepare(
    `INSERT INTO users (id, phone, full_name, email, password_hash, role, credit_balance, language, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'so', 1, ?, ?)`,
  );

  // Admin account (documented dev seed password)
  const adminId = randomId();
  insertUser.run(
    adminId,
    '+252610000001',
    'Maamulaha CAFAAS',
    'admin@cafaas.so',
    hashPassword('CafaasAdmin2026!'),
    'admin',
    0,
    now,
    now,
  );

  // Passenger demo account
  const passengerId = randomId();
  insertUser.run(
    passengerId,
    '+252615123456',
    'Aamina Cabdullaahi Maxamed',
    'aamina@example.so',
    hashPassword('Passenger2026!'),
    'passenger',
    0,
    now,
    now,
  );

  // Drivers
  const d1UserId = randomId();
  const d2UserId = randomId();
  const d3UserId = randomId();
  const d4UserId = randomId();
  const d5UserId = randomId();

  insertUser.run(d1UserId, '+252615111222', 'Maxamed Cali Xasan', null, hashPassword('Driver2026!'), 'driver', 0, now, now);
  insertUser.run(d2UserId, '+252615333444', 'Axmed Cabdi Nuur', null, hashPassword('Driver2026!'), 'driver', 0, now, now);
  insertUser.run(d3UserId, '+252634555666', 'Cabdiraxmaan Faarax Cilmi', null, hashPassword('Driver2026!'), 'driver', 0, now, now);
  insertUser.run(d4UserId, '+252907777888', 'Faadumo Jaamac Warsame', null, hashPassword('Driver2026!'), 'driver', 0, now, now);
  insertUser.run(d5UserId, '+252615999000', 'Xuseen Maxamuud Shire', null, hashPassword('Driver2026!'), 'driver', 0, now, now);

  const insertDriver = db.prepare(
    `INSERT INTO drivers (id, user_id, status, national_id, license_no, city, experience_years, contact_message, rating_avg, total_trips, earnings_balance, approved_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  const d1Id = randomId();
  const d2Id = randomId();
  const d3Id = randomId();
  const d4Id = randomId();
  const d5Id = randomId();

  insertDriver.run(d1Id, d1UserId, 'approved', 'SO-ID-88412', 'DL-MOG-1029', 'Muqdisho', 7, 'Waxaan diyaar u ahay safarrada Muqdisho - Baydhabo.', 4.9, 148, 420.5, now, now, now);
  insertDriver.run(d2Id, d2UserId, 'approved', 'SO-ID-77103', 'DL-MOG-4431', 'Muqdisho', 10, 'Bas Coaster cusub oo AC leh.', 4.7, 210, 890.0, now, now, now);
  insertDriver.run(d3Id, d3UserId, 'approved', 'SL-ID-55219', 'DL-HRG-2280', 'Hargeysa', 6, 'Hargeysa - Berbera maalin kasta.', 4.8, 96, 315.0, now, now, now);
  insertDriver.run(d4Id, d4UserId, 'approved', 'PL-ID-33904', 'DL-GRW-9910', 'Garowe', 8, 'Garowe - Gaalkacyo & Boosaaso.', 4.9, 124, 540.0, now, now, now);
  insertDriver.run(d5Id, d5UserId, 'pending', 'SO-ID-99210', 'DL-KSM-5120', 'Kismaayo', 4, 'Waxaan rabaa inaan ku biiro CAFAAS oo aan u shaqeeyo Kismaayo - Muqdisho. Fadlan ila soo xiriira.', 5.0, 0, 0, null, now, now);

  // Vehicles
  const insertVehicle = db.prepare(
    `INSERT INTO vehicles (id, driver_id, plate_number, vehicle_type, make_model, color, total_seats, features_json, photo_url, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
  );

  const v1Id = randomId();
  const v2Id = randomId();
  const v3Id = randomId();
  const v4Id = randomId();

  insertVehicle.run(v1Id, d1Id, 'SO-BN-4021', 'Hiace', 'Toyota Hiace Super GL', 'Caddaan', 14, JSON.stringify(['AC', 'Boorso 20KG', 'USB Charger', 'Biyo']), null, now);
  insertVehicle.run(v2Id, d2Id, 'SO-BN-8892', 'Bus', 'Toyota Coaster 2020', 'Caddaan & Buluug', 24, JSON.stringify(['AC', 'Boorso 25KG', 'Kuraas Raaxo', 'Biyo']), null, now);
  insertVehicle.run(v3Id, d3Id, 'SL-H-1093', 'Noah', 'Toyota Noah Luxury', 'Qalin (Silver)', 8, JSON.stringify(['AC', 'WiFi', 'Boorso 20KG']), null, now);
  insertVehicle.run(v4Id, d4Id, 'PL-G-5541', 'Land Cruiser', 'Toyota Land Cruiser V8', 'Caddaan', 7, JSON.stringify(['AC', '4x4 Amni', 'Boorso 20KG', 'Biyo']), null, now);

  // Routes across Somalia
  const insertRoute = db.prepare(
    `INSERT INTO routes (id, origin_city, destination_city, pickup_point, dropoff_point, distance_km, est_duration_min, min_price_usd, max_price_usd, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
  );

  const r1Id = randomId();
  const r2Id = randomId();
  const r3Id = randomId();
  const r4Id = randomId();
  const r5Id = randomId();
  const r6Id = randomId();

  insertRoute.run(r1Id, 'Muqdisho', 'Baydhabo', 'Boosteejada KM4 / Ex-Control Afgooye', 'Boosteejada Dhexe ee Baydhabo', 245, 270, 8, 40, now);
  insertRoute.run(r2Id, 'Muqdisho', 'Baladweyne', 'Boosteejada Suuqa Xoolaha / Ex-Control', 'Boosteejada Xaawo Taako', 330, 360, 10, 50, now);
  insertRoute.run(r3Id, 'Hargeysa', 'Berbera', 'Boosteejada Dhexe ee Hargeysa', 'Boosteejada Dekedda Berbera', 155, 150, 5, 30, now);
  insertRoute.run(r4Id, 'Garowe', 'Gaalkacyo', 'Boosteejada Garowe', 'Boosteejada Waqooyiga Gaalkacyo', 220, 210, 8, 40, now);
  insertRoute.run(r5Id, 'Baydhabo', 'Muqdisho', 'Boosteejada Dhexe ee Baydhabo', 'Boosteejada KM4 Muqdisho', 245, 270, 8, 40, now);
  insertRoute.run(r6Id, 'Boosaaso', 'Garowe', 'Boosteejada Boosaaso', 'Boosteejada Garowe', 460, 420, 12, 60, now);

  // Upcoming Trips
  const insertTrip = db.prepare(
    `INSERT INTO trips (id, driver_id, vehicle_id, route_id, departure_at, arrival_est_at, price_usd, terms_text, pickup_details, status, delay_minutes, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', 0, ?, ?)`,
  );

  const hoursFromNow = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();

  // Two Muqdisho -> Baydhabo trips so passengers can easily test switching to another vehicle!
  insertTrip.run(randomId(), d1Id, v1Id, r1Id, hoursFromNow(5), hoursFromNow(9.5), 15.0, terms, 'Isu-imaatinka: Dukaanka Barwaaqo, Ex-Control Afgooye', now, now);
  insertTrip.run(randomId(), d2Id, v2Id, r1Id, hoursFromNow(10), hoursFromNow(14.5), 12.0, terms, 'Isu-imaatinka: Boosteejada weyn ee KM4', now, now);
  insertTrip.run(randomId(), d1Id, v1Id, r1Id, hoursFromNow(28), hoursFromNow(32.5), 15.0, terms, 'Isu-imaatinka: Ex-Control Afgooye subaxnimo', now, now);

  // Other routes
  insertTrip.run(randomId(), d2Id, v2Id, r2Id, hoursFromNow(8), hoursFromNow(14), 20.0, terms, 'Boosteejada Suuqa Xoolaha', now, now);
  insertTrip.run(randomId(), d3Id, v3Id, r3Id, hoursFromNow(6), hoursFromNow(8.5), 10.0, terms, 'Xafiiska CAFAAS ee Hargeysa', now, now);
  insertTrip.run(randomId(), d3Id, v3Id, r3Id, hoursFromNow(26), hoursFromNow(28.5), 10.0, terms, 'Xafiiska CAFAAS ee Hargeysa', now, now);
  insertTrip.run(randomId(), d4Id, v4Id, r4Id, hoursFromNow(7), hoursFromNow(10.5), 18.0, terms, 'Xarunta Garowe Express', now, now);
  insertTrip.run(randomId(), d1Id, v1Id, r5Id, hoursFromNow(48), hoursFromNow(52.5), 15.0, terms, 'Boosteejada Dhexe ee Baydhabo', now, now);
  insertTrip.run(randomId(), d4Id, v4Id, r6Id, hoursFromNow(30), hoursFromNow(37), 25.0, terms, 'Boosteejada Dhexe ee Boosaaso', now, now);

  // Initial driver contact message for Admin inbox
  db.prepare(
    `INSERT INTO driver_contact_messages (id, user_id, driver_id, sender_name, sender_phone, subject, message, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
  ).run(
    randomId(),
    d5UserId,
    d5Id,
    'Xuseen Maxamuud Shire',
    '+252615999000',
    'Codsi Ku-biirista Darawalada CAFAAS',
    'Assalaamu calaykum CAFAAS, waxaan haystaa gaari Noah ah oo Kismaayo iyo Muqdisho u kala goosha. Waxaan soo diray codsigayga, fadlan igala soo xiriira.',
    now,
    now,
  );
}

// Allow running directly via `npm run seed`
if (process.argv[1]?.includes('seed')) {
  seedDatabase();
  console.log('CAFAAS database seeded successfully.');
}
