-- Conversation phase 2b-ii (CONVERSATION_PLAN.md): the lines an approver flagged, kept at each rejection.
--
-- po_lines holds ONE flag per line (flag_reason is overwritten when the next approver flags the line again), so once a
-- document had been rejected twice, the first rejection could no longer say which lines it had flagged or why. Every flag
-- is now also written here, in the same statement flow and the same transaction as the rejection's log row, so the two share
-- a clock: the conversation shows the flags under the rejection whose log row has the same timestamp.
--
-- Append-only history, one row per flagged line per rejection. line_id goes to NULL when the line is removed (the label is a
-- copy, like document_messages.line_label), the document id has no foreign key (a requisition or a purchase order).
-- Rejections made before this migration have no rows: their flags are gone, and the page says nothing about them.

CREATE TABLE document_flag_history (
  id                   UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id           UUID NOT NULL REFERENCES companies(id),
  doc_type             VARCHAR(20) NOT NULL CHECK (doc_type IN ('requisition', 'purchase_order')),
  doc_id               UUID NOT NULL,
  line_id              UUID REFERENCES po_lines(id) ON DELETE SET NULL,
  line_label           TEXT NOT NULL,
  reason               TEXT NOT NULL CHECK (btrim(reason) <> ''),
  -- no foreign key: a history outlives the people in it (and a user row must stay deletable)
  flagged_by           UUID,
  flagged_from_status  VARCHAR(30),
  -- the order the approver listed the lines in, so the flags of one rejection read the same way every time
  position             SMALLINT NOT NULL DEFAULT 0,
  -- the transaction clock: identical to po_lines.flagged_at and to the rejection's log row created_at
  flagged_at           TIMESTAMPTZ NOT NULL
);

CREATE INDEX idx_document_flag_history_doc ON document_flag_history (doc_type, doc_id, flagged_at);
CREATE INDEX idx_document_flag_history_line ON document_flag_history (line_id);
