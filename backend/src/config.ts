import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const config = {
  port: Number(process.env.PORT ?? 4000),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  isProduction: process.env.NODE_ENV === 'production',
  jwtSecret:
    process.env.JWT_SECRET ?? 'cafaas-dev-only-jwt-secret-change-in-production',
  databasePath:
    process.env.DATABASE_PATH ??
    path.resolve(__dirname, '..', 'data', 'cafaas.sqlite'),
  corsOrigin: process.env.CORS_ORIGIN ?? '*',
  brandAssetsDir: path.resolve(__dirname, '..', '..', 'assets', 'brand'),
  adminWebDistDir: path.resolve(__dirname, '..', '..', 'admin-web', 'dist'),

  payment: {
    defaultMode: (process.env.PAYMENT_MODE ?? 'sandbox') as 'sandbox' | 'live',
    waafipayBaseUrl:
      process.env.WAAFIPAY_BASE_URL ?? 'https://api.waafipay.net/asm',
    waafipayMerchantUid: process.env.WAAFIPAY_MERCHANT_UID ?? '',
    waafipayApiUserId: process.env.WAAFIPAY_API_USER_ID ?? '',
    waafipayApiKey: process.env.WAAFIPAY_API_KEY ?? '',
    webhookSecret:
      process.env.PAYMENT_WEBHOOK_SECRET ?? 'cafaas-dev-webhook-secret',
  },

  sms: {
    defaultMode: (process.env.SMS_MODE ?? 'sandbox') as 'sandbox' | 'live',
    gatewayUrl: process.env.SMS_GATEWAY_URL ?? '',
    apiKey: process.env.SMS_API_KEY ?? '',
    senderId: process.env.SMS_SENDER_ID ?? 'CAFAAS',
  },

  whatsapp: {
    defaultMode: (process.env.WHATSAPP_MODE ?? 'admin_queue') as
      | 'admin_queue'
      | 'cloud_api'
      | 'webhook',
    senderPhone: process.env.WHATSAPP_SENDER_PHONE ?? '+252619232487',
    cloudApiUrl:
      process.env.WHATSAPP_CLOUD_API_URL ?? 'https://graph.facebook.com/v21.0',
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID ?? '',
    accessToken: process.env.WHATSAPP_ACCESS_TOKEN ?? '',
    webhookUrl: process.env.WHATSAPP_WEBHOOK_URL ?? '',
    webhookToken: process.env.WHATSAPP_WEBHOOK_TOKEN ?? '',
  },
};
