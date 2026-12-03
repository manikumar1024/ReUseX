import path from 'path';
import fs from 'fs';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { getConfig } from './config/env';
import { checkDatabaseReadiness, closePool } from './config/database';
import { csrfProtection } from './middleware/csrf';
import { errorHandler } from './middleware/errorHandler';
import { authRoutes } from './routes/auth';
import { resourceRoutes } from './routes/resources';
import { requirementRoutes } from './routes/requirements';
import { searchRoutes } from './routes/search';
import { loanRoutes } from './routes/loans';
import { aiRoutes } from './routes/ai';
import { adminRoutes } from './routes/admin';
import { impactRoutes } from './routes/impact';
import { notificationRoutes } from './routes/notifications';
import { ragRoutes } from './routes/rag';
import { userRoutes } from './routes/users';
import { statsRoutes } from './routes/stats';

const cfg = getConfig();
const app = express();

if (cfg.trustProxy) {
  app.set('trust proxy', 1);
}

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", 'https://accounts.google.com', 'https://apis.google.com'],
        frameSrc: ["'self'", 'https://accounts.google.com'],
        connectSrc: ["'self'", 'https://accounts.google.com', 'https://oauth2.googleapis.com'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https://lh3.googleusercontent.com', 'https://res.cloudinary.com'],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://accounts.google.com', 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
      },
    },
  })
);

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 500,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many requests, please try again later.' } },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.path === '/me' || req.path === '/config' || req.path === '/institutions',
  message: { error: { code: 'AUTH_RATE_LIMITED', message: 'Too many authentication attempts. Please wait a few minutes and try again.' } },
});

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) {
        callback(null, true);
        return;
      }
      if (
        cfg.corsOrigins.includes(origin) ||
        (cfg.nodeEnv !== 'production' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))
      ) {
        callback(null, true);
      } else {
        callback(new Error('Not allowed by CORS'));
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token'],
  })
);

app.use(cookieParser());
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
if (cfg.nodeEnv !== 'test') {
  app.use(morgan(cfg.nodeEnv === 'production' ? 'combined' : 'dev'));
}

// Serve uploaded images safely
const uploadPath = path.resolve(cfg.uploadDir);
if (!fs.existsSync(uploadPath)) {
  fs.mkdirSync(uploadPath, { recursive: true });
}
app.use('/uploads', express.static(uploadPath));

app.use('/api/', apiLimiter);
app.use('/api/', csrfProtection);

// Health & Readiness endpoints
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'reusex-api',
    timestamp: new Date().toISOString(),
    version: '2.0.0',
    aiMode: cfg.aiMode,
  });
});

app.get('/api/ready', async (_req, res) => {
  const dbReady = await checkDatabaseReadiness();
  if (!dbReady) {
    res.status(503).json({ status: 'unavailable', database: 'disconnected' });
    return;
  }
  res.json({ status: 'ready', database: 'connected' });
});

// API Routes
app.use('/api/auth', authLimiter, authRoutes);
app.use('/api/resources', resourceRoutes);
app.use('/api/requirements', requirementRoutes);
app.use('/api/search', searchRoutes);
app.use('/api/loans', loanRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/impact', impactRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/rag', ragRoutes);
app.use('/api/users', userRoutes);
app.use('/api/stats', statsRoutes);

// Explicit 404 for unknown API endpoints before SPA fallback
app.use('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found', code: 'NOT_FOUND' });
});

// Single-origin static frontend serving (enabled automatically in production or when SERVE_FRONTEND=true)
if (cfg.serveFrontend) {
  const candidates = [
    path.resolve(__dirname, '../../frontend/dist'),
    path.resolve(process.cwd(), '../frontend/dist'),
    path.resolve(process.cwd(), 'frontend/dist'),
  ];
  const frontendDist = candidates.find((p) => fs.existsSync(path.join(p, 'index.html')));
  if (frontendDist) {
    app.use(express.static(frontendDist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) {
        next();
        return;
      }
      res.sendFile(path.join(frontendDist, 'index.html'));
    });
  } else if (cfg.nodeEnv === 'production') {
    console.warn('SERVE_FRONTEND is enabled, but frontend/dist/index.html was not found.');
  }
}

app.use(errorHandler);

if (cfg.nodeEnv !== 'test' && require.main === module) {
  if (cfg.nodeEnv === 'production' && (!cfg.cloudinaryCloudName || !cfg.cloudinaryApiKey || !cfg.cloudinaryApiSecret)) {
    console.warn('Warning: Cloudinary credentials are not set in production. Uploaded images will use ephemeral local storage.');
  }

  const server = app.listen(cfg.port, '0.0.0.0', () => {
    console.log(`ReUseX listening on http://0.0.0.0:${cfg.port} (${cfg.nodeEnv}, AI=${cfg.aiMode}, serveFrontend=${cfg.serveFrontend})`);
  });

  const shutdown = async (signal: string) => {
    console.log(`Received ${signal}, shutting down gracefully...`);
    server.close(async () => {
      await closePool().catch(() => {});
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

export default app;
