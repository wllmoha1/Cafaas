import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns';
import { fileURLToPath } from 'node:url';
import express from 'express';
import nodemailer from 'nodemailer';
import pino from 'pino';
import QRCode from 'qrcode';
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = path.join(__dirname, 'config.json');
const AUTH_DIR = path.join(__dirname, 'auth_info');
const PUBLIC_DIR = path.join(__dirname, 'public');
const HOST = '127.0.0.1';
const PORT = Number(process.env.CAFAAS_SENDER_PORT ?? 4555);
const DEFAULT_SERVER_URL = 'https://cafaas-api-production.up.railway.app';

const DEFAULT_CONFIG = {
  serverUrl: DEFAULT_SERVER_URL,
  fallbackServerUrls: ['https://cafaas-api.onrender.com'],
  adminPhone: '+252610000001',
  adminName: '',
  adminToken: '',
  autoSend: true,
  delaySeconds: 3,
  maxPerMinute: 15,
  pollIntervalMs: 4000,
  smtpHost: 'smtp.gmail.com',
  smtpPort: 465,
  smtpSecure: true,
  smtpUser: '',
  smtpPass: '',
  emailFrom: '',
};

function loadConfig() {
  try {
    if (!fs.existsSync(CONFIG_PATH)) return { ...DEFAULT_CONFIG };
    const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    return { ...DEFAULT_CONFIG, ...parsed };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
}

function normalizeServerUrl(raw) {
  const clean = String(raw || DEFAULT_SERVER_URL).trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(clean)) return `https://${clean}`;
  return clean;
}

function maskOtp(text) {
  return String(text ?? '').replace(/\b\d{6}\b/g, '••••••');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

let cfg = loadConfig();
cfg.serverUrl = normalizeServerUrl(cfg.serverUrl);

// Runtime state
let waSocket = null;
let waState = 'disconnected'; // disconnected | connecting | qr | connected | logged_out
let waQrDataUrl = null;
let waPhone = null;
let waLastError = null;
let waConnecting = false;
let reconnectTimer = null;
let waReconnectAttempts = 0;

// Resilient DNS fallback when an ISP's local DNS drops WhatsApp/Render lookups
const publicDnsResolver = new dns.promises.Resolver();
publicDnsResolver.setServers(['1.1.1.1', '8.8.8.8']);
async function verifyHostReachableDns(hostname) {
  try {
    await dns.promises.lookup(hostname);
    return true;
  } catch {
    try {
      const addrs = await publicDnsResolver.resolve4(hostname);
      return Array.isArray(addrs) && addrs.length > 0;
    } catch {
      return false;
    }
  }
}

let pollBusy = false;
let pollAgain = false;
let lastPollAt = null;
let lastPollError = null;
let realtimeConnected = false;
let sseAbort = null;
let sseReconnectTimer = null;
let sseRunning = false;
let serverPendingWa = 0;
let serverPendingEmail = 0;
let serverWaMode = 'unknown';
let serverEmailMode = 'unknown';
let sentWaCount = 0;
let sentEmailCount = 0;
let failedCount = 0;

const inFlightWa = new Set();
const inFlightEmail = new Set();
const waRetries = new Map();
const emailRetries = new Map();
const sentTimestamps = [];
const activityLog = [];

function addLog(level, channel, message) {
  const entry = {
    time: new Date().toISOString(),
    level, // info | ok | warn | error
    channel, // system | whatsapp | email | auth
    message: maskOtp(message),
  };
  activityLog.unshift(entry);
  if (activityLog.length > 120) activityLog.length = 120;
  const tag = `[${entry.channel.toUpperCase()}]`;
  if (level === 'error') console.error(tag, entry.message);
  else console.log(tag, entry.message);
}

function canSendUnderRateLimit() {
  const cutoff = Date.now() - 60_000;
  while (sentTimestamps.length > 0 && sentTimestamps[0] < cutoff) {
    sentTimestamps.shift();
  }
  const limit = Math.max(1, Math.min(30, Number(cfg.maxPerMinute) || 15));
  return sentTimestamps.length < limit;
}

function recordSendTimestamp() {
  sentTimestamps.push(Date.now());
}

function isSmtpConfigured() {
  return Boolean(cfg.smtpHost && cfg.smtpUser && cfg.smtpPass);
}

function buildSmtpTransporter() {
  const port = Number(cfg.smtpPort) || 465;
  const secure = port === 465 ? true : Boolean(cfg.smtpSecure);
  return nodemailer.createTransport({
    host: String(cfg.smtpHost).trim(),
    port,
    secure,
    auth: {
      user: String(cfg.smtpUser).trim(),
      pass: String(cfg.smtpPass),
    },
  });
}

function formatFromAddress() {
  const user = String(cfg.smtpUser || 'noreply@cafaas.so').trim();
  const custom = String(cfg.emailFrom || '').trim();
  if (!custom) return `CAFAAS <${user}>`;
  // If user enters only a display name like "CAFAAS", wrap it with the SMTP email automatically
  if (!custom.includes('@')) return `${custom} <${user}>`;
  return custom;
}

function getCandidateServerUrls() {
  const extra = Array.isArray(cfg.fallbackServerUrls) ? cfg.fallbackServerUrls : [];
  const seen = new Set();
  const urls = [];
  for (const raw of [cfg.serverUrl, ...extra]) {
    if (!raw) continue;
    const norm = normalizeServerUrl(raw);
    if (!seen.has(norm)) {
      seen.add(norm);
      urls.push(norm);
    }
  }
  return urls.length > 0 ? urls : [DEFAULT_SERVER_URL];
}

async function serverFetch(apiPath, options = {}) {
  const method = String(options.method || 'GET').toUpperCase();
  const maxAttempts = method === 'GET' || apiPath.includes('/mark-') ? 3 : 1;
  const candidates = getCandidateServerUrls();
  let lastErr = null;

  for (const root of candidates) {
    const url = `${root}${apiPath}`;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 35_000);
      try {
        const res = await fetch(url, {
          ...options,
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            ...(cfg.adminToken ? { Authorization: `Bearer ${cfg.adminToken}` } : {}),
            ...(options.headers ?? {}),
          },
        });
        const text = await res.text();
        let json = {};
        try {
          json = JSON.parse(text);
        } catch {
          json = { error: text.slice(0, 200) };
        }
        if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt < maxAttempts) {
          await sleep(800 * attempt);
          continue;
        }
        return { ok: res.ok, status: res.status, data: json };
      } catch (err) {
        lastErr = err;
        if (attempt < maxAttempts) {
          await sleep(800 * attempt);
          continue;
        }
      } finally {
        clearTimeout(timer);
      }
    }
  }
  throw lastErr || new Error('Lama xiriiri karo server-ka CAFAAS.');
}

// ── WhatsApp (Baileys QR Link) ───────────────────────────────────────────
function scheduleReconnect(delayMs) {
  if (reconnectTimer) clearTimeout(reconnectTimer);
  const computed =
    delayMs !== undefined
      ? delayMs
      : Math.min(30_000, 3000 * Math.pow(2, Math.min(waReconnectAttempts, 4))) +
        Math.floor(Math.random() * 1000);
  reconnectTimer = setTimeout(async () => {
    reconnectTimer = null;
    const reachable = await verifyHostReachableDns('web.whatsapp.com');
    if (!reachable) {
      waReconnectAttempts += 1;
      waLastError = 'Internet/DNS kuma gaari karo web.whatsapp.com — sugaya shabakadda...';
      scheduleReconnect();
      return;
    }
    connectWhatsApp().catch((err) => {
      addLog('error', 'whatsapp', `Dib-u-xirista WhatsApp way fashilantay: ${err.message}`);
    });
  }, computed);
}

async function connectWhatsApp() {
  if (waConnecting) return;
  waConnecting = true;
  waState = 'connecting';
  waLastError = null;
  try {
    fs.mkdirSync(AUTH_DIR, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    let version;
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest.version;
    } catch {
      version = undefined;
    }

    const sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: state,
      printQRInTerminal: false,
      logger: pino({ level: 'silent' }),
      browser: ['CAFAAS Desktop Sender', 'Chrome', '1.0.0'],
      markOnlineOnConnect: false,
      syncFullHistory: false,
    });

    waSocket = sock;
    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;
      if (qr) {
        try {
          waQrDataUrl = await QRCode.toDataURL(qr, { width: 260, margin: 1 });
          waState = 'qr';
          addLog('info', 'whatsapp', 'QR code cusub waa diyaar — ku scan WhatsApp-kaaga.');
        } catch (err) {
          addLog('error', 'whatsapp', `QR code lama samayn karin: ${err.message}`);
        }
      }

      if (connection === 'open') {
        waReconnectAttempts = 0;
        waQrDataUrl = null;
        waState = 'connected';
        waLastError = null;
        const jid = sock.user?.id || '';
        waPhone = jid ? `+${jid.split(':')[0].split('@')[0]}` : 'Connected';
        addLog('ok', 'whatsapp', `WhatsApp si guul ah ayuu u xirmay (${waPhone}).`);
      }

      if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const loggedOut = statusCode === DisconnectReason.loggedOut;
        waSocket = null;
        waQrDataUrl = null;
        waPhone = null;

        if (loggedOut) {
          waReconnectAttempts = 0;
          waState = 'logged_out';
          waLastError = 'WhatsApp waa laga baxay (Logged out). Fadlan mar kale scan garee QR code.';
          addLog('warn', 'whatsapp', waLastError);
        } else {
          waReconnectAttempts += 1;
          waState = 'disconnected';
          waLastError = lastDisconnect?.error?.message || `Xiriirku wuu go'ay (code ${statusCode ?? '?'})`;
          addLog('warn', 'whatsapp', `${waLastError} — dib ayaa loo xirayaa...`);
          scheduleReconnect();
        }
      }
    });
  } catch (err) {
    waState = 'disconnected';
    waLastError = err instanceof Error ? err.message : String(err);
    addLog('error', 'whatsapp', `Khalad Baileys: ${waLastError}`);
    scheduleReconnect(8000);
  } finally {
    waConnecting = false;
  }
}

async function logoutWhatsApp() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  try {
    if (waSocket) {
      await waSocket.logout().catch(() => {});
      waSocket.end?.(undefined);
    }
  } finally {
    waSocket = null;
    waQrDataUrl = null;
    waPhone = null;
    waState = 'disconnected';
    waLastError = null;
    if (fs.existsSync(AUTH_DIR)) {
      fs.rmSync(AUTH_DIR, { recursive: true, force: true });
    }
    addLog('info', 'whatsapp', 'Fadhigii WhatsApp waa la tirtiray — QR cusub ayaa la diyaarinayaa.');
    scheduleReconnect(1200);
  }
}

async function sendSingleWhatsApp(toPhone, text) {
  if (!waSocket || waState !== 'connected') {
    throw new Error('WhatsApp wali kuma xirna. Fadlan scan garee QR code-ka.');
  }
  const digits = String(toPhone || '').replace(/\D/g, '');
  if (digits.length < 7) {
    const err = new Error('Lambarka taleefanku ma saxna.');
    err.permanent = true;
    throw err;
  }
  let targetJid = `${digits}@s.whatsapp.net`;
  try {
    const check = await waSocket.onWhatsApp(digits);
    if (Array.isArray(check) && check.length > 0) {
      if (!check[0].exists) {
        const err = new Error('Lambarkani WhatsApp kuma diiwaangashana.');
        err.permanent = true;
        throw err;
      }
      if (check[0].jid) targetJid = check[0].jid;
    }
  } catch (err) {
    if (err?.permanent) throw err;
    // Ignore transient lookup failures and attempt direct send
  }

  const res = await waSocket.sendMessage(targetJid, { text: String(text) });
  return res?.key?.id || `WA-LOCAL-${Date.now()}`;
}

async function sendSingleEmail({ to, subject, text, html }) {
  if (!isSmtpConfigured()) {
    throw new Error('SMTP/Gmail wali laguma darin Desktop Sender-ka.');
  }
  const cleanTo = String(to || '').trim();
  if (!cleanTo.includes('@')) {
    const err = new Error('Cinwaanka email-ku ma saxna.');
    err.permanent = true;
    throw err;
  }
  const transporter = buildSmtpTransporter();
  const info = await transporter.sendMail({
    from: formatFromAddress(),
    to: cleanTo,
    subject: String(subject || 'CAFAAS OTP'),
    text: String(text || ''),
    html: html ? String(html) : undefined,
  });
  return info.messageId || `SMTP-LOCAL-${Date.now()}`;
}

// ── Real-time Server-Sent Events (SSE) Instant Push Listener ─────────────
function stopOtpStream() {
  if (sseReconnectTimer) {
    clearTimeout(sseReconnectTimer);
    sseReconnectTimer = null;
  }
  if (sseAbort) {
    try { sseAbort.abort(); } catch {}
    sseAbort = null;
  }
  sseRunning = false;
  realtimeConnected = false;
}

function scheduleSseReconnect(delayMs = 4000) {
  if (!cfg.adminToken) return;
  if (sseReconnectTimer) clearTimeout(sseReconnectTimer);
  sseReconnectTimer = setTimeout(() => {
    sseReconnectTimer = null;
    startOtpStream();
  }, delayMs);
}

async function startOtpStream() {
  if (sseRunning || !cfg.adminToken) return;
  sseRunning = true;
  const controller = new AbortController();
  sseAbort = controller;
  const url = `${normalizeServerUrl(cfg.serverUrl)}/api/admin/otp-stream`;
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'text/event-stream',
        Authorization: `Bearer ${cfg.adminToken}`,
      },
    });
    if (res.status === 401 || res.status === 403) {
      cfg.adminToken = '';
      saveConfig(cfg);
      addLog('error', 'auth', 'Fadhiga Admin-ka wuu dhacay (SSE) — fadlan mar kale soo gal.');
      stopOtpStream();
      return;
    }
    if (!res.ok || !res.body) {
      realtimeConnected = false;
      sseRunning = false;
      scheduleSseReconnect(5000);
      return;
    }
    realtimeConnected = true;
    addLog('ok', 'system', 'Live Push (SSE) wuu ku xirmay server-ka — OTP-yadu ilbiriqsiyo gudahood ayay baxayaan!');
    triggerInstantPoll();

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (cfg.adminToken && !controller.signal.aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() || '';
      for (const block of blocks) {
        if (block.includes('event: otp_queued')) {
          addLog('info', 'system', 'Codsi OTP cusub ayaa server-ka soo gaaray — dirayaa hadda...');
          triggerInstantPoll();
        }
      }
    }
  } catch {
    // Reconnect silently unless aborted by logout
  } finally {
    realtimeConnected = false;
    sseRunning = false;
    if (sseAbort === controller) sseAbort = null;
    if (cfg.adminToken) scheduleSseReconnect(4000);
  }
}

function triggerInstantPoll() {
  if (!cfg.adminToken) return;
  if (pollBusy) {
    pollAgain = true;
    return;
  }
  pollQueues().catch(() => {});
}

// ── Background Queue Poller (WhatsApp + Email) ───────────────────────────
async function pollQueues() {
  if (pollBusy || !cfg.adminToken) return;
  pollBusy = true;
  pollAgain = false;
  lastPollAt = new Date().toISOString();
  try {
    // 1) WhatsApp Outbox
    const waRes = await serverFetch('/api/admin/whatsapp/outbox');
    if (waRes.status === 401 || waRes.status === 403) {
      lastPollError = 'Fadhiga Admin-ka wuu dhacay — fadlan mar kale soo gal.';
      cfg.adminToken = '';
      saveConfig(cfg);
      addLog('error', 'auth', lastPollError);
      return;
    }
    if (!waRes.ok) {
      lastPollError = waRes.data?.error || `WhatsApp outbox HTTP ${waRes.status}`;
    } else {
      lastPollError = null;
      serverWaMode = String(waRes.data?.mode || 'admin_queue');
      const waItems = Array.isArray(waRes.data?.items) ? waRes.data.items : [];
      const waPending = waItems.filter((i) => i.status === 'PENDING');
      serverPendingWa = waPending.length;

      if (cfg.autoSend && waState === 'connected' && waPending.length > 0) {
        // Send oldest pending first — zero delay before the 1st message for instant OTP delivery!
        const orderedWa = [...waPending].reverse();
        for (let idx = 0; idx < orderedWa.length; idx++) {
          const item = orderedWa[idx];
          if (!cfg.autoSend || waState !== 'connected') break;
          if (inFlightWa.has(item.id)) continue;
          if (!canSendUnderRateLimit()) {
            addLog('warn', 'whatsapp', 'Xadka dirista daqiiqaddii waa la gaaray — sugaya daqiiqad.');
            break;
          }
          inFlightWa.add(item.id);
          try {
            const msgId = await sendSingleWhatsApp(item.to_phone, item.message);
            recordSendTimestamp();
            await serverFetch(`/api/admin/whatsapp/outbox/${encodeURIComponent(item.id)}/mark-sent`, {
              method: 'POST',
              body: JSON.stringify({ externalId: msgId }),
            });
            waRetries.delete(item.id);
            sentWaCount += 1;
            addLog('ok', 'whatsapp', `La diray -> ${item.to_phone} (${item.purpose})`);
            if (idx < orderedWa.length - 1) {
              const delayMs = Math.max(2000, Math.min(15000, (Number(cfg.delaySeconds) || 3) * 1000));
              await sleep(delayMs);
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            const tries = (waRetries.get(item.id) || 0) + 1;
            waRetries.set(item.id, tries);
            if (err?.permanent || tries >= 3) {
              failedCount += 1;
              await serverFetch(`/api/admin/whatsapp/outbox/${encodeURIComponent(item.id)}/mark-failed`, {
                method: 'POST',
                body: JSON.stringify({ errorMessage: msg }),
              });
              waRetries.delete(item.id);
              addLog('error', 'whatsapp', `Fashilantay -> ${item.to_phone}: ${msg}`);
            } else {
              addLog('warn', 'whatsapp', `Isku-day ${tries}/3 ku fashilmay (${item.to_phone}): ${msg}`);
            }
          } finally {
            inFlightWa.delete(item.id);
          }
        }
      }
    }

    // 2) Email Outbox
    const emRes = await serverFetch('/api/admin/email/outbox');
    if (emRes.ok) {
      serverEmailMode = String(emRes.data?.mode || 'admin_queue');
      const emItems = Array.isArray(emRes.data?.items) ? emRes.data.items : [];
      const emPending = emItems.filter((i) => i.status === 'PENDING');
      serverPendingEmail = emPending.length;

      if (cfg.autoSend && isSmtpConfigured() && emPending.length > 0) {
        for (const item of [...emPending].reverse()) {
          if (!cfg.autoSend || !isSmtpConfigured()) break;
          if (inFlightEmail.has(item.id)) continue;
          if (!canSendUnderRateLimit()) {
            addLog('warn', 'email', 'Xadka dirista daqiiqaddii waa la gaaray — sugaya daqiiqad.');
            break;
          }
          inFlightEmail.add(item.id);
          try {
            const msgId = await sendSingleEmail({
              to: item.to_email,
              subject: item.subject,
              text: item.text_body,
              html: item.html_body,
            });
            recordSendTimestamp();
            await serverFetch(`/api/admin/email/outbox/${encodeURIComponent(item.id)}/mark-sent`, {
              method: 'POST',
              body: JSON.stringify({ externalId: msgId }),
            });
            emailRetries.delete(item.id);
            sentEmailCount += 1;
            addLog('ok', 'email', `Email la diray -> ${item.to_email} (${item.purpose})`);
            await sleep(1500);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            const tries = (emailRetries.get(item.id) || 0) + 1;
            emailRetries.set(item.id, tries);
            const authFail = /auth|535|login|invalid credentials/i.test(msg);
            if (err?.permanent || authFail || tries >= 2) {
              failedCount += 1;
              await serverFetch(`/api/admin/email/outbox/${encodeURIComponent(item.id)}/mark-failed`, {
                method: 'POST',
                body: JSON.stringify({ errorMessage: msg }),
              });
              emailRetries.delete(item.id);
              addLog('error', 'email', `Email fashilmay -> ${item.to_email}: ${msg}`);
            } else {
              addLog('warn', 'email', `Email isku-day ${tries}/2 (${item.to_email}): ${msg}`);
            }
          } finally {
            inFlightEmail.delete(item.id);
          }
        }
      }
    } else if (emRes.status === 404) {
      serverEmailMode = 'server_not_updated';
    }
  } catch (err) {
    lastPollError = err instanceof Error ? err.message : String(err);
  } finally {
    pollBusy = false;
    if (pollAgain && cfg.adminToken) {
      pollAgain = false;
      setImmediate(() => pollQueues().catch(() => {}));
    }
  }
}

// ── Local Desktop HTTP UI Server (strictly 127.0.0.1) ────────────────────
const app = express();
app.use(express.json({ limit: '256kb' }));

// Reject cross-origin browser requests to localhost control API
app.use('/api', (req, res, next) => {
  const origin = req.headers.origin;
  if (origin && !origin.startsWith(`http://${HOST}:${PORT}`) && !origin.startsWith(`http://localhost:${PORT}`)) {
    res.status(403).json({ error: 'Cross-origin request blocked.' });
    return;
  }
  next();
});

app.use(express.static(PUBLIC_DIR));

app.get('/api/status', (_req, res) => {
  res.json({
    serverUrl: cfg.serverUrl,
    adminPhone: cfg.adminPhone,
    adminName: cfg.adminName,
    authenticated: Boolean(cfg.adminToken),
    autoSend: Boolean(cfg.autoSend),
    delaySeconds: Number(cfg.delaySeconds) || 3,
    maxPerMinute: Number(cfg.maxPerMinute) || 15,
    wa: {
      state: waState,
      phone: waPhone,
      qrDataUrl: waQrDataUrl,
      lastError: waLastError,
      serverMode: serverWaMode,
      pending: serverPendingWa,
      sent: sentWaCount,
    },
    email: {
      configured: isSmtpConfigured(),
      smtpHost: cfg.smtpHost,
      smtpPort: cfg.smtpPort,
      smtpSecure: Boolean(cfg.smtpSecure),
      smtpUser: cfg.smtpUser,
      hasSmtpPass: Boolean(cfg.smtpPass),
      emailFrom: cfg.emailFrom,
      serverMode: serverEmailMode,
      pending: serverPendingEmail,
      sent: sentEmailCount,
    },
    failedCount,
    realtimeConnected,
    lastPollAt,
    lastPollError,
    logs: activityLog.slice(0, 60),
  });
});

app.post('/api/login', async (req, res) => {
  try {
    const serverUrl = normalizeServerUrl(req.body?.serverUrl || cfg.serverUrl);
    const phone = String(req.body?.phone || '').trim();
    const password = String(req.body?.password || '');
    if (!phone || !password) {
      res.status(400).json({ error: 'Fadlan geli lambarka Admin-ka iyo furaha sirta ah.' });
      return;
    }
    cfg.serverUrl = serverUrl;
    const loginRes = await serverFetch('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ phone, password }),
    });
    if (!loginRes.ok) {
      res.status(loginRes.status).json({ error: loginRes.data?.error || 'Soo galiddu way fashilantay.' });
      return;
    }
    if (loginRes.data?.user?.role !== 'admin') {
      res.status(403).json({ error: 'Akoonkan ma laha awoodda Admin-ka.' });
      return;
    }
    cfg.adminToken = String(loginRes.data.token);
    cfg.adminPhone = String(loginRes.data.user.phone || phone);
    cfg.adminName = String(loginRes.data.user.fullName || 'Admin');
    saveConfig(cfg);
    addLog('ok', 'auth', `Admin (${cfg.adminName}) si guul ah ayuu ugu xirmay ${cfg.serverUrl}`);
    stopOtpStream();
    startOtpStream();
    triggerInstantPoll();
    res.json({ ok: true, adminName: cfg.adminName, adminPhone: cfg.adminPhone });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Khalad xiriirka ah.' });
  }
});

app.post('/api/logout', (_req, res) => {
  cfg.adminToken = '';
  cfg.adminName = '';
  saveConfig(cfg);
  stopOtpStream();
  serverPendingWa = 0;
  serverPendingEmail = 0;
  addLog('info', 'auth', 'Fadhigii Admin-ka waa laga baxay.');
  res.json({ ok: true });
});

app.post('/api/toggle-auto', (req, res) => {
  cfg.autoSend = typeof req.body?.autoSend === 'boolean' ? req.body.autoSend : !cfg.autoSend;
  saveConfig(cfg);
  addLog('info', 'system', cfg.autoSend ? 'Auto-Send waa la SHIDAY (ON).' : 'Auto-Send waa la HAKIYAY (OFF).');
  if (cfg.autoSend) pollQueues().catch(() => {});
  res.json({ ok: true, autoSend: cfg.autoSend });
});

app.post('/api/config', (req, res) => {
  const b = req.body || {};
  if (b.serverUrl) cfg.serverUrl = normalizeServerUrl(b.serverUrl);
  if (b.delaySeconds !== undefined) cfg.delaySeconds = Math.max(2, Math.min(20, Number(b.delaySeconds) || 3));
  if (b.maxPerMinute !== undefined) cfg.maxPerMinute = Math.max(1, Math.min(30, Number(b.maxPerMinute) || 15));
  if (b.smtpHost !== undefined) cfg.smtpHost = String(b.smtpHost).trim();
  if (b.smtpPort !== undefined) cfg.smtpPort = Number(b.smtpPort) || 465;
  if (b.smtpSecure !== undefined) cfg.smtpSecure = Boolean(b.smtpSecure);
  if (b.smtpUser !== undefined) cfg.smtpUser = String(b.smtpUser).trim();
  if (b.emailFrom !== undefined) cfg.emailFrom = String(b.emailFrom).trim();
  // Keep existing password if UI leaves blank
  if (typeof b.smtpPass === 'string' && b.smtpPass.length > 0) {
    cfg.smtpPass = b.smtpPass.replace(/\s+/g, ''); // Gmail App Passwords often pasted with spaces
  }
  if (b.clearSmtpPass === true) {
    cfg.smtpPass = '';
  }
  saveConfig(cfg);
  addLog('ok', 'system', 'Dejimaha Desktop Sender-ka (SMTP/Speed) waa la kaydiyay.');
  pollQueues().catch(() => {});
  res.json({ ok: true });
});

app.post('/api/wa/logout', async (_req, res) => {
  await logoutWhatsApp();
  res.json({ ok: true });
});

app.post('/api/wa/reconnect', async (_req, res) => {
  if (waState === 'connected') {
    res.json({ ok: true, message: 'WhatsApp horay ayuu ugu xirnaa.' });
    return;
  }
  connectWhatsApp().catch(() => {});
  res.json({ ok: true });
});

app.post('/api/poll-now', async (_req, res) => {
  await pollQueues();
  res.json({ ok: true });
});

app.post('/api/test-whatsapp', async (req, res) => {
  try {
    const toPhone = String(req.body?.toPhone || '').trim();
    const id = await sendSingleWhatsApp(
      toPhone,
      'CAFAAS Desktop Sender: Tijaabo toos ah oo WhatsApp ah. Haddii aad fariintan heshay, OTP-yada si otomaatig ah oo xad la\'aan ah ayay u baxayaan!',
    );
    addLog('ok', 'whatsapp', `Tijaabo WhatsApp loo diray ${toPhone} (${id})`);
    res.json({ ok: true, id, message: `Fariinta tijaabada ah waa loo diray ${toPhone}!` });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    addLog('error', 'whatsapp', `Tijaabada WhatsApp way fashilantay: ${msg}`);
    res.status(400).json({ error: msg });
  }
});

app.post('/api/test-email', async (req, res) => {
  try {
    const toEmail = String(req.body?.toEmail || cfg.smtpUser || '').trim();
    const id = await sendSingleEmail({
      to: toEmail,
      subject: 'CAFAAS — Tijaabo Desktop Email Sender',
      text: 'CAFAAS Desktop Sender: Tijaabo toos ah oo Email OTP ah. Haddii aad email-kan heshay, OTP-yada Email-ka si otomaatig ah ayay u baxayaan!',
      html: '<div style="font-family:Arial,sans-serif;padding:18px;border:1px solid #d9e6df;border-radius:12px;"><h3 style="color:#0B6B43;margin-top:0;">CAFAAS Desktop Sender</h3><p>Tijaabo toos ah oo Email OTP ah. Haddii aad email-kan heshay, OTP-yada Email-ka si otomaatig ah ayay u baxayaan!</p></div>',
    });
    addLog('ok', 'email', `Tijaabo Email loo diray ${toEmail} (${id})`);
    res.json({ ok: true, id, message: `Email-ka tijaabada ah waa loo diray ${toEmail}!` });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    addLog('error', 'email', `Tijaabada Email way fashilantay: ${msg}`);
    res.status(400).json({ error: msg });
  }
});

app.listen(PORT, HOST, () => {
  addLog('ok', 'system', `CAFAAS Desktop Sender wuxuu ka shaqeynayaa http://${HOST}:${PORT}`);
  connectWhatsApp().catch(() => {});
  if (cfg.adminToken) startOtpStream();
  pollQueues().catch(() => {});
  setInterval(() => {
    pollQueues().catch(() => {});
  }, Math.max(2500, Math.min(Number(cfg.pollIntervalMs) || 3000, 3000)));
});
