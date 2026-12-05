# ReUseX

ReUseX helps campus communities discover, borrow and share useful resources that might otherwise sit idle. Students and staff can find listings, request resources, coordinate handovers and returns, and track reuse activity within an institution.

**Live application:** [reusex.onrender.com](https://reusex.onrender.com)

## Product

Campus labs, departments and students often need equipment, books and tools that are already available elsewhere on campus. ReUseX provides an institution-scoped marketplace and a verified borrowing workflow instead of requiring a new purchase for every need.

### Implemented capabilities

- Google sign-in with server-managed sessions and secure account linking.
- Institutional membership onboarding, approval and role-based access.
- Resource discovery with keyword search, filters, sorting and pagination.
- Resource listing, image handling, saved listings and reporting.
- Needs submission and matching against available campus resources.
- Borrowing, approval, handover, return and transaction notifications.
- Campus administration for membership review, reports and user management.
- Measured reuse counts and separately labeled sustainability estimates.
- Optional IBM Watsonx/Granite assistance; core browsing and sharing do not require an AI provider.

### Screenshots

Current local landing page (desktop):

![ReUseX landing page](docs/images/reusex-landing-page.png)

## Technology

| Layer | Implementation |
|---|---|
| Frontend | React, TypeScript, Vite, Tailwind CSS, TanStack Query, Zustand, React Router |
| Backend | Node.js, Express, TypeScript, Zod |
| Database | PostgreSQL on Neon; optional `vector` extension for embedding-backed search |
| Authentication | Google OIDC and opaque, server-stored session cookies |
| Image storage | Validated/re-encoded images; Cloudinary when configured, local uploads otherwise |
| Hosting | Render web service with same-origin frontend and `/api` |
| Tests | Jest, Supertest, TypeScript checks, oxlint and production builds |

## Architecture

The browser calls the Express API using `/api` in production. Express serves the built frontend and API from the same origin. PostgreSQL stores user identities, sessions, institutional memberships, resources, loans and audit/notification data.

```mermaid
flowchart LR
  Browser[React application] -->|same-origin /api| API[Express API]
  API --> Auth[Google identity and session services]
  API --> DB[(Neon PostgreSQL)]
  API --> Storage[Cloudinary or local uploads]
  API -. optional .-> AI[Watsonx / Granite]
```

```mermaid
erDiagram
  USERS ||--o{ USER_IDENTITIES : authenticates
  USERS ||--o{ SESSIONS : owns
  USERS ||--o{ INSTITUTION_MEMBERSHIPS : requests
  INSTITUTIONS ||--o{ INSTITUTION_MEMBERSHIPS : approves
  INSTITUTIONS ||--o{ RESOURCES : scopes
  USERS ||--o{ RESOURCES : lists
  RESOURCES ||--o{ LOANS : borrowed_through
  USERS ||--o{ LOANS : borrows
```

The API validates Google identity independently from campus membership. Protected routes use the current database-backed user and institution membership; frontend routing is not an authorization boundary.

## Local development

### Requirements

- Node.js 20 or newer.
- PostgreSQL compatible with the repository migrations.
- Google OAuth credentials for end-to-end sign-in; non-authenticated health/build checks do not require them.

### Configure

```powershell
Copy-Item backend\.env.example backend\.env
Copy-Item frontend\.env.example frontend\.env
```

Configure `DATABASE_URL`, `SESSION_SECRET` (at least 32 characters outside tests), Google OAuth values and the frontend origin in `backend\.env`. The frontend uses `VITE_API_URL=http://localhost:4000/api` for local development. Do not commit `.env` files or production credentials.

Optional configuration includes Cloudinary (`CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`) and AI (`AI_MODE`, IBM Watsonx variables). Production Render configuration is maintained in `render.yaml`; do not copy production secrets into local files.

### Install, migrate and start

```powershell
npm --prefix backend ci
npm --prefix frontend ci
npm --prefix backend run db:migrate
npm --prefix backend run dev
npm --prefix frontend run dev
```

The frontend runs on Vite's local development port and the API on port 4000. To bootstrap a campus administrator, use the backend CLI with the intended administrator email and institution configuration:

```powershell
npm --prefix backend run db:bootstrap-admin
```

Set `INITIAL_ADMIN_EMAIL` and, when needed, `INSTITUTION_NAME`, `INSTITUTION_SLUG` and `INSTITUTION_DOMAINS` in the shell for that command. Bootstrap aligns the account's institution assignment with its approved membership.

## Database migrations

The backend applies ordered SQL files from `backend/database/migrations` and records them in `schema_migrations`.

```powershell
npm --prefix backend run db:migrate
```

Production startup uses the compiled migration runner. Review new migrations before deployment and take the normal database backup appropriate for your hosting plan. The current UI and authentication refinements require no new schema migration.

## Checks and tests

```powershell
npm --prefix frontend run lint
npm --prefix backend run lint
npm --prefix frontend run build
npm --prefix backend run build
npm --prefix backend test
```

The integration suite uses a dedicated PostgreSQL database supplied through `TEST_DATABASE_URL`. Its database name must include `test`; without that variable, database-dependent tests are reported as skipped. The suite deliberately does not load a database URL from the root `.env`, preventing accidental tests against a production database. CI provisions a dedicated `reusex_test` database and runs migrations before integration tests.

## Deployment

The Render service configuration is in `render.yaml`. The production build installs frontend and backend development dependencies before compiling, and `npm start` runs migrations before starting Express. Keep production API calls same-origin (`/api`), configure the Google callback URL for the deployed domain, and use secure session/database settings. Configure Cloudinary for durable image storage on ephemeral hosting.

Do not run local destructive integration tests against production Neon, change production environment variables, or deploy without an explicit release review.

## Security and privacy

- Google authentication is not campus membership verification.
- Membership status and role checks are enforced by the API using database-backed state.
- Session tokens are opaque, stored hashed server-side, and delivered in HttpOnly cookies; state-changing API requests use CSRF protection.
- SQL values are parameterized; file uploads are validated and re-encoded before storage.
- Do not commit database URLs, OAuth secrets, session secrets, Cloudinary secrets or AI provider credentials.

## Known limitations and next steps

- Browser end-to-end and live Google OAuth checks require a configured test deployment/client and are not represented by unit tests.
- Database integration checks require a dedicated PostgreSQL test database; skipped coverage must not be interpreted as a pass.
- Local image storage is not durable on ephemeral hosts; use configured Cloudinary or another approved durable store.
- Notifications use polling rather than push delivery.
- The dedicated Needs, Impact and Knowledge routes remain available for existing links while navigation and product fit are refined.

## Project documentation

- [Product review](./PRODUCT_REVIEW.md)
- [Architecture](./ARCHITECTURE.md)
- [Authentication setup](./AUTH_SETUP.md)
- [Deployment](./DEPLOYMENT.md)
- [Security](./SECURITY.md)
- [Testing](./TESTING.md)
