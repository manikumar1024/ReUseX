# ReUseX — System Architecture (`ARCHITECTURE.md`)

## 1. High-Level Architecture

```mermaid
flowchart LR
  User["Browser (React 19 + Vite + Tailwind)"] -->|HTTPS + HttpOnly Cookie + X-CSRF-Token| API["Express 4 Modular Monolith (TypeScript)"]
  User -->|Google OAuth 2.0 / GIS| Google["Google Identity Services (OIDC)"]
  API -->|OAuth2Client Token & PKCE Verification| Google
  API -->|Parameterized SQL + Row Locks + FTS| PG["PostgreSQL 16+ (optional pgvector)"]
  API -->|Image Upload & Sanitization| Storage["Cloudinary / Local Storage (sharp)"]
  API -->|Optional AI Mode| AI["IBM Watsonx / Disabled Deterministic Fallback"]
```

## 2. Database Entity Relationships

```mermaid
erDiagram
  institutions ||--o{ departments : has
  institutions ||--o{ institution_memberships : scopes
  institutions ||--o{ resources : scopes
  users ||--o{ user_identities : binds_google_sub
  users ||--o{ sessions : holds
  users ||--o{ institution_memberships : requests
  users ||--o{ resources : owns
  resources ||--o{ resource_images : has
  resources ||--o{ loans : lent_via
  users ||--o{ loans : borrows
  loans ||--o{ qr_codes : verifies
  loans ||--o| impact_records : records_once
  users ||--o{ saved_resources : bookmarks
  resources ||--o{ reports : flagged_by
  users ||--o{ notifications : receives
  users ||--o{ audit_logs : audited_in
```

## 3. Borrowing & Return State Machine

```mermaid
stateDiagram-v2
  [*] --> requested
  requested --> approved: Owner approves (locks & reserves stock)
  requested --> rejected: Owner rejects
  requested --> cancelled: Borrower cancels
  approved --> reserved: Optional reservation hold
  approved --> active: Handover QR verified (one-time)
  reserved --> active: Handover QR verified (one-time)
  approved --> cancelled: Cancelled (restores stock)
  approved --> expired: Reservation expired (restores stock)
  active --> return_requested: Borrower requests return
  active --> overdue: Past due date
  overdue --> return_requested: Borrower requests return
  active --> returned: Return QR verified (restores stock + records impact)
  overdue --> returned: Return QR verified (restores stock + records impact)
  return_requested --> returned: Return QR verified (restores stock + records impact)
```

## 4. Backend Module Structure

- `backend/src/config/env.ts` — Startup environment validation & typed `AppConfig`.
- `backend/src/config/database.ts` — `pg.Pool`, `withTransaction`, `checkDatabaseReadiness`, configurable TLS.
- `backend/src/middleware/` — `auth.ts` (session cookie + RBAC + membership guard), `csrf.ts`, `validate.ts` (Zod + UUID + pagination), `upload.ts`, `errorHandler.ts`.
- `backend/src/services/` — `googleAuthService.ts`, `sessionService.ts`, `storageService.ts`, `sustainabilityService.ts`, `matchingEngine.ts`.
- `backend/src/ai/` — `disabledProvider.ts`, `graniteProvider.ts` (15s timeout, retries, prompt-injection delimiters), `mockProvider.ts`.
- `backend/src/routes/` — `auth`, `resources`, `loans`, `search`, `requirements`, `notifications`, `impact`, `admin`, `rag`, `ai`, `users`, `stats`.
