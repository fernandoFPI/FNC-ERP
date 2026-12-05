-- Approval notes (playbook #157): when an approver approves a document they can leave a note, and the note stays
-- with the document for good. One table for every kind of document, so adding a document type later needs no migration.
--
-- Deliberately:
--   * append-only: nothing in the app edits or deletes a row, so a note is never removed, and a second approval
--     (for example after a rejection and a resubmission) adds a second note instead of replacing the first;
--   * no CHECK on entity_type or step: an allow-list in the database is a second list that drifts (playbook #20, #30).
--     The allowed values live in services/finance/src/lib/approvalNotes.ts and services/gateway/src/lib/approvalNotes.ts;
--   * no foreign key on entity_id: it points at three different tables (expense_claims, employee_advances, requisitions).
--     company_id is a real foreign key and every read repeats it (multi-tenancy).

CREATE TABLE IF NOT EXISTS approval_notes (
  id          UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  UUID         NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  entity_type VARCHAR(50)  NOT NULL,
  entity_id   UUID         NOT NULL,
  step        VARCHAR(50)  NOT NULL,
  note        TEXT         NOT NULL,
  created_by  UUID         REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  CONSTRAINT approval_notes_note_not_blank CHECK (btrim(note) <> ''),
  CONSTRAINT approval_notes_note_max_length CHECK (char_length(note) <= 1000)
);

CREATE INDEX IF NOT EXISTS idx_approval_notes_entity
  ON approval_notes (company_id, entity_type, entity_id, created_at);
