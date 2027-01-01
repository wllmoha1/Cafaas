import { getDb } from '../db/database.js';
import { config } from '../config.js';
import { roundMoney } from '../utils/crypto.js';

export type SettingValueType = 'string' | 'number' | 'boolean' | 'json';

export interface SettingDefinition {
  key: string;
  value: string;
  value_type: SettingValueType;
  category: 'brand' | 'apps' | 'rebooking' | 'booking' | 'payments' | 'sms' | 'whatsapp' | 'email' | 'terms';
  label_so: string;
  description_so: string;
}

export const DEFAULT_SETTINGS: SettingDefinition[] = [
  {
    key: 'app_name',
    value: 'CAFAAS',
    value_type: 'string',
    category: 'brand',
    label_so: 'Magaca App-ka',
    description_so: 'Magaca rasmiga ah ee nidaamka ee ka muuqda app-yada iyo SMS-yada.',
  },
  {
    key: 'tagline',
    value: 'Safarkaaga Gobollada Soomaaliya oo Fudud & Amni ah',
    value_type: 'string',
    category: 'brand',
    label_so: 'Hal-ku-dhegga Brand-ka',
    description_so: 'Qoraalka kooban ee ka hooseeya loogada CAFAAS.',
  },
  {
    key: 'support_phone',
    value: '+252615000100',
    value_type: 'string',
    category: 'brand',
    label_so: 'Lambarka Caawimaadda',
    description_so: 'Lambarka shacabka iyo darawaladu kala soo xiriiraan CAFAAS.',
  },
  {
    key: 'support_whatsapp',
    value: '+252615000100',
    value_type: 'string',
    category: 'brand',
    label_so: 'WhatsApp-ka CAFAAS',
    description_so: 'Lambarka WhatsApp ee lagala soo xiriiro xarunta CAFAAS.',
  },
  {
    key: 'support_email',
    value: 'support@cafaas.so',
    value_type: 'string',
    category: 'brand',
    label_so: 'Email-ka CAFAAS',
    description_so: 'Cinwaanka email-ka rasmiga ah ee taageerada.',
  },
  {
    key: 'office_address',
    value: 'KM4, Wadada Maka Al-Mukarama, Muqdisho, Soomaaliya',
    value_type: 'string',
    category: 'brand',
    label_so: 'Cinwaanka Xafiiska',
    description_so: 'Goobta ay xarunta CAFAAS ku taallo.',
  },
  {
    key: 'driver_onboarding_message',
    value:
      'Ku soo dhawoow CAFAAS! Haddii aad tahay darawal u kala goosha gobollada Soomaaliya, buuxi foomka diiwaangelinta oo la xiriir xarunta CAFAAS si kooxdeennu kuu xaqiijiso.',
    value_type: 'string',
    category: 'brand',
    label_so: 'Fariinta Soo Dhaweynta Darawalada',
    description_so: 'Fariinta u muuqata darawalka raba inuu ku biiro CAFAAS.',
  },
  {
    key: 'rebooking_addon_enabled',
    value: 'true',
    value_type: 'boolean',
    category: 'rebooking',
    label_so: 'U oggolow Doorashada Badalaadda Hore',
    description_so: 'Rakaabku ma ku darsan karaa caymiska/badalaadda tikidka markuu goosanayo?',
  },
  {
    key: 'rebooking_addon_fee_type',
    value: 'fixed',
    value_type: 'string',
    category: 'rebooking',
    label_so: 'Nooca Khidmada Badalaadda Hore (fixed/percent)',
    description_so: 'Mid go\'an (fixed = $) ama boqolley (percent = % qiimaha tikidka).',
  },
  {
    key: 'rebooking_addon_fee_value',
    value: '2',
    value_type: 'number',
    category: 'rebooking',
    label_so: 'Qiimaha Badalaadda Hore',
    description_so: 'Lacagta qofku ku darsanayo si uu u helo badalaad bilaash ah (0% ganaax).',
  },
  {
    key: 'no_show_penalty_percent',
    value: '20',
    value_type: 'number',
    category: 'rebooking',
    label_so: 'Ganaaxa Daahitaanka / Gaari Ka Tagidda (%)',
    description_so:
      'Haddii qofku uusan hore u dalban Badalaadda oo gaarigu ka tago, boqolleygan (default 20%) ayaa laga jarayaa.',
  },
  {
    key: 'driver_fault_penalty_percent',
    value: '0',
    value_type: 'number',
    category: 'rebooking',
    label_so: 'Ganaaxa Khaladka Darawalka (%)',
    description_so: 'Haddii darawalku baajiyo ama xumaado gaarigu (badanaa 0% bilaash).',
  },
  {
    key: 'early_change_hours',
    value: '4',
    value_type: 'number',
    category: 'rebooking',
    label_so: 'Saacadaha Beddelaadda Hore ee Bilaashka ah',
    description_so: 'Inta saac ee ka horreeya bixitaanka ee qofku si bilaash ah u beddelan karo.',
  },
  {
    key: 'rebook_window_hours',
    value: '48',
    value_type: 'number',
    category: 'rebooking',
    label_so: 'Mudada Xulashada Gaariga Kale (Saac)',
    description_so: 'Inta saac ee rakaabku haysto inuu gaari kale u wareego markuu gaarigu ka tago.',
  },
  {
    key: 'max_rebook_count',
    value: '1',
    value_type: 'number',
    category: 'rebooking',
    label_so: 'Tirada Beddelaadda Otomaatigga ah',
    description_so: 'Inta jeer ee qofku iskiis ugu beddeli karo tikidka (wax ka badan waa Admin).',
  },
  {
    key: 'grace_period_minutes',
    value: '10',
    value_type: 'number',
    category: 'rebooking',
    label_so: 'Daqiiqadaha Nasashada Brixitaanka',
    description_so: 'Daqiiqadaha ka dib dhaqaaqa ee darawalku calaamadeyn karo Maqan (No-Show).',
  },
  {
    key: 'commission_percent',
    value: '10',
    value_type: 'number',
    category: 'booking',
    label_so: 'Komishanka CAFAAS (%)',
    description_so: 'Boqolleyga CAFAAS ka qaadato tikid kasta oo la iibiyo.',
  },
  {
    key: 'seat_lock_minutes',
    value: '10',
    value_type: 'number',
    category: 'booking',
    label_so: 'Xiridda Kursiga (Daqiiqado)',
    description_so: 'Inta daqiiqo ee kursigu qofka ugu xiran yahay inta uu lacagta bixinayo.',
  },
  {
    key: 'checkin_minutes_before',
    value: '45',
    value_type: 'number',
    category: 'booking',
    label_so: 'Waqtiga Imaanshaha Boosteejada (Daqiiqado)',
    description_so: 'Inta daqiiqo ee ka horreeya dhaqaaqa ee rakaabka lagu amro inuu yimaado.',
  },
  {
    key: 'max_baggage_kg',
    value: '20',
    value_type: 'number',
    category: 'booking',
    label_so: 'Xadka Xamuulka Bilaashka ah (KG)',
    description_so: 'Miisaanka shandadda ee bilaashka ah qofkiiba.',
  },
  {
    key: 'default_ticket_terms',
    value:
      '1) Fadlan boosteejada ku soo gaar ugu yaraan 45 daqiiqo ka hor waqtiga dhaqaaqa.\n2) Soo qaado aqoonsi sax ah (ID/Teesaro) iyo lambarka taleefanka aad tikidka ku goosatay oo shaqeynaya.\n3) Xadka shandadda bilaashka ah waa 20 KG qofkiiba.\n4) Haddii aad ku darsatay "Badalaadda Hore", waxaad si bilaash ah (0% ganaax) ugu wareegi kartaa gaari kale.\n5) Haddii aadan hore u dalban Badalaadda oo gaarigu kaa tago, waxaa lagaa jarayaa ganaaxa nidaamka (default 20%) inta soo hartayna waxaad ku dooran kartaa gaari kale 48 saac gudahood.\n6) Haddii cillad ka timaado darawalka ama gaariga, waxaa laguu beddelayaa gaari kale oo bilaash ah ama 100% lacag-celin.',
    value_type: 'string',
    category: 'terms',
    label_so: 'Shuruudaha Rasmiga ah ee Tikidka',
    description_so: 'Qoraalka shuruudaha ee ka muuqda tikid kasta iyo xaqiijinta iibsiga.',
  },
  {
    key: 'payment_mode',
    value: config.payment.defaultMode,
    value_type: 'string',
    category: 'payments',
    label_so: 'Qaabka Lacag-bixinta (sandbox/live)',
    description_so: 'sandbox = tijaabo otomaatig ah; live = API dhab ah (WaafiPay / Mobile Money).',
  },
  {
    key: 'payment_flow_mode',
    value: 'ussd_direct',
    value_type: 'string',
    category: 'payments',
    label_so: 'Habka PIN-ka (ussd_direct / waafipay_push / sandbox)',
    description_so:
      'ussd_direct = toos u fur shaashadda PIN-ka adigoon lambarka qorin (tusaale *812*619232487*15#); waafipay_push = telecom PIN push toos ah oo Android & iOS ah; sandbox = xaqiijin degdeg ah.',
  },
  {
    key: 'payment_receiver_phone',
    value: '619232487',
    value_type: 'string',
    category: 'payments',
    label_so: 'Lambarka Lacagta Lagu Dirayo (CAFAAS Receiver)',
    description_so: 'Lambarka si otomaatig ah loogu gelinayo koodka USSD-ga si uusan rakaabku gacanta ugu qorin.',
  },
  {
    key: 'payment_receiver_name',
    value: 'CAFAAS',
    value_type: 'string',
    category: 'payments',
    label_so: 'Magaca Qofka/Shirkadda Lacagta Qaadaysa',
    description_so: 'Magaca u muuqanaya rakaabka kahor inta uusan PIN-ka gelin.',
  },
  {
    key: 'payment_ussd_templates',
    value: JSON.stringify({
      EVC_PLUS: '*712*{phone}*{amount}#',
      SOMNET: '*812*{phone}*{amount}#',
      ZAAD: '*880*{phone}*{amount}#',
      SAHAL: '*883*{phone}*{amount}#',
      EDAHAB: '*110*{phone}*{amount}#',
    }),
    value_type: 'json',
    category: 'payments',
    label_so: 'QAABKA KOODADKA USSD (Provider Templates)',
    description_so: 'JSON leh {phone} iyo {amount}: EVC_PLUS (Hormuud *712*), SOMNET (*812*), ZAAD (*880*), SAHAL (*883*), EDAHAB (*110*).',
  },
  {
    key: 'enabled_payment_providers',
    value: JSON.stringify(['EVC_PLUS', 'SOMNET', 'ZAAD', 'SAHAL', 'EDAHAB', 'WAAFIPAY']),
    value_type: 'json',
    category: 'payments',
    label_so: 'Adeegyada Lacag-bixinta ee Shaqeynaya',
    description_so: 'Liiska shirkadaha lacag-bixinta ee ka muuqda app-ka.',
  },
  {
    key: 'sms_mode',
    value: config.sms.defaultMode,
    value_type: 'string',
    category: 'sms',
    label_so: 'Qaabka Dirista SMS-ka',
    description_so:
      'sim_gateway = SIM Card-kaaga (CAFAAS SMS Gateway APK — $0/bil, toos!); textbee = TextBee Android SIM API; live = HTTP SMS Gateway shirkad; sandbox = tijaabo (Log kaliya).',
  },
  {
    key: 'sms_sender_id',
    value: config.sms.senderId,
    value_type: 'string',
    category: 'sms',
    label_so: 'Magaca Diraha SMS (Sender ID)',
    description_so: 'Magaca ka soo muuqanaya fariinta SMS-ka.',
  },
  {
    key: 'sms_otp_enabled',
    value: 'true',
    value_type: 'boolean',
    category: 'sms',
    label_so: 'Shid OTP-ga SMS-ka (SIM / Lambarka)',
    description_so: 'U oggolow isticmaalayaasha inay koodka OTP & Is-diiwaangelinta ku helaan SMS ahaan (SIM Card Gateway).',
  },
  {
    key: 'require_registration_otp',
    value: 'true',
    value_type: 'boolean',
    category: 'apps',
    label_so: 'Xaqiijinta OTP ee Is-diiwaangelinta (Qasab)',
    description_so: 'Qofku ma abuuri karo akoon cusub isagoon xaqiijin koodka OTP (WhatsApp, Email, ama SMS).',
  },
  {
    key: 'whatsapp_otp_enabled',
    value: 'true',
    value_type: 'boolean',
    category: 'whatsapp',
    label_so: 'Shid OTP-ga WhatsApp-ka',
    description_so: 'U dir koodadka OTP & Forgot Password WhatsApp ahaan.',
  },
  {
    key: 'whatsapp_sender_phone',
    value: config.whatsapp.senderPhone,
    value_type: 'string',
    category: 'whatsapp',
    label_so: 'Lambarka WhatsApp-ka Admin-ka',
    description_so: 'Lambarka rasmiga ah ee OTP-yada laga dirayo (default: +252619232487).',
  },
  {
    key: 'whatsapp_mode',
    value: config.whatsapp.defaultMode,
    value_type: 'string',
    category: 'whatsapp',
    label_so: 'Habka Dirista WhatsApp',
    description_so:
      'embedded_qr = 24/7 Cloud QR (server-ka dhexdiisa — PC-gu xitaa haddii uu dansan yahay, $0/bil); admin_queue = Desktop Sender (PC) ama 1-tap; greenapi / ultramsg / evolution = QR-linked gateway; cloud_api = Meta Cloud API; webhook = gateway kale.',
  },
  {
    key: 'email_otp_enabled',
    value: 'true',
    value_type: 'boolean',
    category: 'email',
    label_so: 'Shid OTP-ga Email-ka',
    description_so: 'U oggolow isticmaalayaasha inay koodka OTP & Forgot Password ku helaan Email ahaan.',
  },
  {
    key: 'email_mode',
    value: config.email.defaultMode,
    value_type: 'string',
    category: 'email',
    label_so: 'Habka Dirista Email-ka',
    description_so:
      'webhook = Gmail-kaaga toos u isticmaal (Google Apps Script HTTPS, 0 akoon cusub, 100/maalin bilaash); brevo = Brevo API (300/maalin bilaash); resend = Resend API (3,000/bil bilaash); smtp = SMTP (Pro / Desktop); admin_queue = Desktop Sender PC.',
  },
  {
    key: 'email_from',
    value: config.email.from,
    value_type: 'string',
    category: 'email',
    label_so: 'Cinwaanka Diraha Email-ka (From)',
    description_so: 'Tusaale: CAFAAS <noreply@cafaas.so> ama email-ka Gmail ee la xaqiijiyay.',
  },
  {
    key: 'app_version',
    value: '2.0.0',
    value_type: 'string',
    category: 'apps',
    label_so: 'Nooca App-ka (Version)',
    description_so: 'Nooca cusub ee ka muuqanaya bogga soo dejinta (Download Portal).',
  },
  {
    key: 'passenger_apk_url',
    value: '/downloads/CAFAAS-Passenger.apk',
    value_type: 'string',
    category: 'apps',
    label_so: 'Link-ga APK-ga Rakaabka (Passenger)',
    description_so: 'URL toos ah oo laga soo dejiyo CAFAAS-Passenger.apk (tusaale GitHub Release, Drive, ama /downloads/CAFAAS-Passenger.apk).',
  },
  {
    key: 'driver_apk_url',
    value: '/downloads/CAFAAS-Driver.apk',
    value_type: 'string',
    category: 'apps',
    label_so: 'Link-ga APK-ga Darawalka (Driver)',
    description_so: 'URL toos ah oo laga soo dejiyo CAFAAS-Driver.apk (tusaale GitHub Release, Drive, ama /downloads/CAFAAS-Driver.apk).',
  },
];

export function ensureDefaultSettings(): void {
  const db = getDb();
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO system_settings
      (key, value, value_type, category, label_so, description_so, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const now = new Date().toISOString();
  for (const s of DEFAULT_SETTINGS) {
    stmt.run(s.key, s.value, s.value_type, s.category, s.label_so, s.description_so, now);
  }
}

export interface SettingRow {
  key: string;
  value: string;
  value_type: SettingValueType;
  category: string;
  label_so: string;
  description_so: string | null;
  updated_by: string | null;
  updated_at: string;
}

export function listAllSettings(): SettingRow[] {
  ensureDefaultSettings();
  const db = getDb();
  return db
    .prepare('SELECT * FROM system_settings ORDER BY category, key')
    .all() as unknown as SettingRow[];
}

export function getSettingRaw(key: string): string | undefined {
  ensureDefaultSettings();
  const db = getDb();
  const row = db
    .prepare('SELECT value FROM system_settings WHERE key = ?')
    .get(key) as { value: string } | undefined;
  return row?.value;
}

export function getSettingString(key: string, fallback = ''): string {
  return getSettingRaw(key) ?? fallback;
}

export function getSettingNumber(key: string, fallback = 0): number {
  const raw = getSettingRaw(key);
  if (raw === undefined) return fallback;
  const num = Number(raw);
  return Number.isFinite(num) ? num : fallback;
}

export function getSettingBoolean(key: string, fallback = false): boolean {
  const raw = getSettingRaw(key);
  if (raw === undefined) return fallback;
  return raw === 'true' || raw === '1';
}

export function getSettingJson<T>(key: string, fallback: T): T {
  const raw = getSettingRaw(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function computeRebookingAddonFee(baseFareUsd: number): number {
  const enabled = getSettingBoolean('rebooking_addon_enabled', true);
  if (!enabled) return 0;
  const feeType = getSettingString('rebooking_addon_fee_type', 'fixed');
  const feeValue = Math.max(0, getSettingNumber('rebooking_addon_fee_value', 2));
  if (feeType === 'percent') {
    return roundMoney((baseFareUsd * feeValue) / 100);
  }
  return roundMoney(feeValue);
}

export function updateSetting(
  key: string,
  value: unknown,
  updatedBy?: string | null,
): SettingRow {
  ensureDefaultSettings();
  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM system_settings WHERE key = ?')
    .get(key) as SettingRow | undefined;

  const stringValue =
    typeof value === 'string'
      ? value
      : typeof value === 'object'
        ? JSON.stringify(value)
        : String(value);

  const now = new Date().toISOString();
  if (existing) {
    if (existing.value_type === 'number') {
      const n = Number(stringValue);
      if (!Number.isFinite(n) || n < 0) {
        throw new Error(`Qiimaha "${key}" waa inuu noqdaa tiro sax ah (>= 0).`);
      }
      if (key.endsWith('_percent') && n > 100) {
        throw new Error(`Boqolleyda "${key}" kama badnaan karto 100%.`);
      }
    }
    db.prepare(
      'UPDATE system_settings SET value = ?, updated_by = ?, updated_at = ? WHERE key = ?',
    ).run(stringValue, updatedBy ?? null, now, key);
  } else {
    db.prepare(
      `INSERT INTO system_settings (key, value, value_type, category, label_so, description_so, updated_by, updated_at)
       VALUES (?, ?, 'string', 'custom', ?, '', ?, ?)`,
    ).run(key, stringValue, key, updatedBy ?? null, now);
  }

  return db
    .prepare('SELECT * FROM system_settings WHERE key = ?')
    .get(key) as unknown as SettingRow;
}

export function getPublicConfig() {
  ensureDefaultSettings();
  return {
    appName: getSettingString('app_name', 'CAFAAS'),
    tagline: getSettingString('tagline'),
    supportPhone: getSettingString('support_phone'),
    supportWhatsapp: getSettingString('support_whatsapp'),
    supportEmail: getSettingString('support_email'),
    officeAddress: getSettingString('office_address'),
    driverOnboardingMessage: getSettingString('driver_onboarding_message'),
    rebooking: {
      addonEnabled: getSettingBoolean('rebooking_addon_enabled', true),
      addonFeeType: getSettingString('rebooking_addon_fee_type', 'fixed'),
      addonFeeValue: getSettingNumber('rebooking_addon_fee_value', 2),
      noShowPenaltyPercent: getSettingNumber('no_show_penalty_percent', 20),
      driverFaultPenaltyPercent: getSettingNumber('driver_fault_penalty_percent', 0),
      earlyChangeHours: getSettingNumber('early_change_hours', 4),
      rebookWindowHours: getSettingNumber('rebook_window_hours', 48),
      maxRebookCount: getSettingNumber('max_rebook_count', 1),
      gracePeriodMinutes: getSettingNumber('grace_period_minutes', 10),
    },
    booking: {
      commissionPercent: getSettingNumber('commission_percent', 10),
      seatLockMinutes: getSettingNumber('seat_lock_minutes', 10),
      checkinMinutesBefore: getSettingNumber('checkin_minutes_before', 45),
      maxBaggageKg: getSettingNumber('max_baggage_kg', 20),
    },
    defaultTicketTerms: getSettingString('default_ticket_terms'),
    paymentMode: getSettingString('payment_mode', 'sandbox'),
    paymentFlowMode: getSettingString('payment_flow_mode', 'ussd_direct'),
    paymentReceiverPhone: getSettingString('payment_receiver_phone', '619232487'),
    paymentReceiverName: getSettingString('payment_receiver_name', 'CAFAAS'),
    paymentUssdTemplates: getSettingJson<Record<string, string>>('payment_ussd_templates', {
      EVC_PLUS: '*712*{phone}*{amount}#',
      SOMNET: '*812*{phone}*{amount}#',
      ZAAD: '*880*{phone}*{amount}#',
      SAHAL: '*883*{phone}*{amount}#',
      EDAHAB: '*110*{phone}*{amount}#',
    }),
    enabledPaymentProviders: getSettingJson<string[]>('enabled_payment_providers', [
      'EVC_PLUS',
      'SOMNET',
      'ZAAD',
      'SAHAL',
      'EDAHAB',
      'WAAFIPAY',
    ]),
    smsMode: getSettingString('sms_mode', 'sandbox'),
    smsOtpEnabled: getSettingBoolean('sms_otp_enabled', true),
    whatsappOtpEnabled: getSettingBoolean('whatsapp_otp_enabled', true),
    whatsappSenderPhone: getSettingString('whatsapp_sender_phone', config.whatsapp.senderPhone),
    whatsappMode: getSettingString('whatsapp_mode', config.whatsapp.defaultMode),
    emailOtpEnabled: getSettingBoolean('email_otp_enabled', true),
    emailMode: getSettingString('email_mode', config.email.defaultMode),
    registrationOtpRequired: getSettingBoolean('require_registration_otp', true),
    appVersion: getSettingString('app_version', '2.0.0'),
    passengerApkUrl: getSettingString('passenger_apk_url', '/downloads/CAFAAS-Passenger.apk'),
    driverApkUrl: getSettingString('driver_apk_url', '/downloads/CAFAAS-Driver.apk'),
  };
}
