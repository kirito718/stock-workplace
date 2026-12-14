-- Destructive to provenance only. Export or back up both columns before use.
ALTER TABLE research_entries
  DROP COLUMN IF EXISTS published_at,
  DROP COLUMN IF EXISTS evidence_kind;
