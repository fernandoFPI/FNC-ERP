-- Conversation phase 4 (CONVERSATION_PLAN.md): line comments move into the conversation.
--
-- A "line comment" (po_line_comments, migrations 089, 090, 297) was a note on one line of a requisition or purchase order,
-- with an optional flag (info / warning / dispute) and a resolve button. The conversation (migration 346) already holds
-- messages about a line, so the two are folded into one: every person-written comment becomes a message about its line, in
-- the conversation of the document it was written on (a comment with a po_id was written on the purchase order, one without
-- on the requisition). Decided with the user on 2026-12-07: the flag and the resolve state are DROPPED, the text is kept; a
-- comment that carried a flag keeps its severity as a word in front of the text ("[Warning] ...") so nothing is silently lost.
-- The automatic "item added" comments of migration 089 are not messages (they said nothing a person wrote) and are left out.
-- po_line_comments itself is left in place, unused: forward-only migrations, and a code-only rollback still has its data.
--
-- What a message needs that a comment never had:
--   * an author who is not a user row: a comment stored only the author's display NAME. The name is matched to the one active
--     user of that company who has it; with no match, or two (duplicate accounts), author_id stays empty and author_name keeps
--     the name, so the message still says who wrote it.
--   * a mark that it was imported (imported_comment_id), so it is never counted as unread: nobody has opened these
--     conversations before, and every old comment would otherwise read as new to everybody.
-- Written to be run twice with no effect (IF NOT EXISTS, a unique index on the source comment), so a test can run the file.

ALTER TABLE document_messages ALTER COLUMN author_id DROP NOT NULL;
ALTER TABLE document_messages ADD COLUMN IF NOT EXISTS author_name TEXT;
ALTER TABLE document_messages ADD COLUMN IF NOT EXISTS imported_comment_id UUID;

ALTER TABLE document_messages DROP CONSTRAINT IF EXISTS document_messages_author_check;
ALTER TABLE document_messages ADD CONSTRAINT document_messages_author_check
  CHECK (author_id IS NOT NULL OR author_name IS NOT NULL);

CREATE UNIQUE INDEX IF NOT EXISTS uq_document_messages_imported_comment
  ON document_messages (imported_comment_id) WHERE imported_comment_id IS NOT NULL;

-- The immutability trigger compares a fixed list of columns (346, 347); the three new ones must be in it too.
CREATE OR REPLACE FUNCTION fn_document_messages_immutable() RETURNS trigger AS $$
BEGIN
  IF OLD.po_line_id IS NOT NULL AND NEW.po_line_id IS NULL
     AND ROW(NEW.id, NEW.company_id, NEW.doc_type, NEW.doc_id, NEW.kind, NEW.author_id, NEW.body, NEW.line_label, NEW.created_at,
             NEW.asked_user_id, NEW.reply_to_id, NEW.author_name, NEW.imported_comment_id)
         IS NOT DISTINCT FROM
         ROW(OLD.id, OLD.company_id, OLD.doc_type, OLD.doc_id, OLD.kind, OLD.author_id, OLD.body, OLD.line_label, OLD.created_at,
             OLD.asked_user_id, OLD.reply_to_id, OLD.author_name, OLD.imported_comment_id)
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'A conversation message cannot be changed after it is sent';
END;
$$ LANGUAGE plpgsql;

-- The backfill. One row per person-written comment, in the document it was written on, dated as it was.
INSERT INTO document_messages
  (company_id, doc_type, doc_id, kind, author_id, author_name, body, po_line_id, line_label, created_at, imported_comment_id)
SELECT
  d.company_id,
  d.doc_type,
  d.doc_id,
  'message',
  -- the one active user of the company with this display name, else nobody (the name is kept below)
  (SELECT CASE WHEN count(*) = 1 THEN (array_agg(u.id))[1] END
     FROM users u
     JOIN user_company_roles ucr ON ucr.user_id = u.id AND ucr.company_id = d.company_id AND ucr.is_active = true
    WHERE COALESCE(NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), ''), u.email) = lc.created_by_name),
  COALESCE(NULLIF(TRIM(lc.created_by_name), ''), 'Unknown'),
  CASE lc.flag
    WHEN 'info' THEN '[Info] '
    WHEN 'warning' THEN '[Warning] '
    WHEN 'dispute' THEN '[Dispute] '
    ELSE ''
  END || TRIM(lc.comment),
  lc.po_line_id,
  -- the label a new message about a line gets (lib/documentConversation.ts lineLabelFor): "Line N · name", name cut at 120
  CASE
    WHEN nm.name = '' THEN CASE WHEN pl.line_number IS NOT NULL AND pl.line_number <> 0 THEN 'Line ' || pl.line_number ELSE 'Line' END
    ELSE CASE WHEN pl.line_number IS NOT NULL AND pl.line_number <> 0 THEN 'Line ' || pl.line_number ELSE 'Line' END || ' · ' || nm.name
  END,
  lc.created_at,
  lc.id
FROM po_line_comments lc
JOIN po_lines pl ON pl.id = lc.po_line_id
LEFT JOIN products p ON p.id = pl.product_id
CROSS JOIN LATERAL (
  SELECT left(COALESCE(NULLIF(TRIM(pl.description), ''), NULLIF(TRIM(p.name), ''), ''), 120) AS name
) nm
CROSS JOIN LATERAL (
  SELECT
    CASE WHEN lc.po_id IS NOT NULL THEN 'purchase_order' ELSE 'requisition' END AS doc_type,
    CASE WHEN lc.po_id IS NOT NULL THEN lc.po_id ELSE pl.requisition_id END AS doc_id,
    CASE WHEN lc.po_id IS NOT NULL
         THEN (SELECT company_id FROM purchase_orders WHERE id = lc.po_id)
         ELSE (SELECT company_id FROM requisitions WHERE id = pl.requisition_id) END AS company_id
) d
WHERE lc.comment <> 'item added'
  AND TRIM(lc.comment) <> ''
  AND d.doc_id IS NOT NULL
  AND d.company_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM document_messages m WHERE m.imported_comment_id = lc.id);
