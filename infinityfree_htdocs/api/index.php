<?php
declare(strict_types=1);

// CORS headers for Flutter Web / mobile apps / Admin Panel
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type, Authorization, X-Cafaas-Webhook-Secret');
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'OPTIONS') {
    http_response_code(204);
    exit;
}

require_once __DIR__ . '/helpers.php';
require_once __DIR__ . '/services.php';

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$uriPath = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
$path = preg_replace('#^/api#', '', $uriPath);
$path = '/' . trim((string)$path, '/');

try {
    // ── HEALTH & PUBLIC CONFIG ───────────────────────────────────────────
    if ($method === 'GET' && $path === '/health') {
        $info = ['status' => 'ok', 'service' => 'CAFAAS PHP API', 'time' => iso_from_mysql(now_mysql())];
        if (!empty($_GET['db'])) {
            $cfg = cafaas_config();
            $host = trim((string)($cfg['db_host'] ?? ''));
            $name = trim((string)($cfg['db_name'] ?? ''));
            $user = trim((string)($cfg['db_user'] ?? ''));
            $pass = (string)($cfg['db_pass'] ?? '');
            $port = (int)($cfg['db_port'] ?? 3306);
            $info['dbHost'] = $host;
            $info['dbName'] = $name;
            $info['dbUser'] = $user;
            $t0 = microtime(true);
            try {
                cafaas_db()->query('SELECT 1');
                $info['db'] = 'ok';
                $info['connectMs'] = (int)round((microtime(true) - $t0) * 1000);
            } catch (Throwable $e) {
                $info['db'] = 'error';
                $info['connectMs'] = (int)round((microtime(true) - $t0) * 1000);
                $info['dbError'] = $e->getMessage();
                if (function_exists('mysqli_init')) {
                    $m = @mysqli_init();
                    if ($m) {
                        @mysqli_options($m, MYSQLI_OPT_CONNECT_TIMEOUT, 4);
                        $ok = @mysqli_real_connect($m, $host, $user, $pass, $name, $port > 0 ? $port : 3306);
                        $info['mysqliCheck'] = $ok ? 'ok' : ('error: ' . mysqli_connect_error());
                        if ($ok) @mysqli_close($m);
                    }
                }
            }
        }
        json_response($info);
    }
    if ($method === 'GET' && $path === '/config') {
        json_response(get_public_config());
    }

    // ── AUTH ROUTES ──────────────────────────────────────────────────────
    if ($method === 'POST' && $path === '/auth/request-otp') {
        $b = read_json_body();
        $phone = normalize_phone((string)($b['phone'] ?? ''));
        if (strlen($phone) < 7) json_response(['error' => 'Fadlan geli lambar taleefan oo sax ah.'], 400);
        $code = (string)random_int(100000, 999999);
        $exp = gmdate('Y-m-d H:i:s', time() + 600);
        cafaas_db()->prepare('INSERT INTO otp_codes (id, phone, code_hash, purpose, expires_at, attempts, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)')
            ->execute([uuid_v4(), $phone, hash('sha256', $code), (string)($b['purpose'] ?? 'login'), $exp, now_mysql()]);
        $appName = get_setting('app_name', 'CAFAAS');
        send_sms($phone, "$appName: Koodkaaga xaqiijinta (OTP) waa $code. Wuxuu dhacayaa 10 daqiiqo gudahood. Ha la wadaagin qof kale.", 'OTP_LOGIN');
        $out = ['ok' => true, 'phone' => $phone, 'message' => 'Koodka OTP waxaa laguu soo diray SMS ahaan.'];
        if (!cafaas_config()['is_production']) $out['sandboxOtp'] = $code;
        json_response($out);
    }

    if ($method === 'POST' && $path === '/auth/verify-otp') {
        $b = read_json_body();
        $phone = normalize_phone((string)($b['phone'] ?? ''));
        $code = trim((string)($b['code'] ?? ''));
        if (strlen($code) !== 6) json_response(['error' => 'Fadlan geli lambarka iyo koodka 6-lambar ah.'], 400);
        $db = cafaas_db();
        $stmt = $db->prepare('SELECT * FROM otp_codes WHERE phone = ? AND verified_at IS NULL ORDER BY created_at DESC LIMIT 1');
        $stmt->execute([$phone]);
        $otp = $stmt->fetch();
        if (!$otp) json_response(['error' => 'Kood OTP ah lama helin. Fadlan codso mid cusub.'], 400);
        if ((int)$otp['attempts'] >= 5) json_response(['error' => 'Isku-dayo badan. Fadlan codso kood OTP cusub.'], 429);
        if ($otp['expires_at'] < now_mysql()) json_response(['error' => 'Koodka OTP wuu dhacay. Fadlan codso mid cusub.'], 400);
        if (!hash_equals((string)$otp['code_hash'], hash('sha256', $code))) {
            $db->prepare('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?')->execute([$otp['id']]);
            json_response(['error' => 'Koodka OTP ma saxna.'], 400);
        }
        $now = now_mysql();
        $db->prepare('UPDATE otp_codes SET verified_at = ? WHERE id = ?')->execute([$now, $otp['id']]);
        $us = $db->prepare('SELECT * FROM users WHERE phone = ?');
        $us->execute([$phone]);
        $user = $us->fetch();
        if (!$user) {
            $uid = uuid_v4();
            $name = trim((string)($b['fullName'] ?? '')) ?: 'Rakaab CAFAAS';
            $db->prepare("INSERT INTO users (id, phone, full_name, role, credit_balance, language, is_active, created_at, updated_at) VALUES (?, ?, ?, 'passenger', 0, 'so', 1, ?, ?)")
               ->execute([$uid, $phone, $name, $now, $now]);
            $us->execute([$phone]);
            $user = $us->fetch();
        }
        if (!$user['is_active']) json_response(['error' => 'Akoonkan waa la xayiray.'], 403);
        $ds = $db->prepare('SELECT * FROM drivers WHERE user_id = ?');
        $ds->execute([$user['id']]);
        $driver = $ds->fetch() ?: null;
        $token = sign_jwt(['sub' => $user['id'], 'role' => $user['role'], 'phone' => $user['phone'], 'name' => $user['full_name']]);
        json_response(['token' => $token, 'user' => [
            'id' => $user['id'], 'phone' => $user['phone'], 'fullName' => $user['full_name'],
            'email' => $user['email'], 'role' => $user['role'], 'creditBalance' => (float)$user['credit_balance'],
            'driverProfile' => $driver ? normalize_dates_in_row($driver) : null,
        ]]);
    }

    if ($method === 'POST' && $path === '/auth/register') {
        $b = read_json_body();
        $phone = normalize_phone((string)($b['phone'] ?? ''));
        $name = trim((string)($b['fullName'] ?? ''));
        $pass = (string)($b['password'] ?? '');
        if (strlen($name) < 2 || strlen($pass) < 6 || strlen($phone) < 7) {
            json_response(['error' => 'Xogta is-diwaangelinta ma dhammeystirna.'], 400);
        }
        $db = cafaas_db();
        $chk = $db->prepare('SELECT id FROM users WHERE phone = ?');
        $chk->execute([$phone]);
        if ($chk->fetch()) json_response(['error' => 'Lambarkan horay ayaa loo diiwaangeliyay.'], 409);
        $uid = uuid_v4();
        $now = now_mysql();
        $email = trim((string)($b['email'] ?? '')) ?: null;
        $db->prepare("INSERT INTO users (id, phone, full_name, email, password_hash, role, credit_balance, language, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'passenger', 0, 'so', 1, ?, ?)")
           ->execute([$uid, $phone, $name, $email, password_hash($pass, PASSWORD_BCRYPT), $now, $now]);
        send_sms($phone, 'Ku soo dhawoow ' . get_setting('app_name', 'CAFAAS') . ", $name! Hadda waad raadin kartaa safarada gobollada.", 'WELCOME');
        $token = sign_jwt(['sub' => $uid, 'role' => 'passenger', 'phone' => $phone, 'name' => $name]);
        json_response(['token' => $token, 'user' => [
            'id' => $uid, 'phone' => $phone, 'fullName' => $name, 'email' => $email, 'role' => 'passenger', 'creditBalance' => 0, 'driverProfile' => null,
        ]], 201);
    }

    if ($method === 'POST' && $path === '/auth/login') {
        $b = read_json_body();
        $phone = normalize_phone((string)($b['phone'] ?? ''));
        $pass = (string)($b['password'] ?? '');
        $db = cafaas_db();
        $stmt = $db->prepare('SELECT * FROM users WHERE phone = ?');
        $stmt->execute([$phone]);
        $user = $stmt->fetch();
        if (!$user || empty($user['password_hash']) || !password_verify($pass, (string)$user['password_hash'])) {
            json_response(['error' => 'Lambarka taleefanka ama furaha sirta ah ma saxna.'], 401);
        }
        if (!$user['is_active']) json_response(['error' => 'Akoonkan waa la xiray.'], 403);
        $ds = $db->prepare('SELECT * FROM drivers WHERE user_id = ?');
        $ds->execute([$user['id']]);
        $driver = $ds->fetch() ?: null;
        $token = sign_jwt(['sub' => $user['id'], 'role' => $user['role'], 'phone' => $user['phone'], 'name' => $user['full_name']]);
        json_response(['token' => $token, 'user' => [
            'id' => $user['id'], 'phone' => $user['phone'], 'fullName' => $user['full_name'],
            'email' => $user['email'], 'role' => $user['role'], 'creditBalance' => (float)$user['credit_balance'],
            'driverProfile' => $driver ? normalize_dates_in_row($driver) : null,
        ]]);
    }

    if ($method === 'POST' && $path === '/auth/driver-register') {
        $b = read_json_body();
        $name = trim((string)($b['fullName'] ?? ''));
        $phone = normalize_phone((string)($b['phone'] ?? ''));
        $pass = (string)($b['password'] ?? '');
        $nid = trim((string)($b['nationalId'] ?? ''));
        $lic = trim((string)($b['licenseNo'] ?? ''));
        $city = trim((string)($b['city'] ?? ''));
        if (strlen($name) < 2 || strlen($pass) < 6 || !$nid || !$lic || !$city) {
            json_response(['error' => 'Fadlan buuxi dhammaan xogta darawalka ee loo baahan yahay.'], 400);
        }
        $db = cafaas_db();
        $now = now_mysql();
        $db->beginTransaction();
        try {
            $us = $db->prepare('SELECT id FROM users WHERE phone = ?');
            $us->execute([$phone]);
            $eu = $us->fetch();
            if ($eu) {
                $uid = (string)$eu['id'];
                $ed = $db->prepare('SELECT id FROM drivers WHERE user_id = ?');
                $ed->execute([$uid]);
                if ($ed->fetch()) throw new RuntimeException('Lambarkan horay ayuu codsi darawalnimo ugu soo diray CAFAAS.');
                $db->prepare("UPDATE users SET full_name = ?, role = 'driver', password_hash = ?, updated_at = ? WHERE id = ?")
                   ->execute([$name, password_hash($pass, PASSWORD_BCRYPT), $now, $uid]);
            } else {
                $uid = uuid_v4();
                $db->prepare("INSERT INTO users (id, phone, full_name, password_hash, role, credit_balance, language, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, 'driver', 0, 'so', 1, ?, ?)")
                   ->execute([$uid, $phone, $name, password_hash($pass, PASSWORD_BCRYPT), $now, $now]);
            }
            $did = uuid_v4();
            $msg = trim((string)($b['contactMessage'] ?? '')) ?: null;
            $db->prepare("INSERT INTO drivers (id, user_id, status, national_id, license_no, city, experience_years, contact_message, rating_avg, total_trips, earnings_balance, created_at, updated_at) VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, 5.0, 0, 0, ?, ?)")
               ->execute([$did, $uid, $nid, $lic, $city, (int)($b['experienceYears'] ?? 1), $msg, $now, $now]);

            if (!empty($b['plateNumber']) && !empty($b['makeModel']) && !empty($b['totalSeats'])) {
                $db->prepare('INSERT INTO vehicles (id, driver_id, plate_number, vehicle_type, make_model, total_seats, features_json, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)')
                   ->execute([uuid_v4(), $did, strtoupper(trim((string)$b['plateNumber'])), trim((string)($b['vehicleType'] ?? 'Hiace')), trim((string)$b['makeModel']), (int)$b['totalSeats'], json_encode(['AC']), $now]);
            }
            if ($msg) {
                $db->prepare("INSERT INTO driver_contact_messages (id, user_id, driver_id, sender_name, sender_phone, subject, message, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'Codsi Ku-biirista Darawalada CAFAAS', ?, 'open', ?, ?)")
                   ->execute([uuid_v4(), $uid, $did, $name, $phone, $msg, $now, $now]);
            }
            write_audit($uid, 'driver', 'DRIVER_APPLIED', 'driver', $did, ['phone' => $phone, 'city' => $city]);
            $db->commit();
        } catch (Throwable $e) {
            if ($db->inTransaction()) $db->rollBack();
            json_response(['error' => $e->getMessage()], 409);
        }
        $sup = get_setting('support_phone');
        send_sms($phone, get_setting('app_name', 'CAFAAS') . ": Codsigaaga darawalnimada waa la helay! Kooxda CAFAAS way kula soo xiriiri doontaa. Degdeg wac: $sup.", 'DRIVER_APPLICATION_RECEIVED');
        $token = sign_jwt(['sub' => $uid, 'role' => 'driver', 'phone' => $phone, 'name' => $name]);
        json_response([
            'token' => $token, 'driverId' => $did, 'status' => 'pending',
            'message' => 'Codsigaagii si guul ah ayaa loo diray CAFAAS! Kooxda maamulka ayaa kula soo xiriiri doonta.',
            'contact' => ['phone' => $sup, 'whatsapp' => get_setting('support_whatsapp'), 'email' => get_setting('support_email')],
        ], 201);
    }

    if ($method === 'POST' && $path === '/auth/contact-cafaas') {
        $b = read_json_body();
        $name = trim((string)($b['senderName'] ?? ''));
        $phone = normalize_phone((string)($b['senderPhone'] ?? ''));
        $subj = trim((string)($b['subject'] ?? 'La-xiriirka CAFAAS'));
        $msg = trim((string)($b['message'] ?? ''));
        if (!$name || !$msg) json_response(['error' => 'Fadlan buuxi magaca, taleefanka, iyo fariinta.'], 400);
        $id = uuid_v4();
        $now = now_mysql();
        cafaas_db()->prepare("INSERT INTO driver_contact_messages (id, sender_name, sender_phone, subject, message, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'open', ?, ?)")
            ->execute([$id, $name, $phone, $subj, $msg, $now, $now]);
        send_sms($phone, get_setting('app_name', 'CAFAAS') . ': Fariintaada waa nala soo gaarsiiyay. Xarunta CAFAAS way kula soo xiriiri doontaa.', 'CONTACT_RECEIVED');
        json_response(['id' => $id, 'message' => 'Fariintaada si guul ah ayaa loogu diray CAFAAS.'], 201);
    }

    if ($method === 'GET' && $path === '/auth/me') {
        $au = require_auth();
        $db = cafaas_db();
        $us = $db->prepare('SELECT id, phone, full_name, email, role, credit_balance, language, is_active, created_at FROM users WHERE id = ?');
        $us->execute([$au['sub']]);
        $u = $us->fetch();
        $ds = $db->prepare('SELECT * FROM drivers WHERE user_id = ?');
        $ds->execute([$au['sub']]);
        $drv = $ds->fetch() ?: null;
        json_response([
            'id' => $u['id'], 'phone' => $u['phone'], 'fullName' => $u['full_name'], 'email' => $u['email'],
            'role' => $u['role'], 'creditBalance' => (float)$u['credit_balance'], 'language' => $u['language'],
            'driverProfile' => $drv ? normalize_dates_in_row($drv) : null,
        ]);
    }

    if ($method === 'PATCH' && $path === '/auth/me') {
        $au = require_auth();
        $b = read_json_body();
        $db = cafaas_db();
        $us = $db->prepare('SELECT * FROM users WHERE id = ?');
        $us->execute([$au['sub']]);
        $u = $us->fetch();
        if (!$u) json_response(['error' => 'Isticmaalaha lama helin.'], 404);
        $name = isset($b['fullName']) && trim((string)$b['fullName']) !== '' ? trim((string)$b['fullName']) : $u['full_name'];
        $email = array_key_exists('email', $b) ? (trim((string)$b['email']) ?: null) : $u['email'];
        $lang = isset($b['language']) && in_array($b['language'], ['so', 'en', 'ar'], true) ? $b['language'] : $u['language'];
        $db->prepare('UPDATE users SET full_name = ?, email = ?, language = ?, updated_at = ? WHERE id = ?')
           ->execute([$name, $email, $lang, now_mysql(), $au['sub']]);
        write_audit($au['sub'], $au['role'], 'PROFILE_UPDATED', 'user', $au['sub'], ['fullName' => $name, 'email' => $email]);
        $ds = $db->prepare('SELECT * FROM drivers WHERE user_id = ?');
        $ds->execute([$au['sub']]);
        $drv = $ds->fetch() ?: null;
        json_response([
            'id' => $u['id'], 'phone' => $u['phone'], 'fullName' => $name, 'email' => $email,
            'role' => $u['role'], 'creditBalance' => (float)$u['credit_balance'], 'language' => $lang,
            'driverProfile' => $drv ? normalize_dates_in_row($drv) : null,
        ]);
    }

    if ($method === 'POST' && $path === '/auth/change-password') {
        $au = require_auth();
        $b = read_json_body();
        $cur = (string)($b['currentPassword'] ?? '');
        $newPass = (string)($b['newPassword'] ?? '');
        if (strlen($newPass) < 6) json_response(['error' => 'Furaha sirta ah ee cusub waa inuu ugu yaraan 6 xaraf noqdaa.'], 400);
        $db = cafaas_db();
        $us = $db->prepare('SELECT id, password_hash FROM users WHERE id = ?');
        $us->execute([$au['sub']]);
        $u = $us->fetch();
        if (!$u) json_response(['error' => 'Isticmaalaha lama helin.'], 404);
        if (!empty($u['password_hash']) && !password_verify($cur, (string)$u['password_hash'])) {
            json_response(['error' => 'Furaha sirta ah ee hadda ma saxna.'], 401);
        }
        $db->prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
           ->execute([password_hash($newPass, PASSWORD_BCRYPT), now_mysql(), $au['sub']]);
        write_audit($au['sub'], $au['role'], 'PASSWORD_CHANGED', 'user', $au['sub']);
        json_response(['ok' => true, 'message' => 'Furaha sirta ah si guul ah ayaa loo beddelay.']);
    }

    // ── TRIPS & ROUTES ───────────────────────────────────────────────────
    if ($method === 'GET' && $path === '/trips/routes') {
        $rows = cafaas_db()->query('SELECT * FROM routes WHERE is_active = 1 ORDER BY origin_city, destination_city')->fetchAll();
        json_response(['routes' => array_map('normalize_dates_in_row', $rows)]);
    }

    if ($method === 'GET' && $path === '/trips') {
        release_expired_locks();
        $conds = ["d.status = 'approved'"];
        $params = [];
        if (($_GET['all'] ?? '') !== 'true') $conds[] = "tr.status IN ('scheduled', 'boarding', 'delayed')";
        if (!empty($_GET['origin'])) { $conds[] = 'LOWER(r.origin_city) LIKE LOWER(?)'; $params[] = '%' . trim((string)$_GET['origin']) . '%'; }
        if (!empty($_GET['destination'])) { $conds[] = 'LOWER(r.destination_city) LIKE LOWER(?)'; $params[] = '%' . trim((string)$_GET['destination']) . '%'; }
        if (!empty($_GET['routeId'])) { $conds[] = 'tr.route_id = ?'; $params[] = trim((string)$_GET['routeId']); }
        if (!empty($_GET['date'])) { $conds[] = 'DATE(tr.departure_at) = ?'; $params[] = trim((string)$_GET['date']); }
        $sql = "SELECT tr.*, r.origin_city, r.destination_city, r.pickup_point, r.dropoff_point, r.distance_km, r.est_duration_min,
                       u.full_name AS driver_name, u.phone AS driver_phone, d.rating_avg AS driver_rating, d.total_trips AS driver_total_trips, d.city AS driver_city,
                       v.plate_number, v.vehicle_type, v.make_model, v.color, v.total_seats, v.features_json,
                       (SELECT COUNT(*) FROM tickets tk WHERE tk.trip_id = tr.id AND tk.status IN ('PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN')) AS booked_seats
                FROM trips tr
                JOIN routes r ON r.id = tr.route_id
                JOIN drivers d ON d.id = tr.driver_id
                JOIN users u ON u.id = d.user_id
                JOIN vehicles v ON v.id = tr.vehicle_id
                WHERE " . implode(' AND ', $conds) . ' ORDER BY tr.departure_at ASC';
        $stmt = cafaas_db()->prepare($sql);
        $stmt->execute($params);
        $pen = get_setting_num('no_show_penalty_percent', 20);
        $trips = [];
        foreach ($stmt->fetchAll() as $row) {
            $row = normalize_dates_in_row($row);
            $feats = json_decode((string)$row['features_json'], true);
            $row['features'] = is_array($feats) ? $feats : [];
            $row['available_seats'] = max(0, (int)$row['total_seats'] - (int)$row['booked_seats']);
            $row['rebooking_addon_fee_usd'] = compute_addon_fee((float)$row['price_usd']);
            $row['no_show_penalty_percent'] = $pen;
            $trips[] = $row;
        }
        json_response(['trips' => $trips]);
    }

    if ($method === 'GET' && preg_match('#^/trips/([^/]+)$#', $path, $m)) {
        release_expired_locks();
        $db = cafaas_db();
        $stmt = $db->prepare("
            SELECT tr.*, r.origin_city, r.destination_city, r.pickup_point, r.dropoff_point, r.distance_km, r.est_duration_min,
                   u.full_name AS driver_name, u.phone AS driver_phone, d.rating_avg AS driver_rating, d.total_trips AS driver_total_trips, d.experience_years,
                   v.plate_number, v.vehicle_type, v.make_model, v.color, v.total_seats, v.features_json
            FROM trips tr
            JOIN routes r ON r.id = tr.route_id
            JOIN drivers d ON d.id = tr.driver_id
            JOIN users u ON u.id = d.user_id
            JOIN vehicles v ON v.id = tr.vehicle_id
            WHERE tr.id = ?
        ");
        $stmt->execute([$m[1]]);
        $row = $stmt->fetch();
        if (!$row) json_response(['error' => 'Safarka lama helin.'], 404);
        $row = normalize_dates_in_row($row);
        $occ = $db->prepare("SELECT seat_number, status FROM tickets WHERE trip_id = ? AND status IN ('PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN')");
        $occ->execute([$m[1]]);
        $occMap = [];
        foreach ($occ->fetchAll() as $o) $occMap[(int)$o['seat_number']] = $o['status'];
        $seats = [];
        for ($i = 1; $i <= (int)$row['total_seats']; $i++) {
            $st = $occMap[$i] ?? null;
            $seats[] = ['seatNumber' => $i, 'status' => $st === 'PENDING_PAYMENT' ? 'locked' : ($st ? 'booked' : 'available')];
        }
        $rvs = $db->prepare('SELECT rv.rating, rv.comment, rv.created_at, u.full_name AS passenger_name FROM reviews rv JOIN users u ON u.id = rv.passenger_id WHERE rv.driver_id = ? ORDER BY rv.created_at DESC LIMIT 10');
        $rvs->execute([$row['driver_id']]);
        $row['features'] = json_decode((string)$row['features_json'], true) ?: [];
        $row['available_seats'] = count(array_filter($seats, fn($s) => $s['status'] === 'available'));
        $row['rebooking_addon_fee_usd'] = compute_addon_fee((float)$row['price_usd']);
        $row['no_show_penalty_percent'] = get_setting_num('no_show_penalty_percent', 20);
        $row['checkin_minutes_before'] = (int)get_setting_num('checkin_minutes_before', 45);
        $row['seats'] = $seats;
        $row['reviews'] = array_map('normalize_dates_in_row', $rvs->fetchAll());
        json_response(['trip' => $row]);
    }

    if ($method === 'POST' && $path === '/trips') {
        $au = require_role(['driver', 'admin']);
        $b = read_json_body();
        $db = cafaas_db();
        $vid = (string)($b['vehicleId'] ?? '');
        $rid = (string)($b['routeId'] ?? '');
        $price = (float)($b['priceUsd'] ?? 0);
        if ($au['role'] === 'admin') {
            $ds = $db->prepare('SELECT id, status FROM drivers WHERE id = (SELECT driver_id FROM vehicles WHERE id = ?)');
            $ds->execute([$vid]);
        } else {
            $ds = $db->prepare('SELECT id, status FROM drivers WHERE user_id = ?');
            $ds->execute([$au['sub']]);
        }
        $drv = $ds->fetch();
        if (!$drv) json_response(['error' => 'Xogta darawalka lama helin.'], 404);
        if ($au['role'] !== 'admin' && $drv['status'] !== 'approved') {
            json_response(['error' => 'Akoonkaaga darawalnimo wali lama ansixin.'], 403);
        }
        $rs = $db->prepare('SELECT * FROM routes WHERE id = ? AND is_active = 1');
        $rs->execute([$rid]);
        $route = $rs->fetch();
        if (!$route) json_response(['error' => 'Waddadan lama helin.'], 404);
        if ($price < (float)$route['min_price_usd'] || $price > (float)$route['max_price_usd']) {
            json_response(['error' => "Qiimaha waddadan waa inuu u dhexeeyaa \${$route['min_price_usd']} ilaa \${$route['max_price_usd']}."], 400);
        }
        $depSql = mysql_from_iso((string)($b['departureAt'] ?? ''));
        $arrSql = gmdate('Y-m-d H:i:s', strtotime($depSql) + ((int)$route['est_duration_min']) * 60);
        $tid = uuid_v4();
        $now = now_mysql();
        $db->prepare("INSERT INTO trips (id, driver_id, vehicle_id, route_id, departure_at, arrival_est_at, price_usd, terms_text, pickup_details, status, delay_minutes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', 0, ?, ?)")
           ->execute([$tid, $drv['id'], $vid, $rid, $depSql, $arrSql, round_money($price), trim((string)($b['termsText'] ?? '')) ?: get_setting('default_ticket_terms'), trim((string)($b['pickupDetails'] ?? '')) ?: $route['pickup_point'], $now, $now]);
        $ts = $db->prepare('SELECT * FROM trips WHERE id = ?');
        $ts->execute([$tid]);
        json_response(['trip' => normalize_dates_in_row($ts->fetch())], 201);
    }

    if ($method === 'GET' && preg_match('#^/trips/([^/]+)/passengers$#', $path, $m)) {
        $au = require_role(['driver', 'admin']);
        $db = cafaas_db();
        $ts = $db->prepare('SELECT id, driver_id FROM trips WHERE id = ?');
        $ts->execute([$m[1]]);
        $trip = $ts->fetch();
        if (!$trip) json_response(['error' => 'Safarka lama helin.'], 404);
        if ($au['role'] !== 'admin') {
            $ds = $db->prepare('SELECT id FROM drivers WHERE user_id = ?');
            $ds->execute([$au['sub']]);
            $drv = $ds->fetch();
            if (!$drv || $drv['id'] !== $trip['driver_id']) json_response(['error' => 'Awood uma lihid.'], 403);
        }
        $ps = $db->prepare("SELECT id, pnr_code, passenger_name, passenger_phone, seat_number, base_fare_usd, total_price_usd, rebooking_addon_selected, status, qr_token, created_at FROM tickets WHERE trip_id = ? AND status != 'CANCELLED' ORDER BY seat_number ASC");
        $ps->execute([$m[1]]);
        json_response(['passengers' => array_map('normalize_dates_in_row', $ps->fetchAll())]);
    }

    if ($method === 'PATCH' && preg_match('#^/trips/([^/]+)/status$#', $path, $m)) {
        $au = require_role(['driver', 'admin']);
        $b = read_json_body();
        $status = (string)($b['status'] ?? 'scheduled');
        $delay = (int)($b['delayMinutes'] ?? 0);
        $msg = trim((string)($b['message'] ?? ''));
        $db = cafaas_db();
        $ts = $db->prepare('SELECT tr.*, r.origin_city, r.destination_city FROM trips tr JOIN routes r ON r.id = tr.route_id WHERE tr.id = ?');
        $ts->execute([$m[1]]);
        $trip = $ts->fetch();
        if (!$trip) json_response(['error' => 'Safarka lama helin.'], 404);
        $now = now_mysql();
        $db->prepare('UPDATE trips SET status = ?, delay_minutes = ?, updated_at = ? WHERE id = ?')->execute([$status, $delay, $now, $m[1]]);
        if ($status === 'completed') {
            $db->prepare("UPDATE tickets SET status = 'COMPLETED', updated_at = ? WHERE trip_id = ? AND status = 'CHECKED_IN'")->execute([$now, $m[1]]);
            $db->prepare('UPDATE drivers SET total_trips = total_trips + 1, updated_at = ? WHERE id = ?')->execute([$now, $trip['driver_id']]);
        }
        if (in_array($status, ['boarding', 'delayed', 'departed'], true) || $msg) {
            $ps = $db->prepare("SELECT id, passenger_phone, pnr_code FROM tickets WHERE trip_id = ? AND status IN ('CONFIRMED', 'CHECKED_IN')");
            $ps->execute([$m[1]]);
            $label = $status === 'boarding' ? 'Gaarigu wuu diyaar yahay!' : ($status === 'delayed' ? "Gaarigu wuu daahay ($delay daqiiqo)." : 'Gaarigii wuu dhaqaaqay.');
            foreach ($ps->fetchAll() as $p) {
                send_sms((string)$p['passenger_phone'], get_setting('app_name', 'CAFAAS') . " ({$p['pnr_code']}): {$trip['origin_city']} -> {$trip['destination_city']}. $label $msg", 'TRIP_STATUS_UPDATE', (string)$p['id']);
            }
        }
        json_response(['ok' => true, 'status' => $status]);
    }

    if ($method === 'POST' && preg_match('#^/trips/([^/]+)/check-in$#', $path, $m)) {
        require_role(['driver', 'admin']);
        $b = read_json_body();
        $db = cafaas_db();
        if (!empty($b['qrToken'])) {
            $st = $db->prepare('SELECT * FROM tickets WHERE trip_id = ? AND qr_token = ?');
            $st->execute([$m[1], trim((string)$b['qrToken'])]);
        } else {
            $st = $db->prepare('SELECT * FROM tickets WHERE trip_id = ? AND UPPER(pnr_code) = UPPER(?)');
            $st->execute([$m[1], trim((string)($b['pnrCode'] ?? ''))]);
        }
        $tk = $st->fetch();
        if (!$tk) json_response(['error' => 'Tikidkan lagama helin safarkan!'], 404);
        if ($tk['status'] === 'CHECKED_IN') json_response(['ok' => true, 'alreadyCheckedIn' => true, 'ticket' => normalize_dates_in_row($tk)]);
        if ($tk['status'] !== 'CONFIRMED') json_response(['error' => "Tikidkan lama xaqiijin karo ({$tk['status']})."], 400);
        $db->prepare("UPDATE tickets SET status = 'CHECKED_IN', updated_at = ? WHERE id = ?")->execute([now_mysql(), $tk['id']]);
        $tk['status'] = 'CHECKED_IN';
        json_response(['ok' => true, 'ticket' => normalize_dates_in_row($tk), 'message' => 'Rakaabka waa la xaqiijiyay!']);
    }

    if ($method === 'POST' && preg_match('#^/trips/([^/]+)/close-boarding$#', $path, $m)) {
        $au = require_role(['driver', 'admin']);
        $db = cafaas_db();
        $ts = $db->prepare('SELECT tr.*, r.origin_city, r.destination_city FROM trips tr JOIN routes r ON r.id = tr.route_id WHERE tr.id = ?');
        $ts->execute([$m[1]]);
        $trip = $ts->fetch();
        if (!$trip) json_response(['error' => 'Safarka lama helin.'], 404);
        $now = now_mysql();
        $winHrs = (int)get_setting_num('rebook_window_hours', 48);
        $noShowPen = get_setting_num('no_show_penalty_percent', 20);
        $exp = gmdate('Y-m-d H:i:s', time() + $winHrs * 3600);
        $ms = $db->prepare("SELECT id, pnr_code, passenger_phone, base_fare_usd, rebooking_addon_selected FROM tickets WHERE trip_id = ? AND status = 'CONFIRMED'");
        $ms->execute([$m[1]]);
        $missed = $ms->fetchAll();
        $db->prepare("UPDATE trips SET status = 'departed', boarding_closed_at = ?, updated_at = ? WHERE id = ?")->execute([$now, $now, $m[1]]);
        foreach ($missed as $tk) {
            $penPct = ((int)$tk['rebooking_addon_selected'] === 1) ? 0.0 : $noShowPen;
            $penUsd = round_money(((float)$tk['base_fare_usd'] * $penPct) / 100.0);
            $credUsd = round_money(max(0.0, (float)$tk['base_fare_usd'] - $penUsd));
            $db->prepare("UPDATE tickets SET status = 'REBOOK_ELIGIBLE', fault_type = 'passenger', penalty_percent_used = ?, penalty_applied_usd = ?, rebook_credit_usd = ?, rebook_expires_at = ?, updated_at = ? WHERE id = ?")
               ->execute([$penPct, $penUsd, $credUsd, $exp, $now, $tk['id']]);
            $msg = ((int)$tk['rebooking_addon_selected'] === 1)
                ? 'Waxaad hore u soo dalbatay Badalaadda Hore — gaari kale ayaad ku wareegi kartaa BILAASH (0% ganaax)!'
                : "Ganaaxa waa {$penPct}% (\$$penUsd). Waxaad haysataa \$$credUsd oo credit ah.";
            send_sms((string)$tk['passenger_phone'], get_setting('app_name', 'CAFAAS') . ": Gaarigaagii ({$trip['origin_city']} -> {$trip['destination_city']}, {$tk['pnr_code']}) wuu dhaqaaqay. $msg U wareeg $winHrs saac gudahood.", 'MISSED_TRIP_REBOOK', (string)$tk['id']);
        }
        write_audit($au['sub'], $au['role'], 'BOARDING_CLOSED', 'trip', $m[1], ['missedCount' => count($missed)]);
        json_response(['ok' => true, 'missedCount' => count($missed), 'rebookWindowHours' => $winHrs, 'message' => 'Bixitaanka waa la xiray.']);
    }

    if ($method === 'POST' && preg_match('#^/trips/([^/]+)/cancel$#', $path, $m)) {
        $au = require_role(['driver', 'admin']);
        $db = cafaas_db();
        $ts = $db->prepare('SELECT tr.*, r.origin_city, r.destination_city FROM trips tr JOIN routes r ON r.id = tr.route_id WHERE tr.id = ?');
        $ts->execute([$m[1]]);
        $trip = $ts->fetch();
        if (!$trip) json_response(['error' => 'Safarka lama helin.'], 404);
        $now = now_mysql();
        $penPct = get_setting_num('driver_fault_penalty_percent', 0);
        $exp = gmdate('Y-m-d H:i:s', time() + max(72, (int)get_setting_num('rebook_window_hours', 48)) * 3600);
        $as = $db->prepare("SELECT id, pnr_code, passenger_phone, base_fare_usd FROM tickets WHERE trip_id = ? AND status IN ('CONFIRMED', 'CHECKED_IN')");
        $as->execute([$m[1]]);
        $affected = $as->fetchAll();
        $db->prepare("UPDATE trips SET status = 'cancelled', updated_at = ? WHERE id = ?")->execute([$now, $m[1]]);
        foreach ($affected as $tk) {
            $penUsd = round_money(((float)$tk['base_fare_usd'] * $penPct) / 100.0);
            $credUsd = round_money((float)$tk['base_fare_usd'] - $penUsd);
            $db->prepare("UPDATE tickets SET status = 'REBOOK_ELIGIBLE', fault_type = 'driver', penalty_percent_used = ?, penalty_applied_usd = ?, rebook_credit_usd = ?, rebook_expires_at = ?, updated_at = ? WHERE id = ?")
               ->execute([$penPct, $penUsd, $credUsd, $exp, $now, $tk['id']]);
            send_sms((string)$tk['passenger_phone'], get_setting('app_name', 'CAFAAS') . ": Safarkaaga {$trip['origin_city']} -> {$trip['destination_city']} ({$tk['pnr_code']}) waa la joojiyay cillad gaari awgeed. Waxaad si BILAASH ah ({$penPct}% ganaax) ugu wareegi kartaa gaari kale.", 'TRIP_CANCELLED_DRIVER_FAULT', (string)$tk['id']);
        }
        write_audit($au['sub'], $au['role'], 'TRIP_CANCELLED', 'trip', $m[1], ['affectedTickets' => count($affected)]);
        json_response(['ok' => true, 'affectedTickets' => count($affected)]);
    }

    // ── TICKETS ──────────────────────────────────────────────────────────
    if ($method === 'POST' && $path === '/tickets/book') {
        $au = require_auth();
        $b = read_json_body();
        release_expired_locks();
        $db = cafaas_db();
        $tripId = (string)($b['tripId'] ?? '');
        $seat = (int)($b['seatNumber'] ?? 0);
        $paxName = trim((string)($b['passengerName'] ?? ''));
        $paxPhone = normalize_phone((string)($b['passengerPhone'] ?? ''));
        $addon = !empty($b['rebookingAddonSelected']);
        $useCredit = !empty($b['useWalletCredit']);
        $provider = !empty($b['autoPayProvider']) ? (string)$b['autoPayProvider'] : null;
        $payPhone = (string)($b['paymentPhone'] ?? $paxPhone);

        $db->beginTransaction();
        try {
            $ts = $db->prepare('SELECT tr.*, v.total_seats FROM trips tr JOIN vehicles v ON v.id = tr.vehicle_id WHERE tr.id = ?');
            $ts->execute([$tripId]);
            $trip = $ts->fetch();
            if (!$trip) throw new RuntimeException('Safarkan lama helin.');
            if (!in_array($trip['status'], ['scheduled', 'boarding', 'delayed'], true)) throw new RuntimeException('Safarkan hadda lama goosan karo.');
            if ($seat < 1 || $seat > (int)$trip['total_seats']) throw new RuntimeException("Kursigu waa inuu u dhexeeyaa 1 ilaa {$trip['total_seats']}.");
            $chk = $db->prepare("SELECT id FROM tickets WHERE trip_id = ? AND seat_number = ? AND status IN ('PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN') FOR UPDATE");
            $chk->execute([$tripId, $seat]);
            if ($chk->fetch()) throw new RuntimeException("Kursiga #$seat horay ayaa loo qabsaday.");

            $baseFare = round_money((float)$trip['price_usd']);
            $addonFee = $addon ? compute_addon_fee($baseFare) : 0.0;
            $total = round_money($baseFare + $addonFee);
            $creditUsed = 0.0;
            if ($useCredit) {
                $us = $db->prepare('SELECT credit_balance FROM users WHERE id = ? FOR UPDATE');
                $us->execute([$au['sub']]);
                $uRow = $us->fetch();
                $creditUsed = round_money(min((float)($uRow['credit_balance'] ?? 0), $total));
                if ($creditUsed > 0) {
                    $db->prepare('UPDATE users SET credit_balance = ROUND(credit_balance - ?, 2), updated_at = ? WHERE id = ?')
                       ->execute([$creditUsed, now_mysql(), $au['sub']]);
                }
            }
            $tid = uuid_v4();
            $pnr = generate_pnr();
            $qr = generate_qr_token($pnr);
            $now = now_mysql();
            $lockExp = gmdate('Y-m-d H:i:s', time() + (int)get_setting_num('seat_lock_minutes', 10) * 60);
            $penPct = get_setting_num('no_show_penalty_percent', 20);
            $prot = $addon ? "Badalaadda Hore: WAA LA KU DARAY (\$$addonFee) — 0% ganaax." : "Badalaadda Hore: LAMA KU DARIN — Ganaax {$penPct}% haddii gaarigu kaa tago.";
            $termsSnap = ($trip['terms_text'] ?: get_setting('default_ticket_terms')) . "\n\n" . $prot;

            $db->prepare("INSERT INTO tickets (id, pnr_code, trip_id, passenger_id, passenger_name, passenger_phone, seat_number, base_fare_usd, rebooking_addon_selected, rebooking_addon_fee_usd, credit_used_usd, amount_paid_usd, total_price_usd, status, lock_expires_at, qr_token, terms_snapshot, fault_type, rebook_credit_usd, penalty_applied_usd, penalty_percent_used, rebook_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'PENDING_PAYMENT', ?, ?, ?, 'none', 0, 0, 0, 0, ?, ?)")
               ->execute([$tid, $pnr, $tripId, $au['sub'], $paxName, $paxPhone, $seat, $baseFare, $addon ? 1 : 0, $addonFee, $creditUsed, $total, $lockExp, $qr, $termsSnap, $now, $now]);
            write_audit($au['sub'], $au['role'], 'TICKET_LOCKED', 'ticket', $tid, ['pnr' => $pnr, 'seatNumber' => $seat, 'addon' => $addon]);
            $db->commit();
        } catch (Throwable $e) {
            if ($db->inTransaction()) $db->rollBack();
            json_response(['error' => $e->getMessage()], 409);
        }

        $payRes = null;
        if ($provider || $creditUsed >= $total) {
            try {
                $payRes = initiate_automatic_payment($tid, $au['sub'], $creditUsed >= $total ? 'CREDIT' : $provider, $payPhone, $b['idempotencyKey'] ?? null);
            } catch (Throwable $e) {
                json_response(['ticket' => fetch_expanded_ticket($tid), 'error' => $e->getMessage()], 402);
            }
        }
        json_response(['ticket' => fetch_expanded_ticket($tid), 'payment' => $payRes], 201);
    }

    if ($method === 'GET' && $path === '/tickets/mine') {
        $au = require_auth();
        release_expired_locks();
        $stmt = cafaas_db()->prepare("
            SELECT tk.*, tr.departure_at, tr.arrival_est_at, tr.status AS trip_status, tr.pickup_details, tr.route_id, tr.delay_minutes,
                   r.origin_city, r.destination_city, r.pickup_point, r.dropoff_point,
                   u.full_name AS driver_name, u.phone AS driver_phone, d.rating_avg AS driver_rating,
                   v.plate_number, v.vehicle_type, v.make_model, v.color
            FROM tickets tk
            JOIN trips tr ON tr.id = tk.trip_id
            JOIN routes r ON r.id = tr.route_id
            JOIN drivers d ON d.id = tr.driver_id
            JOIN users u ON u.id = d.user_id
            JOIN vehicles v ON v.id = tr.vehicle_id
            WHERE tk.passenger_id = ?
            ORDER BY tk.created_at DESC
        ");
        $stmt->execute([$au['sub']]);
        json_response(['tickets' => array_map('normalize_dates_in_row', $stmt->fetchAll())]);
    }

    if ($method === 'GET' && preg_match('#^/tickets/([^/]+)/rebook-quote$#', $path, $m)) {
        $au = require_auth();
        $db = cafaas_db();
        $ts = $db->prepare('SELECT id, passenger_id FROM tickets WHERE id = ?');
        $ts->execute([$m[1]]);
        $tk = $ts->fetch();
        if (!$tk) json_response(['error' => 'Tikidka lama helin.'], 404);
        if ($au['role'] !== 'admin' && $tk['passenger_id'] !== $au['sub']) json_response(['error' => 'Awood uma lihid.'], 403);
        $quote = calculate_rebook_quote($m[1], !empty($_GET['newTripId']) ? (string)$_GET['newTripId'] : null, ($_GET['waivePenalty'] ?? '') === 'true' && $au['role'] === 'admin', $au['role'] === 'admin');
        $alts = $db->prepare("
            SELECT tr.*, r.origin_city, r.destination_city, r.pickup_point,
                   u.full_name AS driver_name, u.phone AS driver_phone, d.rating_avg AS driver_rating,
                   v.plate_number, v.vehicle_type, v.make_model, v.total_seats,
                   (SELECT COUNT(*) FROM tickets t2 WHERE t2.trip_id = tr.id AND t2.status IN ('PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN')) AS booked_seats
            FROM trips tr
            JOIN routes r ON r.id = tr.route_id
            JOIN drivers d ON d.id = tr.driver_id
            JOIN users u ON u.id = d.user_id
            JOIN vehicles v ON v.id = tr.vehicle_id
            WHERE tr.route_id = (SELECT t0.route_id FROM trips t0 JOIN tickets tk0 ON tk0.trip_id = t0.id WHERE tk0.id = ?)
              AND tr.id != (SELECT trip_id FROM tickets WHERE id = ?)
              AND tr.status IN ('scheduled', 'boarding', 'delayed')
            ORDER BY tr.departure_at ASC
        ");
        $alts->execute([$m[1], $m[1]]);
        $list = [];
        foreach ($alts->fetchAll() as $a) {
            $a = normalize_dates_in_row($a);
            $a['available_seats'] = max(0, (int)$a['total_seats'] - (int)$a['booked_seats']);
            if ($a['available_seats'] > 0) $list[] = $a;
        }
        json_response(['quote' => $quote, 'alternativeTrips' => $list]);
    }

    if ($method === 'POST' && preg_match('#^/tickets/([^/]+)/rebook$#', $path, $m)) {
        $au = require_auth();
        $b = read_json_body();
        $res = execute_rebook($m[1], (string)($b['newTripId'] ?? ''), (int)($b['newSeatNumber'] ?? 1), $au['sub'], $au['role'], (string)($b['reason'] ?? ''), false);
        $payRes = null;
        if ($res['amountDue'] > 0 && !empty($b['autoPayProvider'])) {
            $payRes = initiate_automatic_payment((string)$res['newTicket']['id'], (string)$res['newTicket']['passenger_id'], (string)$b['autoPayProvider'], (string)($b['paymentPhone'] ?? $res['newTicket']['passenger_phone']));
        }
        json_response([
            'quote' => $res['quote'], 'amountDueUsd' => $res['amountDue'], 'excessCreditUsd' => $res['excessCredit'],
            'newTicket' => fetch_expanded_ticket((string)$res['newTicket']['id']), 'payment' => $payRes,
        ], 201);
    }

    if ($method === 'POST' && preg_match('#^/tickets/([^/]+)/review$#', $path, $m)) {
        $au = require_auth();
        $b = read_json_body();
        $rating = max(1, min(5, (int)($b['rating'] ?? 5)));
        $db = cafaas_db();
        $ts = $db->prepare('SELECT tk.id, tk.passenger_id, tk.trip_id, tr.driver_id FROM tickets tk JOIN trips tr ON tr.id = tk.trip_id WHERE tk.id = ?');
        $ts->execute([$m[1]]);
        $tk = $ts->fetch();
        if (!$tk || $tk['passenger_id'] !== $au['sub']) json_response(['error' => 'Tikidka lama helin.'], 404);
        $now = now_mysql();
        $db->prepare('INSERT INTO reviews (id, trip_id, ticket_id, driver_id, passenger_id, rating, comment, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
           ->execute([uuid_v4(), $tk['trip_id'], $tk['id'], $tk['driver_id'], $au['sub'], $rating, trim((string)($b['comment'] ?? '')) ?: null, $now]);
        $avg = $db->prepare('SELECT AVG(rating) AS a FROM reviews WHERE driver_id = ?');
        $avg->execute([$tk['driver_id']]);
        $val = round_money((float)($avg->fetch()['a'] ?? 5));
        $db->prepare('UPDATE drivers SET rating_avg = ?, updated_at = ? WHERE id = ?')->execute([$val, $now, $tk['driver_id']]);
        json_response(['ok' => true, 'ratingAvg' => $val], 201);
    }

    if ($method === 'GET' && preg_match('#^/tickets/([^/]+)$#', $path, $m)) {
        $au = require_auth();
        $tk = fetch_expanded_ticket($m[1]);
        if (!$tk) json_response(['error' => 'Tikidka lama helin.'], 404);
        if ($au['role'] !== 'admin' && $tk['passenger_id'] !== $au['sub']) json_response(['error' => 'Awood uma lihid.'], 403);
        json_response(['ticket' => $tk]);
    }

    // ── PAYMENTS ─────────────────────────────────────────────────────────
    if ($method === 'POST' && $path === '/payments/initiate') {
        $au = require_auth();
        $b = read_json_body();
        $res = initiate_automatic_payment((string)($b['ticketId'] ?? ''), $au['sub'], (string)($b['provider'] ?? 'EVC_PLUS'), (string)($b['phoneNumber'] ?? ''), $b['idempotencyKey'] ?? null);
        $res['ticket'] = fetch_expanded_ticket((string)$b['ticketId']);
        json_response($res);
    }

    if ($method === 'GET' && preg_match('#^/payments/([^/]+)/status$#', $path, $m)) {
        $au = require_auth();
        $ps = cafaas_db()->prepare('SELECT * FROM payments WHERE id = ?');
        $ps->execute([$m[1]]);
        $p = $ps->fetch();
        if (!$p) json_response(['error' => 'Lacag-bixinta lama helin.'], 404);
        if ($au['role'] !== 'admin' && $p['user_id'] !== $au['sub']) json_response(['error' => 'Awood uma lihid.'], 403);
        $tk = fetch_expanded_ticket((string)$p['ticket_id']);
        json_response(['payment' => normalize_dates_in_row($p), 'ticketStatus' => $tk['status'] ?? 'PENDING_PAYMENT', 'ticket' => $tk]);
    }

    if ($method === 'POST' && preg_match('#^/payments/([^/]+)/confirm-sandbox$#', $path, $m)) {
        if (cafaas_config()['is_production']) json_response(['error' => 'Disabled in production.'], 403);
        $au = require_auth();
        $ps = cafaas_db()->prepare('SELECT id, user_id FROM payments WHERE id = ?');
        $ps->execute([$m[1]]);
        $p = $ps->fetch();
        if (!$p) json_response(['error' => 'Lacag-bixinta lama helin.'], 404);
        if ($au['role'] !== 'admin' && $p['user_id'] !== $au['sub']) json_response(['error' => 'Awood uma lihid.'], 403);
        $c = confirm_ticket_payment($m[1], ['mode' => 'sandbox_ussd_confirmed']);
        $c['ok'] = true;
        $c['ticket'] = fetch_expanded_ticket((string)$c['payment']['ticket_id']);
        json_response($c);
    }

    if ($method === 'POST' && $path === '/payments/incoming-sms') {
        $cfg = cafaas_config();
        $sec = $_SERVER['HTTP_X_CAFAAS_WEBHOOK_SECRET'] ?? '';
        if ($cfg['is_production'] && $sec !== $cfg['webhook_secret']) json_response(['error' => 'Unauthorized SMS webhook'], 401);
        $b = read_json_body();
        $body = (string)($b['body'] ?? $b['text'] ?? $b['message'] ?? '');
        $sender = (string)($b['sender'] ?? $b['from'] ?? 'telecom_sms');
        if (!trim($body)) json_response(['error' => 'SMS body is required'], 400);
        $r = parse_and_confirm_incoming_sms($sender, $body);
        $r['ok'] = $r['matched'];
        json_response($r);
    }

    if ($method === 'POST' && preg_match('#^/payments/webhook/([^/]+)$#', $path)) {
        $cfg = cafaas_config();
        $sec = $_SERVER['HTTP_X_CAFAAS_WEBHOOK_SECRET'] ?? '';
        if ($cfg['is_production'] && $sec !== $cfg['webhook_secret']) json_response(['error' => 'Unauthorized webhook'], 401);
        $b = read_json_body();
        $ref = (string)($b['externalRef'] ?? $b['referenceId'] ?? '');
        $st = strtoupper((string)($b['status'] ?? ''));
        $ps = cafaas_db()->prepare('SELECT id FROM payments WHERE external_ref = ?');
        $ps->execute([$ref]);
        $p = $ps->fetch();
        if (!$p) json_response(['error' => 'Payment not found'], 404);
        if (in_array($st, ['SUCCEEDED', 'APPROVED', 'SUCCESS'], true)) {
            $c = confirm_ticket_payment((string)$p['id'], $b);
            $c['ok'] = true;
            json_response($c);
        }
        cafaas_db()->prepare("UPDATE payments SET status = 'FAILED', raw_response_json = ?, updated_at = ? WHERE id = ?")->execute([json_encode($b), now_mysql(), $p['id']]);
        json_response(['ok' => true, 'status' => 'FAILED']);
    }

    if ($method === 'GET' && $path === '/payments/mine') {
        $au = require_auth();
        $ps = cafaas_db()->prepare('SELECT p.*, tk.pnr_code, r.origin_city, r.destination_city FROM payments p JOIN tickets tk ON tk.id = p.ticket_id JOIN trips tr ON tr.id = tk.trip_id JOIN routes r ON r.id = tr.route_id WHERE p.user_id = ? ORDER BY p.created_at DESC');
        $ps->execute([$au['sub']]);
        json_response(['payments' => array_map('normalize_dates_in_row', $ps->fetchAll())]);
    }

    // ── DRIVER DASHBOARD ─────────────────────────────────────────────────
    if ($method === 'GET' && $path === '/driver/me') {
        $au = require_role(['driver', 'admin']);
        $db = cafaas_db();
        $ds = $db->prepare('SELECT d.*, u.full_name, u.phone, u.email FROM drivers d JOIN users u ON u.id = d.user_id WHERE d.user_id = ?');
        $ds->execute([$au['sub']]);
        $drv = $ds->fetch();
        if (!$drv) json_response(['error' => 'Xogta darawalka lama helin.'], 404);
        $vs = $db->prepare('SELECT * FROM vehicles WHERE driver_id = ? ORDER BY created_at DESC');
        $vs->execute([$drv['id']]);
        $ts = $db->prepare("
            SELECT tr.*, r.origin_city, r.destination_city, r.pickup_point, r.dropoff_point,
                   v.plate_number, v.make_model, v.vehicle_type, v.total_seats,
                   (SELECT COUNT(*) FROM tickets tk WHERE tk.trip_id = tr.id AND tk.status IN ('CONFIRMED', 'CHECKED_IN', 'PENDING_PAYMENT')) AS booked_seats,
                   (SELECT COUNT(*) FROM tickets tk WHERE tk.trip_id = tr.id AND tk.status = 'CHECKED_IN') AS checked_in_seats
            FROM trips tr JOIN routes r ON r.id = tr.route_id JOIN vehicles v ON v.id = tr.vehicle_id
            WHERE tr.driver_id = ? ORDER BY tr.departure_at DESC
        ");
        $ts->execute([$drv['id']]);
        $ms = $db->prepare('SELECT * FROM driver_contact_messages WHERE driver_id = ? ORDER BY created_at DESC');
        $ms->execute([$drv['id']]);
        json_response([
            'driver' => normalize_dates_in_row($drv),
            'vehicles' => array_map('normalize_dates_in_row', $vs->fetchAll()),
            'trips' => array_map('normalize_dates_in_row', $ts->fetchAll()),
            'messages' => array_map('normalize_dates_in_row', $ms->fetchAll()),
            'commissionPercent' => get_setting_num('commission_percent', 10),
            'cafaasContact' => ['phone' => get_setting('support_phone'), 'whatsapp' => get_setting('support_whatsapp'), 'email' => get_setting('support_email'), 'officeAddress' => get_setting('office_address')],
        ]);
    }

    if ($method === 'POST' && $path === '/driver/vehicles') {
        $au = require_role(['driver', 'admin']);
        $b = read_json_body();
        $db = cafaas_db();
        $ds = $db->prepare('SELECT id FROM drivers WHERE user_id = ?');
        $ds->execute([$au['sub']]);
        $drv = $ds->fetch();
        if (!$drv) json_response(['error' => 'Xogta darawalka lama helin.'], 404);
        $vid = uuid_v4();
        $db->prepare('INSERT INTO vehicles (id, driver_id, plate_number, vehicle_type, make_model, color, total_seats, features_json, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)')
           ->execute([$vid, $drv['id'], strtoupper(trim((string)($b['plateNumber'] ?? ''))), trim((string)($b['vehicleType'] ?? 'Hiace')), trim((string)($b['makeModel'] ?? '')), trim((string)($b['color'] ?? '')) ?: null, (int)($b['totalSeats'] ?? 14), json_encode($b['features'] ?? ['AC']), now_mysql()]);
        $vs = $db->prepare('SELECT * FROM vehicles WHERE id = ?');
        $vs->execute([$vid]);
        json_response(['vehicle' => normalize_dates_in_row($vs->fetch())], 201);
    }

    if ($method === 'POST' && $path === '/driver/contact') {
        $au = require_role(['driver', 'admin']);
        $b = read_json_body();
        $db = cafaas_db();
        $ds = $db->prepare('SELECT id FROM drivers WHERE user_id = ?');
        $ds->execute([$au['sub']]);
        $drv = $ds->fetch();
        $us = $db->prepare('SELECT full_name, phone FROM users WHERE id = ?');
        $us->execute([$au['sub']]);
        $u = $us->fetch();
        $id = uuid_v4();
        $now = now_mysql();
        $db->prepare("INSERT INTO driver_contact_messages (id, user_id, driver_id, sender_name, sender_phone, subject, message, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)")
           ->execute([$id, $au['sub'], $drv['id'] ?? null, $u['full_name'], $u['phone'], trim((string)($b['subject'] ?? '')), trim((string)($b['message'] ?? '')), $now, $now]);
        send_sms((string)$u['phone'], get_setting('app_name', 'CAFAAS') . ": Fariintaada waa nala soo gaarsiiyay.", 'DRIVER_CONTACT_CONFIRM');
        json_response(['id' => $id, 'message' => 'Fariintaada waa loo diray maamulka CAFAAS.'], 201);
    }

    // ── ADMIN PANEL ROUTES ───────────────────────────────────────────────
    if (str_starts_with($path, '/admin/')) {
        $au = require_role(['admin']);
        $db = cafaas_db();
        $scalar = fn(string $sql) => (float)($db->query($sql)->fetchColumn() ?: 0);

        if ($method === 'GET' && $path === '/admin/bootstrap') {
            ensure_default_settings();
            $meStmt = $db->prepare('SELECT id, phone, full_name, email, role, credit_balance, language FROM users WHERE id = ?');
            $meStmt->execute([$au['sub']]);
            $meRow = $meStmt->fetch() ?: [];
            $settingsRows = $db->query('SELECT * FROM system_settings ORDER BY category, `key`')->fetchAll();
            $driverRows = $db->query("SELECT d.*, u.full_name, u.phone, u.email, u.is_active, (SELECT COUNT(*) FROM vehicles v WHERE v.driver_id = d.id) AS vehicle_count, (SELECT COUNT(*) FROM trips tr WHERE tr.driver_id = d.id) AS trip_count FROM drivers d JOIN users u ON u.id = d.user_id ORDER BY CASE d.status WHEN 'pending' THEN 0 ELSE 1 END, d.created_at DESC")->fetchAll();
            $routeRows = $db->query('SELECT * FROM routes ORDER BY origin_city, destination_city')->fetchAll();
            $tripRows = $db->query("SELECT tr.*, r.origin_city, r.destination_city, r.pickup_point, u.full_name AS driver_name, u.phone AS driver_phone, v.plate_number, v.make_model, v.total_seats, (SELECT COUNT(*) FROM tickets tk WHERE tk.trip_id = tr.id AND tk.status IN ('PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN')) AS booked_seats FROM trips tr JOIN routes r ON r.id = tr.route_id JOIN drivers d ON d.id = tr.driver_id JOIN users u ON u.id = d.user_id JOIN vehicles v ON v.id = tr.vehicle_id ORDER BY tr.departure_at DESC")->fetchAll();
            $ticketRows = $db->query('SELECT tk.*, r.origin_city, r.destination_city, tr.departure_at, u.full_name AS driver_name, v.plate_number FROM tickets tk JOIN trips tr ON tr.id = tk.trip_id JOIN routes r ON r.id = tr.route_id JOIN drivers d ON d.id = tr.driver_id JOIN users u ON u.id = d.user_id JOIN vehicles v ON v.id = tr.vehicle_id ORDER BY tk.created_at DESC LIMIT 200')->fetchAll();
            $userRows = $db->query('SELECT id, phone, full_name, email, role, credit_balance, language, is_active, created_at FROM users ORDER BY created_at DESC')->fetchAll();
            $paymentRows = $db->query('SELECT p.*, tk.pnr_code, u.full_name AS passenger_name FROM payments p JOIN tickets tk ON tk.id = p.ticket_id JOIN users u ON u.id = p.user_id ORDER BY p.created_at DESC LIMIT 200')->fetchAll();
            $smsRows = $db->query('SELECT * FROM sms_logs ORDER BY created_at DESC LIMIT 200')->fetchAll();
            $msgRows = $db->query('SELECT * FROM driver_contact_messages ORDER BY created_at DESC LIMIT 200')->fetchAll();
            $rebookRows = $db->query('SELECT rl.*, oldt.pnr_code AS old_pnr, newt.pnr_code AS new_pnr, oldt.passenger_name FROM rebooking_log rl LEFT JOIN tickets oldt ON oldt.id = rl.old_ticket_id LEFT JOIN tickets newt ON newt.id = rl.new_ticket_id ORDER BY rl.created_at DESC LIMIT 200')->fetchAll();
            $auditRows = $db->query('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 200')->fetchAll();

            json_response([
                'me' => [
                    'id' => $meRow['id'] ?? $au['sub'],
                    'phone' => $meRow['phone'] ?? '',
                    'fullName' => $meRow['full_name'] ?? '',
                    'email' => $meRow['email'] ?? null,
                    'role' => $meRow['role'] ?? 'admin',
                    'creditBalance' => (float)($meRow['credit_balance'] ?? 0),
                ],
                'overview' => [
                    'metrics' => [
                        'totalUsers' => (int)$scalar('SELECT COUNT(*) FROM users'),
                        'totalPassengers' => (int)$scalar("SELECT COUNT(*) FROM users WHERE role = 'passenger'"),
                        'totalDrivers' => (int)$scalar('SELECT COUNT(*) FROM drivers'),
                        'pendingDrivers' => (int)$scalar("SELECT COUNT(*) FROM drivers WHERE status = 'pending'"),
                        'approvedDrivers' => (int)$scalar("SELECT COUNT(*) FROM drivers WHERE status = 'approved'"),
                        'activeTrips' => (int)$scalar("SELECT COUNT(*) FROM trips WHERE status IN ('scheduled', 'boarding', 'delayed')"),
                        'totalTickets' => (int)$scalar('SELECT COUNT(*) FROM tickets'),
                        'confirmedTickets' => (int)$scalar("SELECT COUNT(*) FROM tickets WHERE status IN ('CONFIRMED', 'CHECKED_IN', 'COMPLETED')"),
                        'rebookEligibleTickets' => (int)$scalar("SELECT COUNT(*) FROM tickets WHERE status = 'REBOOK_ELIGIBLE'"),
                        'transferredTickets' => (int)$scalar("SELECT COUNT(*) FROM tickets WHERE status = 'TRANSFERRED'"),
                        'totalRevenueUsd' => round_money($scalar("SELECT COALESCE(SUM(amount_usd), 0) FROM payments WHERE status = 'SUCCEEDED'")),
                        'addonRevenueUsd' => round_money($scalar("SELECT COALESCE(SUM(rebooking_addon_fee_usd), 0) FROM tickets WHERE rebooking_addon_selected = 1 AND status != 'CANCELLED'")),
                        'penaltyCollectedUsd' => round_money($scalar('SELECT COALESCE(SUM(penalty_applied_usd), 0) FROM tickets')),
                        'totalSmsSent' => (int)$scalar('SELECT COUNT(*) FROM sms_logs'),
                        'openContactMessages' => (int)$scalar("SELECT COUNT(*) FROM driver_contact_messages WHERE status = 'open'"),
                    ],
                    'activePolicy' => [
                        'noShowPenaltyPercent' => get_setting_num('no_show_penalty_percent', 20),
                        'addonEnabled' => get_setting_bool('rebooking_addon_enabled', true),
                        'addonFeeType' => get_setting('rebooking_addon_fee_type', 'fixed'),
                        'addonFeeValue' => get_setting_num('rebooking_addon_fee_value', 2),
                        'commissionPercent' => get_setting_num('commission_percent', 10),
                        'rebookWindowHours' => get_setting_num('rebook_window_hours', 48),
                        'paymentMode' => get_setting('payment_mode', 'sandbox'),
                        'smsMode' => get_setting('sms_mode', 'sandbox'),
                    ],
                ],
                'settings' => array_map('normalize_dates_in_row', $settingsRows),
                'drivers' => array_map('normalize_dates_in_row', $driverRows),
                'routes' => array_map('normalize_dates_in_row', $routeRows),
                'trips' => array_map('normalize_dates_in_row', $tripRows),
                'tickets' => array_map('normalize_dates_in_row', $ticketRows),
                'users' => array_map('normalize_dates_in_row', $userRows),
                'payments' => array_map('normalize_dates_in_row', $paymentRows),
                'smsLogs' => array_map('normalize_dates_in_row', $smsRows),
                'messages' => array_map('normalize_dates_in_row', $msgRows),
                'rebookLogs' => array_map('normalize_dates_in_row', $rebookRows),
                'auditLogs' => array_map('normalize_dates_in_row', $auditRows),
            ]);
        }

        if ($method === 'GET' && $path === '/admin/overview') {
            json_response([
                'metrics' => [
                    'totalUsers' => (int)$scalar('SELECT COUNT(*) FROM users'),
                    'totalPassengers' => (int)$scalar("SELECT COUNT(*) FROM users WHERE role = 'passenger'"),
                    'totalDrivers' => (int)$scalar('SELECT COUNT(*) FROM drivers'),
                    'pendingDrivers' => (int)$scalar("SELECT COUNT(*) FROM drivers WHERE status = 'pending'"),
                    'approvedDrivers' => (int)$scalar("SELECT COUNT(*) FROM drivers WHERE status = 'approved'"),
                    'activeTrips' => (int)$scalar("SELECT COUNT(*) FROM trips WHERE status IN ('scheduled', 'boarding', 'delayed')"),
                    'totalTickets' => (int)$scalar('SELECT COUNT(*) FROM tickets'),
                    'confirmedTickets' => (int)$scalar("SELECT COUNT(*) FROM tickets WHERE status IN ('CONFIRMED', 'CHECKED_IN', 'COMPLETED')"),
                    'rebookEligibleTickets' => (int)$scalar("SELECT COUNT(*) FROM tickets WHERE status = 'REBOOK_ELIGIBLE'"),
                    'transferredTickets' => (int)$scalar("SELECT COUNT(*) FROM tickets WHERE status = 'TRANSFERRED'"),
                    'totalRevenueUsd' => round_money($scalar("SELECT COALESCE(SUM(amount_usd), 0) FROM payments WHERE status = 'SUCCEEDED'")),
                    'addonRevenueUsd' => round_money($scalar("SELECT COALESCE(SUM(rebooking_addon_fee_usd), 0) FROM tickets WHERE rebooking_addon_selected = 1 AND status != 'CANCELLED'")),
                    'penaltyCollectedUsd' => round_money($scalar('SELECT COALESCE(SUM(penalty_applied_usd), 0) FROM tickets')),
                    'totalSmsSent' => (int)$scalar('SELECT COUNT(*) FROM sms_logs'),
                    'openContactMessages' => (int)$scalar("SELECT COUNT(*) FROM driver_contact_messages WHERE status = 'open'"),
                ],
                'activePolicy' => [
                    'noShowPenaltyPercent' => get_setting_num('no_show_penalty_percent', 20),
                    'addonEnabled' => get_setting_bool('rebooking_addon_enabled', true),
                    'addonFeeType' => get_setting('rebooking_addon_fee_type', 'fixed'),
                    'addonFeeValue' => get_setting_num('rebooking_addon_fee_value', 2),
                    'commissionPercent' => get_setting_num('commission_percent', 10),
                    'rebookWindowHours' => get_setting_num('rebook_window_hours', 48),
                    'paymentMode' => get_setting('payment_mode', 'sandbox'),
                    'smsMode' => get_setting('sms_mode', 'sandbox'),
                ],
            ]);
        }

        if ($method === 'GET' && $path === '/admin/settings') {
            ensure_default_settings();
            $rows = $db->query('SELECT * FROM system_settings ORDER BY category, `key`')->fetchAll();
            json_response(['settings' => array_map('normalize_dates_in_row', $rows)]);
        }

        if ($method === 'PUT' && $path === '/admin/settings') {
            ensure_default_settings();
            $b = read_json_body();
            $updates = $b['settings'] ?? $b;
            $now = now_mysql();
            $upd = $db->prepare('UPDATE system_settings SET `value` = ?, updated_by = ?, updated_at = ? WHERE `key` = ?');
            $ins = $db->prepare("INSERT IGNORE INTO system_settings (`key`, `value`, value_type, category, label_so, description_so, updated_by, updated_at) VALUES (?, ?, 'string', 'custom', ?, '', ?, ?)");
            foreach ($updates as $k => $v) {
                $sv = is_array($v) ? json_encode($v) : (is_bool($v) ? ($v ? 'true' : 'false') : (string)$v);
                $upd->execute([$sv, $au['sub'], $now, (string)$k]);
                if ($upd->rowCount() === 0) {
                    $ins->execute([(string)$k, $sv, (string)$k, $au['sub'], $now]);
                }
            }
            write_audit($au['sub'], 'admin', 'SETTINGS_UPDATED', 'system_settings', null, is_array($updates) ? $updates : []);
            $rows = $db->query('SELECT * FROM system_settings ORDER BY category, `key`')->fetchAll();
            json_response(['ok' => true, 'settings' => array_map('normalize_dates_in_row', $rows)]);
        }

        if ($method === 'PUT' && preg_match('#^/admin/settings/([^/]+)$#', $path, $m)) {
            $b = read_json_body();
            $v = $b['value'] ?? '';
            $sv = is_array($v) ? json_encode($v) : (is_bool($v) ? ($v ? 'true' : 'false') : (string)$v);
            $db->prepare('UPDATE system_settings SET `value` = ?, updated_by = ?, updated_at = ? WHERE `key` = ?')->execute([$sv, $au['sub'], now_mysql(), $m[1]]);
            $s = $db->prepare('SELECT * FROM system_settings WHERE `key` = ?');
            $s->execute([$m[1]]);
            json_response(['ok' => true, 'setting' => normalize_dates_in_row($s->fetch() ?: [])]);
        }

        if ($method === 'GET' && $path === '/admin/drivers') {
            $rows = $db->query("SELECT d.*, u.full_name, u.phone, u.email, u.is_active, (SELECT COUNT(*) FROM vehicles v WHERE v.driver_id = d.id) AS vehicle_count, (SELECT COUNT(*) FROM trips tr WHERE tr.driver_id = d.id) AS trip_count FROM drivers d JOIN users u ON u.id = d.user_id ORDER BY CASE d.status WHEN 'pending' THEN 0 ELSE 1 END, d.created_at DESC")->fetchAll();
            json_response(['drivers' => array_map('normalize_dates_in_row', $rows)]);
        }

        if ($method === 'PATCH' && preg_match('#^/admin/drivers/([^/]+)$#', $path, $m)) {
            $b = read_json_body();
            $ds = $db->prepare('SELECT d.*, u.phone FROM drivers d JOIN users u ON u.id = d.user_id WHERE d.id = ?');
            $ds->execute([$m[1]]);
            $d = $ds->fetch();
            if (!$d) json_response(['error' => 'Darawalka lama helin.'], 404);
            $newSt = (string)($b['status'] ?? $d['status']);
            $notes = $b['adminNotes'] ?? $d['admin_notes'];
            $db->prepare("UPDATE drivers SET status = ?, admin_notes = ?, approved_at = CASE WHEN ? = 'approved' THEN COALESCE(approved_at, ?) ELSE approved_at END, updated_at = ? WHERE id = ?")
               ->execute([$newSt, $notes, $newSt, now_mysql(), now_mysql(), $m[1]]);
            if (!empty($b['status']) && $b['status'] !== $d['status']) {
                $app = get_setting('app_name', 'CAFAAS');
                $msg = $newSt === 'approved' ? "Hambalyo! Akoonkaaga darawalnimo ee $app WAA LA ANSIXIYAY." : "Xaaladda akoonkaaga darawalnimo: $newSt.";
                send_sms((string)$d['phone'], trim("$msg " . ($notes ? "Faallo: $notes" : '')), 'DRIVER_STATUS_CHANGED');
            }
            json_response(['ok' => true]);
        }

        if ($method === 'GET' && $path === '/admin/routes') {
            json_response(['routes' => array_map('normalize_dates_in_row', $db->query('SELECT * FROM routes ORDER BY origin_city, destination_city')->fetchAll())]);
        }

        if ($method === 'POST' && $path === '/admin/routes') {
            $b = read_json_body();
            $id = uuid_v4();
            $db->prepare('INSERT INTO routes (id, origin_city, destination_city, pickup_point, dropoff_point, distance_km, est_duration_min, min_price_usd, max_price_usd, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
               ->execute([$id, trim((string)$b['originCity']), trim((string)$b['destinationCity']), trim((string)$b['pickupPoint']), trim((string)$b['dropoffPoint']), (int)($b['distanceKm'] ?? 0), (int)($b['estDurationMin'] ?? 120), (float)($b['minPriceUsd'] ?? 1), (float)($b['maxPriceUsd'] ?? 500), ($b['isActive'] ?? true) ? 1 : 0, now_mysql()]);
            $r = $db->prepare('SELECT * FROM routes WHERE id = ?');
            $r->execute([$id]);
            json_response(['route' => normalize_dates_in_row($r->fetch())], 201);
        }

        if ($method === 'PATCH' && preg_match('#^/admin/routes/([^/]+)$#', $path, $m)) {
            $b = read_json_body();
            $rs = $db->prepare('SELECT * FROM routes WHERE id = ?');
            $rs->execute([$m[1]]);
            $r = $rs->fetch();
            if (!$r) json_response(['error' => 'Waddada lama helin.'], 404);
            $db->prepare('UPDATE routes SET origin_city = ?, destination_city = ?, pickup_point = ?, dropoff_point = ?, distance_km = ?, est_duration_min = ?, min_price_usd = ?, max_price_usd = ?, is_active = ? WHERE id = ?')
               ->execute([$b['originCity'] ?? $r['origin_city'], $b['destinationCity'] ?? $r['destination_city'], $b['pickupPoint'] ?? $r['pickup_point'], $b['dropoffPoint'] ?? $r['dropoff_point'], (int)($b['distanceKm'] ?? $r['distance_km']), (int)($b['estDurationMin'] ?? $r['est_duration_min']), (float)($b['minPriceUsd'] ?? $r['min_price_usd']), (float)($b['maxPriceUsd'] ?? $r['max_price_usd']), array_key_exists('isActive', $b) ? ($b['isActive'] ? 1 : 0) : (int)$r['is_active'], $m[1]]);
            json_response(['ok' => true]);
        }

        if ($method === 'GET' && $path === '/admin/trips') {
            $rows = $db->query("SELECT tr.*, r.origin_city, r.destination_city, r.pickup_point, u.full_name AS driver_name, u.phone AS driver_phone, v.plate_number, v.make_model, v.total_seats, (SELECT COUNT(*) FROM tickets tk WHERE tk.trip_id = tr.id AND tk.status IN ('PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN')) AS booked_seats FROM trips tr JOIN routes r ON r.id = tr.route_id JOIN drivers d ON d.id = tr.driver_id JOIN users u ON u.id = d.user_id JOIN vehicles v ON v.id = tr.vehicle_id ORDER BY tr.departure_at DESC")->fetchAll();
            json_response(['trips' => array_map('normalize_dates_in_row', $rows)]);
        }

        if ($method === 'PATCH' && preg_match('#^/admin/trips/([^/]+)$#', $path, $m)) {
            $b = read_json_body();
            $ts = $db->prepare('SELECT * FROM trips WHERE id = ?');
            $ts->execute([$m[1]]);
            $t = $ts->fetch();
            if (!$t) json_response(['error' => 'Safarka lama helin.'], 404);
            $db->prepare('UPDATE trips SET price_usd = ?, status = ?, delay_minutes = ?, terms_text = ?, updated_at = ? WHERE id = ?')
               ->execute([isset($b['priceUsd']) ? round_money((float)$b['priceUsd']) : $t['price_usd'], $b['status'] ?? $t['status'], (int)($b['delayMinutes'] ?? $t['delay_minutes']), $b['termsText'] ?? $t['terms_text'], now_mysql(), $m[1]]);
            json_response(['ok' => true]);
        }

        if ($method === 'GET' && $path === '/admin/tickets') {
            $rows = $db->query('SELECT tk.*, r.origin_city, r.destination_city, tr.departure_at, u.full_name AS driver_name, v.plate_number FROM tickets tk JOIN trips tr ON tr.id = tk.trip_id JOIN routes r ON r.id = tr.route_id JOIN drivers d ON d.id = tr.driver_id JOIN users u ON u.id = d.user_id JOIN vehicles v ON v.id = tr.vehicle_id ORDER BY tk.created_at DESC LIMIT 200')->fetchAll();
            json_response(['tickets' => array_map('normalize_dates_in_row', $rows)]);
        }

        if ($method === 'POST' && preg_match('#^/admin/tickets/([^/]+)/mark-no-show$#', $path, $m)) {
            $ts = $db->prepare('SELECT tk.*, r.origin_city, r.destination_city FROM tickets tk JOIN trips tr ON tr.id = tk.trip_id JOIN routes r ON r.id = tr.route_id WHERE tk.id = ?');
            $ts->execute([$m[1]]);
            $tk = $ts->fetch();
            if (!$tk) json_response(['error' => 'Tikidka lama helin.'], 404);
            $penPct = ((int)$tk['rebooking_addon_selected'] === 1) ? 0.0 : get_setting_num('no_show_penalty_percent', 20);
            $penUsd = round_money(((float)$tk['base_fare_usd'] * $penPct) / 100.0);
            $credUsd = round_money(max(0.0, (float)$tk['base_fare_usd'] - $penUsd));
            $win = (int)get_setting_num('rebook_window_hours', 48);
            $exp = gmdate('Y-m-d H:i:s', time() + $win * 3600);
            $db->prepare("UPDATE tickets SET status = 'REBOOK_ELIGIBLE', fault_type = 'passenger', penalty_percent_used = ?, penalty_applied_usd = ?, rebook_credit_usd = ?, rebook_expires_at = ?, updated_at = ? WHERE id = ?")
               ->execute([$penPct, $penUsd, $credUsd, $exp, now_mysql(), $m[1]]);
            send_sms((string)$tk['passenger_phone'], get_setting('app_name', 'CAFAAS') . ": Tikidkaaga {$tk['pnr_code']} waxaa loo calaamadeeyay gaari ka tagid. Ganaax: {$penPct}% (\$$penUsd). Credit: \$$credUsd.", 'ADMIN_MARKED_NO_SHOW', $m[1]);
            json_response(['ok' => true, 'ticket' => fetch_expanded_ticket($m[1])]);
        }

        if ($method === 'POST' && preg_match('#^/admin/tickets/([^/]+)/override-rebook$#', $path, $m)) {
            $b = read_json_body();
            $r = execute_rebook($m[1], (string)($b['newTripId'] ?? ''), (int)($b['newSeatNumber'] ?? 1), $au['sub'], 'admin', 'admin_override', !empty($b['waivePenalty']));
            json_response(['ok' => true, 'quote' => $r['quote'], 'newTicket' => $r['newTicket']]);
        }

        if ($method === 'POST' && preg_match('#^/admin/tickets/([^/]+)/refund$#', $path, $m)) {
            $b = read_json_body();
            $ts = $db->prepare('SELECT * FROM tickets WHERE id = ?');
            $ts->execute([$m[1]]);
            $tk = $ts->fetch();
            if (!$tk) json_response(['error' => 'Tikidka lama helin.'], 404);
            $amt = round_money(isset($b['amountUsd']) ? (float)$b['amountUsd'] : ((float)$tk['amount_paid_usd'] + (float)$tk['credit_used_usd']));
            $now = now_mysql();
            $db->prepare("UPDATE tickets SET status = 'REFUNDED', updated_at = ? WHERE id = ?")->execute([$now, $m[1]]);
            $db->prepare('UPDATE users SET credit_balance = ROUND(credit_balance + ?, 2), updated_at = ? WHERE id = ?')->execute([$amt, $now, $tk['passenger_id']]);
            send_sms((string)$tk['passenger_phone'], get_setting('app_name', 'CAFAAS') . ": Tikidkaaga {$tk['pnr_code']} lacagtiisii (\$$amt) waxaa laguugu celiyay jeebkaaga (Credit).", 'TICKET_REFUNDED', $m[1]);
            json_response(['ok' => true, 'refundAmount' => $amt]);
        }

        if ($method === 'GET' && $path === '/admin/users') {
            json_response(['users' => array_map('normalize_dates_in_row', $db->query('SELECT id, phone, full_name, email, role, credit_balance, language, is_active, created_at FROM users ORDER BY created_at DESC')->fetchAll())]);
        }

        if ($method === 'POST' && $path === '/admin/users') {
            $b = read_json_body();
            $name = trim((string)($b['fullName'] ?? ''));
            $phone = normalize_phone((string)($b['phone'] ?? ''));
            $email = trim((string)($b['email'] ?? '')) ?: null;
            $pass = (string)($b['password'] ?? '');
            $role = in_array($b['role'] ?? 'passenger', ['passenger', 'driver', 'admin'], true) ? $b['role'] : 'passenger';
            $credit = round_money((float)($b['creditBalance'] ?? 0));
            if (strlen($name) < 2 || strlen($phone) < 7 || strlen($pass) < 6) {
                json_response(['error' => 'Fadlan buuxi magaca, lambarka, iyo furaha sirta ah (min 6 xaraf).'], 400);
            }
            $chk = $db->prepare('SELECT id FROM users WHERE phone = ?');
            $chk->execute([$phone]);
            if ($chk->fetch()) json_response(['error' => 'Lambarkan horay ayaa loo diiwaangeliyay.'], 409);
            $id = uuid_v4();
            $now = now_mysql();
            $db->prepare('INSERT INTO users (id, phone, full_name, email, password_hash, role, credit_balance, language, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, \'so\', 1, ?, ?)')
               ->execute([$id, $phone, $name, $email, password_hash($pass, PASSWORD_BCRYPT), $role, $credit, $now, $now]);
            write_audit($au['sub'], 'admin', 'ADMIN_USER_CREATED', 'user', $id, ['phone' => $phone, 'role' => $role]);
            $uStmt = $db->prepare('SELECT id, phone, full_name, email, role, credit_balance, is_active, created_at FROM users WHERE id = ?');
            $uStmt->execute([$id]);
            json_response(['ok' => true, 'user' => normalize_dates_in_row($uStmt->fetch())], 201);
        }

        if ($method === 'PATCH' && preg_match('#^/admin/users/([^/]+)$#', $path, $m)) {
            $b = read_json_body();
            $us = $db->prepare('SELECT * FROM users WHERE id = ?');
            $us->execute([$m[1]]);
            $u = $us->fetch();
            if (!$u) json_response(['error' => 'Isticmaalaha lama helin.'], 404);
            $phone = !empty($b['phone']) ? normalize_phone((string)$b['phone']) : $u['phone'];
            $email = array_key_exists('email', $b) ? (trim((string)$b['email']) ?: null) : $u['email'];
            $now = now_mysql();
            $db->prepare('UPDATE users SET full_name = ?, phone = ?, email = ?, role = ?, is_active = ?, credit_balance = ?, updated_at = ? WHERE id = ?')
               ->execute([$b['fullName'] ?? $u['full_name'], $phone, $email, $b['role'] ?? $u['role'], array_key_exists('isActive', $b) ? ($b['isActive'] ? 1 : 0) : (int)$u['is_active'], isset($b['creditBalance']) ? round_money((float)$b['creditBalance']) : $u['credit_balance'], $now, $m[1]]);
            $pwReset = false;
            if (!empty($b['newPassword'])) {
                if (strlen((string)$b['newPassword']) < 6) json_response(['error' => 'Furaha sirta ah ee cusub waa inuu ugu yaraan 6 xaraf noqdaa.'], 400);
                $db->prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')->execute([password_hash((string)$b['newPassword'], PASSWORD_BCRYPT), $now, $m[1]]);
                $pwReset = true;
            }
            write_audit($au['sub'], 'admin', $pwReset ? 'ADMIN_USER_UPDATED_WITH_PASSWORD' : 'ADMIN_USER_UPDATED', 'user', $m[1], ['passwordReset' => $pwReset]);
            json_response(['ok' => true]);
        }

        if ($method === 'POST' && preg_match('#^/admin/users/([^/]+)/reset-password$#', $path, $m)) {
            $b = read_json_body();
            $newPass = (string)($b['newPassword'] ?? '');
            $notifySms = !empty($b['notifySms']);
            if (strlen($newPass) < 6) json_response(['error' => 'Furaha sirta ah ee cusub waa inuu ugu yaraan 6 xaraf noqdaa.'], 400);
            $us = $db->prepare('SELECT id, phone, full_name FROM users WHERE id = ?');
            $us->execute([$m[1]]);
            $u = $us->fetch();
            if (!$u) json_response(['error' => 'Isticmaalaha lama helin.'], 404);
            $db->prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')->execute([password_hash($newPass, PASSWORD_BCRYPT), now_mysql(), $m[1]]);
            if ($notifySms) {
                send_sms((string)$u['phone'], get_setting('app_name', 'CAFAAS') . ': Maamulka ayaa cusbooneysiiyay furahaaga sirta ah. Fadlan ku soo gal furaha cusub oo marka aad gasho beddel.', 'ADMIN_PASSWORD_RESET');
            }
            write_audit($au['sub'], 'admin', 'ADMIN_RESET_USER_PASSWORD', 'user', $m[1], ['targetPhone' => $u['phone'], 'notifySms' => $notifySms]);
            json_response(['ok' => true, 'message' => "Furaha sirta ah ee {$u['full_name']} si guul ah ayaa loo beddelay."]);
        }

        if ($method === 'DELETE' && preg_match('#^/admin/users/([^/]+)$#', $path, $m)) {
            if ($m[1] === $au['sub']) json_response(['error' => 'Ma tirtiri kartid akoonkaaga admin-ka.'], 400);
            try {
                $db->prepare('DELETE FROM users WHERE id = ?')->execute([$m[1]]);
            } catch (Throwable $e) {
                $db->prepare('UPDATE users SET is_active = 0, updated_at = ? WHERE id = ?')->execute([now_mysql(), $m[1]]);
                json_response(['ok' => true, 'deactivated' => true, 'message' => 'Isticmaalaha xog tikidyo ah ayaa ku xiran, sidaas darteed waa la xiray.']);
            }
            write_audit($au['sub'], 'admin', 'ADMIN_USER_DELETED', 'user', $m[1]);
            json_response(['ok' => true]);
        }

        if ($method === 'DELETE' && preg_match('#^/admin/routes/([^/]+)$#', $path, $m)) {
            $cnt = (int)$db->query("SELECT COUNT(*) FROM trips WHERE route_id = " . $db->quote($m[1]))->fetchColumn();
            if ($cnt > 0) json_response(['error' => 'Waddadan safarro ayaa ku xiran. Halkii tirtiri lahayd, xir.'], 409);
            $db->prepare('DELETE FROM routes WHERE id = ?')->execute([$m[1]]);
            json_response(['ok' => true]);
        }

        if ($method === 'DELETE' && preg_match('#^/admin/trips/([^/]+)$#', $path, $m)) {
            $cnt = (int)$db->query("SELECT COUNT(*) FROM tickets WHERE trip_id = " . $db->quote($m[1]))->fetchColumn();
            if ($cnt > 0) json_response(['error' => 'Safarkan tikidyo ayaa ku xiran. Halkii tirtiri lahayd, baaji.'], 409);
            $db->prepare('DELETE FROM trips WHERE id = ?')->execute([$m[1]]);
            json_response(['ok' => true]);
        }

        if ($method === 'GET' && $path === '/admin/payments') {
            $rows = $db->query('SELECT p.*, tk.pnr_code, u.full_name AS passenger_name FROM payments p JOIN tickets tk ON tk.id = p.ticket_id JOIN users u ON u.id = p.user_id ORDER BY p.created_at DESC LIMIT 200')->fetchAll();
            json_response(['payments' => array_map('normalize_dates_in_row', $rows)]);
        }

        if ($method === 'POST' && preg_match('#^/admin/payments/([^/]+)/approve$#', $path, $m)) {
            $c = confirm_ticket_payment($m[1], ['mode' => 'admin_manual_approve', 'approvedBy' => $au['sub']]);
            $c['ok'] = true;
            json_response($c);
        }

        if ($method === 'GET' && $path === '/admin/sms-logs') {
            json_response(['logs' => array_map('normalize_dates_in_row', $db->query('SELECT * FROM sms_logs ORDER BY created_at DESC LIMIT 200')->fetchAll())]);
        }

        if ($method === 'POST' && $path === '/admin/sms/send') {
            $b = read_json_body();
            $log = send_sms((string)($b['toPhone'] ?? ''), (string)($b['message'] ?? ''), 'ADMIN_MANUAL');
            json_response(['log' => $log], 201);
        }

        if ($method === 'POST' && $path === '/admin/sms/run-reminders') {
            $r = run_reminder_sweep();
            $r['ok'] = true;
            json_response($r);
        }

        if ($method === 'GET' && $path === '/admin/contact-messages') {
            json_response(['messages' => array_map('normalize_dates_in_row', $db->query('SELECT * FROM driver_contact_messages ORDER BY created_at DESC LIMIT 200')->fetchAll())]);
        }

        if ($method === 'PATCH' && preg_match('#^/admin/contact-messages/([^/]+)$#', $path, $m)) {
            $b = read_json_body();
            $ms = $db->prepare('SELECT * FROM driver_contact_messages WHERE id = ?');
            $ms->execute([$m[1]]);
            $msg = $ms->fetch();
            if (!$msg) json_response(['error' => 'Fariinta lama helin.'], 404);
            $reply = $b['adminReply'] ?? $msg['admin_reply'];
            $st = $b['status'] ?? ($reply ? 'replied' : $msg['status']);
            $db->prepare('UPDATE driver_contact_messages SET admin_reply = ?, status = ?, updated_at = ? WHERE id = ?')->execute([$reply, $st, now_mysql(), $m[1]]);
            if (!empty($b['adminReply'])) {
                send_sms((string)$msg['sender_phone'], get_setting('app_name', 'CAFAAS') . " Jawaab ({$msg['subject']}): $reply", 'ADMIN_CONTACT_REPLY');
            }
            json_response(['ok' => true]);
        }

        if ($method === 'GET' && $path === '/admin/rebooking-logs') {
            $rows = $db->query('SELECT rl.*, oldt.pnr_code AS old_pnr, newt.pnr_code AS new_pnr, oldt.passenger_name FROM rebooking_log rl LEFT JOIN tickets oldt ON oldt.id = rl.old_ticket_id LEFT JOIN tickets newt ON newt.id = rl.new_ticket_id ORDER BY rl.created_at DESC LIMIT 200')->fetchAll();
            json_response(['logs' => array_map('normalize_dates_in_row', $rows)]);
        }

        if ($method === 'GET' && $path === '/admin/audit-logs') {
            json_response(['logs' => array_map('normalize_dates_in_row', $db->query('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 200')->fetchAll())]);
        }
    }

    json_response(['error' => 'Endpoint lama helin: ' . $method . ' ' . $path], 404);
} catch (PDOException $e) {
    $msg = $e->getMessage();
    error_log('[CAFAAS PHP DB] ' . $msg);
    if (str_contains($msg, '2002') || stripos($msg, 'timed out') !== false) {
        $host = trim((string)(cafaas_config()['db_host'] ?? 'sql200.infinityfree.com'));
        json_response([
            'error' => "MySQL server-ka ($host) kama jawaabayo (Connection timed out [2002]). Tani ma aha password khaldan — hubi phpMyAdmin ama host-ka config.php.",
        ], 503);
    }
    json_response(['error' => 'Khalad database: ' . $msg], 500);
} catch (RuntimeException $e) {
    json_response(['error' => $e->getMessage()], 400);
} catch (Throwable $e) {
    error_log('[CAFAAS PHP API] ' . $e->getMessage());
    json_response(['error' => 'Khalad farsamo ayaa ka dhacay server-ka.'], 500);
}
