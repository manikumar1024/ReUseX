-- ReUseX Initial Schema (001)
-- Safe, idempotent baseline schema with corrected pgvector extension name and numeric precision.

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS departments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name VARCHAR(200) NOT NULL,
  code VARCHAR(50) UNIQUE NOT NULL,
  description TEXT,
  contact_email VARCHAR(200),
  building VARCHAR(100),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  email VARCHAR(200) UNIQUE NOT NULL,
  password_hash VARCHAR(255),
  name VARCHAR(200) NOT NULL,
  role VARCHAR(50) NOT NULL DEFAULT 'student' CHECK (role IN ('student','faculty','department_admin','lab_manager','club_org','campus_admin')),
  department_id UUID REFERENCES departments(id) ON DELETE SET NULL,
  avatar_url VARCHAR(500),
  bio TEXT,
  contact_number VARCHAR(30),
  building VARCHAR(100),
  room_number VARCHAR(50),
  is_verified BOOLEAN DEFAULT false,
  is_active BOOLEAN DEFAULT true,
  reliability_score NUMERIC(4,2) DEFAULT 5.00 CHECK (reliability_score >= 0 AND reliability_score <= 5),
  total_loans INTEGER DEFAULT 0 CHECK (total_loans >= 0),
  successful_returns INTEGER DEFAULT 0 CHECK (successful_returns >= 0),
  response_rate NUMERIC(5,2) DEFAULT 100.00 CHECK (response_rate >= 0 AND response_rate <= 100),
  cancellation_count INTEGER DEFAULT 0 CHECK (cancellation_count >= 0),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS resource_categories (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name VARCHAR(100) NOT NULL,
  slug VARCHAR(100) UNIQUE NOT NULL,
  parent_id UUID REFERENCES resource_categories(id) ON DELETE SET NULL,
  icon VARCHAR(50),
  requires_approval BOOLEAN DEFAULT false,
  is_hazardous BOOLEAN DEFAULT false,
  description TEXT
);

CREATE TABLE IF NOT EXISTS resources (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  title VARCHAR(300) NOT NULL,
  description TEXT NOT NULL,
  category_id UUID REFERENCES resource_categories(id) ON DELETE SET NULL,
  resource_type VARCHAR(100),
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  department_id UUID REFERENCES departments(id) ON DELETE SET NULL,
  condition VARCHAR(50) NOT NULL DEFAULT 'good' CHECK (condition IN ('excellent','good','fair','poor')),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  available_quantity INTEGER NOT NULL DEFAULT 1 CHECK (available_quantity >= 0 AND available_quantity <= quantity),
  location VARCHAR(200),
  building VARCHAR(100),
  room_number VARCHAR(50),
  mode VARCHAR(50) NOT NULL DEFAULT 'borrow' CHECK (mode IN ('borrow','give','exchange','low_cost_sale','department_transfer')),
  price NUMERIC(10,2) CHECK (price IS NULL OR price >= 0),
  status VARCHAR(50) NOT NULL DEFAULT 'available' CHECK (status IN ('available','borrowed','reserved','unavailable','retired','under_review')),
  lifecycle_stage VARCHAR(50) DEFAULT 'listed' CHECK (lifecycle_stage IN ('purchased','assigned','in_use','underutilized','listed','matched','borrowed','returned','reassigned','retired')),
  is_hazardous BOOLEAN DEFAULT false,
  requires_approval BOOLEAN DEFAULT false,
  available_from DATE,
  available_until DATE,
  specifications JSONB DEFAULT '{}',
  tags TEXT[] DEFAULT '{}',
  ai_classification JSONB,
  view_count INTEGER DEFAULT 0 CHECK (view_count >= 0),
  borrow_count INTEGER DEFAULT 0 CHECK (borrow_count >= 0),
  last_borrowed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS resource_images (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  resource_id UUID NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  url VARCHAR(500) NOT NULL,
  is_primary BOOLEAN DEFAULT false,
  ai_identified BOOLEAN DEFAULT false,
  ai_confidence NUMERIC(4,2),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS resource_embeddings (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  resource_id UUID NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  embedding vector(1536),
  embedding_text TEXT,
  model_used VARCHAR(100),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS requirements (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  raw_query TEXT NOT NULL,
  structured_data JSONB NOT NULL DEFAULT '{}',
  category VARCHAR(100),
  resource_type VARCHAR(100),
  purpose TEXT,
  duration_days INTEGER CHECK (duration_days IS NULL OR duration_days > 0),
  urgency VARCHAR(50) DEFAULT 'normal' CHECK (urgency IN ('low','normal','high','urgent')),
  budget_max NUMERIC(10,2) CHECK (budget_max IS NULL OR budget_max >= 0),
  preferred_location VARCHAR(200),
  required_from DATE,
  required_until DATE,
  status VARCHAR(50) DEFAULT 'active' CHECK (status IN ('active','matched','fulfilled','expired','cancelled')),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS requirement_embeddings (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  requirement_id UUID NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
  embedding vector(1536),
  embedding_text TEXT,
  model_used VARCHAR(100),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS matches (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  requirement_id UUID NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
  resource_id UUID NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  score NUMERIC(5,2) NOT NULL CHECK (score >= 0 AND score <= 100),
  score_breakdown JSONB DEFAULT '{}',
  explanation TEXT,
  explanation_points TEXT[] DEFAULT '{}',
  limitations TEXT[] DEFAULT '{}',
  ai_model VARCHAR(100),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS loans (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  resource_id UUID NOT NULL REFERENCES resources(id) ON DELETE RESTRICT,
  borrower_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  requirement_id UUID REFERENCES requirements(id) ON DELETE SET NULL,
  match_id UUID REFERENCES matches(id) ON DELETE SET NULL,
  status VARCHAR(50) NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','reserved','rejected','active','return_requested','returned','overdue','cancelled','expired')),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  requested_from DATE,
  requested_until DATE,
  actual_start TIMESTAMPTZ,
  actual_end TIMESTAMPTZ,
  pickup_location VARCHAR(200),
  notes TEXT,
  borrower_notes TEXT,
  owner_notes TEXT,
  qr_handover_code VARCHAR(100),
  qr_return_code VARCHAR(100),
  handover_verified_at TIMESTAMPTZ,
  return_verified_at TIMESTAMPTZ,
  due_reminder_sent BOOLEAN DEFAULT false,
  overdue_reminder_sent BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS reviews (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  loan_id UUID NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
  reviewer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reviewee_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  resource_id UUID NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
  comment TEXT,
  condition_accuracy INTEGER CHECK (condition_accuracy >= 1 AND condition_accuracy <= 5),
  type VARCHAR(30) DEFAULT 'borrower_review' CHECK (type IN ('borrower_review','owner_review')),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type VARCHAR(100) NOT NULL,
  title VARCHAR(300) NOT NULL,
  message TEXT NOT NULL,
  data JSONB DEFAULT '{}',
  is_read BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS qr_codes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  resource_id UUID NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  loan_id UUID REFERENCES loans(id) ON DELETE CASCADE,
  code VARCHAR(100) UNIQUE NOT NULL,
  type VARCHAR(30) NOT NULL CHECK (type IN ('resource','handover','return')),
  data JSONB DEFAULT '{}',
  used_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS impact_records (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  loan_id UUID REFERENCES loans(id) ON DELETE SET NULL,
  resource_id UUID REFERENCES resources(id) ON DELETE SET NULL,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  department_id UUID REFERENCES departments(id) ON DELETE SET NULL,
  type VARCHAR(50) NOT NULL,
  estimated_value NUMERIC(10,2),
  estimated_co2_kg NUMERIC(10,4),
  estimated_material_kg NUMERIC(10,4),
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS purchase_requests (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  department_id UUID REFERENCES departments(id) ON DELETE SET NULL,
  requested_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_name VARCHAR(300) NOT NULL,
  description TEXT,
  quantity INTEGER DEFAULT 1 CHECK (quantity > 0),
  estimated_cost NUMERIC(10,2) CHECK (estimated_cost IS NULL OR estimated_cost >= 0),
  purpose TEXT,
  status VARCHAR(50) DEFAULT 'checking' CHECK (status IN ('checking','alternatives_found','approved','cancelled','purchased')),
  alternatives_found JSONB DEFAULT '[]',
  estimated_savings NUMERIC(10,2),
  campus_check_done BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS knowledge_documents (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  title VARCHAR(300) NOT NULL,
  content TEXT NOT NULL,
  type VARCHAR(50) DEFAULT 'policy',
  department_id UUID REFERENCES departments(id) ON DELETE SET NULL,
  tags TEXT[] DEFAULT '{}',
  is_active BOOLEAN DEFAULT true,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS knowledge_chunks (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  document_id UUID NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  content TEXT NOT NULL,
  embedding vector(1536),
  metadata JSONB DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_interactions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  type VARCHAR(100) NOT NULL,
  input_summary TEXT,
  output_summary TEXT,
  model_used VARCHAR(100),
  confidence NUMERIC(4,2),
  duration_ms INTEGER,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action VARCHAR(100) NOT NULL,
  entity_type VARCHAR(100),
  entity_id UUID,
  details JSONB DEFAULT '{}',
  ip_address VARCHAR(50),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_resources_owner ON resources(owner_id);
CREATE INDEX IF NOT EXISTS idx_resources_department ON resources(department_id);
CREATE INDEX IF NOT EXISTS idx_resources_status ON resources(status);
CREATE INDEX IF NOT EXISTS idx_resources_category ON resources(category_id);
CREATE INDEX IF NOT EXISTS idx_resources_mode ON resources(mode);
CREATE INDEX IF NOT EXISTS idx_resources_created ON resources(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_requirements_user ON requirements(user_id);
CREATE INDEX IF NOT EXISTS idx_requirements_status ON requirements(status);
CREATE INDEX IF NOT EXISTS idx_loans_borrower ON loans(borrower_id);
CREATE INDEX IF NOT EXISTS idx_loans_owner ON loans(owner_id);
CREATE INDEX IF NOT EXISTS idx_loans_resource ON loans(resource_id);
CREATE INDEX IF NOT EXISTS idx_loans_status ON loans(status);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read);
CREATE INDEX IF NOT EXISTS idx_matches_requirement ON matches(requirement_id);
CREATE INDEX IF NOT EXISTS idx_matches_resource ON matches(resource_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON audit_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);

CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS resources_updated_at ON resources;
CREATE TRIGGER resources_updated_at BEFORE UPDATE ON resources FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS users_updated_at ON users;
CREATE TRIGGER users_updated_at BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS requirements_updated_at ON requirements;
CREATE TRIGGER requirements_updated_at BEFORE UPDATE ON requirements FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS loans_updated_at ON loans;
CREATE TRIGGER loans_updated_at BEFORE UPDATE ON loans FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS purchase_requests_updated_at ON purchase_requests;
CREATE TRIGGER purchase_requests_updated_at BEFORE UPDATE ON purchase_requests FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS knowledge_documents_updated_at ON knowledge_documents;
CREATE TRIGGER knowledge_documents_updated_at BEFORE UPDATE ON knowledge_documents FOR EACH ROW EXECUTE FUNCTION update_updated_at();

DROP TRIGGER IF EXISTS departments_updated_at ON departments;
CREATE TRIGGER departments_updated_at BEFORE UPDATE ON departments FOR EACH ROW EXECUTE FUNCTION update_updated_at();
