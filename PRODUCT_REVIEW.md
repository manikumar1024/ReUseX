# ReUseX product review

This review covers the current user-facing routes, frontend pages and navigation, API route groups, authentication/session flow, migrations, configured AI and image-storage services, and repository build/test/deployment setup. It prioritizes the campus resource-sharing workflow and preserves existing database records and authorization boundaries.

## Feature decisions

| Area | Decision | Current assessment |
|---|---|---|
| Google sign-in, persistent sessions and legacy linking | **KEEP** | Core identity flow. Keep Google identity separate from institutional approval and retain server-side sessions. |
| Institution membership and role authorization | **KEEP** | Required for campus access and administration. Keep backend authorization authoritative. |
| Resource listings, details, saved items and reports | **KEEP / IMPROVE** | Core marketplace functionality. Improve discovery, form feedback, image handling and privacy without removing listing/report data. |
| Search, filters and pagination | **KEEP / IMPROVE** | Core discovery path. Describe deterministic full-text search accurately; reserve semantic-search claims for actual embedding-backed results. |
| Borrowing, handover and return | **KEEP / IMPROVE** | Essential resource lifecycle. Preserve transactional state handling and QR/manual verification; continue testing transitions against PostgreSQL. |
| Post a Need | **MERGE ENTRY POINT** | Useful matching workflow. Link it from Discover and empty search results; preserve its route and existing requirements/matches records. A shared requests board is not implemented. |
| Dashboard | **KEEP / IMPROVE** | Replace broken/decorative destinations with actual actions, personal activity and campus reuse counts. Keep estimates labeled. |
| Profile and reliability | **KEEP / IMPROVE** | Retain account and campus details. Do not present the default score as earned history; show a new-member state until sufficient completed transactions exist. |
| Notifications | **KEEP** | Useful for approvals and transaction updates. Current delivery uses polling; do not describe it as push or real-time. |
| Admin panel, memberships and moderation | **KEEP / IMPROVE** | Needed for institutional trust. Retain institution-scoped backend checks, auditing and existing review/report data. |
| Impact analytics | **MERGE / KEEP LEGACY ROUTE** | Show the most useful measured counts on the dashboard; retain the detailed route for existing links and methodology. Clearly label estimated values. |
| Optional AI assistance | **KEEP / IMPROVE** | Core workflows must work with AI disabled. Do not show demo matches or market FTS fallback as semantic AI. |
| Policy knowledge base | **DEFER REDESIGN** | Retain the current route, admin entry point and stored documents; remove it from primary user navigation until its audience and value are validated. |
| Purchase checks | **DEFER** | Not a primary sharing workflow and lacks a dedicated user-facing destination. Preserve its route, endpoint and records pending an institutional procurement use case. |
| Architecture showcase | **REMOVE FROM PRODUCT NAVIGATION** | No matching application route exists; architecture belongs in developer documentation. |
| Obsolete planner link | **REMOVE** | Dashboard linked to `/app/planner`, which has no route. Replace with working discovery and loan actions. |
| Existing database structures and records | **KEEP** | Removing or hiding a UI must not drop tables, delete records or imply a data migration. |
| Render/Neon configuration and environment variables | **KEEP** | Preserve same-origin `/api`, migrations, health checks, generated secrets and deployment commands. |

## Changes made from this review

- Replaced the long public homepage with a focused purpose statement, one primary action, a small resource-category illustration and a concise footer. Removed fabricated example matches, unverified counters and technical marketing claims.
- Reduced primary navigation to Dashboard, Discover, Share Resource, My Resources, My Loans, Notifications and Profile; renamed the staff entry to **Admin Panel**. Existing routes remain available to preserve bookmarks and related screens.
- Added a direct Post a Need path from Discover without removing the existing request/matching workflow.
- Reworked the dashboard around actual user activity, current listings, campus reuse counts and primary actions; removed the dead planner link and personal impact estimates from the headline stats.
- Changed reliability display for accounts with fewer than three successful returns to **New member** or **Not yet rated**.
- Made PostgreSQL-dependent integration tests explicitly skip when no dedicated test URL is supplied. Tests use only `TEST_DATABASE_URL` (database name must include `test`); the root `.env` database URL is never used by the integration suite.
- Scoped report moderation to both the report and its resource belonging to the signed-in administrator's institution, with a regression test that verifies foreign-campus records remain unchanged.
- Removed semantic-score presentation from Discover and corrected resource search results to present ordinary keyword/full-text relevance without AI or fake match claims.
- Removed visible AI actions from Share Resource and changed Post a Need to submit the request directly; external AI remains optional and the core workflow works with `AI_MODE=disabled`.
- Redirected the legacy Knowledge page to Discover, removed the Knowledge entry from the primary navigation and renamed the staff destination to **Admin Panel**.

## Deferred work

This review does not authorize destructive schema cleanup, removal of stored knowledge/requirements/purchase records, production database inspection or changes, dependency-wide upgrades, or deployment. Those require measured use evidence and a dedicated safe test environment.
