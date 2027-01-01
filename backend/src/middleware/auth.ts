import type { Request, Response, NextFunction } from 'express';
import { verifyJwt, type JwtPayload } from '../utils/crypto.js';
import { getDb } from '../db/database.js';

declare global {
  namespace Express {
    interface Request {
      authUser?: JwtPayload;
    }
  }
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Fadlan soo gal akoonkaaga (Token lama helin).' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const payload = verifyJwt(token);
  if (!payload || payload.tokenType === 'password_reset') {
    res.status(401).json({ error: 'Fadhigaagu wuu dhacay. Fadlan mar kale soo gal.' });
    return;
  }
  const db = getDb();
  const user = db
    .prepare('SELECT id, role, is_active FROM users WHERE id = ?')
    .get(payload.sub) as { id: string; role: 'passenger' | 'driver' | 'admin'; is_active: number } | undefined;

  if (!user) {
    res.status(401).json({ error: 'Fadhigaagu wuu dhacay ama akoonka lama helin. Fadlan mar kale soo gal.' });
    return;
  }
  if (!user.is_active) {
    res.status(403).json({ error: 'Akoonkan waa la xiray.' });
    return;
  }

  req.authUser = { ...payload, role: user.role };
  next();
}

export function optionalAuth(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    const payload = verifyJwt(header.slice('Bearer '.length).trim());
    if (payload && payload.tokenType !== 'password_reset') {
      req.authUser = payload;
    }
  }
  next();
}

export function requireRole(...roles: Array<'passenger' | 'driver' | 'admin'>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Fadlan soo gal akoonkaaga.' });
      return;
    }
    if (!roles.includes(req.authUser.role)) {
      res.status(403).json({ error: 'Awood uma lihid inaad sameyso ficilkan.' });
      return;
    }
    next();
  };
}
