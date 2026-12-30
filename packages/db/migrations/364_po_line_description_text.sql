-- ── MIGRATION 364: po_lines.description IS TEXT (playbook #211) ───────────────
-- It was VARCHAR(500). A pasted specification (a factory job's "Portacabin 12 x 3 m ... steel omega sections ...") is longer, and the
-- database refused the save with "value too long for type character varying(500)" while the form said nothing about a limit. The
-- column is widened and the gateway enforces a limit people can act on (2,000 characters, with a message naming the line).
-- No view depends on the column (checked on production), and every stored value stays as it is. There is deliberately NO database
-- CHECK on the length: a limit the database enforces shows the same raw error the next time it has to change.
ALTER TABLE po_lines ALTER COLUMN description TYPE TEXT;
