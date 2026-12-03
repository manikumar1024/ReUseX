# ReUseX — Campus Resource-Sharing & Sustainability Platform

ReUseX is a production-ready, multi-campus circular-economy platform that enables verified students, faculty, and staff to share, borrow, donate, and discover reusable academic and laboratory resources within their institution.

---

## Problem & Solution

University departments, labs, and students frequently purchase calculators, microcontrollers, textbooks, and lab instruments that sit idle after a single semester or project. ReUseX provides a secure, campus-scoped marketplace with verified institutional membership, transactional inventory locking, QR-verified handovers/returns, and transparent sustainability tracking.

---

## Core Implemented Features

- **Google OIDC Authentication & Server Sessions:** Google Sign-In (`google-auth-library`, OAuth 2.0 + PKCE + State + Nonce) with `HttpOnly` session cookies, CSRF double-submit protection, session rotation, and safe legacy account linking.
- **Institutional Verification & RBAC:** Configurable campus domains, manual membership approval queue for non-matching domains or staff roles (`student`, `club_org`, `faculty`, `lab_manager`, `department_admin`, `campus_admin`), and campus-scoped (`institution_id`) data isolation.
- **Resource Marketplace & Discovery:** Categories (Textbooks, Study Materials, Scientific Calculators, Lab Equipment, Electronics, Project Components, Tools, Sports, etc.), image sanitization (`sharp`) with Cloudinary/local storage, PostgreSQL Full-Text Search (`tsvector`/`ts_rank`) + optional pgvector semantic search, sorting, pagination, Saved Resources, and Report Listing.
- **Transactional Borrowing & QR Verification:** Backend-enforced state machine (`requested -> approved -> reserved -> active -> return_requested -> returned`, plus `rejected`, `cancelled`, `expired`, `overdue`) using `SELECT ... FOR UPDATE` row locks, one-time expiring QR codes, and manual code fallback.
- **Credible Sustainability Analytics:** Distinguishes Measured counts, Calculated utilization rates, Estimated category-specific CO2/material savings, and Unavailable factors—with `UNIQUE (loan_id)` double-counting prevention.
- **Admin Governance Dashboard:** Membership approvals, report moderation, user suspension (with immediate session revocation), overdue loan monitoring, underutilized asset insights, and audit logs.
- **Optional Grounded AI:** IBM Watsonx / Granite integration (with 15s timeout, retries, and prompt-injection delimiters) plus deterministic keyword/FTS fallback when `AI_MODE=disabled`.

---

## Technology Stack

| Layer | Technology |
|-------|-----------|
| **Frontend** | React 19.2, TypeScript 6, Vite 8.2, Tailwind CSS 3.4, TanStack Query 5, Zustand 5, React Router 7, Recharts 3, `qrcode.react`, `lucide-react` |
| **Backend** | Node.js 20+, Express 4.18, TypeScript 5.3, Zod 3.22, `google-auth-library` 11.3, `helmet` 7.1, `sharp` 0.33, `pg` 8.11 |
| **Database** | PostgreSQL 16+ (optional `vector` / pgvector extension) |
| **Testing & CI** | Jest 29, Supertest 6, `oxlint` 1.79, GitHub Actions |

---

## Architecture & Documentation

- [ARCHITECTURE.md](./ARCHITECTURE.md) — System architecture, ER diagram, and borrowing state machine (Mermaid)
- [AUTH_SETUP.md](./AUTH_SETUP.md) — Google Cloud Console configuration & initial admin bootstrap
- [DEPLOYMENT.md](./DEPLOYMENT.md) — Production hosting, Docker, migrations, backups & rollback
- [SECURITY.md](./SECURITY.md) — OWASP-aligned security controls
- [TESTING.md](./TESTING.md) — Automated test suite & manual OAuth smoke test
- [AUDIT.md](./AUDIT.md) — Full repository security & bug audit
- [FEATURE_AUDIT.md](./FEATURE_AUDIT.md) — Product & feature classification matrix
- [CHANGELOG.md](./CHANGELOG.md) — v2.0.0 transformation summary

---

## Local Development Setup

### 1. Prerequisites
- Node.js 20+
- PostgreSQL 16+ (with `uuid-ossp`; `vector` optional)

### 2. Configure Environment
```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
# Edit backend/.env with your DATABASE_URL, SESSION_SECRET (32+ chars), and Google OAuth credentials
```

### 3. Run Database Migrations
```bash
cd backend
npm ci
npm run db:migrate
```

### 4. Start Backend & Frontend
```bash
# Terminal 1 (Backend on :4000)
cd backend && npm run dev

# Terminal 2 (Frontend on :5173)
cd frontend && npm ci && npm run dev
```

### 5. Bootstrap Initial Administrator
After signing in once with Google (or creating your user record):
```bash
cd backend
INITIAL_ADMIN_EMAIL=you@university.edu npm run db:bootstrap-admin
```

---

## Testing & Verification Commands

```bash
# Backend typecheck, tests & build
cd backend
npx tsc --noEmit
npm test
npm run build

# Frontend lint, typecheck & production build
cd frontend
npm run lint
npm run build
```

---

## Known Limitations & Future Improvements

- **E2E Browser Automation:** Backend API integration tests (`supertest`) and frontend builds are automated; Playwright browser E2E tests and live Google OAuth login require a real browser + Google Cloud Console client credentials.
- **Image Object Storage in Serverless:** Local `uploads/` works for persistent-disk hosts and Docker volumes; configure `CLOUDINARY_*` variables before deploying to ephemeral containers.
- **Notification Delivery:** Uses 30-second polling (`refetchInterval: 30000`) rather than WebSockets to keep infrastructure costs minimal.
