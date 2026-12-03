# ReUseX — Production Deployment Guide (`DEPLOYMENT.md`)

## 1. Recommended Architecture (Low-Cost / Student-Friendly)

We recommend a **same-origin or reverse-proxied architecture** so that `HttpOnly`, `SameSite=Lax` session cookies work seamlessly without third-party cookie restrictions:

| Component | Recommended Provider | Notes |
|-----------|---------------------|-------|
| **Frontend + API Reverse Proxy** | **Render** (Web Service) or **Railway** or **Vercel + Render** | With `SERVE_FRONTEND=true` on a single Render/Railway Node service, frontend and `/api` share the exact same HTTPS origin. Alternatively, host frontend on Vercel/Cloudflare Pages with a `/api/*` rewrite to your backend. |
| **PostgreSQL + pgvector** | **Neon** or **Supabase** or **Render PostgreSQL** | Managed PostgreSQL 16+. Enable `uuid-ossp`; enable `vector` if using semantic embeddings. |
| **Durable Image Storage** | **Cloudinary** | Set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`. Avoid relying on ephemeral container disks in production. |

> **Cost Note:** Free tiers on Render/Neon/Cloudinary have usage, sleep, or storage limits that change over time—verify current provider quotas before production launch.

---

## 2. Pre-Deployment Checklist

1. Generate a strong `SESSION_SECRET` (at least 32 characters):
   ```bash
   openssl rand -hex 32
   ```
2. Configure Google Cloud Console OAuth credentials (see [AUTH_SETUP.md](./AUTH_SETUP.md)).
3. Provision PostgreSQL and run migrations:
   ```bash
   cd backend
   npm ci
   npm run db:migrate
   ```
4. Bootstrap the initial administrator (after signing in once with Google, or pre-registering the email):
   ```bash
   INITIAL_ADMIN_EMAIL=admin@your-university.edu npm run db:bootstrap-admin
   ```

---

## 3. Production Build & Start

### Single-Origin Node Deployment (`SERVE_FRONTEND=true`)
```bash
# Build frontend
cd frontend && npm ci && npm run build

# Build & start backend
cd ../backend && npm ci && npm run build
NODE_ENV=production SERVE_FRONTEND=true npm start
```

### Docker Compose Deployment
```bash
# Set required variables in .env (POSTGRES_PASSWORD, SESSION_SECRET, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, etc.)
docker compose up -d --build
```

---

## 4. Health, Readiness & Rollback

- **Liveness:** `GET /api/health` -> `200 OK`
- **Readiness:** `GET /api/ready` -> `200 OK` when PostgreSQL responds to `SELECT 1`, `503` otherwise.
- **Database Backup:**
  ```bash
  pg_dump "$DATABASE_URL" --format=custom --file=reusex_backup.dump
  ```
- **Rollback:**
  1. Re-deploy the previous application release/container tag.
  2. Restore database from `pg_dump` if a destructive change occurred (`pg_restore --clean --if-exists -d "$DATABASE_URL" reusex_backup.dump`).
