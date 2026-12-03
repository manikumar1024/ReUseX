# ReUseX — Google Authentication & Institutional Verification Setup (`AUTH_SETUP.md`)

ReUseX uses **Google Identity Services (OpenID Connect)** and **OAuth 2.0 Authorization Code Flow with PKCE, State, and Nonce** backed by server-managed `HttpOnly` session cookies (`reusex_session`) and CSRF protection (`reusex_csrf`).

---

## 1. Google Cloud Console Configuration

1. Open [Google Cloud Console](https://console.cloud.google.com/) and select or create a project.
2. Navigate to **APIs & Services -> OAuth consent screen**:
   - User Type: **External** (or **Internal** if restricting strictly to a single Google Workspace domain).
   - App name: `ReUseX`
   - Scopes: request **only** `openid`, `email`, and `profile`.
   - Add test users if the app is in Testing mode.
3. Navigate to **APIs & Services -> Credentials -> Create Credentials -> OAuth client ID**:
   - Application type: **Web application**
   - **Authorized JavaScript origins**:
     - Local development: `http://localhost:5173`
     - Production (Render single-origin): `https://your-app.onrender.com` (exact origin, no trailing slash)
   - **Authorized redirect URIs**:
     - Local development: `http://localhost:4000/api/auth/google/callback`
     - Production (Render single-origin): `https://your-app.onrender.com/api/auth/google/callback`
4. Copy the **Client ID** and **Client Secret** into your backend environment variables:
   - `GOOGLE_CLIENT_ID`
   - `GOOGLE_CLIENT_SECRET`
   - `GOOGLE_CALLBACK_URL`
   - (Optional for GIS button) `VITE_GOOGLE_CLIENT_ID` in `frontend/.env`

---

## 2. Authentication & Session Architecture

- **Primary External Identity:** Immutable Google `sub` claim stored in `user_identities(provider, provider_subject)`.
- **Token Verification:** Performed strictly on the backend using `google-auth-library` (`OAuth2Client.verifyIdToken`), validating signature, `aud`, `iss`, `exp`, `nonce`, and `email_verified`.
- **No `localStorage` Tokens:** Session tokens are 32-byte random secrets hashed with SHA-256 in the `sessions` table and sent only in `HttpOnly`, `SameSite=Lax`, `Secure` (in production) cookies.
- **Session Rotation & Revocation:** A fresh session token is issued on every login; `POST /api/auth/logout` and admin user suspension immediately revoke active sessions in PostgreSQL.
- **Legacy Account Migration:** Existing accounts with a legacy `password_hash` are never auto-merged by email alone. Users must prove ownership by entering their previous password once (`POST /api/auth/google/link-legacy`) before their Google `sub` is bound.

---

## 3. Initial Administrator Setup

ReUseX does **not** ship with a hardcoded demo admin password. To promote your first verified account to `campus_admin`, run:

```bash
cd backend
INITIAL_ADMIN_EMAIL=you@university.edu npm run db:bootstrap-admin
```

For an existing account, the bootstrap updates its institution assignment and creates or approves the matching institutional membership. After running it, sign in again or use **Check Approval Status** to refresh the current authorization state. This fix requires no database migration.
