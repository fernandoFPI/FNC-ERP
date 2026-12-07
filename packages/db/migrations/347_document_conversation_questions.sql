-- Conversation per requisition and per purchase order, phase 2a (CONVERSATION_PLAN.md): questions.
--
-- A person asks another person a question; that person answers it, or an administrator closes it with a reason. The table
-- stays append-only, so nothing is ever updated to say "answered": the answer and the closure are rows of their own that
-- point back at the question (reply_to_id), and a question is open while no row points at it. At most one answer or closure
-- per question (unique index), so two people cannot both settle it.
--
--   kind 'question'  asked_user_id = the person asked, no reply_to_id
--   kind 'answer'    reply_to_id   = the question, no asked_user_id (written by the person asked)
--   kind 'closure'   reply_to_id   = the question, no asked_user_id (written by an administrator; the body is the reason)
--   kind 'message'   neither

ALTER TABLE document_messages ADD COLUMN asked_user_id UUID REFERENCES users(id);
ALTER TABLE document_messages ADD COLUMN reply_to_id UUID REFERENCES document_messages(id);

ALTER TABLE document_messages DROP CONSTRAINT document_messages_kind_check;
ALTER TABLE document_messages ADD CONSTRAINT document_messages_kind_check
  CHECK (kind IN ('message', 'question', 'answer', 'closure'));

ALTER TABLE document_messages ADD CONSTRAINT document_messages_shape_check CHECK (
  (kind = 'message'  AND asked_user_id IS NULL     AND reply_to_id IS NULL) OR
  (kind = 'question' AND asked_user_id IS NOT NULL AND reply_to_id IS NULL) OR
  (kind IN ('answer', 'closure') AND asked_user_id IS NULL AND reply_to_id IS NOT NULL)
);

CREATE UNIQUE INDEX uq_document_messages_one_resolution
  ON document_messages (reply_to_id) WHERE kind IN ('answer', 'closure');
CREATE INDEX idx_document_messages_asked ON document_messages (asked_user_id, doc_type, doc_id) WHERE kind = 'question';

-- The immutability trigger of 346 compared a fixed list of columns; the two new ones must be in it, or a foreign key's
-- SET NULL could change them unnoticed.
CREATE OR REPLACE FUNCTION fn_document_messages_immutable() RETURNS trigger AS $$
BEGIN
  IF OLD.po_line_id IS NOT NULL AND NEW.po_line_id IS NULL
     AND ROW(NEW.id, NEW.company_id, NEW.doc_type, NEW.doc_id, NEW.kind, NEW.author_id, NEW.body, NEW.line_label, NEW.created_at,
             NEW.asked_user_id, NEW.reply_to_id)
         IS NOT DISTINCT FROM
         ROW(OLD.id, OLD.company_id, OLD.doc_type, OLD.doc_id, OLD.kind, OLD.author_id, OLD.body, OLD.line_label, OLD.created_at,
             OLD.asked_user_id, OLD.reply_to_id)
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'A conversation message cannot be changed after it is sent';
END;
$$ LANGUAGE plpgsql;
