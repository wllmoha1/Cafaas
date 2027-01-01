import crypto from 'node:crypto';
import { config } from '../config.js';
import { getDb } from '../db/database.js';

function getSecretCipherKey(): Buffer {
  return crypto.createHash('sha256').update(`${config.jwtSecret}:cafaas-private-v1`).digest();
}

export function encryptPrivateValue(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getSecretCipherKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

export function decryptPrivateValue(encoded: string): string {
  try {
    const [ivHex, tagHex, dataHex] = encoded.split(':');
    if (!ivHex || !tagHex || !dataHex) return '';
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      getSecretCipherKey(),
      Buffer.from(ivHex, 'hex'),
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]);
    return dec.toString('utf8');
  } catch {
    return '';
  }
}

export function readPrivateSetting(key: string): string {
  const db = getDb();
  const row = db
    .prepare('SELECT value_enc FROM private_settings WHERE key = ?')
    .get(key) as { value_enc: string } | undefined;
  if (!row?.value_enc) return '';
  return decryptPrivateValue(row.value_enc);
}

export function writePrivateSetting(
  key: string,
  value: string,
  actorUserId?: string | null,
): void {
  const db = getDb();
  const now = new Date().toISOString();
  if (!value) {
    db.prepare('DELETE FROM private_settings WHERE key = ?').run(key);
    return;
  }
  db.prepare(
    `INSERT INTO private_settings (key, value_enc, updated_by, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_enc = excluded.value_enc, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
  ).run(key, encryptPrivateValue(value), actorUserId ?? null, now);
}

export function safeCompareSecret(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
