-- Conversation per requisition and per purchase order (CONVERSATION_PLAN.md, phase 1).
--
-- A person writes a message on a document; the system events stay in the approval logs and are merged with
-- the messages when the conversation is read, so nothing is copied. doc_id is polymorphic (a requisition or a
-- purchase order), so it has no foreign key: the document's company is checked by the code on every read and
-- write, and company_id is stored here as well so every query can filter on it.
--
-- Append-only: a message is never edited or deleted by the application. Phase 1 therefore blocks any UPDATE
-- with a trigger; the questions of phase 2 replace it with one that allows only the answer columns.

CREATE TABLE document_messages (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id  UUID NOT NULL REFERENCES companies(id),
  doc_type    VARCHAR(20) NOT NULL CHECK (doc_type IN ('requisition', 'purchase_order')),
  doc_id      UUID NOT NULL,
  kind        VARCHAR(20) NOT NULL DEFAULT 'message' CHECK (kind IN ('message', 'question')),
  author_id   UUID NOT NULL REFERENCES users(id),
  body        TEXT NOT NULL CHECK (btrim(body) <> ''),
  -- the line the message is about, if any; the label is a copy so the message still says which line it was
  -- after the line is removed (a history that keeps only ids can never say which row it was)
  po_line_id  UUID REFERENCES po_lines(id) ON DELETE SET NULL,
  line_label  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_document_messages_doc ON document_messages (doc_type, doc_id, created_at);
CREATE INDEX idx_document_messages_company ON document_messages (company_id);

-- The one change that is let through is the foreign key's own: when a line is deleted, ON DELETE SET NULL clears
-- po_line_id on the messages that pointed at it (an UPDATE, so a blanket block would make every line removal fail
-- once somebody had written about the line). Nothing else on the row may differ, the label included.
CREATE FUNCTION fn_document_messages_immutable() RETURNS trigger AS $$
BEGIN
  IF OLD.po_line_id IS NOT NULL AND NEW.po_line_id IS NULL
     AND ROW(NEW.id, NEW.company_id, NEW.doc_type, NEW.doc_id, NEW.kind, NEW.author_id, NEW.body, NEW.line_label, NEW.created_at)
         IS NOT DISTINCT FROM
         ROW(OLD.id, OLD.company_id, OLD.doc_type, OLD.doc_id, OLD.kind, OLD.author_id, OLD.body, OLD.line_label, OLD.created_at)
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'A conversation message cannot be changed after it is sent';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_document_messages_immutable
  BEFORE UPDATE ON document_messages
  FOR EACH ROW EXECUTE FUNCTION fn_document_messages_immutable();

-- When each person last opened each conversation: what counts as unread for them.
CREATE TABLE document_message_reads (
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  doc_type      VARCHAR(20) NOT NULL CHECK (doc_type IN ('requisition', 'purchase_order')),
  doc_id        UUID NOT NULL,
  company_id    UUID NOT NULL REFERENCES companies(id),
  last_read_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, doc_type, doc_id)
);
