import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import { config } from './config.js';
import { getDb } from './db/database.js';
import { seedDatabase } from './db/seed.js';
import { getPublicConfig } from './services/settings.js';
import { startScheduler } from './services/scheduler.js';
import {
  drainPendingEmbeddedWhatsapp,
  getActiveWhatsappMode,
} from './services/whatsapp.js';
import {
  hasEmbeddedWhatsappCreds,
  setEmbeddedWhatsappOnOpen,
  startEmbeddedWhatsapp,
  stopEmbeddedWhatsapp,
} from './services/whatsappEmbedded.js';
import { authRouter } from './routes/auth.js';
import { tripsRouter } from './routes/trips.js';
import { ticketsRouter } from './routes/tickets.js';
import { paymentsRouter } from './routes/payments.js';
import { driverRouter } from './routes/driver.js';
import { adminRouter } from './routes/admin.js';
import { smsGatewayRouter } from './routes/smsGateway.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(
    cors({
      origin: config.corsOrigin === '*' ? true : config.corsOrigin.split(','),
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '2mb' }));

  // Serve CAFAAS brand assets (logo & icon)
  if (fs.existsSync(config.brandAssetsDir)) {
    app.use('/brand', express.static(config.brandAssetsDir, { maxAge: '7d' }));
  }

  // Health & lightweight keep-alive ping (never cached across proxies/CDNs)
  app.get('/api/ping', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).type('text/plain').send('ok');
  });

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ status: 'ok', service: 'CAFAAS API', time: new Date().toISOString() });
  });

  app.get('/api/config', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getPublicConfig());
  });

  // Domain routes
  app.use('/api/auth', authRouter);
  app.use('/api/trips', tripsRouter);
  app.use('/api/tickets', ticketsRouter);
  app.use('/api/payments', paymentsRouter);
  app.use('/api/driver', driverRouter);
  app.use('/api/sms-gateway', smsGatewayRouter);
  app.use('/api/admin', adminRouter);

  // Serve built Admin Web Control Panel at /admin
  if (fs.existsSync(config.adminWebDistDir)) {
    app.use('/admin', express.static(config.adminWebDistDir));
    app.get('/admin/*', (_req, res) => {
      res.sendFile(path.join(config.adminWebDistDir, 'index.html'));
    });
  }

  // Serve built Android APKs for direct download at /downloads
  const apkDir = path.resolve(config.brandAssetsDir, '..', '..', 'apk');
  if (fs.existsSync(apkDir)) {
    app.use('/downloads', express.static(apkDir));
  }

  app.get('/', (_req, res) => {
    const landingHtml = path.resolve(config.brandAssetsDir, '..', '..', 'infinityfree_htdocs', 'index.html');
    if (fs.existsSync(landingHtml)) {
      res.sendFile(landingHtml);
      return;
    }
    res.json({
      app: 'CAFAAS API',
      version: '2.0.0',
      adminPanel: '/admin',
      downloads: {
        passengerApk: '/downloads/CAFAAS-Passenger.apk',
        driverApk: '/downloads/CAFAAS-Driver.apk',
      },
      docs: {
        config: '/api/config',
        trips: '/api/trips',
        routes: '/api/trips/routes',
        health: '/api/health',
      },
    });
  });

  // Central error handler (no stack traces leaked)
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[CAFAAS API Error]', err.message);
    res.status(500).json({ error: 'Khalad farsamo ayaa ka dhacay server-ka.' });
  });

  return app;
}

const isEntrypoint = process.argv[1]?.includes('server');
if (isEntrypoint) {
  getDb();
  seedDatabase();
  startScheduler();
  const app = createApp();
  const server = app.listen(config.port, '0.0.0.0', () => {
    console.log(`CAFAAS Backend API running on http://0.0.0.0:${config.port}`);
    console.log(`CAFAAS Admin Web Panel -> http://localhost:${config.port}/admin`);
  });

  // Start 24/7 embedded WhatsApp engine automatically if enabled or previously paired
  setEmbeddedWhatsappOnOpen(() => {
    drainPendingEmbeddedWhatsapp().catch(() => {});
  });
  if (config.nodeEnv !== 'test') {
    if (getActiveWhatsappMode() === 'embedded_qr' || hasEmbeddedWhatsappCreds()) {
      startEmbeddedWhatsapp().catch((err: unknown) => {
        console.error('[CAFAAS WA-CLOUD] Auto-start failed:', err instanceof Error ? err.message : err);
      });
    }
  }
  // Periodic safety drain for any queued messages while embedded_qr is connected
  const embeddedDrainTimer = setInterval(() => {
    if (getActiveWhatsappMode() === 'embedded_qr') {
      drainPendingEmbeddedWhatsapp().catch(() => {});
    }
  }, 15_000);
  embeddedDrainTimer.unref?.();

  // Keep sockets open slightly longer than reverse proxies (Cloudflare/Render/Fly/Railway)
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.on('error', (err) => {
    console.error('[CAFAAS Server Error]', err);
    process.exit(1);
  });

  const shutdown = (signal: string) => {
    console.log(`[CAFAAS] ${signal} received — shutting down cleanly...`);
    clearInterval(embeddedDrainTimer);
    stopEmbeddedWhatsapp().catch(() => {});
    server.close(() => {
      try {
        getDb().close();
      } catch {
        // Ignore close errors
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 8000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
