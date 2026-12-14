-- Existing records intentionally keep unknown provenance.
ALTER TABLE research_entries
  ADD COLUMN IF NOT EXISTS evidence_kind TEXT NOT NULL DEFAULT 'unknown'
    CONSTRAINT research_entries_evidence_kind CHECK (evidence_kind IN ('unknown', 'manual', 'demo')),
  ADD COLUMN IF NOT EXISTS published_at DATE;
