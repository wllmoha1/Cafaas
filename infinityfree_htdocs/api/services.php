<?php
declare(strict_types=1);

function get_ticket_sms_summary(string $ticketId): ?array {
    $stmt = cafaas_db()->prepare("
        SELECT tk.id, tk.pnr_code, tk.passenger_name, tk.passenger_phone,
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
        WHERE tk.id = ?
    ");
    $stmt->execute([$ticketId]);
    $row = $stmt->fetch();
    return $row ?: null;
}

function fmt_short_date(?string $mysqlDt): string {
    if (!$mysqlDt) return '';
    return substr(str_replace('T', ' ', $mysqlDt), 0, 16) . ' UTC';
}

function confirm_ticket_payment(string $paymentId, array $payload = []): array {
    $db = cafaas_db();
    $now = now_mysql();
    $alreadyConfirmed = false;
    $ticketId = '';
    $payment = null;

    $db->beginTransaction();
    try {
        $stmt = $db->prepare('SELECT * FROM payments WHERE id = ? FOR UPDATE');
        $stmt->execute([$paymentId]);
        $payment = $stmt->fetch();
        if (!$payment) {
            throw new RuntimeException('Lacag-bixinta lama helin.');
        }
        $ticketId = (string)$payment['ticket_id'];

        if ($payment['status'] === 'SUCCEEDED') {
            $db->commit();
            $alreadyConfirmed = true;
        } else {
            $tstmt = $db->prepare('SELECT id, status, trip_id, amount_paid_usd, base_fare_usd FROM tickets WHERE id = ? FOR UPDATE');
            $tstmt->execute([$ticketId]);
            $ticket = $tstmt->fetch();
            if (!$ticket) throw new RuntimeException('Tikidka lama helin.');
            if ($ticket['status'] !== 'PENDING_PAYMENT') {
                throw new RuntimeException('Tikidkan laguma bixin karo xaaladdiisa: ' . $ticket['status']);
            }

            $updatedPaid = round_money((float)$ticket['amount_paid_usd'] + (float)$payment['amount_usd']);
            $db->prepare("UPDATE payments SET status = 'SUCCEEDED', webhook_verified_at = ?, raw_response_json = ?, updated_at = ? WHERE id = ?")
               ->execute([$now, json_encode($payload ?: ['mode' => 'sandbox_auto']), $now, $paymentId]);

            $db->prepare("UPDATE tickets SET status = 'CONFIRMED', amount_paid_usd = ?, lock_expires_at = NULL, updated_at = ? WHERE id = ?")
               ->execute([$updatedPaid, $now, $ticketId]);

            $commPct = get_setting_num('commission_percent', 10);
            $driverNet = round_money((float)$ticket['base_fare_usd'] * (1.0 - $commPct / 100.0));
            $db->prepare('UPDATE drivers SET earnings_balance = ROUND(earnings_balance + ?, 2), updated_at = ? WHERE id = (SELECT driver_id FROM trips WHERE id = ?)')
               ->execute([$driverNet, $now, $ticket['trip_id']]);

            write_audit((string)$payment['user_id'], 'system', 'PAYMENT_CONFIRMED', 'ticket', $ticketId, [
                'paymentId' => $paymentId,
                'provider' => $payment['provider'],
                'amountUsd' => (float)$payment['amount_usd'],
                'driverNet' => $driverNet,
            ]);

            $db->commit();

            $rstmt = $db->prepare('SELECT * FROM payments WHERE id = ?');
            $rstmt->execute([$paymentId]);
            $payment = normalize_dates_in_row($rstmt->fetch());
        }
    } catch (Throwable $e) {
        if ($db->inTransaction()) $db->rollBack();
        throw $e;
    }

    if (!$alreadyConfirmed) {
        $info = get_ticket_sms_summary($ticketId);
        if ($info) {
            $appName = get_setting('app_name', 'CAFAAS');
            $checkin = (int)get_setting_num('checkin_minutes_before', 45);
            $penPct = get_setting_num('no_show_penalty_percent', 20);
            $prot = ((int)$info['rebooking_addon_selected'] === 1)
                ? 'Badalaad Hore: HAA (0% ganaax).'
                : "Badalaad Hore: MAYA (Ganaax {$penPct}% haddii gaarigu kaa tago).";
            send_sms(
                (string)$info['passenger_phone'],
                "$appName: Tikidkaagii waa la xaqiijiyay! PNR: {$info['pnr_code']}. Safar: {$info['origin_city']} -> {$info['destination_city']}. Kursi #{$info['seat_number']}. Baxitaan: " . fmt_short_date((string)$info['departure_at']) . " ({$info['pickup_point']}). Gaari: {$info['make_model']} ({$info['plate_number']}). Darawal: {$info['driver_name']} {$info['driver_phone']}. $prot Fadlan imow $checkin daqiiqo ka hor.",
                'TICKET_CONFIRMED',
                (string)$info['id']
            );
            send_sms(
                (string)$info['driver_phone'],
                "$appName: Rakaab cusub! {$info['passenger_name']} ({$info['passenger_phone']}) ayaa goostay Kursi #{$info['seat_number']} safarka {$info['origin_city']} -> {$info['destination_city']} ({$info['pnr_code']}).",
                'DRIVER_NEW_PASSENGER',
                (string)$info['id']
            );
        }
    }

    return [
        'payment' => is_array($payment) ? normalize_dates_in_row($payment) : $payment,
        'ticketStatus' => 'CONFIRMED',
        'alreadyConfirmed' => $alreadyConfirmed,
    ];
}

function initiate_automatic_payment(string $ticketId, string $userId, string $provider, string $phoneNumber, ?string $idempotencyKey = null): array {
    $db = cafaas_db();
    $cfg = cafaas_config();
    $key = $idempotencyKey ?: "pay:$ticketId:$provider";

    $estmt = $db->prepare('SELECT * FROM payments WHERE idempotency_key = ?');
    $estmt->execute([$key]);
    $existing = $estmt->fetch();
    if ($existing) {
        $ts = $db->prepare('SELECT status FROM tickets WHERE id = ?');
        $ts->execute([$existing['ticket_id']]);
        $tRow = $ts->fetch();
        $launch = build_ussd_launch($provider, (float)$existing['amount_usd']);
        if (!empty($existing['ussd_code'])) $launch['ussdCode'] = $existing['ussd_code'];
        if (!empty($existing['dial_uri'])) $launch['dialUri'] = $existing['dial_uri'];
        return [
            'payment' => normalize_dates_in_row($existing),
            'ticketStatus' => $tRow['status'] ?? 'PENDING_PAYMENT',
            'sandboxAutoConfirmed' => $existing['status'] === 'SUCCEEDED',
            'launch' => $launch,
        ];
    }

    $tstmt = $db->prepare('SELECT * FROM tickets WHERE id = ?');
    $tstmt->execute([$ticketId]);
    $ticket = $tstmt->fetch();
    if (!$ticket) throw new RuntimeException('Tikidka lama helin.');
    if ($ticket['passenger_id'] !== $userId) throw new RuntimeException('Awood uma lihid inaad bixiso tikidkan.');
    if ($ticket['status'] !== 'PENDING_PAYMENT') {
        throw new RuntimeException('Tikidkan horay ayaa loo xalliyay (' . $ticket['status'] . ').');
    }

    $amountDue = round_money(max(0.0, (float)$ticket['total_price_usd'] - (float)$ticket['credit_used_usd'] - (float)$ticket['amount_paid_usd']));
    $paymentId = uuid_v4();
    $externalRef = 'CFP-' . time() . '-' . strtoupper(substr($paymentId, 0, 6));
    $mode = get_setting('payment_mode', 'sandbox');
    $rawFlow = get_setting('payment_flow_mode', 'ussd_direct');
    $flowMode = in_array($rawFlow, ['ussd_direct', 'waafipay_push', 'sandbox'], true) ? $rawFlow : 'ussd_direct';
    $now = now_mysql();
    $normPhone = normalize_phone($phoneNumber);
    $launch = build_ussd_launch($provider, $amountDue);

    $db->prepare('INSERT INTO payments (id, ticket_id, user_id, provider, phone_number, idempotency_key, external_ref, amount_usd, currency, status, ussd_code, dial_uri, raw_response_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, "USD", "PENDING", ?, ?, ?, ?, ?)')
       ->execute([
           $paymentId, $ticketId, $userId, $provider, $normPhone, $key, $externalRef, $amountDue,
           $launch['ussdCode'], $launch['dialUri'],
           json_encode(['mode' => $mode, 'flowMode' => $flowMode, 'receiverPhone' => $launch['receiverPhone']]),
           $now, $now,
       ]);

    if ($amountDue <= 0.0) {
        $confirmed = confirm_ticket_payment($paymentId, ['mode' => 'credit_only']);
        $launch['flowMode'] = 'sandbox';
        $launch['ussdCode'] = null;
        $launch['dialUri'] = null;
        return ['payment' => $confirmed['payment'], 'ticketStatus' => $confirmed['ticketStatus'], 'sandboxAutoConfirmed' => true, 'launch' => $launch];
    }

    // WaafiPay Live PIN Push (works natively on Android & iOS without dialing!)
    if (($flowMode === 'waafipay_push' || $mode === 'live')
        && !empty($cfg['waafipay_merchant_uid'])
        && !empty($cfg['waafipay_api_user_id'])
        && !empty($cfg['waafipay_api_key'])
    ) {
        $payload = [
            'schemaVersion' => '1.0',
            'requestId' => $externalRef,
            'timestamp' => iso_from_mysql($now),
            'channelName' => 'WEB',
            'serviceName' => 'API_PURCHASE',
            'serviceParams' => [
                'merchantUid' => $cfg['waafipay_merchant_uid'],
                'apiUserId' => $cfg['waafipay_api_user_id'],
                'apiKey' => $cfg['waafipay_api_key'],
                'paymentMethod' => 'MWALLET_ACCOUNT',
                'payerInfo' => ['accountNo' => ltrim($normPhone, '+')],
                'transactionInfo' => [
                    'referenceId' => $externalRef,
                    'invoiceId' => $ticketId,
                    'amount' => number_format($amountDue, 2, '.', ''),
                    'currency' => 'USD',
                    'description' => "CAFAAS Ticket Payment ($provider)",
                ],
            ],
        ];
        $ch = curl_init($cfg['waafipay_url']);
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 25,
            CURLOPT_HTTPHEADER => ['Content-Type: application/json'],
            CURLOPT_POSTFIELDS => json_encode($payload),
        ]);
        $resp = curl_exec($ch);
        curl_close($ch);
        $json = $resp ? (json_decode($resp, true) ?: []) : [];
        if (($json['responseCode'] ?? '') === '2001') {
            $confirmed = confirm_ticket_payment($paymentId, $json);
            $launch['flowMode'] = 'waafipay_push';
            return ['payment' => $confirmed['payment'], 'ticketStatus' => $confirmed['ticketStatus'], 'sandboxAutoConfirmed' => false, 'launch' => $launch];
        }
        $db->prepare("UPDATE payments SET status = 'FAILED', raw_response_json = ?, updated_at = ? WHERE id = ?")
           ->execute([json_encode($json ?: ['error' => 'gateway_error']), now_mysql(), $paymentId]);
        throw new RuntimeException('Lacag-bixinta mobile money way fashilantay. Fadlan hubi lambarka ama baaqigaaga.');
    }

    // Multi-carrier USSD Auto-PIN (*712* Hormuud, *812* Somnet, *880* ZAAD, *883* Sahal, *110* eDahab)
    if ($flowMode === 'ussd_direct') {
        $ps = $db->prepare('SELECT * FROM payments WHERE id = ?');
        $ps->execute([$paymentId]);
        return [
            'payment' => normalize_dates_in_row($ps->fetch()),
            'ticketStatus' => 'PENDING_PAYMENT',
            'sandboxAutoConfirmed' => false,
            'launch' => $launch,
        ];
    }

    // Sandbox instant confirm
    $confirmed = confirm_ticket_payment($paymentId, ['mode' => 'sandbox_automatic', 'provider' => $provider, 'phoneNumber' => $normPhone]);
    return ['payment' => $confirmed['payment'], 'ticketStatus' => $confirmed['ticketStatus'], 'sandboxAutoConfirmed' => true, 'launch' => $launch];
}

function parse_and_confirm_incoming_sms(string $sender, string $body): array {
    $amt = null;
    if (preg_match('/\$\s*(\d+(?:\.\d{1,2})?)/', $body, $m)) {
        $amt = round_money((float)$m[1]);
    } elseif (preg_match('/(\d+(?:\.\d{1,2})?)\s*(?:\$|USD)/i', $body, $m)) {
        $amt = round_money((float)$m[1]);
    } elseif (preg_match('/USD\s*(\d+(?:\.\d{1,2})?)/i', $body, $m)) {
        $amt = round_money((float)$m[1]);
    }
    if ($amt === null) {
        return ['matched' => false, 'amountUsd' => null, 'payerDigits' => null, 'reason' => 'No amount found in SMS'];
    }

    $payerDigits = null;
    if (preg_match('/(?:\+?252|0)?([679]\d{7,8})\b/', $body, $pm)) {
        $payerDigits = $pm[1];
    }

    $stmt = cafaas_db()->prepare("
        SELECT p.*, tk.passenger_phone
        FROM payments p
        JOIN tickets tk ON tk.id = p.ticket_id
        WHERE p.status = 'PENDING' AND ABS(p.amount_usd - ?) < 0.01
        ORDER BY p.created_at DESC
    ");
    $stmt->execute([$amt]);
    $rows = $stmt->fetchAll();
    if (!$rows) {
        return ['matched' => false, 'amountUsd' => $amt, 'payerDigits' => $payerDigits, 'reason' => 'No matching PENDING payment'];
    }

    $target = null;
    if ($payerDigits) {
        $suffix = substr($payerDigits, -7);
        foreach ($rows as $r) {
            $p1 = preg_replace('/\D/', '', (string)$r['phone_number']);
            $p2 = preg_replace('/\D/', '', (string)$r['passenger_phone']);
            if (str_ends_with($p1, $suffix) || str_ends_with($p2, $suffix)) {
                $target = $r;
                break;
            }
        }
    }
    if (!$target && count($rows) === 1) {
        $target = $rows[0];
    }
    if (!$target) {
        return ['matched' => false, 'amountUsd' => $amt, 'payerDigits' => $payerDigits, 'reason' => 'Multiple pending payments with same amount'];
    }

    $confirmed = confirm_ticket_payment((string)$target['id'], [
        'mode' => 'incoming_sms_auto_confirm',
        'sender' => $sender,
        'smsExcerpt' => substr($body, 0, 240),
        'receivedAt' => iso_from_mysql(now_mysql()),
    ]);

    return [
        'matched' => true,
        'amountUsd' => $amt,
        'payerDigits' => $payerDigits,
        'paymentId' => $confirmed['payment']['id'],
        'ticketStatus' => $confirmed['ticketStatus'],
    ];
}

function calculate_rebook_quote(string $ticketId, ?string $newTripId = null, bool $waivePenalty = false, bool $isAdmin = false): array {
    $db = cafaas_db();
    $stmt = $db->prepare('SELECT tk.*, tr.departure_at, tr.status AS trip_status FROM tickets tk JOIN trips tr ON tr.id = tk.trip_id WHERE tk.id = ?');
    $stmt->execute([$ticketId]);
    $ticket = $stmt->fetch();
    if (!$ticket) throw new RuntimeException('Tikidka lama helin.');

    $maxRebooks = (int)get_setting_num('max_rebook_count', 1);
    $earlyHours = get_setting_num('early_change_hours', 4);
    $noShowPen = get_setting_num('no_show_penalty_percent', 20);
    $driverPen = get_setting_num('driver_fault_penalty_percent', 0);
    $addonSelected = (int)$ticket['rebooking_addon_selected'] === 1;

    if (!in_array($ticket['status'], ['CONFIRMED', 'REBOOK_ELIGIBLE', 'NO_SHOW'], true) && !$isAdmin) {
        return [
            'eligible' => false, 'reason' => 'not_eligible', 'addonSelected' => $addonSelected,
            'originalFareUsd' => (float)$ticket['base_fare_usd'], 'penaltyPercent' => 0, 'penaltyUsd' => 0,
            'creditUsd' => 0, 'newTripPriceUsd' => null, 'amountDueUsd' => null, 'excessCreditUsd' => null,
            'messageSo' => "Tikidkan laguma beddeli karo xaaladdiisa hadda ({$ticket['status']}).",
        ];
    }
    if ((int)$ticket['rebook_count'] >= $maxRebooks && !$isAdmin) {
        return [
            'eligible' => false, 'reason' => 'not_eligible', 'addonSelected' => $addonSelected,
            'originalFareUsd' => (float)$ticket['base_fare_usd'], 'penaltyPercent' => 0, 'penaltyUsd' => 0,
            'creditUsd' => 0, 'newTripPriceUsd' => null, 'amountDueUsd' => null, 'excessCreditUsd' => null,
            'messageSo' => "Waxaad gaartay xadka beddelaadda otomaatigga ah ($maxRebooks jeer). Fadlan la xiriir maamulka CAFAAS.",
        ];
    }
    if (!empty($ticket['rebook_expires_at']) && strtotime((string)$ticket['rebook_expires_at']) < time() && !$isAdmin) {
        return [
            'eligible' => false, 'reason' => 'not_eligible', 'addonSelected' => $addonSelected,
            'originalFareUsd' => (float)$ticket['base_fare_usd'], 'penaltyPercent' => 0, 'penaltyUsd' => 0,
            'creditUsd' => 0, 'newTripPriceUsd' => null, 'amountDueUsd' => null, 'excessCreditUsd' => null,
            'messageSo' => 'Waqtigii laguu qabtay inaad gaari kale u wareegto wuu dhammaaday.',
        ];
    }

    $hoursLeft = (strtotime((string)$ticket['departure_at']) - time()) / 3600.0;
    if ($waivePenalty && $isAdmin) {
        $reason = 'admin_waived'; $penPct = 0.0;
        $msg = 'Maamulka CAFAAS ayaa kaa dhaafay ganaaxa (0%).';
    } elseif ($ticket['fault_type'] === 'driver' || $ticket['trip_status'] === 'cancelled') {
        $reason = 'driver_fault'; $penPct = $driverPen;
        $msg = $penPct == 0 ? 'Cilladda waxay ka timid gaariga/darawalka — beddelaaddaadu waa BILAASH (0% ganaax).' : "Cillad gaari/darawal — ganaax {$penPct}%.";
    } elseif ($addonSelected) {
        $reason = 'addon_protected'; $penPct = 0.0;
        $msg = 'Waxaad hore u soo dalbatay "Badalaadda Hore" — waxaa lagugu beddelayaa gaari kale oo BILAASH ah (0% ganaax)!';
    } elseif ($ticket['status'] === 'CONFIRMED' && $hoursLeft >= $earlyHours) {
        $reason = 'early_change'; $penPct = 0.0;
        $msg = "Waxaad beddelka dalbatay ugu yaraan $earlyHours saac ka hor bixitaanka — beddelaaddaadu waa BILAASH (0% ganaax).";
    } else {
        $reason = 'no_show_penalty'; $penPct = $noShowPen;
        $msg = "Maadaama aadan hore u soo dalban \"Badalaadda Hore\", waxaa lagaa jarayaa ganaax {$penPct}% ah, inta soo hartayna waxaad ku goosan kartaa gaari kale.";
    }

    $origFare = round_money((float)$ticket['base_fare_usd']);
    $penUsd = round_money(($origFare * $penPct) / 100.0);
    $creditUsd = round_money(max(0.0, $origFare - $penUsd));
    $newPrice = null; $amountDue = null; $excessCredit = null;

    if ($newTripId) {
        $nt = $db->prepare('SELECT price_usd FROM trips WHERE id = ?');
        $nt->execute([$newTripId]);
        $ntRow = $nt->fetch();
        if ($ntRow) {
            $newPrice = round_money((float)$ntRow['price_usd']);
            $amountDue = round_money(max(0.0, $newPrice - $creditUsd));
            $excessCredit = round_money(max(0.0, $creditUsd - $newPrice));
        }
    }

    return [
        'eligible' => true, 'reason' => $reason, 'addonSelected' => $addonSelected,
        'originalFareUsd' => $origFare, 'penaltyPercent' => $penPct, 'penaltyUsd' => $penUsd,
        'creditUsd' => $creditUsd, 'newTripPriceUsd' => $newPrice,
        'amountDueUsd' => $amountDue, 'excessCreditUsd' => $excessCredit, 'messageSo' => $msg,
    ];
}

function execute_rebook(string $ticketId, string $newTripId, int $newSeatNumber, string $actorUserId, string $actorRole, string $reason = '', bool $waivePenalty = false): array {
    release_expired_locks();
    $db = cafaas_db();
    $isAdmin = ($actorRole === 'admin');
    $now = now_mysql();

    $db->beginTransaction();
    try {
        $os = $db->prepare('SELECT * FROM tickets WHERE id = ? FOR UPDATE');
        $os->execute([$ticketId]);
        $oldTicket = $os->fetch();
        if (!$oldTicket) throw new RuntimeException('Tikidka hore lama helin.');
        if (!$isAdmin && $oldTicket['passenger_id'] !== $actorUserId) {
            throw new RuntimeException('Awood uma lihid inaad beddesho tikidkan.');
        }

        $quote = calculate_rebook_quote($ticketId, $newTripId, $waivePenalty, $isAdmin);
        if (!$quote['eligible']) throw new RuntimeException($quote['messageSo']);

        $ts = $db->prepare('SELECT tr.*, v.total_seats FROM trips tr JOIN vehicles v ON v.id = tr.vehicle_id WHERE tr.id = ?');
        $ts->execute([$newTripId]);
        $newTrip = $ts->fetch();
        if (!$newTrip) throw new RuntimeException('Gaariga/safarka cusub lama helin.');
        if (!in_array($newTrip['status'], ['scheduled', 'boarding', 'delayed'], true)) {
            throw new RuntimeException('Safarkan cusub hadda lama goosan karo.');
        }
        if ($newSeatNumber < 1 || $newSeatNumber > (int)$newTrip['total_seats']) {
            throw new RuntimeException('Kursiga waa inuu u dhexeeyaa 1 ilaa ' . $newTrip['total_seats'] . '.');
        }
        if ($oldTicket['trip_id'] === $newTripId && (int)$oldTicket['seat_number'] === $newSeatNumber) {
            throw new RuntimeException('Fadlan dooro gaari ama kursi kale.');
        }

        $cs = $db->prepare("SELECT id FROM tickets WHERE trip_id = ? AND seat_number = ? AND status IN ('PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN')");
        $cs->execute([$newTripId, $newSeatNumber]);
        if ($cs->fetch()) throw new RuntimeException("Kursiga #$newSeatNumber horay ayaa loo qabsaday.");

        $lockMin = (int)get_setting_num('seat_lock_minutes', 10);
        $amountDue = round_money((float)($quote['amountDueUsd'] ?? 0));
        $excessCredit = round_money((float)($quote['excessCreditUsd'] ?? 0));
        $newStatus = $amountDue <= 0 ? 'CONFIRMED' : 'PENDING_PAYMENT';
        $newTicketId = uuid_v4();
        $newPnr = generate_pnr();
        $newQr = generate_qr_token($newPnr);
        $creditUsed = round_money(min((float)$quote['creditUsd'], (float)$newTrip['price_usd']));
        $lockExpires = $newStatus === 'PENDING_PAYMENT' ? gmdate('Y-m-d H:i:s', time() + $lockMin * 60) : null;

        $db->prepare("INSERT INTO tickets (id, pnr_code, trip_id, passenger_id, passenger_name, passenger_phone, seat_number, base_fare_usd, rebooking_addon_selected, rebooking_addon_fee_usd, credit_used_usd, amount_paid_usd, total_price_usd, status, lock_expires_at, qr_token, terms_snapshot, fault_type, rebook_credit_usd, penalty_applied_usd, penalty_percent_used, rebook_count, original_ticket_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?, ?, ?, ?, ?, 'none', 0, 0, 0, ?, ?, ?, ?)")
           ->execute([
               $newTicketId, $newPnr, $newTripId, $oldTicket['passenger_id'], $oldTicket['passenger_name'], $oldTicket['passenger_phone'],
               $newSeatNumber, round_money((float)$newTrip['price_usd']), (int)$oldTicket['rebooking_addon_selected'],
               $creditUsed, round_money((float)$newTrip['price_usd']), $newStatus, $lockExpires, $newQr,
               $newTrip['terms_text'] ?: get_setting('default_ticket_terms'),
               (int)$oldTicket['rebook_count'] + 1, $oldTicket['original_ticket_id'] ?: $oldTicket['id'], $now, $now,
           ]);

        $db->prepare("UPDATE tickets SET status = 'TRANSFERRED', replaced_by_ticket_id = ?, penalty_applied_usd = ?, penalty_percent_used = ?, rebook_credit_usd = ?, updated_at = ? WHERE id = ?")
           ->execute([$newTicketId, $quote['penaltyUsd'], $quote['penaltyPercent'], $quote['creditUsd'], $now, $oldTicket['id']]);

        if ($excessCredit > 0) {
            $db->prepare('UPDATE users SET credit_balance = ROUND(credit_balance + ?, 2), updated_at = ? WHERE id = ?')
               ->execute([$excessCredit, $now, $oldTicket['passenger_id']]);
        }
        if ($newStatus === 'CONFIRMED') {
            $commPct = get_setting_num('commission_percent', 10);
            $driverNet = round_money((float)$newTrip['price_usd'] * (1.0 - $commPct / 100.0));
            $db->prepare('UPDATE drivers SET earnings_balance = ROUND(earnings_balance + ?, 2), updated_at = ? WHERE id = (SELECT driver_id FROM trips WHERE id = ?)')
               ->execute([$driverNet, $now, $newTripId]);
        }

        $db->prepare('INSERT INTO rebooking_log (id, old_ticket_id, new_ticket_id, initiated_by_user_id, reason, fault_type, addon_was_selected, penalty_percent, penalty_usd, credit_granted_usd, price_diff_usd, extra_paid_usd, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
           ->execute([
               uuid_v4(), $oldTicket['id'], $newTicketId, $actorUserId, $reason ?: $quote['reason'],
               $oldTicket['fault_type'] === 'driver' ? 'driver' : 'passenger',
               (int)$oldTicket['rebooking_addon_selected'], $quote['penaltyPercent'], $quote['penaltyUsd'],
               $quote['creditUsd'], round_money((float)$newTrip['price_usd'] - (float)$oldTicket['base_fare_usd']),
               $amountDue, $now,
           ]);

        write_audit($actorUserId, $actorRole, 'TICKET_REBOOKED', 'ticket', $newTicketId, [
            'oldTicketId' => $oldTicket['id'], 'newTripId' => $newTripId, 'penaltyPercent' => $quote['penaltyPercent'],
        ]);
        $db->commit();
    } catch (Throwable $e) {
        if ($db->inTransaction()) $db->rollBack();
        throw $e;
    }

    $info = get_ticket_sms_summary($newTicketId);
    if ($info) {
        $appName = get_setting('app_name', 'CAFAAS');
        $note = $amountDue > 0 ? "Fadlan bixi faraqa: \$$amountDue." : ($excessCredit > 0 ? "Waxaa jeebkaaga lagu celiyay \$$excessCredit oo baaqi ah." : 'Tikidkaaga cusub wuu diyaarsan yahay!');
        send_sms((string)$info['passenger_phone'], "$appName: Safarkaagii waa la beddelay! PNR cusub: {$info['pnr_code']}. Gaari: {$info['make_model']} ({$info['plate_number']}), Kursi #{$info['seat_number']}. Baxitaan: " . fmt_short_date((string)$info['departure_at']) . ". Ganaax: {$quote['penaltyPercent']}% (\${$quote['penaltyUsd']}). $note", 'TICKET_REBOOKED', (string)$info['id']);
        send_sms((string)$info['driver_phone'], "$appName: Rakaab loo soo wareejiyay gaarigaaga! {$info['passenger_name']} ({$info['passenger_phone']}), Kursi #{$info['seat_number']}, PNR: {$info['pnr_code']}.", 'DRIVER_REBOOKED_PASSENGER', (string)$info['id']);
    }

    return [
        'newTicket' => fetch_expanded_ticket($newTicketId),
        'quote' => $quote,
        'amountDue' => $amountDue,
        'excessCredit' => $excessCredit,
    ];
}

function run_reminder_sweep(): array {
    $released = release_expired_locks();
    $db = cafaas_db();
    $checkin = (int)get_setting_num('checkin_minutes_before', 45);
    $start = now_mysql();
    $end = gmdate('Y-m-d H:i:s', time() + 3600);
    $stmt = $db->prepare("
        SELECT tk.id, tk.pnr_code, tk.passenger_phone, tk.seat_number, tr.departure_at,
               r.origin_city, r.destination_city, r.pickup_point, v.plate_number,
               u.full_name AS driver_name, u.phone AS driver_phone
        FROM tickets tk
        JOIN trips tr ON tr.id = tk.trip_id
        JOIN routes r ON r.id = tr.route_id
        JOIN vehicles v ON v.id = tr.vehicle_id
        JOIN drivers d ON d.id = tr.driver_id
        JOIN users u ON u.id = d.user_id
        WHERE tk.status = 'CONFIRMED' AND tk.reminder_sent_at IS NULL
          AND tr.status IN ('scheduled', 'boarding', 'delayed')
          AND tr.departure_at BETWEEN ? AND ?
    ");
    $stmt->execute([$start, $end]);
    $due = $stmt->fetchAll();
    $sent = 0;
    $appName = get_setting('app_name', 'CAFAAS');
    foreach ($due as $tk) {
        send_sms((string)$tk['passenger_phone'], "$appName Xasuusin: Safarkaaga {$tk['origin_city']} -> {$tk['destination_city']} ({$tk['pnr_code']}, Kursi #{$tk['seat_number']}) wuxuu dhaqaaqayaa " . fmt_short_date((string)$tk['departure_at']) . ". Goobta: {$tk['pickup_point']}. Gaariga: {$tk['plate_number']}, Darawal: {$tk['driver_name']} {$tk['driver_phone']}. Fadlan is-diyaari $checkin daqiiqo ka hor!", 'DEPARTURE_REMINDER', (string)$tk['id']);
        $db->prepare('UPDATE tickets SET reminder_sent_at = ? WHERE id = ?')->execute([now_mysql(), $tk['id']]);
        $sent++;
    }
    return ['releasedLocks' => $released, 'remindersSent' => $sent];
}
