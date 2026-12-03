# ReUseX — Testing & Verification Guide (`TESTING.md`)

## Automated Test Commands

### Backend (Typecheck, Jest Unit + Supertest Integration, Build)
```bash
cd backend
npx tsc --noEmit
npm test
npm run build
```

### Frontend (oxlint, TypeScript, Vite Production Build)
```bash
cd frontend
npm run lint
npm run build
```

## Integration Test Coverage (`backend/tests/integration/api.test.ts`)
Uses `supertest` and `setTestGoogleVerifier` (isolated to `NODE_ENV=test`) to verify:
- `/api/health` and `/api/ready`
- Unauthenticated `401` enforcement
- Invalid Google credential rejection (`401`)
- Google sign-in -> `HttpOnly` session cookie + `reusex_csrf` cookie -> `/api/auth/me` session restoration
- Onboarding and duplicate account prevention
- Non-admin `403` enforcement on `/api/admin/users`
- SQL-injection-safe resource creation (`O'Reilly's Scientific Calculator`)
- Over-stock borrow rejection (`400`), borrow approval, one-time handover QR verification, replay rejection, return request, return confirmation, duplicate return rejection
- Bookmark save/unsave and logout session invalidation

## Manual Google OAuth Smoke Test (Production / Staging)
1. Configure `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_CALLBACK_URL` in `backend/.env`.
2. Start backend (`npm run dev`) and frontend (`npm run dev`).
3. Visit `http://localhost:5173/login`, click **Continue with Google**, and authenticate with an authorized test Google account.
4. Verify redirect to `/onboarding`, complete campus selection, and confirm session persists across browser refresh (`F5`).
5. Click **Sign out** and verify `/app` redirects back to `/login`.
