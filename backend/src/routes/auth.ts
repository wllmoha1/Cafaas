import { Router } from 'express';
import { z } from 'zod';
import { getDb, withTransaction, writeAuditLog } from '../db/database.js';
import {
  generateOtpCode,
  hashPassword,
  normalizePhone,
  randomId,
  sha256,
  signJwt,
  verifyPassword,
} from '../utils/crypto.js';
import { requireAuth } from '../middleware/auth.js';
import { getSettingBoolean, getSettingString } from '../services/settings.js';
import { sendSms } from '../services/sms.js';
import {
  getWhatsappSenderPhone,
  scrubPendingWhatsappOtps,
  sendWhatsAppNotice,
  sendWhatsAppOtp,
} from '../services/whatsapp.js';
import { config } from '../config.js';

export const authRouter = Router();

const requestOtpSchema = z.object({
  phone: z.string().min(6).max(24),
  purpose: z.enum(['login', 'driver_register', 'reset_password']).default('login'),
  channel: z.enum(['whatsapp', 'sms']).default('whatsapp'),
});

authRouter.post('/request-otp', async (req, res) => {
  const parsed = requestOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Fadlan geli lambar taleefan oo sax ah.' });
    return;
  }

  const phone = normalizePhone(parsed.data.phone);
  const code = generateOtpCode();
  const db = getDb();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 10 * 60_000).toISOString();

  db.prepare(
    `INSERT INTO otp_codes (id, phone, code_hash, purpose, expires_at, attempts, created_at)
     VALUES (?, ?, ?, ?, ?, 0, ?)`,
  ).run(randomId(), phone, sha256(code), parsed.data.purpose, expiresAt, now.toISOString());

  const existingUser = db
    .prepare('SELECT full_name FROM users WHERE phone = ?')
    .get(phone) as { full_name: string } | undefined;

  const appName = getSettingString('app_name', 'CAFAAS');
  const waEnabled = getSettingBoolean('whatsapp_otp_enabled', true);
  const useWhatsapp = parsed.data.channel === 'whatsapp' && waEnabled;
  const senderPhone = getWhatsappSenderPhone();
  let deliveryMode = 'sms';

  if (useWhatsapp) {
    const waRow = await sendWhatsAppOtp({
      toPhone: phone,
      recipientName: existingUser?.full_name ?? null,
      code,
      purpose: parsed.data.purpose,
      expiresMinutes: 10,
    });
    deliveryMode = waRow.delivery_mode;
    // Also mirror a masked audit entry into sms_logs (no plaintext OTP leaked)
    await sendSms({
      toPhone: phone,
      template: 'OTP_WHATSAPP_LOG',
      message: `${appName}: Koodka OTP waxaa loogu diray WhatsApp (${senderPhone}) -> ${phone} [${waRow.otp_masked ?? '••••••'}].`,
    });
  } else {
    await sendSms({
      toPhone: phone,
      template: 'OTP_LOGIN',
      message: `${appName}: Koodkaaga xaqiijinta (OTP) waa ${code}. Wuxuu dhacayaa 10 daqiiqo gudahood. Ha la wadaagin qof kale.`,
    });
  }

  res.json({
    ok: true,
    phone,
    channel: useWhatsapp ? 'whatsapp' : 'sms',
    senderPhone: useWhatsapp ? senderPhone : undefined,
    deliveryMode,
    message: useWhatsapp
      ? `Koodka OTP waxaa lagaaga soo dirayaa WhatsApp-ka CAFAAS (${senderPhone}). Fadlan hubi fariimaha WhatsApp-kaaga.`
      : 'Koodka OTP waxaa laguu soo diray SMS ahaan.',
    // Expose OTP only outside production so local testing works immediately
    ...(config.isProduction ? {} : { sandboxOtp: code }),
  });
});

// ── Forgot Password & Reset Password via WhatsApp OTP (+252619232487) ──
const forgotPasswordSchema = z.object({
  phone: z.string().min(6).max(24),
  channel: z.enum(['whatsapp', 'sms']).default('whatsapp'),
});

authRouter.post('/forgot-password', async (req, res) => {
  const parsed = forgotPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Fadlan geli lambar taleefan oo sax ah.' });
    return;
  }
  const phone = normalizePhone(parsed.data.phone);
  const db = getDb();
  const user = db
    .prepare('SELECT id, full_name, phone, is_active FROM users WHERE phone = ?')
    .get(phone) as
    | { id: string; full_name: string; phone: string; is_active: number }
    | undefined;

  if (!user) {
    res.status(404).json({ error: 'Lambarkan kuma diiwaangashana nidaamka CAFAAS.' });
    return;
  }
  if (!user.is_active) {
    res.status(403).json({ error: 'Akoonkan waa la xiray. La xiriir maamulka CAFAAS.' });
    return;
  }

  const code = generateOtpCode();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 10 * 60_000).toISOString();

  db.prepare(
    `INSERT INTO otp_codes (id, phone, code_hash, purpose, expires_at, attempts, created_at)
     VALUES (?, ?, ?, 'reset_password', ?, 0, ?)`,
  ).run(randomId(), phone, sha256(code), expiresAt, now.toISOString());

  const appName = getSettingString('app_name', 'CAFAAS');
  const senderPhone = getWhatsappSenderPhone();
  const useWhatsapp =
    parsed.data.channel === 'whatsapp' && getSettingBoolean('whatsapp_otp_enabled', true);
  let deliveryMode = 'sms';

  if (useWhatsapp) {
    const waRow = await sendWhatsAppOtp({
      toPhone: phone,
      recipientName: user.full_name,
      code,
      purpose: 'reset_password',
      expiresMinutes: 10,
    });
    deliveryMode = waRow.delivery_mode;
    await sendSms({
      toPhone: phone,
      template: 'FORGOT_PASSWORD_WHATSAPP_LOG',
      message: `${appName}: Codsiga dib-u-dejinta password-ka — OTP waxaa loogu diray WhatsApp (${senderPhone}) -> ${phone}.`,
    });
  } else {
    await sendSms({
      toPhone: phone,
      template: 'FORGOT_PASSWORD_OTP',
      message: `${appName}: Koodka dib-u-dejinta furahaaga sirta ah waa ${code}. Wuxuu dhacayaa 10 daqiiqo gudahood.`,
    });
  }

  writeAuditLog({
    actorUserId: user.id,
    actorRole: 'system',
    action: 'FORGOT_PASSWORD_OTP_REQUESTED',
    entityType: 'user',
    entityId: user.id,
    details: { channel: useWhatsapp ? 'whatsapp' : 'sms', deliveryMode, senderPhone },
  });

  res.json({
    ok: true,
    phone,
    channel: useWhatsapp ? 'whatsapp' : 'sms',
    senderPhone: useWhatsapp ? senderPhone : undefined,
    deliveryMode,
    message: useWhatsapp
      ? `Koodka OTP waxaa lagaaga soo dirayaa WhatsApp-ka CAFAAS (${senderPhone}). Fadlan hubi WhatsApp-kaaga oo gali koodka 6-da lambar ah.`
      : 'Koodka OTP waxaa laguu soo diray SMS ahaan.',
    ...(config.isProduction ? {} : { sandboxOtp: code }),
  });
});

const resetPasswordSchema = z.object({
  phone: z.string().min(6).max(24),
  code: z.string().length(6),
  newPassword: z.string().min(6).max(100),
});

authRouter.post('/reset-password', async (req, res) => {
  const parsed = resetPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Fadlan geli lambarka, koodka OTP (6 lambar), iyo furaha cusub (min 6 xaraf).',
    });
    return;
  }
  const phone = normalizePhone(parsed.data.phone);
  const db = getDb();
  const nowIso = new Date().toISOString();

  const otp = db
    .prepare(
      `SELECT * FROM otp_codes
       WHERE phone = ? AND purpose = 'reset_password' AND verified_at IS NULL
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(phone) as
    | { id: string; code_hash: string; expires_at: string; attempts: number }
    | undefined;

  if (!otp) {
    res.status(400).json({ error: 'Codsi OTP ah lama helin. Fadlan mar kale codso kood cusub.' });
    return;
  }
  if (otp.attempts >= 5) {
    res.status(429).json({ error: 'Isku-dayo badan. Fadlan codso kood OTP cusub.' });
    return;
  }
  if (otp.expires_at < nowIso) {
    res.status(400).json({ error: 'Koodka OTP wuu dhacay. Fadlan codso mid cusub.' });
    return;
  }
  if (otp.code_hash !== sha256(parsed.data.code)) {
    db.prepare('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?').run(otp.id);
    res.status(400).json({ error: 'Koodka OTP ma saxna.' });
    return;
  }

  const user = db
    .prepare('SELECT id, full_name, role, is_active FROM users WHERE phone = ?')
    .get(phone) as
    | { id: string; full_name: string; role: string; is_active: number }
    | undefined;

  if (!user || !user.is_active) {
    res.status(403).json({ error: 'Akoonkan waa la xiray ama lama helin.' });
    return;
  }

  db.prepare('UPDATE otp_codes SET verified_at = ? WHERE id = ?').run(nowIso, otp.id);
  db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
    hashPassword(parsed.data.newPassword),
    nowIso,
    user.id,
  );
  scrubPendingWhatsappOtps(phone, 'reset_password');

  writeAuditLog({
    actorUserId: user.id,
    actorRole: user.role,
    action: 'PASSWORD_RESET_VIA_OTP',
    entityType: 'user',
    entityId: user.id,
  });

  const appName = getSettingString('app_name', 'CAFAAS');
  await sendWhatsAppNotice({
    toPhone: phone,
    recipientName: user.full_name,
    purpose: 'password_changed_notice',
    message: `${appName}: Furahaaga sirta ah si guul ah ayaa loo beddelay. Haddii aadan adigu samayn, isla markiiba la xiriir maamulka CAFAAS.`,
  });

  res.json({
    ok: true,
    message: 'Furahaaga sirta ah si guul ah ayaa loo beddelay! Hadda waad ku soo gali kartaa.',
  });
});

const verifyOtpSchema = z.object({
  phone: z.string().min(6).max(24),
  code: z.string().length(6),
  fullName: z.string().min(2).max(120).optional(),
});

authRouter.post('/verify-otp', (req, res) => {
  const parsed = verifyOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Fadlan geli lambarka iyo koodka 6-lambar ah.' });
    return;
  }

  const phone = normalizePhone(parsed.data.phone);
  const db = getDb();
  const nowIso = new Date().toISOString();

  const otp = db
    .prepare(
      `SELECT * FROM otp_codes
       WHERE phone = ? AND verified_at IS NULL
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(phone) as
    | { id: string; code_hash: string; expires_at: string; attempts: number }
    | undefined;

  if (!otp) {
    res.status(400).json({ error: 'Kood OTP ah lama helin. Fadlan codso mid cusub.' });
    return;
  }
  if (otp.attempts >= 5) {
    res.status(429).json({ error: 'Isku-dayo badan. Fadlan codso kood OTP cusub.' });
    return;
  }
  if (otp.expires_at < nowIso) {
    res.status(400).json({ error: 'Koodka OTP wuu dhacay. Fadlan codso mid cusub.' });
    return;
  }
  if (otp.code_hash !== sha256(parsed.data.code)) {
    db.prepare('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?').run(otp.id);
    res.status(400).json({ error: 'Koodka OTP ma saxna.' });
    return;
  }

  db.prepare('UPDATE otp_codes SET verified_at = ? WHERE id = ?').run(nowIso, otp.id);

  let user = db.prepare('SELECT * FROM users WHERE phone = ?').get(phone) as
    | {
        id: string;
        phone: string;
        full_name: string;
        email: string | null;
        role: 'passenger' | 'driver' | 'admin';
        credit_balance: number;
        is_active: number;
      }
    | undefined;

  if (!user) {
    const newUserId = randomId();
    const displayName = parsed.data.fullName?.trim() || 'Rakaab CAFAAS';
    db.prepare(
      `INSERT INTO users (id, phone, full_name, role, credit_balance, language, is_active, created_at, updated_at)
       VALUES (?, ?, ?, 'passenger', 0, 'so', 1, ?, ?)`,
    ).run(newUserId, phone, displayName, nowIso, nowIso);
    user = db.prepare('SELECT * FROM users WHERE id = ?').get(newUserId) as typeof user;
  }

  if (!user || !user.is_active) {
    res.status(403).json({ error: 'Akoonkan waa la xayiray.' });
    return;
  }

  const driver = db
    .prepare('SELECT * FROM drivers WHERE user_id = ?')
    .get(user.id) as Record<string, unknown> | undefined;

  const token = signJwt({
    sub: user.id,
    role: user.role,
    phone: user.phone,
    name: user.full_name,
  });

  res.json({
    token,
    user: {
      id: user.id,
      phone: user.phone,
      fullName: user.full_name,
      email: user.email,
      role: user.role,
      creditBalance: user.credit_balance,
      driverProfile: driver ?? null,
    },
  });
});

const registerSchema = z.object({
  phone: z.string().min(6).max(24),
  fullName: z.string().min(2).max(120),
  password: z.string().min(6).max(100),
  email: z.string().email().optional().or(z.literal('')),
});

authRouter.post('/register', async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Xogta is-diwaangelinta ma dhammeystirna.' });
    return;
  }
  const phone = normalizePhone(parsed.data.phone);
  const db = getDb();
  const exists = db.prepare('SELECT id FROM users WHERE phone = ?').get(phone);
  if (exists) {
    res.status(409).json({ error: 'Lambarkan horay ayaa loo diiwaangeliyay.' });
    return;
  }
  const id = randomId();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO users (id, phone, full_name, email, password_hash, role, credit_balance, language, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'passenger', 0, 'so', 1, ?, ?)`,
  ).run(
    id,
    phone,
    parsed.data.fullName.trim(),
    parsed.data.email || null,
    hashPassword(parsed.data.password),
    now,
    now,
  );

  await sendSms({
    toPhone: phone,
    template: 'WELCOME',
    message: `Ku soo dhawoow ${getSettingString('app_name', 'CAFAAS')}, ${parsed.data.fullName.trim()}! Hadda waad raadin kartaa safarada gobollada oo tikidkaaga si fudud u goosan kartaa.`,
  });

  const token = signJwt({ sub: id, role: 'passenger', phone, name: parsed.data.fullName.trim() });
  res.status(201).json({
    token,
    user: {
      id,
      phone,
      fullName: parsed.data.fullName.trim(),
      email: parsed.data.email || null,
      role: 'passenger',
      creditBalance: 0,
      driverProfile: null,
    },
  });
});

const loginSchema = z.object({
  phone: z.string().min(6).max(24),
  password: z.string().min(1),
});

authRouter.post('/login', (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Fadlan geli lambarka taleefanka iyo furaha sirta ah.' });
    return;
  }
  const phone = normalizePhone(parsed.data.phone);
  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE phone = ?').get(phone) as
    | {
        id: string;
        phone: string;
        full_name: string;
        email: string | null;
        password_hash: string | null;
        role: 'passenger' | 'driver' | 'admin';
        credit_balance: number;
        is_active: number;
      }
    | undefined;

  if (!user || !user.password_hash || !verifyPassword(parsed.data.password, user.password_hash)) {
    res.status(401).json({ error: 'Lambarka taleefanka ama furaha sirta ah ma saxna.' });
    return;
  }
  if (!user.is_active) {
    res.status(403).json({ error: 'Akoonkan waa la xiray.' });
    return;
  }

  const driver = db
    .prepare('SELECT * FROM drivers WHERE user_id = ?')
    .get(user.id) as Record<string, unknown> | undefined;

  const token = signJwt({
    sub: user.id,
    role: user.role,
    phone: user.phone,
    name: user.full_name,
  });

  res.json({
    token,
    user: {
      id: user.id,
      phone: user.phone,
      fullName: user.full_name,
      email: user.email,
      role: user.role,
      creditBalance: user.credit_balance,
      driverProfile: driver ?? null,
    },
  });
});

// Self-service Driver Registration + Contact CAFAAS directly from app!
const driverApplySchema = z.object({
  fullName: z.string().min(2).max(120),
  phone: z.string().min(6).max(24),
  password: z.string().min(6).max(100),
  nationalId: z.string().min(3).max(80),
  licenseNo: z.string().min(3).max(80),
  city: z.string().min(2).max(80),
  experienceYears: z.coerce.number().int().min(0).max(60).default(1),
  plateNumber: z.string().min(2).max(40).optional(),
  vehicleType: z.string().min(2).max(40).optional(),
  makeModel: z.string().min(2).max(120).optional(),
  totalSeats: z.coerce.number().int().min(1).max(80).optional(),
  contactMessage: z.string().max(1000).optional(),
});

authRouter.post('/driver-register', async (req, res) => {
  const parsed = driverApplySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Fadlan buuxi dhammaan xogta darawalka ee loo baahan yahay.',
      details: parsed.error.flatten(),
    });
    return;
  }

  const data = parsed.data;
  const phone = normalizePhone(data.phone);
  const db = getDb();
  const now = new Date().toISOString();

  let out: { userId: string; driverId: string };
  try {
    out = withTransaction(() => {
      let existingUser = db.prepare('SELECT id, role FROM users WHERE phone = ?').get(phone) as
        | { id: string; role: string }
        | undefined;
      let userId: string;

      if (existingUser) {
        const existingDriver = db
          .prepare('SELECT id FROM drivers WHERE user_id = ?')
          .get(existingUser.id) as { id: string } | undefined;
        if (existingDriver) {
          throw new Error('Lambarkan horay ayuu codsi darawalnimo ugu soo diray CAFAAS.');
        }
        userId = existingUser.id;
        db.prepare(
          `UPDATE users SET full_name = ?, role = 'driver', password_hash = ?, updated_at = ? WHERE id = ?`,
        ).run(data.fullName.trim(), hashPassword(data.password), now, userId);
      } else {
        userId = randomId();
        db.prepare(
          `INSERT INTO users (id, phone, full_name, password_hash, role, credit_balance, language, is_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'driver', 0, 'so', 1, ?, ?)`,
        ).run(userId, phone, data.fullName.trim(), hashPassword(data.password), now, now);
      }

      const driverId = randomId();
      db.prepare(
        `INSERT INTO drivers (id, user_id, status, national_id, license_no, city, experience_years, contact_message, rating_avg, total_trips, earnings_balance, created_at, updated_at)
         VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, 5.0, 0, 0, ?, ?)`,
      ).run(
        driverId,
        userId,
        data.nationalId.trim(),
        data.licenseNo.trim(),
        data.city.trim(),
        data.experienceYears,
        data.contactMessage?.trim() ?? null,
        now,
        now,
      );

      if (data.plateNumber && data.makeModel && data.totalSeats) {
        db.prepare(
          `INSERT INTO vehicles (id, driver_id, plate_number, vehicle_type, make_model, total_seats, features_json, is_active, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
        ).run(
          randomId(),
          driverId,
          data.plateNumber.trim().toUpperCase(),
          data.vehicleType?.trim() || 'Hiace',
          data.makeModel.trim(),
          data.totalSeats,
          JSON.stringify(['AC']),
          now,
        );
      }

      if (data.contactMessage?.trim()) {
        db.prepare(
          `INSERT INTO driver_contact_messages (id, user_id, driver_id, sender_name, sender_phone, subject, message, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
        ).run(
          randomId(),
          userId,
          driverId,
          data.fullName.trim(),
          phone,
          'Codsi Ku-biirista Darawalada CAFAAS',
          data.contactMessage.trim(),
          now,
          now,
        );
      }

      writeAuditLog({
        actorUserId: userId,
        actorRole: 'driver',
        action: 'DRIVER_APPLIED',
        entityType: 'driver',
        entityId: driverId,
        details: { phone, city: data.city, plateNumber: data.plateNumber ?? null },
      });

      return { userId, driverId };
    });
  } catch (err) {
    res.status(409).json({
      error: err instanceof Error ? err.message : 'Codsiga lama kaydin karin.',
    });
    return;
  }

  const supportPhone = getSettingString('support_phone');
  await sendSms({
    toPhone: phone,
    template: 'DRIVER_APPLICATION_RECEIVED',
    message: `${getSettingString('app_name', 'CAFAAS')}: Codsigaaga darawalnimada waa la helay! Kooxda CAFAAS way kula soo xiriiri doontaa si loo xaqiijiyo. Wixii degdeg ah wac: ${supportPhone}.`,
  });

  const token = signJwt({
    sub: out.userId,
    role: 'driver',
    phone,
    name: data.fullName.trim(),
  });

  res.status(201).json({
    token,
    driverId: out.driverId,
    status: 'pending',
    message:
      'Codsigaagii si guul ah ayaa loo diray CAFAAS! Kooxda maamulka ayaa kula soo xiriiri doonta si ay kuugu ansixiso.',
    contact: {
      phone: supportPhone,
      whatsapp: getSettingString('support_whatsapp'),
      email: getSettingString('support_email'),
    },
  });
});

// Public "Contact CAFAAS" message endpoint for prospective drivers or passengers
const contactSchema = z.object({
  senderName: z.string().min(2).max(120),
  senderPhone: z.string().min(6).max(24),
  subject: z.string().min(2).max(160).default('La-xiriirka CAFAAS'),
  message: z.string().min(4).max(1500),
});

authRouter.post('/contact-cafaas', async (req, res) => {
  const parsed = contactSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Fadlan buuxi magaca, taleefanka, iyo fariinta.' });
    return;
  }
  const db = getDb();
  const id = randomId();
  const now = new Date().toISOString();
  const phone = normalizePhone(parsed.data.senderPhone);
  db.prepare(
    `INSERT INTO driver_contact_messages (id, sender_name, sender_phone, subject, message, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'open', ?, ?)`,
  ).run(id, parsed.data.senderName.trim(), phone, parsed.data.subject.trim(), parsed.data.message.trim(), now, now);

  await sendSms({
    toPhone: phone,
    template: 'CONTACT_RECEIVED',
    message: `${getSettingString('app_name', 'CAFAAS')}: Fariintaada waa nala soo gaarsiiyay. Xarunta CAFAAS way kula soo xiriiri doontaa dhowaan.`,
  });

  res.status(201).json({
    id,
    message: 'Fariintaada si guul ah ayaa loogu diray CAFAAS.',
  });
});

authRouter.get('/me', requireAuth, (req, res) => {
  const db = getDb();
  const user = db
    .prepare(
      'SELECT id, phone, full_name, email, role, credit_balance, language, is_active, created_at FROM users WHERE id = ?',
    )
    .get(req.authUser!.sub) as Record<string, unknown> | undefined;

  if (!user) {
    res.status(404).json({ error: 'Isticmaalaha lama helin.' });
    return;
  }

  const driverProfile = db
    .prepare('SELECT * FROM drivers WHERE user_id = ?')
    .get(req.authUser!.sub) as Record<string, unknown> | undefined;

  res.json({
    id: user.id,
    phone: user.phone,
    fullName: user.full_name,
    email: user.email,
    role: user.role,
    creditBalance: user.credit_balance,
    language: user.language,
    driverProfile: driverProfile ?? null,
  });
});

// Update logged-in user's profile (persisted directly to database)
const updateProfileSchema = z.object({
  fullName: z.string().min(2).max(120).optional(),
  email: z.string().email().optional().or(z.literal('')),
  language: z.enum(['so', 'en', 'ar']).optional(),
});

authRouter.patch('/me', requireAuth, (req, res) => {
  const parsed = updateProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Xogta profile-ka ma saxna.' });
    return;
  }
  const db = getDb();
  const current = db.prepare('SELECT * FROM users WHERE id = ?').get(req.authUser!.sub) as
    | { id: string; full_name: string; email: string | null; language: string; role: string; phone: string; credit_balance: number }
    | undefined;
  if (!current) {
    res.status(404).json({ error: 'Isticmaalaha lama helin.' });
    return;
  }
  const newName = parsed.data.fullName?.trim() || current.full_name;
  const newEmail =
    parsed.data.email === undefined ? current.email : parsed.data.email.trim() || null;
  const newLang = parsed.data.language ?? current.language;
  const now = new Date().toISOString();
  db.prepare(
    'UPDATE users SET full_name = ?, email = ?, language = ?, updated_at = ? WHERE id = ?',
  ).run(newName, newEmail, newLang, now, current.id);

  writeAuditLog({
    actorUserId: current.id,
    actorRole: current.role,
    action: 'PROFILE_UPDATED',
    entityType: 'user',
    entityId: current.id,
    details: { fullName: newName, email: newEmail, language: newLang },
  });

  const driverProfile = db
    .prepare('SELECT * FROM drivers WHERE user_id = ?')
    .get(current.id) as Record<string, unknown> | undefined;

  res.json({
    id: current.id,
    phone: current.phone,
    fullName: newName,
    email: newEmail,
    role: current.role,
    creditBalance: current.credit_balance,
    language: newLang,
    driverProfile: driverProfile ?? null,
  });
});

// Change password (verifies old password and stores new salted scrypt hash)
const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(6).max(100),
});

authRouter.post('/change-password', requireAuth, (req, res) => {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Furaha sirta ah ee cusub waa inuu ugu yaraan 6 xaraf noqdaa.' });
    return;
  }
  const db = getDb();
  const user = db
    .prepare('SELECT id, role, password_hash FROM users WHERE id = ?')
    .get(req.authUser!.sub) as
    | { id: string; role: string; password_hash: string | null }
    | undefined;
  if (!user) {
    res.status(404).json({ error: 'Isticmaalaha lama helin.' });
    return;
  }
  if (user.password_hash && !verifyPassword(parsed.data.currentPassword, user.password_hash)) {
    res.status(401).json({ error: 'Furaha sirta ah ee hadda ma saxna.' });
    return;
  }
  db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
    hashPassword(parsed.data.newPassword),
    new Date().toISOString(),
    user.id,
  );
  writeAuditLog({
    actorUserId: user.id,
    actorRole: user.role,
    action: 'PASSWORD_CHANGED',
    entityType: 'user',
    entityId: user.id,
  });
  res.json({ ok: true, message: 'Furaha sirta ah si guul ah ayaa loo beddelay.' });
});
