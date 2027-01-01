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
  verifyJwt,
  verifyPassword,
} from '../utils/crypto.js';
import { requireAuth } from '../middleware/auth.js';
import { getSettingBoolean, getSettingString } from '../services/settings.js';
import { scrubPendingSmsOtps, sendSms } from '../services/sms.js';
import {
  getWhatsappSenderPhone,
  scrubPendingWhatsappOtps,
  sendWhatsAppNotice,
  sendWhatsAppOtp,
} from '../services/whatsapp.js';
import {
  getActiveEmailMode,
  getEmailFromAddress,
  maskEmail,
  scrubPendingEmailOtps,
  sendEmailNotice,
  sendEmailOtp,
} from '../services/email.js';
import { config } from '../config.js';

export const authRouter = Router();

type OtpChannel = 'whatsapp' | 'email' | 'sms';

function maskPhone(phone: string): string {
  const clean = normalizePhone(phone);
  if (clean.length <= 7) return clean;
  return `${clean.slice(0, 6)}••••${clean.slice(-3)}`;
}

function isChannelEnabled(channel: OtpChannel): boolean {
  if (channel === 'whatsapp') return getSettingBoolean('whatsapp_otp_enabled', true);
  if (channel === 'email') return getSettingBoolean('email_otp_enabled', true);
  return getSettingBoolean('sms_otp_enabled', true);
}

function disabledChannelError(channel: OtpChannel): string {
  if (channel === 'whatsapp') return 'Adeegga WhatsApp OTP hadda waa dansan yahay. Dooro Email ama SMS.';
  if (channel === 'email') return 'Adeegga Email OTP hadda waa dansan yahay. Dooro WhatsApp ama SMS.';
  return 'Adeegga SMS OTP hadda waa dansan yahay. Dooro WhatsApp ama Email.';
}

async function dispatchAuthOtp(params: {
  channel: OtpChannel;
  purpose: 'login' | 'reset_password' | 'register' | 'driver_register';
  code: string;
  toPhone: string;
  toEmail?: string | null;
  recipientName?: string | null;
  smsTemplate: string;
  smsText: string;
}) {
  const appName = getSettingString('app_name', 'CAFAAS');
  const senderPhone = getWhatsappSenderPhone();
  let deliveryMode = 'sms';

  if (params.channel === 'email') {
    const emailRow = await sendEmailOtp({
      toEmail: String(params.toEmail),
      recipientName: params.recipientName ?? null,
      userPhone: params.toPhone || null,
      code: params.code,
      purpose: params.purpose,
      expiresMinutes: 10,
    });
    deliveryMode = emailRow.delivery_mode;
    if (params.toPhone) {
      await sendSms({
        toPhone: params.toPhone,
        template: `${params.smsTemplate}_EMAIL_LOG`,
        message: `${appName}: Koodka OTP (${params.purpose}) waxaa loogu diray Email (${maskEmail(String(params.toEmail))}) [${emailRow.otp_masked ?? '••••••'}].`,
      });
    }
  } else if (params.channel === 'whatsapp') {
    const waRow = await sendWhatsAppOtp({
      toPhone: params.toPhone,
      recipientName: params.recipientName ?? null,
      code: params.code,
      purpose: params.purpose,
      expiresMinutes: 10,
    });
    deliveryMode = waRow.delivery_mode;
    await sendSms({
      toPhone: params.toPhone,
      template: `${params.smsTemplate}_WHATSAPP_LOG`,
      message: `${appName}: Koodka OTP (${params.purpose}) waxaa loogu diray WhatsApp (${senderPhone}) -> ${params.toPhone} [${waRow.otp_masked ?? '••••••'}].`,
    });
  } else {
    const smsRow = await sendSms({
      toPhone: params.toPhone,
      template: params.smsTemplate,
      message: params.smsText,
    });
    deliveryMode = smsRow.provider_mode;
  }

  return {
    deliveryMode,
    senderPhone: params.channel === 'whatsapp' ? senderPhone : undefined,
    fromEmail: params.channel === 'email' ? getEmailFromAddress() : undefined,
    maskedEmail: params.channel === 'email' && params.toEmail ? maskEmail(params.toEmail) : undefined,
    maskedTarget:
      params.channel === 'email' && params.toEmail
        ? maskEmail(params.toEmail)
        : maskPhone(params.toPhone),
    message:
      params.channel === 'email' && params.toEmail
        ? `Koodka OTP waxaa loogu diray email-kaaga (${maskEmail(params.toEmail)}). Fadlan hubi Inbox ama Spam.`
        : params.channel === 'whatsapp'
          ? `Koodka OTP waxaa lagaaga soo dirayaa WhatsApp-ka CAFAAS (${senderPhone}). Fadlan hubi fariimaha WhatsApp-kaaga.`
          : `Koodka OTP waxaa SMS ahaan loogu diray lambarkaaga (${maskPhone(params.toPhone)}). Fadlan hubi SMS-kaaga.`,
  };
}

function findUserByIdentifier(identifierRaw: string) {
  const db = getDb();
  const clean = identifierRaw.trim();
  if (clean.includes('@')) {
    return db
      .prepare('SELECT * FROM users WHERE LOWER(email) = ?')
      .get(clean.toLowerCase()) as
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
  }
  const phone = normalizePhone(clean);
  return db
    .prepare('SELECT * FROM users WHERE phone = ?')
    .get(phone) as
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
}

const requestOtpSchema = z.object({
  phone: z.string().min(6).max(160).optional(),
  email: z.string().email().max(160).optional(),
  identifier: z.string().min(5).max(160).optional(),
  purpose: z.enum(['login', 'driver_register', 'reset_password']).default('login'),
  channel: z.enum(['whatsapp', 'email', 'sms']).default('whatsapp'),
});

authRouter.post('/request-otp', async (req, res) => {
  const parsed = requestOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Fadlan geli lambar taleefan ama email sax ah.' });
    return;
  }

  const rawId = (parsed.data.identifier || parsed.data.email || parsed.data.phone || '').trim();
  if (!rawId) {
    res.status(400).json({ error: 'Fadlan geli lambar taleefan ama email.' });
    return;
  }

  const db = getDb();
  const appName = getSettingString('app_name', 'CAFAAS');
  const existingUser = findUserByIdentifier(rawId);

  const targetChannel: OtpChannel = parsed.data.channel;
  if (!isChannelEnabled(targetChannel)) {
    res.status(400).json({ error: disabledChannelError(targetChannel) });
    return;
  }

  let otpKey = '';
  let targetPhone = '';
  let targetEmail = '';

  if (targetChannel === 'email') {
    const emailCandidate = (
      parsed.data.email ||
      (rawId.includes('@') ? rawId : '') ||
      existingUser?.email ||
      ''
    )
      .trim()
      .toLowerCase();
    if (!emailCandidate || !emailCandidate.includes('@')) {
      res.status(400).json({
        error:
          'Akoonkan email kuma xirna. Fadlan ku dar email profile-kaaga ama dooro WhatsApp / SMS OTP.',
      });
      return;
    }
    targetEmail = emailCandidate;
    targetPhone = existingUser?.phone ?? '';
    otpKey = existingUser?.phone ?? `email:${emailCandidate}`;
  } else {
    const phoneCandidate = !rawId.includes('@') ? rawId : existingUser?.phone ?? '';
    if (!phoneCandidate) {
      res.status(400).json({
        error: 'Fadlan geli lambar taleefan oo sax ah ama dooro Email OTP.',
      });
      return;
    }
    targetPhone = normalizePhone(phoneCandidate);
    otpKey = targetPhone;
  }

  const code = generateOtpCode();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 10 * 60_000).toISOString();

  db.prepare(
    `INSERT INTO otp_codes (id, phone, code_hash, purpose, expires_at, attempts, created_at)
     VALUES (?, ?, ?, ?, ?, 0, ?)`,
  ).run(randomId(), otpKey, sha256(code), parsed.data.purpose, expiresAt, now.toISOString());

  const dispatched = await dispatchAuthOtp({
    channel: targetChannel,
    purpose: parsed.data.purpose,
    code,
    toPhone: targetPhone,
    toEmail: targetEmail || null,
    recipientName: existingUser?.full_name ?? null,
    smsTemplate: 'OTP_LOGIN',
    smsText: `${appName}: Koodkaaga xaqiijinta (OTP) waa ${code}. Wuxuu dhacayaa 10 daqiiqo gudahood. Ha la wadaagin qof kale.`,
  });

  res.json({
    ok: true,
    phone: targetPhone || undefined,
    channel: targetChannel,
    ...dispatched,
    ...(config.isProduction ? {} : { sandboxOtp: code }),
  });
});

// ── Forgot Password & Reset Password via WhatsApp or Email OTP ──
const forgotPasswordSchema = z.object({
  phone: z.string().min(5).max(160).optional(),
  email: z.string().email().max(160).optional(),
  identifier: z.string().min(5).max(160).optional(),
  channel: z.enum(['whatsapp', 'email', 'sms']).default('whatsapp'),
});

authRouter.post('/forgot-password', async (req, res) => {
  const parsed = forgotPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Fadlan geli lambar taleefan ama email sax ah.' });
    return;
  }
  const rawId = (parsed.data.identifier || parsed.data.email || parsed.data.phone || '').trim();
  if (!rawId) {
    res.status(400).json({ error: 'Fadlan geli lambar taleefan ama email.' });
    return;
  }

  const user = findUserByIdentifier(rawId);
  if (!user) {
    res.status(404).json({ error: 'Akoonkan kuma diiwaangashana nidaamka CAFAAS.' });
    return;
  }
  if (!user.is_active) {
    res.status(403).json({ error: 'Akoonkan waa la xiray. La xiriir maamulka CAFAAS.' });
    return;
  }

  const db = getDb();
  const appName = getSettingString('app_name', 'CAFAAS');
  const targetChannel: OtpChannel = parsed.data.channel;

  if (!isChannelEnabled(targetChannel)) {
    res.status(400).json({ error: disabledChannelError(targetChannel) });
    return;
  }

  if (targetChannel === 'email' && !user.email) {
    res.status(400).json({
      error:
        'Akoonkan email kuma diiwaangashana. Fadlan dooro WhatsApp ama SMS OTP, ama la xiriir maamulka CAFAAS.',
    });
    return;
  }

  const code = generateOtpCode();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 10 * 60_000).toISOString();

  db.prepare(
    `INSERT INTO otp_codes (id, phone, code_hash, purpose, expires_at, attempts, created_at)
     VALUES (?, ?, ?, 'reset_password', ?, 0, ?)`,
  ).run(randomId(), user.phone, sha256(code), expiresAt, now.toISOString());

  const dispatched = await dispatchAuthOtp({
    channel: targetChannel,
    purpose: 'reset_password',
    code,
    toPhone: user.phone,
    toEmail: user.email,
    recipientName: user.full_name,
    smsTemplate: 'FORGOT_PASSWORD_OTP',
    smsText: `${appName}: Koodka dib-u-dejinta furahaaga sirta ah waa ${code}. Wuxuu dhacayaa 10 daqiiqo gudahood. Ha la wadaagin qof kale.`,
  });

  writeAuditLog({
    actorUserId: user.id,
    actorRole: 'system',
    action: 'FORGOT_PASSWORD_OTP_REQUESTED',
    entityType: 'user',
    entityId: user.id,
    details: {
      channel: targetChannel,
      deliveryMode: dispatched.deliveryMode,
      senderPhone: dispatched.senderPhone,
      emailMasked: dispatched.maskedEmail,
    },
  });

  res.json({
    ok: true,
    phone: user.phone,
    channel: targetChannel,
    ...dispatched,
    ...(config.isProduction ? {} : { sandboxOtp: code }),
  });
});

// Strict Step 2: Verify Reset OTP FIRST -> returns short-lived scoped resetToken for Step 3 (New Password page)
const verifyResetOtpSchema = z.object({
  phone: z.string().min(5).max(160).optional(),
  email: z.string().email().max(160).optional(),
  identifier: z.string().min(5).max(160).optional(),
  code: z.string().length(6),
});

authRouter.post('/verify-reset-otp', (req, res) => {
  const parsed = verifyResetOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Fadlan geli lambarka/email-ka iyo koodka OTP (6 lambar).' });
    return;
  }
  const rawId = (parsed.data.identifier || parsed.data.email || parsed.data.phone || '').trim();
  if (!rawId) {
    res.status(400).json({ error: 'Fadlan geli lambarka taleefanka ama email-ka.' });
    return;
  }
  const user = findUserByIdentifier(rawId);
  if (!user || !user.is_active) {
    res.status(403).json({ error: 'Akoonkan waa la xiray ama lama helin.' });
    return;
  }

  const db = getDb();
  const nowIso = new Date().toISOString();
  const otp = db
    .prepare(
      `SELECT * FROM otp_codes
       WHERE phone = ? AND purpose = 'reset_password' AND verified_at IS NULL
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(user.phone) as
    | { id: string; code_hash: string; expires_at: string; attempts: number }
    | undefined;

  if (!otp) {
    res.status(400).json({ error: 'Codsi OTP ah lama helin. Fadlan codso kood cusub.' });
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
  scrubPendingWhatsappOtps(user.phone, 'reset_password');
  scrubPendingSmsOtps(user.phone, 'FORGOT_PASSWORD_OTP');
  if (user.email) {
    scrubPendingEmailOtps(user.email, 'reset_password');
  }

  const resetToken = signJwt(
    {
      sub: user.id,
      role: user.role,
      phone: user.phone,
      name: user.full_name,
      tokenType: 'password_reset',
    },
    15 * 60,
  );

  res.json({
    ok: true,
    resetToken,
    phone: user.phone,
    fullName: user.full_name,
    message: 'Koodka OTP waa la xaqiijiyay! Hadda geli furahaaga sirta ah ee cusub.',
  });
});

// Strict Step 3: Set New Password using verified resetToken (or legacy identifier+code fallback)
const resetPasswordSchema = z.object({
  resetToken: z.string().min(20).optional(),
  phone: z.string().min(5).max(160).optional(),
  email: z.string().email().max(160).optional(),
  identifier: z.string().min(5).max(160).optional(),
  code: z.string().length(6).optional(),
  newPassword: z.string().min(6).max(100),
});

authRouter.post('/reset-password', async (req, res) => {
  const parsed = resetPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Fadlan geli furaha sirta ah ee cusub (ugu yaraan 6 xaraf).',
    });
    return;
  }

  const db = getDb();
  const nowIso = new Date().toISOString();
  let user: ReturnType<typeof findUserByIdentifier>;
  const rawId = (parsed.data.identifier || parsed.data.email || parsed.data.phone || '').trim();

  if (parsed.data.resetToken) {
    const claims = verifyJwt(parsed.data.resetToken);
    if (!claims || claims.tokenType !== 'password_reset') {
      res.status(401).json({ error: 'Xaqiijintii OTP way dhacday. Fadlan mar kale codso kood cusub.' });
      return;
    }
    user = db.prepare('SELECT * FROM users WHERE id = ?').get(claims.sub) as typeof user;
    if (!user || !user.is_active) {
      res.status(403).json({ error: 'Akoonkan waa la xiray ama lama helin.' });
      return;
    }
  } else {
    if (!rawId || !parsed.data.code) {
      res.status(400).json({
        error: 'Fadlan marka hore xaqiiji koodka OTP (6 lambar).',
      });
      return;
    }
    user = findUserByIdentifier(rawId);
    if (!user || !user.is_active) {
      res.status(403).json({ error: 'Akoonkan waa la xiray ama lama helin.' });
      return;
    }

    const otp = db
      .prepare(
        `SELECT * FROM otp_codes
         WHERE phone = ? AND purpose = 'reset_password' AND verified_at IS NULL
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(user.phone) as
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

    db.prepare('UPDATE otp_codes SET verified_at = ? WHERE id = ?').run(nowIso, otp.id);
  }

  db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
    hashPassword(parsed.data.newPassword),
    nowIso,
    user.id,
  );
  scrubPendingWhatsappOtps(user.phone, 'reset_password');
  scrubPendingSmsOtps(user.phone, 'FORGOT_PASSWORD_OTP');
  if (user.email) {
    scrubPendingEmailOtps(user.email, 'reset_password');
  }

  writeAuditLog({
    actorUserId: user.id,
    actorRole: user.role,
    action: 'PASSWORD_RESET_VIA_OTP',
    entityType: 'user',
    entityId: user.id,
  });

  const appName = getSettingString('app_name', 'CAFAAS');
  await sendWhatsAppNotice({
    toPhone: user.phone,
    recipientName: user.full_name,
    purpose: 'password_changed_notice',
    message: `${appName}: Furahaaga sirta ah si guul ah ayaa loo beddelay. Haddii aadan adigu samayn, isla markiiba la xiriir maamulka CAFAAS.`,
  });
  if (user.email && (parsed.data.email || rawId.includes('@') || getActiveEmailMode() !== 'admin_queue')) {
    await sendEmailNotice({
      toEmail: user.email,
      recipientName: user.full_name,
      userPhone: user.phone,
      purpose: 'password_changed_notice',
      subject: `${appName} — Furahaaga Sirta ah waa la Beddelay`,
      textBody: `Salaan ${user.full_name},\n\nFurahaaga sirta ah ee ${appName} si guul ah ayaa loo beddelay. Haddii aadan adigu samayn, isla markiiba la xiriir maamulka CAFAAS.`,
    });
  }

  res.json({
    ok: true,
    message: 'Furahaaga sirta ah si guul ah ayaa loo beddelay! Hadda waad ku soo gali kartaa.',
  });
});

const verifyOtpSchema = z.object({
  phone: z.string().min(5).max(160).optional(),
  email: z.string().email().max(160).optional(),
  identifier: z.string().min(5).max(160).optional(),
  code: z.string().length(6),
  fullName: z.string().min(2).max(120).optional(),
});

authRouter.post('/verify-otp', (req, res) => {
  const parsed = verifyOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Fadlan geli lambarka ama email-ka iyo koodka 6-lambar ah.' });
    return;
  }

  const rawId = (parsed.data.identifier || parsed.data.email || parsed.data.phone || '').trim();
  if (!rawId) {
    res.status(400).json({ error: 'Fadlan geli lambarka taleefanka ama email-ka.' });
    return;
  }

  const db = getDb();
  const nowIso = new Date().toISOString();
  let user = findUserByIdentifier(rawId);
  const otpKey = user
    ? user.phone
    : rawId.includes('@')
      ? `email:${rawId.toLowerCase()}`
      : normalizePhone(rawId);

  const otp = db
    .prepare(
      `SELECT * FROM otp_codes
       WHERE phone = ? AND verified_at IS NULL
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(otpKey) as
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

  if (!user) {
    if (rawId.includes('@')) {
      res.status(404).json({
        error: 'Email-kan akoon kuma diiwaangashana. Fadlan marka hore is-diiwaangeli.',
      });
      return;
    }
    const phone = normalizePhone(rawId);
    const newUserId = randomId();
    const displayName = parsed.data.fullName?.trim() || 'Rakaab CAFAAS';
    db.prepare(
      `INSERT INTO users (id, phone, full_name, role, credit_balance, language, is_active, phone_verified_at, created_at, updated_at)
       VALUES (?, ?, ?, 'passenger', 0, 'so', 1, ?, ?, ?)`,
    ).run(newUserId, phone, displayName, nowIso, nowIso, nowIso);
    user = db.prepare('SELECT * FROM users WHERE id = ?').get(newUserId) as typeof user;
  }

  if (!user || !user.is_active) {
    res.status(403).json({ error: 'Akoonkan waa la xayiray.' });
    return;
  }

  scrubPendingWhatsappOtps(user.phone, 'login');
  scrubPendingSmsOtps(user.phone, 'OTP_LOGIN');
  if (user.email) {
    scrubPendingEmailOtps(user.email, 'login');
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

// ── Mandatory Verified Registration (WhatsApp / Email / SMS OTP BEFORE account exists!) ──
const registerRequestOtpSchema = z.object({
  role: z.enum(['passenger', 'driver']).default('passenger'),
  phone: z.string().min(6).max(24),
  fullName: z.string().min(2).max(120),
  password: z.string().min(6).max(100),
  email: z.string().email().max(160).optional().or(z.literal('')),
  channel: z.enum(['whatsapp', 'email', 'sms']).default('whatsapp'),
  // Optional driver onboarding payload
  nationalId: z.string().max(80).optional(),
  licenseNo: z.string().max(80).optional(),
  city: z.string().max(80).optional(),
  experienceYears: z.coerce.number().int().min(0).max(60).optional(),
  plateNumber: z.string().max(40).optional(),
  vehicleType: z.string().max(40).optional(),
  makeModel: z.string().max(120).optional(),
  totalSeats: z.coerce.number().int().min(1).max(80).optional(),
  contactMessage: z.string().max(1000).optional(),
});

authRouter.post('/register/request-otp', async (req, res) => {
  const parsed = registerRequestOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Fadlan buuxi magaca, lambarka taleefanka, iyo furaha sirta ah (min 6 xaraf).',
    });
    return;
  }
  const d = parsed.data;
  const phone = normalizePhone(d.phone);
  const emailNorm = d.email ? d.email.trim().toLowerCase() : '';
  const channel: OtpChannel = d.channel;

  if (!isChannelEnabled(channel)) {
    res.status(400).json({ error: disabledChannelError(channel) });
    return;
  }
  if (channel === 'email' && !emailNorm) {
    res.status(400).json({
      error: 'Fadlan geli email sax ah si koodka xaqiijinta loogu diro email-kaaga, ama dooro WhatsApp / SMS.',
    });
    return;
  }
  if (d.role === 'driver') {
    if (!d.nationalId?.trim() || !d.licenseNo?.trim() || !d.city?.trim()) {
      res.status(400).json({
        error: 'Fadlan buuxi aqoonsiga (ID), laysinka, iyo magaalada xarunta darawalka.',
      });
      return;
    }
  }

  const db = getDb();
  const existingPhone = db.prepare('SELECT id, role FROM users WHERE phone = ?').get(phone) as
    | { id: string; role: string }
    | undefined;
  if (existingPhone) {
    res.status(409).json({
      error:
        d.role === 'driver'
          ? 'Lambarkan horay ayuu ugu diiwaangashan yahay CAFAAS. Fadlan soo gal ama isticmaal lambar kale.'
          : 'Lambarkan horay ayaa loo diiwaangeliyay. Fadlan soo gal akoonkaaga.',
    });
    return;
  }
  if (emailNorm) {
    const existingEmail = db
      .prepare('SELECT id FROM users WHERE LOWER(email) = ?')
      .get(emailNorm);
    if (existingEmail) {
      res.status(409).json({ error: 'Cinwaanka email-kan horay ayaa loogu diiwaangeliyay akoon kale.' });
      return;
    }
  }

  // Clean expired pending records older than 24h
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + 10 * 60_000).toISOString();
  const code = generateOtpCode();
  const regId = randomId();

  // Remove older unverified pending rows for this phone so stale codes cannot be reused
  db.prepare('DELETE FROM pending_registrations WHERE phone = ? AND verified_at IS NULL').run(phone);
  scrubPendingWhatsappOtps(phone, d.role === 'driver' ? 'driver_register' : 'register');
  scrubPendingSmsOtps(phone, 'REGISTER_OTP');
  if (emailNorm) {
    scrubPendingEmailOtps(emailNorm, d.role === 'driver' ? 'driver_register' : 'register');
  }

  const driverPayload =
    d.role === 'driver'
      ? JSON.stringify({
          nationalId: d.nationalId!.trim(),
          licenseNo: d.licenseNo!.trim(),
          city: d.city!.trim(),
          experienceYears: d.experienceYears ?? 1,
          plateNumber: d.plateNumber?.trim() || undefined,
          vehicleType: d.vehicleType?.trim() || 'Hiace',
          makeModel: d.makeModel?.trim() || undefined,
          totalSeats: d.totalSeats ?? 14,
          contactMessage: d.contactMessage?.trim() || undefined,
        })
      : null;

  db.prepare(
    `INSERT INTO pending_registrations
      (id, role, phone, email, full_name, password_hash, payload_json, channel, code_hash, expires_at, attempts, resend_count, last_sent_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
  ).run(
    regId,
    d.role,
    phone,
    emailNorm || null,
    d.fullName.trim(),
    hashPassword(d.password),
    driverPayload,
    channel,
    sha256(code),
    expiresAt,
    nowIso,
    nowIso,
  );

  const appName = getSettingString('app_name', 'CAFAAS');
  const dispatched = await dispatchAuthOtp({
    channel,
    purpose: d.role === 'driver' ? 'driver_register' : 'register',
    code,
    toPhone: phone,
    toEmail: emailNorm || null,
    recipientName: d.fullName.trim(),
    smsTemplate: 'REGISTER_OTP',
    smsText: `${appName}: Koodka xaqiijinta is-diiwaangelintaada waa ${code}. Wuxuu dhacayaa 10 daqiiqo gudahood. Ha la wadaagin qof kale.`,
  });

  res.status(200).json({
    ok: true,
    registrationId: regId,
    phone,
    channel,
    ...dispatched,
    ...(config.isProduction ? {} : { sandboxOtp: code }),
  });
});

const registerResendSchema = z.object({
  registrationId: z.string().min(6),
  channel: z.enum(['whatsapp', 'email', 'sms']).optional(),
  email: z.string().email().max(160).optional().or(z.literal('')),
});

authRouter.post('/register/resend-otp', async (req, res) => {
  const parsed = registerResendSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Codsi dib-u-diris oo aan sax ahayn.' });
    return;
  }
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM pending_registrations WHERE id = ? AND verified_at IS NULL')
    .get(parsed.data.registrationId) as
    | {
        id: string;
        role: 'passenger' | 'driver';
        phone: string;
        email: string | null;
        full_name: string;
        channel: OtpChannel;
        resend_count: number;
        last_sent_at: string;
      }
    | undefined;

  if (!row) {
    res.status(404).json({ error: 'Codsiga is-diiwaangelinta lama helin ama wuu dhacay. Fadlan dib u bilow.' });
    return;
  }

  const nextChannel: OtpChannel = parsed.data.channel ?? row.channel;
  if (!isChannelEnabled(nextChannel)) {
    res.status(400).json({ error: disabledChannelError(nextChannel) });
    return;
  }
  const nextEmail = parsed.data.email?.trim().toLowerCase() || row.email || '';
  if (nextChannel === 'email' && !nextEmail) {
    res.status(400).json({
      error: 'Cinwaan email ah ma jiraan codsigan. Fadlan gali email ama dooro WhatsApp / SMS.',
    });
    return;
  }

  if (row.resend_count >= 5) {
    res.status(429).json({ error: 'Waxaad gaartay xadka dib-u-dirista. Fadlan dib u bilow is-diiwaangelinta.' });
    return;
  }

  if (config.nodeEnv !== 'test') {
    const elapsedMs = Date.now() - Date.parse(row.last_sent_at);
    if (Number.isFinite(elapsedMs) && elapsedMs < 25_000) {
      const waitSec = Math.ceil((25_000 - elapsedMs) / 1000);
      res.status(429).json({ error: `Fadlan sug ${waitSec} ilbiriqsi ka hor intaadan mar kale dirin.` });
      return;
    }
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAt = new Date(now.getTime() + 10 * 60_000).toISOString();
  const code = generateOtpCode();

  scrubPendingWhatsappOtps(row.phone, row.role === 'driver' ? 'driver_register' : 'register');
  scrubPendingSmsOtps(row.phone, 'REGISTER_OTP');
  if (row.email) {
    scrubPendingEmailOtps(row.email, row.role === 'driver' ? 'driver_register' : 'register');
  }

  db.prepare(
    `UPDATE pending_registrations
     SET channel = ?, email = ?, code_hash = ?, expires_at = ?, attempts = 0,
         resend_count = resend_count + 1, last_sent_at = ?
     WHERE id = ?`,
  ).run(nextChannel, nextEmail || null, sha256(code), expiresAt, nowIso, row.id);

  const appName = getSettingString('app_name', 'CAFAAS');
  const dispatched = await dispatchAuthOtp({
    channel: nextChannel,
    purpose: row.role === 'driver' ? 'driver_register' : 'register',
    code,
    toPhone: row.phone,
    toEmail: nextEmail || null,
    recipientName: row.full_name,
    smsTemplate: 'REGISTER_OTP',
    smsText: `${appName}: Koodkaaga cusub ee xaqiijinta is-diiwaangelinta waa ${code}. Wuxuu dhacayaa 10 daqiiqo gudahood.`,
  });

  res.json({
    ok: true,
    registrationId: row.id,
    channel: nextChannel,
    ...dispatched,
    ...(config.isProduction ? {} : { sandboxOtp: code }),
  });
});

const registerVerifySchema = z.object({
  registrationId: z.string().min(6),
  code: z.string().length(6),
});

authRouter.post('/register/verify', async (req, res) => {
  const parsed = registerVerifySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Fadlan geli koodka xaqiijinta ee 6-da lambar ah.' });
    return;
  }

  const db = getDb();
  const nowIso = new Date().toISOString();
  const pending = db
    .prepare('SELECT * FROM pending_registrations WHERE id = ? AND verified_at IS NULL')
    .get(parsed.data.registrationId) as
    | {
        id: string;
        role: 'passenger' | 'driver';
        phone: string;
        email: string | null;
        full_name: string;
        password_hash: string;
        payload_json: string | null;
        channel: OtpChannel;
        code_hash: string;
        expires_at: string;
        attempts: number;
      }
    | undefined;

  if (!pending) {
    res.status(404).json({ error: 'Codsi is-diiwaangelin oo sugaya lama helin. Fadlan dib u bilow.' });
    return;
  }
  if (pending.attempts >= 5) {
    res.status(429).json({ error: 'Isku-dayo badan. Fadlan codso kood cusub.' });
    return;
  }
  if (pending.expires_at < nowIso) {
    res.status(400).json({ error: 'Koodka xaqiijinta wuu dhacay. Fadlan taabo "Dib u dir koodka".' });
    return;
  }
  if (pending.code_hash !== sha256(parsed.data.code)) {
    db.prepare('UPDATE pending_registrations SET attempts = attempts + 1 WHERE id = ?').run(pending.id);
    res.status(400).json({ error: 'Koodka xaqiijinta ma saxna.' });
    return;
  }

  let created: { userId: string; driverId: string | null };
  try {
    created = withTransaction(() => {
      const taken = db.prepare('SELECT id FROM users WHERE phone = ?').get(pending.phone);
      if (taken) {
        throw new Error('Lambarkan horay ayaa loo diiwaangeliyay.');
      }
      if (pending.email) {
        const emailTaken = db
          .prepare('SELECT id FROM users WHERE LOWER(email) = ?')
          .get(pending.email.toLowerCase());
        if (emailTaken) {
          throw new Error('Cinwaanka email-kan horay ayaa loo diiwaangeliyay.');
        }
      }

      const userId = randomId();
      const phoneVerifiedAt = pending.channel === 'email' ? null : nowIso;
      const emailVerifiedAt = pending.channel === 'email' ? nowIso : null;

      db.prepare(
        `INSERT INTO users
          (id, phone, full_name, email, password_hash, role, credit_balance, language, is_active, phone_verified_at, email_verified_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, 'so', 1, ?, ?, ?, ?)`,
      ).run(
        userId,
        pending.phone,
        pending.full_name,
        pending.email,
        pending.password_hash,
        pending.role,
        phoneVerifiedAt,
        emailVerifiedAt,
        nowIso,
        nowIso,
      );

      let driverId: string | null = null;
      if (pending.role === 'driver' && pending.payload_json) {
        const dp = JSON.parse(pending.payload_json) as {
          nationalId: string;
          licenseNo: string;
          city: string;
          experienceYears?: number;
          plateNumber?: string;
          vehicleType?: string;
          makeModel?: string;
          totalSeats?: number;
          contactMessage?: string;
        };
        driverId = randomId();
        db.prepare(
          `INSERT INTO drivers (id, user_id, status, national_id, license_no, city, experience_years, contact_message, rating_avg, total_trips, earnings_balance, created_at, updated_at)
           VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, 5.0, 0, 0, ?, ?)`,
        ).run(
          driverId,
          userId,
          dp.nationalId,
          dp.licenseNo,
          dp.city,
          dp.experienceYears ?? 1,
          dp.contactMessage ?? null,
          nowIso,
          nowIso,
        );

        if (dp.plateNumber && dp.makeModel && dp.totalSeats) {
          db.prepare(
            `INSERT INTO vehicles (id, driver_id, plate_number, vehicle_type, make_model, total_seats, features_json, is_active, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
          ).run(
            randomId(),
            driverId,
            dp.plateNumber.trim().toUpperCase(),
            dp.vehicleType?.trim() || 'Hiace',
            dp.makeModel.trim(),
            dp.totalSeats,
            JSON.stringify(['AC']),
            nowIso,
          );
        }

        if (dp.contactMessage?.trim()) {
          db.prepare(
            `INSERT INTO driver_contact_messages (id, user_id, driver_id, sender_name, sender_phone, subject, message, status, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
          ).run(
            randomId(),
            userId,
            driverId,
            pending.full_name,
            pending.phone,
            'Codsi Ku-biirista Darawalada CAFAAS',
            dp.contactMessage.trim(),
            nowIso,
            nowIso,
          );
        }

        writeAuditLog({
          actorUserId: userId,
          actorRole: 'driver',
          action: 'DRIVER_APPLIED_VERIFIED',
          entityType: 'driver',
          entityId: driverId,
          details: { phone: pending.phone, city: dp.city, channel: pending.channel },
        });
      } else {
        writeAuditLog({
          actorUserId: userId,
          actorRole: 'passenger',
          action: 'PASSENGER_REGISTERED_VERIFIED',
          entityType: 'user',
          entityId: userId,
          details: { phone: pending.phone, channel: pending.channel },
        });
      }

      db.prepare('UPDATE pending_registrations SET verified_at = ? WHERE id = ?').run(nowIso, pending.id);
      return { userId, driverId };
    });
  } catch (err) {
    res.status(409).json({
      error: err instanceof Error ? err.message : 'Akoonka lama abuuri karin.',
    });
    return;
  }

  scrubPendingWhatsappOtps(pending.phone, pending.role === 'driver' ? 'driver_register' : 'register');
  scrubPendingSmsOtps(pending.phone, 'REGISTER_OTP');
  if (pending.email) {
    scrubPendingEmailOtps(pending.email, pending.role === 'driver' ? 'driver_register' : 'register');
  }

  const appName = getSettingString('app_name', 'CAFAAS');
  const supportPhone = getSettingString('support_phone');
  await sendSms({
    toPhone: pending.phone,
    template: pending.role === 'driver' ? 'DRIVER_APPLICATION_RECEIVED' : 'WELCOME',
    message:
      pending.role === 'driver'
        ? `${appName}: Codsigaaga darawalnimada (la xaqiijiyay) waa la helay! Kooxda CAFAAS way kula soo xiriiri doontaa. Wixii degdeg ah wac: ${supportPhone}.`
        : `Ku soo dhawoow ${appName}, ${pending.full_name}! Akoonkaaga si guul ah ayaa loo xaqiijiyay loona abuuray.`,
  });

  const driverProfile = created.driverId
    ? (db.prepare('SELECT * FROM drivers WHERE id = ?').get(created.driverId) as Record<string, unknown> | undefined)
    : undefined;

  const token = signJwt({
    sub: created.userId,
    role: pending.role,
    phone: pending.phone,
    name: pending.full_name,
  });

  res.status(201).json({
    token,
    ...(created.driverId ? { driverId: created.driverId, status: 'pending' } : {}),
    message:
      pending.role === 'driver'
        ? 'Akoonkaagii darawalnimada waa la xaqiijiyay! Kooxda CAFAAS ayaa kula soo xiriiri doonta si ay kuugu ansixiso.'
        : `Akoonkaaga waa la xaqiijiyay! Ku soo dhawoow ${pending.full_name}.`,
    user: {
      id: created.userId,
      phone: pending.phone,
      fullName: pending.full_name,
      email: pending.email,
      role: pending.role,
      creditBalance: 0,
      phoneVerified: pending.channel !== 'email',
      emailVerified: pending.channel === 'email',
      driverProfile: driverProfile ?? null,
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
  if (getSettingBoolean('require_registration_otp', true)) {
    res.status(403).json({
      error:
        'Is-diiwaangelintu waxay u baahan tahay xaqiijinta koodka OTP (WhatsApp, Email, ama SMS) ka hor intaan akoonka la abuurin. Fadlan cusbooneysii app-kaaga.',
      code: 'OTP_VERIFICATION_REQUIRED',
    });
    return;
  }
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
  if (getSettingBoolean('require_registration_otp', true)) {
    res.status(403).json({
      error:
        'Is-diiwaangelinta darawalku waxay u baahan tahay xaqiijinta koodka OTP (WhatsApp, Email, ama SMS) ka hor intaan akoonka la abuurin. Fadlan cusbooneysii app-kaaga.',
      code: 'OTP_VERIFICATION_REQUIRED',
    });
    return;
  }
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
