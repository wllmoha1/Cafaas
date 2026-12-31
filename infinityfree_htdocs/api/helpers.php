<?php
declare(strict_types=1);

function cafaas_config(): array {
    static $cfg = null;
    if ($cfg === null) {
        $cfg = require __DIR__ . '/config.php';
    }
    return $cfg;
}

function cafaas_db(): PDO {
    static $pdo = null;
    if ($pdo !== null) return $pdo;
    $cfg = cafaas_config();
    $host = trim((string)($cfg['db_host'] ?? ''));
    $name = trim((string)($cfg['db_name'] ?? ''));
    $user = trim((string)($cfg['db_user'] ?? ''));
    $pass = (string)($cfg['db_pass'] ?? '');
    $port = (int)($cfg['db_port'] ?? 3306);
    $portPart = ($port > 0 && $port !== 3306) ? ";port=$port" : '';
    $dsn = sprintf('mysql:host=%s%s;dbname=%s;charset=utf8mb4', $host, $portPart, $name);

    $options = [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
        PDO::ATTR_TIMEOUT => 5,
        PDO::ATTR_PERSISTENT => false,
    ];

    $lastErr = null;
    for ($attempt = 0; $attempt < 2; $attempt++) {
        try {
            $pdo = new PDO($dsn, $user, $pass, $options);
            $pdo->exec("SET time_zone = '+00:00'");
            return $pdo;
        } catch (PDOException $e) {
            $lastErr = $e;
            usleep(200000);
        }
    }
    throw $lastErr;
}

function json_response($data, int $status = 200): never {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function read_json_body(): array {
    $raw = file_get_contents('php://input');
    if (!$raw) return [];
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? $decoded : [];
}

function uuid_v4(): string {
    $data = random_bytes(16);
    $data[6] = chr((ord($data[6]) & 0x0f) | 0x40);
    $data[8] = chr((ord($data[8]) & 0x3f) | 0x80);
    return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($data), 4));
}

function now_mysql(): string {
    return gmdate('Y-m-d H:i:s');
}

function iso_from_mysql(?string $dt): ?string {
    if (!$dt) return null;
    if (str_contains($dt, 'T')) return $dt;
    return str_replace(' ', 'T', $dt) . 'Z';
}

function mysql_from_iso(string $iso): string {
    $ts = strtotime($iso);
    if ($ts === false) return now_mysql();
    return gmdate('Y-m-d H:i:s', $ts);
}

function round_money(float $v): float {
    return round($v, 2);
}

function normalize_phone(string $phone): string {
    $cleaned = preg_replace('/[^\d+]/', '', $phone) ?? '';
    if (str_starts_with($cleaned, '+')) return $cleaned;
    if (str_starts_with($cleaned, '00')) return '+' . substr($cleaned, 2);
    if (str_starts_with($cleaned, '252')) return '+' . $cleaned;
    if (str_starts_with($cleaned, '0')) return '+252' . substr($cleaned, 1);
    if (preg_match('/^[679]\d{7,8}$/', $cleaned)) return '+252' . $cleaned;
    return '+' . $cleaned;
}

function generate_pnr(): string {
    $chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    $out = 'CF-';
    for ($i = 0; $i < 6; $i++) {
        $out .= $chars[random_int(0, strlen($chars) - 1)];
    }
    return $out;
}

function generate_qr_token(string $pnr): string {
    $rand = strtoupper(bin2hex(random_bytes(10)));
    $sig = strtoupper(substr(hash_hmac('sha256', "$pnr:$rand", cafaas_config()['jwt_secret']), 0, 12));
    return "CAFAAS:$pnr:$rand:$sig";
}

function b64url_encode(string $data): string {
    return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
}

function b64url_decode(string $data): string {
    $pad = strlen($data) % 4;
    if ($pad) $data .= str_repeat('=', 4 - $pad);
    return base64_decode(strtr($data, '-_', '+/')) ?: '';
}

function sign_jwt(array $payload, int $ttlSeconds = 2592000): string {
    $now = time();
    $payload['iat'] = $now;
    $payload['exp'] = $now + $ttlSeconds;
    $h = b64url_encode(json_encode(['alg' => 'HS256', 'typ' => 'JWT']));
    $p = b64url_encode(json_encode($payload));
    $s = b64url_encode(hash_hmac('sha256', "$h.$p", cafaas_config()['jwt_secret'], true));
    return "$h.$p.$s";
}

function verify_jwt(string $token): ?array {
    $parts = explode('.', $token);
    if (count($parts) !== 3) return null;
    [$h, $p, $s] = $parts;
    $expected = b64url_encode(hash_hmac('sha256', "$h.$p", cafaas_config()['jwt_secret'], true));
    if (!hash_equals($expected, $s)) return null;
    $payload = json_decode(b64url_decode($p), true);
    if (!is_array($payload) || ($payload['exp'] ?? 0) < time()) return null;
    return $payload;
}

function get_bearer_token(): ?string {
    $header = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
    if (!$header && function_exists('apache_request_headers')) {
        $hdrs = apache_request_headers();
        $header = $hdrs['Authorization'] ?? $hdrs['authorization'] ?? '';
    }
    if (preg_match('/Bearer\s+(.+)/i', $header, $m)) {
        return trim($m[1]);
    }
    return null;
}

function require_auth(): array {
    $token = get_bearer_token();
    if (!$token) json_response(['error' => 'Fadlan soo gal akoonkaaga (Token lama helin).'], 401);
    $payload = verify_jwt($token);
    if (!$payload) json_response(['error' => 'Fadhigaagu wuu dhacay. Fadlan mar kale soo gal.'], 401);
    $db = cafaas_db();
    $stmt = $db->prepare('SELECT id, role, phone, full_name, is_active FROM users WHERE id = ?');
    $stmt->execute([$payload['sub']]);
    $u = $stmt->fetch();
    if (!$u) json_response(['error' => 'Fadhigaagu wuu dhacay ama akoonka lama helin. Fadlan mar kale soo gal.'], 401);
    if (!$u['is_active']) json_response(['error' => 'Akoonkan waa la xiray.'], 403);
    $payload['role'] = $u['role'];
    return $payload;
}

function require_role(array $roles): array {
    $u = require_auth();
    if (!in_array($u['role'], $roles, true)) {
        json_response(['error' => 'Awood uma lihid inaad sameyso ficilkan.'], 403);
    }
    return $u;
}

function get_setting(string $key, string $fallback = ''): string {
    $stmt = cafaas_db()->prepare('SELECT `value` FROM system_settings WHERE `key` = ?');
    $stmt->execute([$key]);
    $row = $stmt->fetch();
    return $row ? (string)$row['value'] : $fallback;
}

function get_setting_num(string $key, float $fallback = 0): float {
    $raw = get_setting($key, (string)$fallback);
    return is_numeric($raw) ? (float)$raw : $fallback;
}

function get_setting_bool(string $key, bool $fallback = false): bool {
    $raw = get_setting($key, $fallback ? 'true' : 'false');
    return $raw === 'true' || $raw === '1';
}

function get_setting_json(string $key, array $fallback = []): array {
    $raw = get_setting($key, '');
    if (!$raw) return $fallback;
    $d = json_decode($raw, true);
    return is_array($d) ? $d : $fallback;
}

function compute_addon_fee(float $baseFare): float {
    if (!get_setting_bool('rebooking_addon_enabled', true)) return 0.0;
    $type = get_setting('rebooking_addon_fee_type', 'fixed');
    $val = max(0.0, get_setting_num('rebooking_addon_fee_value', 2.0));
    return $type === 'percent' ? round_money(($baseFare * $val) / 100.0) : round_money($val);
}

function default_ussd_templates(): array {
    return [
        'EVC_PLUS' => '*712*{phone}*{amount}#',
        'SOMNET' => '*812*{phone}*{amount}#',
        'ZAAD' => '*880*{phone}*{amount}#',
        'SAHAL' => '*883*{phone}*{amount}#',
        'EDAHAB' => '*110*{phone}*{amount}#',
    ];
}

function format_ussd_amount(float $amount): string {
    $r = round_money($amount);
    if (floor($r) == $r) return (string)(int)$r;
    return rtrim(number_format($r, 2, '.', ''), '0');
}

function build_ussd_launch(string $provider, float $amount): array {
    $receiverRaw = get_setting('payment_receiver_phone', '619232487');
    $receiverLocal = preg_replace('/^0/', '', preg_replace('/^\+?252/', '', $receiverRaw));
    $receiverName = get_setting('payment_receiver_name', 'CAFAAS');
    $templates = get_setting_json('payment_ussd_templates', default_ussd_templates());
    $tmpl = $templates[$provider] ?? $templates['EVC_PLUS'] ?? '*712*{phone}*{amount}#';
    $amtStr = format_ussd_amount($amount);
    $ussd = str_replace(['{phone}', '{amount}'], [$receiverLocal, $amtStr], $tmpl);
    $dialUri = 'tel:' . str_replace('#', '%23', $ussd);
    $rawMode = get_setting('payment_flow_mode', 'ussd_direct');
    $flowMode = in_array($rawMode, ['ussd_direct', 'waafipay_push', 'sandbox'], true) ? $rawMode : 'ussd_direct';

    return [
        'flowMode' => $flowMode,
        'ussdCode' => $ussd,
        'dialUri' => $dialUri,
        'receiverPhone' => $receiverLocal,
        'receiverName' => $receiverName,
        'amountUsd' => round_money($amount),
        'instructionsSo' => "Geli PIN-kaaga shaashadda kuu soo baxday ($receiverName - $receiverLocal, \$$amtStr).",
    ];
}

function ensure_default_settings(): void {
    static $done = false;
    if ($done) return;
    $done = true;
    $defaults = [
        ['app_name', 'CAFAAS', 'string', 'brand', 'Magaca App-ka', 'Magaca rasmiga ah ee nidaamka.'],
        ['tagline', 'Safarkaaga Gobollada Soomaaliya oo Fudud & Amni ah', 'string', 'brand', 'Hal-ku-dhegga Brand-ka', 'Qoraalka kooban ee ka hooseeya loogada CAFAAS.'],
        ['support_phone', '+252619232487', 'string', 'brand', 'Lambarka Caawimaadda', 'Lambarka shacabka iyo darawaladu kala soo xiriiraan CAFAAS.'],
        ['support_whatsapp', '+252619232487', 'string', 'brand', 'WhatsApp-ka CAFAAS', 'Lambarka WhatsApp ee xarunta CAFAAS.'],
        ['support_email', 'support@cafaas.so', 'string', 'brand', 'Email-ka CAFAAS', 'Email-ka taageerada.'],
        ['office_address', 'KM4, Wadada Maka Al-Mukarama, Muqdisho, Soomaaliya', 'string', 'brand', 'Cinwaanka Xafiiska', 'Goobta xarunta CAFAAS.'],
        ['driver_onboarding_message', 'Ku soo dhawoow CAFAAS! Haddii aad tahay darawal u kala goosha gobollada Soomaaliya, buuxi foomka diiwaangelinta oo la xiriir xarunta CAFAAS si kooxdeennu kuu xaqiijiso.', 'string', 'brand', 'Fariinta Soo Dhaweynta Darawalada', 'Fariinta u muuqata darawalka raba inuu ku biiro CAFAAS.'],
        ['app_version', '2.0.0', 'string', 'apps', 'Nooca App-ka (Version)', 'Nooca cusub ee ka muuqanaya bogga soo dejinta (Download Portal).'],
        ['passenger_apk_url', '/downloads/CAFAAS-Passenger.apk', 'string', 'apps', 'Link-ga APK-ga Rakaabka', 'URL toos ah oo laga soo dejiyo CAFAAS-Passenger.apk.'],
        ['driver_apk_url', '/downloads/CAFAAS-Driver.apk', 'string', 'apps', 'Link-ga APK-ga Darawalka', 'URL toos ah oo laga soo dejiyo CAFAAS-Driver.apk.'],
        ['rebooking_addon_enabled', 'true', 'boolean', 'rebooking', 'U oggolow Doorashada Badalaadda Hore', 'Rakaabku ma ku darsan karaa badalaadda tikidka markuu goosanayo?'],
        ['rebooking_addon_fee_type', 'fixed', 'string', 'rebooking', 'Nooca Khidmada Badalaadda Hore (fixed/percent)', 'fixed ($) ama percent (%).'],
        ['rebooking_addon_fee_value', '2', 'number', 'rebooking', 'Qiimaha Badalaadda Hore', 'Lacagta qofku ku darsanayo si uu u helo 0% ganaax.'],
        ['no_show_penalty_percent', '20', 'number', 'rebooking', 'Ganaaxa Daahitaanka / Gaari Ka Tagidda (%)', 'Haddii qofku uusan hore u dalban Badalaadda (default 20%).'],
        ['driver_fault_penalty_percent', '0', 'number', 'rebooking', 'Ganaaxa Khaladka Darawalka (%)', 'Haddii darawalku baajiyo safarka (0% bilaash).'],
        ['early_change_hours', '4', 'number', 'rebooking', 'Saacadaha Beddelaadda Hore ee Bilaashka ah', 'Inta saac ka hor bixitaanka ee qofku si bilaash ah u beddeli karo.'],
        ['rebook_window_hours', '48', 'number', 'rebooking', 'Mudada Xulashada Gaariga Kale (Saac)', 'Mudada rakaabku haysto inuu gaari kale u wareego.'],
        ['max_rebook_count', '1', 'number', 'rebooking', 'Tirada Beddelaadda Otomaatigga ah', 'Inta jeer ee qofku iskiis ugu beddeli karo.'],
        ['grace_period_minutes', '10', 'number', 'rebooking', 'Daqiiqadaha Nasashada Bixitaanka', 'Daqiiqadaha ka dib dhaqaaqa.'],
        ['commission_percent', '10', 'number', 'booking', 'Komishanka CAFAAS (%)', 'Boqolleyga CAFAAS ka qaadato tikid kasta.'],
        ['seat_lock_minutes', '10', 'number', 'booking', 'Xiridda Kursiga (Daqiiqado)', 'Inta daqiiqo ee kursigu qofka ugu xiran yahay.'],
        ['checkin_minutes_before', '45', 'number', 'booking', 'Waqtiga Imaanshaha Boosteejada (Daqiiqado)', 'Waqtiga rakaabka lagu amro inuu yimaado.'],
        ['max_baggage_kg', '20', 'number', 'booking', 'Xadka Xamuulka Bilaashka ah (KG)', 'Miisaanka shandadda ee bilaashka ah.'],
        ['default_ticket_terms', "1) Fadlan boosteejada ku soo gaar ugu yaraan 45 daqiiqo ka hor waqtiga dhaqaaqa.\n2) Soo qaado aqoonsi sax ah (ID/Teesaro) iyo lambarka taleefanka aad tikidka ku goosatay oo shaqeynaya.\n3) Xadka shandadda bilaashka ah waa 20 KG qofkiiba.\n4) Haddii aad ku darsatay \"Badalaadda Hore\", waxaad si bilaash ah (0% ganaax) ugu wareegi kartaa gaari kale.\n5) Haddii aadan hore u dalban Badalaadda oo gaarigu kaa tago, waxaa lagaa jarayaa ganaaxa nidaamka (default 20%) inta soo hartayna waxaad ku dooran kartaa gaari kale 48 saac gudahood.\n6) Haddii cillad ka timaado darawalka ama gaariga, waxaa laguu beddelayaa gaari kale oo bilaash ah ama 100% lacag-celin.", 'string', 'terms', 'Shuruudaha Rasmiga ah ee Tikidka', 'Qoraalka ka muuqda tikid kasta.'],
        ['payment_mode', 'sandbox', 'string', 'payments', 'Qaabka Lacag-bixinta (sandbox/live)', 'sandbox ama live.'],
        ['payment_flow_mode', 'ussd_direct', 'string', 'payments', 'Habka PIN-ka (ussd_direct / waafipay_push / sandbox)', 'ussd_direct, waafipay_push, ama sandbox.'],
        ['payment_receiver_phone', '619232487', 'string', 'payments', 'Lambarka Lacagta Lagu Dirayo (CAFAAS Receiver)', 'Lambarka si otomaatig ah lacagta loogu dirayo.'],
        ['payment_receiver_name', 'CAFAAS', 'string', 'payments', 'Magaca Qofka/Shirkadda Lacagta Qaadaysa', 'Magaca u muuqanaya rakaabka.'],
        ['payment_ussd_templates', '{"EVC_PLUS":"*712*{phone}*{amount}#","SOMNET":"*812*{phone}*{amount}#","ZAAD":"*880*{phone}*{amount}#","SAHAL":"*883*{phone}*{amount}#","EDAHAB":"*110*{phone}*{amount}#"}', 'json', 'payments', 'Qaabka Koodadka USSD (Multi-Carrier)', 'Hormuud (*712*), Somnet (*812*), ZAAD (*880*), Sahal (*883*), eDahab (*110*).'],
        ['enabled_payment_providers', '["EVC_PLUS","SOMNET","ZAAD","SAHAL","EDAHAB","WAAFIPAY"]', 'json', 'payments', 'Adeegyada Lacag-bixinta ee Shaqeynaya', 'Liiska shirkadaha lacag-bixinta.'],
        ['sms_mode', 'sandbox', 'string', 'sms', 'Qaabka SMS-ka (sandbox/live)', 'sandbox ama live.'],
        ['sms_sender_id', 'CAFAAS', 'string', 'sms', 'Magaca Diraha SMS (Sender ID)', 'Magaca ka soo muuqanaya SMS-ka.'],
    ];
    $stmt = cafaas_db()->prepare('INSERT IGNORE INTO system_settings (`key`, `value`, value_type, category, label_so, description_so, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    $now = now_mysql();
    foreach ($defaults as $d) {
        $stmt->execute([$d[0], $d[1], $d[2], $d[3], $d[4], $d[5], $now]);
    }
}

function get_public_config(): array {
    ensure_default_settings();
    return [
        'appName' => get_setting('app_name', 'CAFAAS'),
        'tagline' => get_setting('tagline'),
        'supportPhone' => get_setting('support_phone'),
        'supportWhatsapp' => get_setting('support_whatsapp'),
        'supportEmail' => get_setting('support_email'),
        'officeAddress' => get_setting('office_address'),
        'driverOnboardingMessage' => get_setting('driver_onboarding_message'),
        'rebooking' => [
            'addonEnabled' => get_setting_bool('rebooking_addon_enabled', true),
            'addonFeeType' => get_setting('rebooking_addon_fee_type', 'fixed'),
            'addonFeeValue' => get_setting_num('rebooking_addon_fee_value', 2),
            'noShowPenaltyPercent' => get_setting_num('no_show_penalty_percent', 20),
            'driverFaultPenaltyPercent' => get_setting_num('driver_fault_penalty_percent', 0),
            'earlyChangeHours' => get_setting_num('early_change_hours', 4),
            'rebookWindowHours' => get_setting_num('rebook_window_hours', 48),
            'maxRebookCount' => get_setting_num('max_rebook_count', 1),
            'gracePeriodMinutes' => get_setting_num('grace_period_minutes', 10),
        ],
        'booking' => [
            'commissionPercent' => get_setting_num('commission_percent', 10),
            'seatLockMinutes' => get_setting_num('seat_lock_minutes', 10),
            'checkinMinutesBefore' => get_setting_num('checkin_minutes_before', 45),
            'maxBaggageKg' => get_setting_num('max_baggage_kg', 20),
        ],
        'defaultTicketTerms' => get_setting('default_ticket_terms'),
        'paymentMode' => get_setting('payment_mode', 'sandbox'),
        'paymentFlowMode' => get_setting('payment_flow_mode', 'ussd_direct'),
        'paymentReceiverPhone' => get_setting('payment_receiver_phone', '619232487'),
        'paymentReceiverName' => get_setting('payment_receiver_name', 'CAFAAS'),
        'paymentUssdTemplates' => get_setting_json('payment_ussd_templates', default_ussd_templates()),
        'enabledPaymentProviders' => get_setting_json('enabled_payment_providers', ['EVC_PLUS', 'SOMNET', 'ZAAD', 'SAHAL', 'EDAHAB', 'WAAFIPAY']),
        'smsMode' => get_setting('sms_mode', 'sandbox'),
        'appVersion' => get_setting('app_version', '2.0.0'),
        'passengerApkUrl' => get_setting('passenger_apk_url', '/downloads/CAFAAS-Passenger.apk'),
        'driverApkUrl' => get_setting('driver_apk_url', '/downloads/CAFAAS-Driver.apk'),
    ];
}

function send_sms(string $toPhone, string $message, string $template, ?string $ticketId = null): array {
    $db = cafaas_db();
    $cfg = cafaas_config();
    $id = uuid_v4();
    $phone = normalize_phone($toPhone);
    $mode = get_setting('sms_mode', 'sandbox');
    $sender = get_setting('sms_sender_id', $cfg['sms_sender_id']);
    $status = 'SENT';
    $extId = 'SBX-' . strtoupper(substr($id, 0, 8));
    $err = null;

    if ($mode === 'live' && !empty($cfg['sms_gateway_url'])) {
        $ch = curl_init($cfg['sms_gateway_url']);
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 10,
            CURLOPT_HTTPHEADER => array_filter([
                'Content-Type: application/json',
                !empty($cfg['sms_api_key']) ? 'Authorization: Bearer ' . $cfg['sms_api_key'] : null,
            ]),
            CURLOPT_POSTFIELDS => json_encode(['from' => $sender, 'to' => $phone, 'message' => $message]),
        ]);
        $resp = curl_exec($ch);
        $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $cerr = curl_error($ch);
        curl_close($ch);
        if ($resp === false || $code >= 400) {
            $status = 'FAILED';
            $extId = null;
            $err = $cerr ?: "HTTP $code";
        } else {
            $extId = 'GW-' . time();
        }
    }

    $now = now_mysql();
    $db->prepare('INSERT INTO sms_logs (id, to_phone, message, template, provider_mode, status, external_id, error_message, related_ticket_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
       ->execute([$id, $phone, $message, $template, $mode, $status, $extId, $err, $ticketId, $now]);

    return ['id' => $id, 'to_phone' => $phone, 'status' => $status, 'template' => $template, 'message' => $message, 'created_at' => iso_from_mysql($now)];
}

function write_audit(?string $userId, ?string $role, string $action, string $entityType, ?string $entityId, array $details = []): void {
    cafaas_db()->prepare('INSERT INTO audit_logs (id, actor_user_id, actor_role, action, entity_type, entity_id, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
               ->execute([uuid_v4(), $userId, $role, $action, $entityType, $entityId, json_encode($details, JSON_UNESCAPED_UNICODE), now_mysql()]);
}

function release_expired_locks(): int {
    $stmt = cafaas_db()->prepare("UPDATE tickets SET status = 'CANCELLED', updated_at = ? WHERE status = 'PENDING_PAYMENT' AND lock_expires_at IS NOT NULL AND lock_expires_at < ?");
    $now = now_mysql();
    $stmt->execute([$now, $now]);
    return $stmt->rowCount();
}

function normalize_dates_in_row(array $row): array {
    foreach (['departure_at', 'arrival_est_at', 'boarding_closed_at', 'lock_expires_at', 'rebook_expires_at', 'reminder_sent_at', 'webhook_verified_at', 'approved_at', 'created_at', 'updated_at'] as $col) {
        if (array_key_exists($col, $row) && $row[$col] !== null) {
            $row[$col] = iso_from_mysql((string)$row[$col]);
        }
    }
    return $row;
}

function fetch_expanded_ticket(string $ticketId): ?array {
    $stmt = cafaas_db()->prepare("
        SELECT tk.*, tr.departure_at, tr.arrival_est_at, tr.status AS trip_status, tr.pickup_details, tr.route_id, tr.delay_minutes,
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
        WHERE tk.id = ?
    ");
    $stmt->execute([$ticketId]);
    $row = $stmt->fetch();
    return $row ? normalize_dates_in_row($row) : null;
}
