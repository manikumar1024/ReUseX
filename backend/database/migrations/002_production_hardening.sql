-- ReUseX Production Hardening Migration (002)
-- Safely upgrades existing databases while preserving all user, resource, loan, and impact data.

-- 1. Fix numeric(4,2) overflow on users.response_rate and allow nullable password_hash for OIDC users
ALTER TABLE users
  ALTER COLUMN password_hash DROP NOT NULL,
  ALTER COLUMN response_rate TYPE NUMERIC(5,2),
  ALTER COLUMN response_rate SET DEFAULT 100.00;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS onboarding_completed BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS suspended_reason TEXT,
  ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;

-- Mark existing legacy users who already completed registration as onboarded
UPDATE users
SET onboarding_completed = true
WHERE onboarding_completed = false AND is_verified = true AND name IS NOT NULL;

-- 2. Institutions (multi-campus support and configurable allowed email domains)
CREATE TABLE IF NOT EXISTS institutions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name VARCHAR(200) NOT NULL,
  slug VARCHAR(100) UNIQUE NOT NULL,
  allowed_domains TEXT[] NOT NULL DEFAULT '{}',
  require_domain_match BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS institutions_updated_at ON institutions;
CREATE TRIGGER institutions_updated_at
  BEFORE UPDATE ON institutions
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- Ensure default campus institution exists for existing data migration
INSERT INTO institutions (name, slug, allowed_domains, require_domain_match, is_active)
SELECT 'ReUseX Campus', 'default-campus', ARRAY['campusloop.edu'], false, true
WHERE NOT EXISTS (SELECT 1 FROM institutions);

-- 3. External Authentication Identities (Google OIDC sub binding)
CREATE TABLE IF NOT EXISTS user_identities (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider VARCHAR(50) NOT NULL DEFAULT 'google',
  provider_subject VARCHAR(255) NOT NULL,
  email VARCHAR(200) NOT NULL,
  email_verified BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_login_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (provider, provider_subject),
  UNIQUE (user_id, provider)
);

CREATE INDEX IF NOT EXISTS idx_user_identities_user ON user_identities(user_id);

-- 4. Server-Managed Sessions
CREATE TABLE IF NOT EXISTS sessions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash VARCHAR(128) UNIQUE NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  ip_address VARCHAR(64),
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

-- 5. Institutional Memberships (separates Google identity from verified campus membership)
CREATE TABLE IF NOT EXISTS institution_memberships (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  department_id UUID REFERENCES departments(id) ON DELETE SET NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','approved','rejected','suspended')),
  verification_method VARCHAR(50) NOT NULL DEFAULT 'manual_approval'
    CHECK (verification_method IN ('domain_match','manual_approval','legacy_migration','admin_bootstrap')),
  institutional_email VARCHAR(200),
  requested_role VARCHAR(50) NOT NULL DEFAULT 'student'
    CHECK (requested_role IN ('student','faculty','lab_manager','club_org')),
  notes TEXT,
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, institution_id)
);

CREATE INDEX IF NOT EXISTS idx_memberships_institution_status ON institution_memberships(institution_id, status);
CREATE INDEX IF NOT EXISTS idx_memberships_user ON institution_memberships(user_id);

DROP TRIGGER IF EXISTS institution_memberships_updated_at ON institution_memberships;
CREATE TRIGGER institution_memberships_updated_at
  BEFORE UPDATE ON institution_memberships
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- 6. Add institution_id scoping across core tables
ALTER TABLE departments ADD COLUMN IF NOT EXISTS institution_id UUID REFERENCES institutions(id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS institution_id UUID REFERENCES institutions(id) ON DELETE SET NULL;
ALTER TABLE resources ADD COLUMN IF NOT EXISTS institution_id UUID REFERENCES institutions(id) ON DELETE SET NULL;
ALTER TABLE loans ADD COLUMN IF NOT EXISTS institution_id UUID REFERENCES institutions(id) ON DELETE SET NULL;
ALTER TABLE knowledge_documents ADD COLUMN IF NOT EXISTS institution_id UUID REFERENCES institutions(id) ON DELETE SET NULL;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS institution_id UUID REFERENCES institutions(id) ON DELETE SET NULL;

-- Backfill institution_id for existing records
UPDATE departments
SET institution_id = (SELECT id FROM institutions ORDER BY created_at ASC LIMIT 1)
WHERE institution_id IS NULL;

UPDATE users
SET institution_id = (SELECT id FROM institutions ORDER BY created_at ASC LIMIT 1)
WHERE institution_id IS NULL;

UPDATE resources
SET institution_id = COALESCE(
  (SELECT u.institution_id FROM users u WHERE u.id = resources.owner_id),
  (SELECT id FROM institutions ORDER BY created_at ASC LIMIT 1)
)
WHERE institution_id IS NULL;

UPDATE loans
SET institution_id = COALESCE(
  (SELECT r.institution_id FROM resources r WHERE r.id = loans.resource_id),
  (SELECT id FROM institutions ORDER BY created_at ASC LIMIT 1)
)
WHERE institution_id IS NULL;

UPDATE knowledge_documents
SET institution_id = (SELECT id FROM institutions ORDER BY created_at ASC LIMIT 1)
WHERE institution_id IS NULL;

-- Create approved memberships for existing verified users so existing accounts keep working
INSERT INTO institution_memberships (user_id, institution_id, department_id, status, verification_method, institutional_email, requested_role)
SELECT u.id,
       u.institution_id,
       u.department_id,
       CASE WHEN u.is_active = false THEN 'suspended'
            WHEN u.is_verified = true THEN 'approved'
            ELSE 'pending' END,
       'legacy_migration',
       u.email,
       CASE WHEN u.role IN ('student','faculty','lab_manager','club_org') THEN u.role ELSE 'student' END
FROM users u
WHERE u.institution_id IS NOT NULL
ON CONFLICT (user_id, institution_id) DO NOTHING;

-- 7. Saved resources (bookmarks)
CREATE TABLE IF NOT EXISTS saved_resources (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  resource_id UUID NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, resource_id)
);

CREATE INDEX IF NOT EXISTS idx_saved_resources_user ON saved_resources(user_id);

-- 8. Reports & moderation
CREATE TABLE IF NOT EXISTS reports (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  reporter_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  resource_id UUID NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  institution_id UUID REFERENCES institutions(id) ON DELETE SET NULL,
  reason VARCHAR(80) NOT NULL CHECK (reason IN ('misleading','prohibited','unsafe','damaged','spam','harassment','other')),
  details TEXT,
  status VARCHAR(30) NOT NULL DEFAULT 'open' CHECK (status IN ('open','reviewing','resolved','dismissed')),
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  resolution_notes TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_resource ON reports(resource_id);

DROP TRIGGER IF EXISTS reports_updated_at ON reports;
CREATE TRIGGER reports_updated_at
  BEFORE UPDATE ON reports
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- 9. Expand loans lifecycle statuses and timestamps
ALTER TABLE loans
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reserved_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS return_requested_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS expired_at TIMESTAMPTZ;

ALTER TABLE loans DROP CONSTRAINT IF EXISTS loans_status_check;
ALTER TABLE loans
  ADD CONSTRAINT loans_status_check
  CHECK (status IN ('requested','approved','reserved','rejected','active','return_requested','returned','overdue','cancelled','expired'));

-- 10. Sustainability & impact metadata + double-counting prevention
ALTER TABLE impact_records
  ADD COLUMN IF NOT EXISTS measurement_type VARCHAR(30) NOT NULL DEFAULT 'estimated'
    CHECK (measurement_type IN ('measured','calculated','estimated','unavailable')),
  ADD COLUMN IF NOT EXISTS assumption_source TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_impact_records_unique_loan
  ON impact_records(loan_id) WHERE loan_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_reviews_unique_loan_reviewer
  ON reviews(loan_id, reviewer_id);

-- 11. Allow nullable department_id on legacy purchase_requests
ALTER TABLE purchase_requests ALTER COLUMN department_id DROP NOT NULL;

-- 12. Data integrity CHECK constraints (idempotent)
UPDATE resources SET quantity = 1 WHERE quantity IS NULL OR quantity < 1;
UPDATE resources SET available_quantity = GREATEST(0, LEAST(quantity, COALESCE(available_quantity, quantity)));
UPDATE users SET reliability_score = GREATEST(0, LEAST(5, COALESCE(reliability_score, 5.00)));
UPDATE users SET response_rate = GREATEST(0, LEAST(100, COALESCE(response_rate, 100.00)));

DO $$
BEGIN
  ALTER TABLE resources ADD CONSTRAINT chk_resources_quantity_positive CHECK (quantity > 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE resources ADD CONSTRAINT chk_resources_available_bounds CHECK (available_quantity >= 0 AND available_quantity <= quantity);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE resources ADD CONSTRAINT chk_resources_price_nonneg CHECK (price IS NULL OR price >= 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE loans ADD CONSTRAINT chk_loans_quantity_positive CHECK (quantity > 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE users ADD CONSTRAINT chk_users_reliability_bounds CHECK (reliability_score >= 0 AND reliability_score <= 5);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER TABLE users ADD CONSTRAINT chk_users_response_rate_bounds CHECK (response_rate >= 0 AND response_rate <= 100);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- 13. Full-text search and multi-tenant indexes
CREATE INDEX IF NOT EXISTS idx_resources_fts
  ON resources USING gin (to_tsvector('english', coalesce(title, '') || ' ' || coalesce(description, '') || ' ' || coalesce(resource_type, '')));

CREATE INDEX IF NOT EXISTS idx_resources_institution ON resources(institution_id, status);
CREATE INDEX IF NOT EXISTS idx_loans_institution ON loans(institution_id, status);
CREATE INDEX IF NOT EXISTS idx_users_institution ON users(institution_id);
CREATE INDEX IF NOT EXISTS idx_qr_codes_loan ON qr_codes(loan_id, type);

-- 14. Ensure default categories cover prompt-specified campus categories
INSERT INTO resource_categories (name, slug, requires_approval, is_hazardous, description)
VALUES
  ('Textbooks', 'textbooks', false, false, 'Course textbooks and academic reference books'),
  ('Study Materials', 'study-materials', false, false, 'Notes, guides, solution manuals, and prep materials'),
  ('Scientific Calculators', 'calculators', false, false, 'Graphing and scientific calculators'),
  ('Laboratory Equipment', 'laboratory', true, false, 'Lab instruments requiring safety/faculty clearance'),
  ('Electronics & Components', 'electronics', false, false, 'Microcontrollers, sensors, breadboards, and modules'),
  ('Project Components', 'project-components', false, false, 'Motors, chassis, actuators, and project hardware'),
  ('Stationery', 'stationery', false, false, 'Drafting tools, drawing boards, and supplies'),
  ('Tools & Workshop', 'tools', false, false, 'Soldering irons, calipers, hand tools, and workshop gear'),
  ('Sports Equipment', 'sports', false, false, 'Rackets, balls, and campus sports gear'),
  ('Computing & IT', 'computing', false, false, 'Laptops, chargers, cables, monitors, and peripherals'),
  ('Event Equipment', 'events', false, false, 'Projectors, microphones, tripods, and AV gear'),
  ('Other', 'other', false, false, 'Other permitted reusable campus resources')
ON CONFLICT (slug) DO UPDATE
SET name = EXCLUDED.name,
    description = COALESCE(resource_categories.description, EXCLUDED.description);
