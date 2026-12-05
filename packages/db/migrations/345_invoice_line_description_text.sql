-- A project invoice line's description was VARCHAR(500) (migration 021). A pasted item specification (a traffic sign
-- schedule, a long scope sentence) is longer than that, and creating the invoice failed with the raw database message
-- "value too long for type character varying(500)".
--
-- It becomes TEXT: a type widening, so every existing value is kept exactly as it is and nothing is rewritten. The
-- length rule that people can act on lives in the gateway (lib/invoiceLineDescription.ts, 2,000 characters, a message
-- that names the line), so there is deliberately no CHECK here: a limit kept in the database would give the same raw
-- error again the next time somebody has to change it.
ALTER TABLE project_invoice_lines
  ALTER COLUMN description TYPE TEXT;
