# Changelog (`CHANGELOG.md`)

## [2.0.0] — Production-Ready Transformation (2026-12-02)

### Security & Authentication
- Replaced insecure email/password registration and `localStorage` JWTs with **Google OAuth 2.0 (PKCE + State + Nonce) & Google Identity Services (OIDC)** backed by `HttpOnly`, `SameSite=Lax`, `Secure` (prod) session cookies (`sessions` table) and double-submit CSRF protection (`reusex_csrf`).
- Added safe legacy account linking (`POST /api/auth/google/link-legacy`) requiring password proof before binding a Google `sub`.
- Separated Google authentication from institutional membership verification (`institutions`, `institution_memberships`) with configurable email domain matching and manual admin approval.
- Removed predictable JWT fallback secrets (`dev-secret`), hardcoded demo admin credentials (`Demo@1234`), and `rejectUnauthorized: false` TLS bypass.
- Fixed SQL injection in `backend/src/routes/resources.ts` notification insert and parameterized all queries.
- Hid owner email/phone from public resource listings; shared contact details only between participants of approved/active loans.

### Database & Borrowing Integrity
- Fixed `pgvector` extension name (`vector`), `users.response_rate` `NUMERIC(5,2)` overflow, and added `CHECK` constraints for quantities, prices, reliability, and loan statuses.
- Added versioned SQL migrations (`backend/database/migrations/001_initial_schema.sql`, `002_production_hardening.sql`) tracked in `schema_migrations`.
- Wrapped all borrowing/inventory operations in PostgreSQL transactions with `SELECT ... FOR UPDATE` row locks.
- Enforced strict backend loan state machine, one-time expiring QR tokens (`used_at`, `expires_at`), and `UNIQUE (loan_id)` on `impact_records`.

### Product, AI, Sustainability & UI/UX
- Added Saved Resources (`saved_resources`), Report Listing & Admin Moderation (`reports`), Institutional Membership Approval Queue, Overdue Loan monitoring, Category/Department management, and Audit Log viewer.
- Added Edit Listing (`/app/resources/:id/edit`), Onboarding (`/onboarding`), Privacy Policy (`/privacy`), Terms & Guidelines (`/terms`), and React `ErrorBoundary`.
- Replaced fabricated `price * 0.001` CO2 math with documented category-specific factors (`sustainabilityService.ts`) distinguishing Measured, Calculated, Estimated, and Unavailable values.
- Replaced fake hash embeddings in production with PostgreSQL FTS (`tsvector`/`ts_rank`) + token fallback; added `DisabledAIProvider` so core features work without AI API keys.
- Removed non-core/gimmick screens (`ProjectPlannerPage`, `PurchaseCheckPage`, `ArchitecturePage`) and unused template assets (`generate_pdf.js`, `App.css`, Vite SVGs).

### Testing, CI & Deployment
- Added `backend/tests/integration/api.test.ts` (Supertest + mocked Google OIDC verification).
- Added `/api/health` and `/api/ready` endpoints, graceful shutdown, hardened `Dockerfile` & `docker-compose.yml`, accurate `.env.example` files, and `.github/workflows/ci.yml`.
