# ReUseX — Product & Feature Audit (`FEATURE_AUDIT.md`)

**Evaluation Criteria:** Real-world usefulness to students/institutions, alignment with core campus resource sharing, technical reliability, security, complexity, performance, maintenance/deployment cost, accessibility, and UX quality.

---

## Feature Classification Matrix

| Feature | Current Location | Decision | Rationale |
|---------|-----------------|----------|-----------|
| **Email/Password Registration & Login** | `auth.ts`, `LoginPage.tsx`, `RegisterPage.tsx` | **REMOVE** (Replace with Google OAuth + PKCE + Legacy Migration) | Insecure fallback secrets, auto-verified accounts, role self-selection, and password management liability. Replaced by Google Identity Services / OIDC + server-managed HttpOnly session cookies, with a secure one-time legacy account migration option for existing users. |
| **Resource Marketplace (Browse, Detail, Share)** | `resources.ts`, `SearchPage.tsx`, `ResourceDetailPage.tsx`, `ShareResourcePage.tsx`, `MyResourcesPage.tsx` | **IMPROVE** | Core product value. Add Edit Listing, Saved Resources, Report Listing, campus scoping, image sanitization/durable storage, and privacy controls (hide owner email/phone until loan approved/active). |
| **Search & Discovery (Hybrid Keyword + Semantic)** | `search.ts`, `matchingEngine.ts`, `SearchPage.tsx` | **IMPROVE** | Core discovery flow. Replace fake hash embeddings in production with PostgreSQL FTS (`tsvector` + `ts_rank`) + structured filters + sorting + pagination; use genuine vector similarity only when an embedding provider is configured. |
| **Smart Resource Matching ("Post a Need")** | `requirements.ts`, `PostNeedPage.tsx` | **IMPROVE** | Useful natural-language need matching. Fix SQL/matching fallbacks, remove fake semantic scores, clearly distinguish AI-assisted extraction vs deterministic keyword matching. |
| **Complete Borrowing & QR Verification Workflow** | `loans.ts`, `MyLoansPage.tsx` | **IMPROVE** | Essential core loop. Enforce strict state machine (`requested -> approved -> reserved -> active -> return_requested -> returned`, plus `rejected`, `cancelled`, `expired`, `overdue`), atomic DB row-locking transactions, QR expiry/one-time tokens, camera scan + manual fallback, and overdue detection. |
| **Saved Resources / Bookmarks** | *(Missing)* | **KEEP / IMPLEMENT** | Standard marketplace UX so students can bookmark textbooks/equipment for later borrowing. |
| **Report Listing & Moderation** | *(Missing)* | **KEEP / IMPLEMENT** | Essential campus safety & trust control to flag prohibited, hazardous, or misleading listings for admin review. |
| **In-App Notifications** | `notifications.ts`, `NotificationsPage.tsx`, `AppLayout.tsx` | **IMPROVE** | Useful for request/approval/handover/return/overdue updates. Fix route order/validation, add deduplication & due/overdue reminders, and honestly label 30-second polling (not WebSocket "real-time"). |
| **User Dashboard & Profile** | `DashboardPage.tsx`, `ProfilePage.tsx` | **IMPROVE** | Useful home hub. Fix `reliability_score` unit bug (`4.8/5` not `%`), show active borrowings, pending approvals, upcoming returns, saved resources, and real database counts. |
| **Admin Dashboard & Governance** | `admin.ts`, `AdminDashboardPage.tsx` | **IMPROVE** | Necessary for institutional adoption. Fix chart `dataKey` bug; add Campus Membership Approval queue, Report Moderation, Category & Department management, Overdue monitoring, and Audit Log viewer. |
| **Sustainability Impact Analytics** | `impact.ts`, `ImpactPage.tsx` | **IMPROVE** | Core mission alignment. Remove arbitrary `price * 0.001` CO2 calculation; implement category-specific documented assumptions, clear Measured vs Calculated vs Estimated vs Unavailable labels, and `UNIQUE (loan_id)` double-counting prevention. |
| **AI Resource Listing Assist** | `ai.ts` (`/classify-resource`), `ShareResourcePage.tsx` | **IMPROVE** | Helpful optional helper when AI is configured (or deterministic keyword suggestion when AI is disabled), requiring user review before publishing and never fabricating condition/specs. |
| **Grounded Campus Knowledge Assistant (RAG)** | `rag.ts`, `KnowledgePage.tsx` | **IMPROVE** | Helpful for campus borrowing & safety policies when grounded strictly in `knowledge_documents` with prompt-injection defenses and deterministic FTS fallback. |
| **AI Project Component Planner** | `ai.ts` (`/project-plan`), `ProjectPlannerPage.tsx` | **REMOVE** | In mock mode, returns 4 hardcoded templates with fabricated ₹350 component prices; adds LLM dependency and distracts from core sharing without demonstrated accuracy. Users get superior value from natural-language Search & Post a Need. |
| **Duplicate Purchase Check** | `purchases.ts`, `PurchaseCheckPage.tsx` | **DEFER** | Procurement requisition workflow for university finance teams; currently relies on `Math.random()` compatibility scores and crashes when user lacks `department_id`. Defer out of active UI/routes until institutional ERP integration is scoped, while preserving `purchase_requests` table data. |
| **Interactive System Architecture Page** | `ArchitecturePage.tsx` | **REMOVE** | Developer/hackathon showcase page containing outdated claims ("React 18", "IBM BOB", "768-dim embeddings", "nanoid", "Vitest"). Technical architecture belongs in `ARCHITECTURE.md` / `README.md`, not inside the end-user web app. |
| **Unused Vite Template / PDF Script** | `App.css`, `hero.png`, `react.svg`, `vite.svg`, `icons.svg`, `generate_pdf.js`, root `package.json` | **REMOVE** | Dead template assets and one-off presentation PDF generator (`puppeteer`) adding bloat and dependency surface. |

---

## Net Product Impact

By removing the 3 non-core/gimmick screens (`ProjectPlannerPage`, `PurchaseCheckPage`, `ArchitecturePage`) and replacing insecure password auth with Google OAuth + institutional verification, ReUseX becomes a focused, credible, production-grade campus circular-economy platform with:
1. Secure Google Sign-In & institutional domain/manual membership verification.
2. Verified campus marketplace (borrow & free donation + optional exchange) with Saved Resources and Safety Reporting.
3. Transactional, race-free borrowing & QR handover/return lifecycle.
4. Credible sustainability metrics & grounded policy assistant.
5. Complete Admin governance (memberships, roles, moderation, categories, departments, audit logs).
