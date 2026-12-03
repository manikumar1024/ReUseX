import dotenv from 'dotenv';
import crypto from 'crypto';

dotenv.config();

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  databaseUrl: string;
  databaseSsl: 'disable' | 'require' | 'verify-ca';
  databaseSslCa?: string;
  sessionSecret: string;
  sessionCookieName: string;
  sessionTtlDays: number;
  frontendUrl: string;
  corsOrigins: string[];
  googleClientId?: string;
  googleClientSecret?: string;
  googleCallbackUrl?: string;
  allowTestAuth: boolean;
  aiMode: 'disabled' | 'mock' | 'granite' | 'watsonx';
  ibmApiKey?: string;
  ibmProjectId?: string;
  ibmWatsonxUrl: string;
  ibmModelId: string;
  uploadDir: string;
  cloudinaryCloudName?: string;
  cloudinaryApiKey?: string;
  cloudinaryApiSecret?: string;
  serveFrontend: boolean;
  trustProxy: boolean;
}

let cachedConfig: AppConfig | null = null;

function parseNodeEnv(): 'development' | 'test' | 'production' {
  const raw = (process.env.NODE_ENV || 'development').toLowerCase();
  if (raw === 'production' || raw === 'test') return raw;
  return 'development';
}

export function getConfig(): AppConfig {
  if (cachedConfig) return cachedConfig;

  const nodeEnv = parseNodeEnv();
  const databaseUrl = process.env.DATABASE_URL?.trim() || '';
  if (!databaseUrl) {
    throw new Error('Missing required environment variable: DATABASE_URL');
  }

  let sessionSecret = process.env.SESSION_SECRET?.trim() || '';
  if (nodeEnv === 'production') {
    if (!sessionSecret || sessionSecret.length < 32 || sessionSecret.includes('change-this')) {
      throw new Error('SESSION_SECRET must be set to a strong random value (at least 32 characters) in production.');
    }
  } else if (!sessionSecret) {
    // Ephemeral random secret per dev/test process when unset — never a predictable constant
    sessionSecret = nodeEnv === 'test'
      ? 'test-only-ephemeral-session-secret-0123456789'
      : crypto.randomBytes(32).toString('hex');
  }

  const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/+$/, '');
  const extraCors = (process.env.CORS_ORIGIN || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const corsOrigins = Array.from(new Set([frontendUrl, ...extraCors]));

  const rawSsl = (process.env.DATABASE_SSL || '').toLowerCase();
  let databaseSsl: 'disable' | 'require' | 'verify-ca' = 'disable';
  if (rawSsl === 'verify-ca' || rawSsl === 'verify-full') {
    databaseSsl = 'verify-ca';
  } else if (rawSsl === 'true' || rawSsl === 'require') {
    databaseSsl = 'require';
  } else if (nodeEnv === 'production' && !databaseUrl.includes('localhost') && !databaseUrl.includes('127.0.0.1') && !databaseUrl.includes('@postgres:')) {
    databaseSsl = 'require';
  }

  const rawAiMode = (process.env.AI_MODE || '').toLowerCase();
  let aiMode: AppConfig['aiMode'] = 'disabled';
  if (nodeEnv === 'test' && (rawAiMode === 'mock' || !rawAiMode)) {
    aiMode = 'mock';
  } else if (rawAiMode === 'granite' || rawAiMode === 'watsonx') {
    aiMode = rawAiMode;
  } else if (rawAiMode === 'mock' && nodeEnv === 'development') {
    aiMode = 'mock';
  }

  const port = parseInt(process.env.PORT || '4000', 10);
  if (!Number.isFinite(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid PORT value: ${process.env.PORT}`);
  }

  cachedConfig = {
    nodeEnv,
    port,
    databaseUrl,
    databaseSsl,
    databaseSslCa: process.env.DATABASE_SSL_CA,
    sessionSecret,
    sessionCookieName: 'reusex_session',
    sessionTtlDays: Math.max(1, parseInt(process.env.SESSION_TTL_DAYS || '7', 10) || 7),
    frontendUrl,
    corsOrigins,
    googleClientId: process.env.GOOGLE_CLIENT_ID?.trim() || undefined,
    googleClientSecret: process.env.GOOGLE_CLIENT_SECRET?.trim() || undefined,
    googleCallbackUrl: process.env.GOOGLE_CALLBACK_URL?.trim() || undefined,
    allowTestAuth: nodeEnv === 'test' && process.env.ALLOW_TEST_AUTH === 'true',
    aiMode,
    ibmApiKey: process.env.IBM_GRANITE_API_KEY?.trim() || undefined,
    ibmProjectId: process.env.IBM_PROJECT_ID?.trim() || undefined,
    ibmWatsonxUrl: (process.env.IBM_WATSONX_URL || 'https://us-south.ml.cloud.ibm.com').replace(/\/+$/, ''),
    ibmModelId: process.env.IBM_GRANITE_MODEL_ID || 'ibm/granite-3-8b-instruct',
    uploadDir: process.env.UPLOAD_DIR || 'uploads',
    cloudinaryCloudName: process.env.CLOUDINARY_CLOUD_NAME?.trim() || undefined,
    cloudinaryApiKey: process.env.CLOUDINARY_API_KEY?.trim() || undefined,
    cloudinaryApiSecret: process.env.CLOUDINARY_API_SECRET?.trim() || undefined,
    serveFrontend: process.env.SERVE_FRONTEND === 'true' || (nodeEnv === 'production' && process.env.SERVE_FRONTEND !== 'false'),
    trustProxy: process.env.TRUST_PROXY === 'true' || nodeEnv === 'production',
  };

  return cachedConfig;
}

export function resetConfigForTests(): void {
  cachedConfig = null;
}
