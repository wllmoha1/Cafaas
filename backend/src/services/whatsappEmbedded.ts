import fs from 'node:fs';
import path from 'node:path';
import pino from 'pino';
import QRCode from 'qrcode';
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type WASocket,
} from '@whiskeysockets/baileys';
import { config } from '../config.js';

export type EmbeddedWaState =
  | 'stopped'
  | 'connecting'
  | 'qr'
  | 'connected'
  | 'logged_out';

export interface EmbeddedWaLogEntry {
  time: string;
  level: 'info' | 'ok' | 'warn' | 'error';
  message: string;
}

const MAX_PER_MINUTE = 15;
const AUTH_DIR =
  config.databasePath === ':memory:'
    ? ''
    : path.join(path.dirname(config.databasePath), 'wa_auth');

let sock: WASocket | null = null;
let state: EmbeddedWaState = 'stopped';
let qrDataUrl: string | null = null;
let phone: string | null = null;
let lastError: string | null = null;
let lastConnectedAt: string | null = null;
let sentCount = 0;
let failedCount = 0;
let connecting = false;
let manualStop = false;
let reconnectTimer: NodeJS.Timeout | null = null;
let reconnectAttempts = 0;
let onOpenCallback: (() => void) | null = null;

const sentTimestamps: number[] = [];
const logs: EmbeddedWaLogEntry[] = [];

function maskOtp(text: string): string {
  return String(text ?? '').replace(/\b\d{6}\b/g, '••••••');
}

function pushLog(level: EmbeddedWaLogEntry['level'], message: string): void {
  const safe = maskOtp(message);
  logs.unshift({ time: new Date().toISOString(), level, message: safe });
  if (logs.length > 40) logs.length = 40;
  if (config.nodeEnv !== 'test') {
    const tag = '[CAFAAS WA-CLOUD]';
    if (level === 'error') console.error(tag, safe);
    else console.log(tag, safe);
  }
}

export function setEmbeddedWhatsappOnOpen(cb: () => void): void {
  onOpenCallback = cb;
}

export function hasEmbeddedWhatsappCreds(): boolean {
  if (!AUTH_DIR) return false;
  return fs.existsSync(path.join(AUTH_DIR, 'creds.json'));
}

export function isEmbeddedWhatsappConnected(): boolean {
  return Boolean(sock && state === 'connected');
}

export function canEmbeddedSendNow(): boolean {
  const cutoff = Date.now() - 60_000;
  while (sentTimestamps.length > 0 && sentTimestamps[0] < cutoff) {
    sentTimestamps.shift();
  }
  return sentTimestamps.length < MAX_PER_MINUTE;
}

export function getEmbeddedWhatsappStatus() {
  return {
    state,
    connected: isEmbeddedWhatsappConnected(),
    phone,
    qrDataUrl,
    hasSavedCreds: hasEmbeddedWhatsappCreds(),
    authDir: AUTH_DIR || null,
    lastError,
    lastConnectedAt,
    sentCount,
    failedCount,
    maxPerMinute: MAX_PER_MINUTE,
    logs: logs.slice(0, 15),
  };
}

function scheduleReconnect(delayMs?: number): void {
  if (manualStop || config.nodeEnv === 'test' || !AUTH_DIR) return;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  const computed =
    delayMs ??
    Math.min(30_000, 3_000 * Math.pow(2, Math.min(reconnectAttempts, 4))) +
      Math.floor(Math.random() * 1_000);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    startEmbeddedWhatsapp().catch((err: unknown) => {
      pushLog('error', `Dib-u-xirista way fashilantay: ${err instanceof Error ? err.message : String(err)}`);
    });
  }, computed);
  reconnectTimer.unref?.();
}

export async function startEmbeddedWhatsapp(): Promise<ReturnType<typeof getEmbeddedWhatsappStatus>> {
  if (config.nodeEnv === 'test' || !AUTH_DIR) {
    lastError = 'Embedded QR engine kuma shaqeynayo mode-ka tijaabada (:memory:).';
    return getEmbeddedWhatsappStatus();
  }
  if (connecting || (sock && state === 'connected')) {
    return getEmbeddedWhatsappStatus();
  }
  manualStop = false;
  connecting = true;
  state = 'connecting';
  lastError = null;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  try {
    fs.mkdirSync(AUTH_DIR, { recursive: true });
    const { state: authState, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    let version: [number, number, number] | undefined;
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest.version;
    } catch {
      version = undefined;
    }

    const activeSock = makeWASocket({
      ...(version ? { version } : {}),
      auth: authState,
      printQRInTerminal: false,
      logger: pino({ level: 'silent' }),
      browser: ['CAFAAS Cloud Server', 'Chrome', '1.0.0'],
      markOnlineOnConnect: false,
      syncFullHistory: false,
    });

    sock = activeSock;
    activeSock.ev.on('creds.update', () => {
      saveCreds().catch((err: unknown) => {
        pushLog('error', `Kaydinta creds way fashilantay: ${err instanceof Error ? err.message : String(err)}`);
      });
    });

    activeSock.ev.on('connection.update', async (update) => {
      // Ignore stale events from a replaced socket
      if (sock !== activeSock) return;
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        try {
          qrDataUrl = await QRCode.toDataURL(qr, { width: 260, margin: 1 });
          state = 'qr';
          lastError = null;
          pushLog('info', 'QR code cusub waa diyaar — ku scan WhatsApp-kaaga.');
        } catch (err) {
          pushLog('error', `QR code lama samayn karin: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      if (connection === 'open') {
        reconnectAttempts = 0;
        qrDataUrl = null;
        state = 'connected';
        lastError = null;
        lastConnectedAt = new Date().toISOString();
        const jid = activeSock.user?.id ?? '';
        phone = jid ? `+${jid.split(':')[0].split('@')[0]}` : 'Connected';
        pushLog('ok', `24/7 Server WhatsApp si guul ah ayuu u xirmay (${phone}).`);
        if (onOpenCallback) {
          setTimeout(() => {
            onOpenCallback?.();
          }, 500).unref?.();
        }
      }

      if (connection === 'close') {
        const statusCode = (lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)
          ?.output?.statusCode;
        const loggedOut = statusCode === DisconnectReason.loggedOut;
        sock = null;
        qrDataUrl = null;
        phone = null;

        if (manualStop) {
          state = 'stopped';
          pushLog('info', 'Server WhatsApp waa la joojiyay.');
          return;
        }
        if (loggedOut) {
          reconnectAttempts = 0;
          state = 'logged_out';
          lastError = 'WhatsApp waa laga baxay (Logged out). Taabo "Beddel Lambar / QR Cusub".';
          pushLog('warn', lastError);
        } else {
          reconnectAttempts += 1;
          state = 'connecting';
          lastError =
            lastDisconnect?.error instanceof Error
              ? lastDisconnect.error.message
              : `Xiriirku wuu go'ay (code ${statusCode ?? '?'})`;
          pushLog('warn', `${lastError} — dib ayaa loo xirayaa...`);
          scheduleReconnect();
        }
      }
    });
  } catch (err) {
    sock = null;
    state = 'stopped';
    lastError = err instanceof Error ? err.message : String(err);
    pushLog('error', `Khalad Baileys: ${lastError}`);
    scheduleReconnect(8_000);
  } finally {
    connecting = false;
  }

  return getEmbeddedWhatsappStatus();
}

export async function stopEmbeddedWhatsapp(): Promise<void> {
  manualStop = true;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  const active = sock;
  sock = null;
  qrDataUrl = null;
  phone = null;
  state = 'stopped';
  if (active) {
    try {
      active.end(undefined);
    } catch {
      // Ignore close error
    }
  }
}

export async function logoutEmbeddedWhatsapp(): Promise<ReturnType<typeof getEmbeddedWhatsappStatus>> {
  manualStop = true;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  const active = sock;
  sock = null;
  qrDataUrl = null;
  phone = null;
  lastError = null;
  state = 'stopped';
  try {
    if (active) {
      await active.logout().catch(() => {});
      active.end(undefined);
    }
  } finally {
    if (AUTH_DIR && fs.existsSync(AUTH_DIR)) {
      fs.rmSync(AUTH_DIR, { recursive: true, force: true });
    }
    pushLog('info', 'Fadhigii hore waa la tirtiray — QR cusub ayaa la diyaarinayaa.');
  }
  if (config.nodeEnv !== 'test' && AUTH_DIR) {
    manualStop = false;
    await startEmbeddedWhatsapp();
  }
  return getEmbeddedWhatsappStatus();
}

export interface EmbeddedSendError extends Error {
  permanent?: boolean;
}

export async function sendEmbeddedWhatsappText(
  toPhone: string,
  text: string,
): Promise<{ externalId: string }> {
  if (!sock || state !== 'connected') {
    throw new Error('Server WhatsApp (24/7 QR) wali kuma xirna.');
  }
  if (!canEmbeddedSendNow()) {
    throw new Error(`Xadka dirista (${MAX_PER_MINUTE}/daqiiqo) waa la gaaray — sug wax yar.`);
  }
  const digits = String(toPhone ?? '').replace(/\D/g, '');
  if (digits.length < 7) {
    const err: EmbeddedSendError = new Error('Lambarka taleefanku ma saxna.');
    err.permanent = true;
    throw err;
  }

  let targetJid = `${digits}@s.whatsapp.net`;
  try {
    const check = await sock.onWhatsApp(digits);
    if (Array.isArray(check) && check.length > 0) {
      if (!check[0]?.exists) {
        const err: EmbeddedSendError = new Error('Lambarkani WhatsApp kuma diiwaangashana.');
        err.permanent = true;
        throw err;
      }
      if (check[0].jid) targetJid = check[0].jid;
    }
  } catch (err) {
    if ((err as EmbeddedSendError)?.permanent) throw err;
  }

  try {
    const sent = await sock.sendMessage(targetJid, { text: String(text) });
    sentTimestamps.push(Date.now());
    sentCount += 1;
    const externalId = sent?.key?.id ?? `WA-CLOUD-QR-${Date.now()}`;
    pushLog('ok', `La diray -> +${digits} (${externalId})`);
    return { externalId };
  } catch (err) {
    failedCount += 1;
    const msg = err instanceof Error ? err.message : String(err);
    pushLog('error', `Diristu way fashilantay (+${digits}): ${msg}`);
    throw err;
  }
}
