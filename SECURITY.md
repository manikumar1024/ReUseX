# ReUseX — Security Posture & Hardening (`SECURITY.md`)

## Implemented Controls (OWASP-Aligned)

1. **Authentication & Session Management**
   - Google OpenID Connect + OAuth 2.0 PKCE + State + Nonce (`google-auth-library`).
   - Opaque 256-bit session tokens stored as SHA-256 hashes in PostgreSQL (`sessions` table).
   - `HttpOnly`, `SameSite=Lax`, `Secure` (in production) cookies; no tokens in `localStorage`.
   - Session invalidation on logout and automatic revocation on account suspension.
2. **CSRF Protection**
   - Double-submit CSRF cookie (`reusex_csrf`) verified against `X-CSRF-Token` header on all state-changing `/api/*` requests (`POST`, `PUT`, `PATCH`, `DELETE`).
3. **SQL Injection Prevention**
   - 100% parameterized SQL queries (`$1, $2, ...`) across all routes and services.
4. **Access Control & Tenant Isolation**
   - Backend-enforced RBAC (`student`, `club_org`, `faculty`, `lab_manager`, `department_admin`, `campus_admin`).
   - Institutional membership verification separated from Google login; campus-scoped (`institution_id`) queries across marketplace, search, loans, and admin endpoints.
   - Owner contact details (`email`, `contact_number`) hidden from public listings and shared only between participants of approved/active loans.
5. **Inventory & Borrowing Integrity**
   - Database transactions (`BEGIN`/`COMMIT`) with `SELECT ... FOR UPDATE` row locking on borrow approval, handover, and return.
   - Database `CHECK` constraints preventing negative `available_quantity` or invalid loan states.
   - One-time, expiring cryptographic QR verification tokens (`used_at`, `expires_at`).
6. **File Upload Hardening**
   - Image magic-byte verification, dimension/size limits, and safe re-encoding via `sharp` (stripping EXIF/metadata), with optional Cloudinary durable storage.
7. **HTTP & API Hardening**
   - `helmet` security headers with GIS-compatible Content Security Policy.
   - Strict CORS origin allowlist (`CORS_ORIGIN`, `FRONTEND_URL`).
   - Auth-specific rate limiting (`30 req / 15 min` on login/callback endpoints) and Zod request validation.
8. **AI Prompt-Injection Defense**
   - Untrusted user queries and retrieved document chunks are delimited and stripped of control tags before LLM prompts; AI is optional and defaults to `disabled` in production.

## Credential Rotation Notice
During the initial repository audit, `docker-compose.yml` and `backend/database/seed.ts` contained placeholder/demo credentials (`Demo@1234`, `change-this-in-production`). These have been removed. Ensure any real secrets previously stored in local `.env` files or third-party consoles are rotated before public deployment.
