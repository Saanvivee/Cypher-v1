/*
  # Cypher DPDP Governance, RAG Policy Store, Q&A Answer Notes & Human Review Flags

  Extends the base schema with:
  1. consent_records — explicit DPDP Act 2023 consent & purpose limitation per call
  2. audit_logs — append-only SHA-256 hash-chained audit trail (redacted payloads only)
  3. policy_documents — RAG knowledge base entries for automated policy retrieval
  4. suggested_questions.answer_note & answered_at — records client answers during live calls
  5. claims.assigned_agent_id & human_review_required — per-agent claim queue & no-auto-fraud flag
*/

ALTER TABLE suggested_questions
  ADD COLUMN IF NOT EXISTS answer_note text DEFAULT '',
  ADD COLUMN IF NOT EXISTS answered_at timestamptz,
  ADD COLUMN IF NOT EXISTS policy_source text DEFAULT '';

ALTER TABLE claims
  ADD COLUMN IF NOT EXISTS assigned_agent_id uuid REFERENCES agents(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS stress_score numeric DEFAULT 0 CHECK (stress_score >= 0 AND stress_score <= 100),
  ADD COLUMN IF NOT EXISTS human_review_required boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS language text DEFAULT 'en',
  ADD COLUMN IF NOT EXISTS decision_mode text NOT NULL DEFAULT 'human_review_only'
    CHECK (decision_mode = 'human_review_only');

CREATE INDEX IF NOT EXISTS idx_claims_assigned_agent ON claims(assigned_agent_id);
CREATE INDEX IF NOT EXISTS idx_claims_human_review ON claims(human_review_required);

CREATE TABLE IF NOT EXISTS consent_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id uuid REFERENCES calls(id) ON DELETE CASCADE,
  caller_ref text NOT NULL,
  granted boolean NOT NULL DEFAULT false,
  purposes text[] NOT NULL DEFAULT '{}',
  notice_version text NOT NULL DEFAULT 'dpdp-2023-v1.0',
  language text NOT NULL DEFAULT 'en',
  recorded_by text NOT NULL DEFAULT 'agent',
  granted_at timestamptz DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_consent_call_id ON consent_records(call_id);
CREATE INDEX IF NOT EXISTS idx_consent_caller_ref ON consent_records(caller_ref);

ALTER TABLE consent_records ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated users can view consent records"
  ON consent_records FOR SELECT TO authenticated USING (true);
CREATE POLICY "Authenticated users can insert consent records"
  ON consent_records FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "Authenticated users can update consent records"
  ON consent_records FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

CREATE TABLE IF NOT EXISTS audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigint GENERATED ALWAYS AS IDENTITY,
  event_type text NOT NULL,
  actor_id text NOT NULL,
  call_id uuid REFERENCES calls(id) ON DELETE SET NULL,
  purpose text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}',
  prev_hash text NOT NULL,
  event_hash text NOT NULL,
  created_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_call_id ON audit_logs(call_id);
CREATE INDEX IF NOT EXISTS idx_audit_event_type ON audit_logs(event_type);

ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Supervisors and admins can read audit logs"
  ON audit_logs FOR SELECT TO authenticated
  USING (
    EXISTS (SELECT 1 FROM agents WHERE user_id = auth.uid() AND role IN ('supervisor', 'admin'))
  );
CREATE POLICY "Authenticated users can append audit logs"
  ON audit_logs FOR INSERT TO authenticated WITH CHECK (true);

CREATE TABLE IF NOT EXISTS policy_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL,
  section text NOT NULL,
  claim_type text NOT NULL CHECK (claim_type IN ('auto', 'home', 'health', 'life', 'commercial', 'liability', 'general')),
  content text NOT NULL,
  updated_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_policy_claim_type ON policy_documents(claim_type);
ALTER TABLE policy_documents ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated users can read policy documents"
  ON policy_documents FOR SELECT TO authenticated USING (true);
