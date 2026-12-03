# ReUseX — Complete Security, Database, and Codebase Audit

**Audit Date:** 2026-12-02  
**Repository:** `manikumar1024/ReUseX`  
**Scope:** Full-stack inspection of `backend/`, `frontend/`, `database/`, `docker-compose.yml`, environment templates, dependencies, tests, and local PostgreSQL state.

---

## Executive Summary

ReUseX (historically named *AI CampusLoop* in several files) has a functional React + Express + PostgreSQL + pgvector foundation, but contains **critical security vulnerabilities, database schema bugs, inventory race conditions, unauthenticated/insecure auth flows, fabricated sustainability/AI outputs, and incomplete production readiness**.

### Baseline Verification (Pre-Fix)
- **Backend TypeScript (`tsc --noEmit`):** Exits 0.
- **Backend Unit Tests (`jest`):** 3 suites, 36 tests pass (all unit-level simulation/mock tests; zero API/DB integration tests).
- **Frontend Lint (`oxlint`):** 0 errors, 3 warnings (`SidebarContent` created inside render in `AppLayout.tsx`, `setState` inside `useEffect` in `ProfilePage.tsx`).
- **Frontend Build (`tsc -b && vite build`):** Builds with Vite 8.
- **Local Database (`campusloop` on PostgreSQL 18.6):** Contains live seed/user data (29 users, 5 departments, 9 categories, 30 resources, 16 requirements, 12 loans, 10 reviews, 10 impact records, 3 knowledge documents, 9 chunks) with `uuid-ossp` 1.1 and `vector` 0.8.6 installed.

---

## Priority Findings

### Critical Priority

| ID | Category | Location | Issue & Cause | Planned Resolution |
|----|----------|----------|---------------|--------------------|
| **CRIT-01** | SQL Injection | `backend/src/routes/resources.ts:360` | Notification `INSERT` interpolates `r.title` directly into SQL (`'Someone has requested your resource: ' + r.title`). A resource title with `'` causes syntax errors or SQL injection. | Parameterize all values (`$1`, `$2`, `$3`). |
| **CRIT-02** | Auth Secret Fallback | `backend/src/middleware/auth.ts:26,64`, `backend/src/routes/auth.ts:55,90` | Uses predictable `'dev-secret'` fallback when `JWT_SECRET` is unset, allowing token forgery. | Remove JWT secret fallbacks; switch to server-managed opaque HttpOnly session cookies with SHA-256 hashed tokens and startup validation of `SESSION_SECRET` (min 32 chars). |
| **CRIT-03** | Unverified Registration & Privilege Self-Assignment | `backend/src/routes/auth.ts:12,48-51` | `POST /api/auth/register` sets `is_verified = true` unconditionally for any email and lets users self-select `faculty`, `lab_manager`, and `club_org`. | Replace public email/password auth with Google OAuth 2.0 + PKCE + State + Nonce (`google-auth-library`). Separate Google identity from institutional membership verification; default new users to `student` and require admin approval for privileged roles or non-matching email domains. |
| **CRIT-04** | Hardcoded / Public Demo Admin & Weak Secrets | `backend/database/seed.ts:47-50`, `docker-compose.yml:9,22`, `README.md:236-242` | Seeds `admin@campusloop.edu` with predictable password `Demo@1234` and publishes it; `docker-compose.yml` hardcodes `JWT_SECRET: change-this-in-production` and `POSTGRES_PASSWORD: password`. | Remove public demo admin credentials; provide secure CLI bootstrap (`bootstrapAdmin.ts`) using `INITIAL_ADMIN_EMAIL`; require env vars via Docker `.env` without insecure defaults. |
| **CRIT-05** | Client-Side Token Storage & Missing Session Revocation | `frontend/src/api/index.ts:13`, `frontend/src/store/index.ts:30` | Auth JWT stored in `localStorage` (`cl_token`), exposed to XSS, never rotated on login, and never invalidated server-side on logout. | Store opaque session tokens exclusively in `HttpOnly`, `SameSite=Lax`, `Secure` (prod) cookies backed by a `sessions` table with rotation on login and revocation on logout/suspension. Add CSRF double-submit protection. |
| **CRIT-06** | Database Extension Name Bug | `database/schema.sql:6` | `CREATE EXTENSION IF NOT EXISTS "pgvector";` fails on standard PostgreSQL + pgvector installations where the extension name is `vector`. | Standardize on `CREATE EXTENSION IF NOT EXISTS vector;` and unify schema/migrations under `backend/database/migrations/`. |
| **CRIT-07** | Numeric Overflow on `response_rate` | `backend/database/schema.sql:38`, `database/schema.sql:38` | `response_rate NUMERIC(4,2) DEFAULT 100.0` overflows because `NUMERIC(4,2)` max is `99.99`. | Alter `response_rate` to `NUMERIC(5,2) DEFAULT 100.00` with `CHECK (response_rate >= 0 AND response_rate <= 100)`. |
| **CRIT-08** | Inventory Race Conditions & Negative Stock | `backend/src/routes/resources.ts:311-369`, `backend/src/routes/loans.ts:164-285` | No DB transactions (`BEGIN/COMMIT`) or `SELECT ... FOR UPDATE` row locks. Concurrent requests/handovers/returns can overbook inventory, push `available_quantity` negative, or double-increment stock and impact records. | Wrap all borrowing/inventory mutations in transactions with `FOR UPDATE` row locks, reserve stock on approval, validate positive integer quantities, and enforce DB `CHECK` constraints (`available_quantity >= 0 AND available_quantity <= quantity`). |
| **CRIT-09** | Broken Loan State Machine & Duplicate Returns | `backend/src/routes/loans.ts:87-285` | `reject` lacks status check (can reject `returned` loans); `return` lacks row lock and idempotency; `give` auto-approval skips handover QR generation (`qr_handover_code = NULL`); `overdue` loans cannot be returned in `MyLoansPage.tsx`. | Implement strict backend-enforced loan state machine (`requested -> approved -> reserved -> active -> return_requested -> returned`, plus `rejected`, `cancelled`, `expired`, `overdue`) and `UNIQUE (loan_id)` on `impact_records`. |
| **CRIT-10** | QR Token Exposure & Replay Risk | `backend/src/routes/loans.ts:24-66,179,235`, `frontend/src/pages/MyLoansPage.tsx:219` | `SELECT l.*` leaks `qr_handover_code` and `qr_return_code` to both parties; `qr_codes.used_at` and `expires_at` are never checked or updated. | Restrict handover QR visibility to borrower (for owner to scan/verify) and return QR visibility to owner (or owner confirmation); enforce one-time use (`used_at`), `expires_at`, and cryptographic tokens. |

---

### High Priority

| ID | Category | Location | Issue & Cause | Planned Resolution |
|----|----------|----------|---------------|--------------------|
| **HIGH-01** | Public PII Exposure | `backend/src/routes/resources.ts:139-141` | `GET /api/resources/:id` exposes `owner_email` and `owner_contact` publicly even to unauthenticated callers. | Remove `owner_email` and `owner_contact` from public resource responses; share contact details only between participants of an active/approved loan. |
| **HIGH-02** | Permissive Auth Rate Limiter | `backend/src/index.ts:41-45` | `authLimiter` allows 300 requests per 15 minutes (`max: 300`), ineffective against brute force or credential stuffing. | Tighten auth endpoints to `max: 20` per 15 minutes (or stricter on login/callback) and exempt `/api/auth/me` session checks from strict login limits. |
| **HIGH-03** | Disabled TLS Validation in Production DB | `backend/src/config/database.ts:8` | `ssl: { rejectUnauthorized: false }` unconditionally in production disables certificate verification. | Configure SSL explicitly via `DATABASE_SSL` / `DATABASE_SSL_CA` without disabling verification by default. |
| **HIGH-04** | Mass Assignment & Unvalidated Inputs | `backend/src/routes/auth.ts:119`, `resources.ts:262,313`, `loans.ts:71`, `admin.ts:196`, `users.ts:40` | Multiple `PATCH`/`POST` routes use raw `req.body` without Zod validation, allowing invalid statuses, negative quantities, or type errors (`500` on invalid UUID or malformed JSON). | Validate all bodies, queries, and UUID params with Zod middleware; return consistent `400` error envelopes. |
| **HIGH-05** | `purchase_requests` NOT NULL Crash | `backend/database/schema.sql:240`, `backend/src/routes/purchases.ts:46` | `department_id` is `NOT NULL` in schema, but route passes `req.user!.department_id || null`. | Defer/remove unvalidated purchase check gimmick or make `department_id` nullable if retained. |
| **HIGH-06** | Unauthenticated Search Middleware & No Campus Isolation | `backend/src/routes/search.ts:10,29`, `resources.ts:74` | `search.ts` does not attach `optionalAuth`, so `req.user` is always undefined; no `institution_id` isolation across campuses. | Add `institutions` & `institution_memberships`, enforce authenticated campus membership & `institution_id` scoping on marketplace/search/loans. |
| **HIGH-07** | Ephemeral & Weakly Validated Uploads | `backend/src/middleware/upload.ts`, `backend/src/routes/resources.ts` | Validates only HTTP `mimetype` (spoofable) and writes only to local ephemeral `uploads/` directory. | Validate image magic bytes and sanitize/re-encode via `sharp`; add durable Cloudinary/S3 storage provider abstraction with local fallback for dev. |
| **HIGH-08** | Fake Embeddings & Broken Fallback Search | `backend/src/ai/mockProvider.ts:12`, `graniteProvider.ts:238`, `matchingEngine.ts:307-332` | Hash-based fake 1536-dim vectors masquerade as semantic search; fallback `ILIKE '%entire multi-word query%'` fails on natural language queries. | Remove fake embeddings in production; use PostgreSQL full-text search (`tsvector`/`ts_rank`) + token matching as deterministic fallback, and real embeddings only when configured. |
| **HIGH-09** | Fabricated Sustainability & Compatibility Math | `backend/src/routes/loans.ts:267-273`, `purchases.ts:33` | Multiplies arbitrary `price || 500` by `0.001` for CO2; `purchases.ts` adds `Math.random() * 10` to compatibility score. | Replace with category-specific documented emission/weight assumptions and clearly distinguish measured vs calculated vs estimated vs unavailable metrics. |
| **HIGH-10** | Missing Saved Resources, Reports & Moderation | Backend & Frontend | Prompt-required "Save resources", "Report inappropriate listings", admin moderation, category/department CRUD, and audit log viewer are missing. | Add `saved_resources`, `reports`, and admin moderation/category/department/audit-log endpoints + UI. |

---

### Medium Priority

| ID | Category | Location | Issue & Cause | Planned Resolution |
|----|----------|----------|---------------|--------------------|
| **MED-01** | Broken Chart & Reliability UI | `frontend/src/pages/AdminDashboardPage.tsx:221,378`, `ProfilePage.tsx:103` | Category BarChart uses `dataKey="name"` instead of `"category"` (blank labels); `reliability_score` (0–5 scale) is displayed with `%` (`4.8%`!). | Fix chart `dataKey="category"` and render reliability score as `4.8 / 5.0` consistently. |
| **MED-02** | Missing Required Pages & Flows | `frontend/src/App.tsx` | Missing Onboarding page, Edit Listing page, Privacy Policy, Terms & Resource-Sharing Guidelines, and Application Error Boundary. | Add all required pages, Error Boundary, and route guards (auth + onboarding + verified membership + role). |
| **MED-03** | Incomplete AI Provider Resilience | `backend/src/ai/graniteProvider.ts` | No request timeouts (`AbortController`), no retries, no prompt-injection delimiters, and uses older `granite-13b-instruct-v2` default. | Add timeouts (15s), exponential backoff on 429/5xx, prompt-injection hardening, and clean `disabled` mode when unconfigured. |
| **MED-04** | Duplicate Schema & Missing Migration Tracking | `database/schema.sql`, `backend/database/migrate.ts` | Two diverging `schema.sql` files; `migrate.ts` runs full DDL blindly with no version tracking. | Consolidate migrations into versioned SQL/TS migrations with `schema_migrations` table preserving existing data. |
| **MED-05** | Missing `/api/health` & `/api/ready` DB Check | `backend/src/index.ts:88-95` | `/api/health` returns `200 ok` without checking DB connectivity; no graceful shutdown (`SIGTERM`/`SIGINT`). | Add `/api/health` (liveness) and `/api/ready` (DB `SELECT 1` readiness) plus graceful HTTP + pool shutdown. |
| **MED-06** | React Lint Warnings | `AppLayout.tsx:98`, `ProfilePage.tsx:65` | `SidebarContent` defined inside render; `setFormData` called synchronously in `useEffect`. | Extract `SidebarContent` to top-level component and initialize/reset edit form on button click. |

---

### Low Priority

| ID | Category | Location | Issue & Cause | Planned Resolution |
|----|----------|----------|---------------|--------------------|
| **LOW-01** | Unused Template & Script Files | `frontend/src/App.css`, `frontend/src/assets/*`, `generate_pdf.js`, root `package.json` | Vite template assets/CSS and a Puppeteer HTML-to-PDF script remain tracked in repo. | Remove dead template files and unused root `puppeteer` package. |
| **LOW-02** | Inconsistent Branding | `backend/package.json`, `docker-compose.yml`, `README.md`, `backend/src/index.ts` | References to "AI CampusLoop" remain across configs, logs, and README. | Standardize branding on **ReUseX** across backend, frontend, Docker, and docs. |
| **LOW-03** | Missing GitHub Actions CI & Security Headers | Repo root | No `.github/workflows/ci.yml`; CSP not configured for Google Identity Services. | Add CI workflow (`lint`, `typecheck`, `test`, `build`, `npm audit`) and GIS-compatible Helmet CSP. |
