-- Who sent a Clarifications file (playbook #190).
--
-- The Bidding tab's Clarifications area holds the questions and answers exchanged with the client. A file there is
-- either one FNC sent to the client or one the client sent to FNC, and the list could not say which. The upload now asks,
-- and the answer is kept on the attachment: 'fnc' or 'client'. Only Clarifications files carry it; every older file, and
-- every file of the other three areas, stays NULL ("not recorded"), which the page shows as nothing rather than guessing.
ALTER TABLE document_attachments
  ADD COLUMN sent_by VARCHAR(10)
    CONSTRAINT document_attachments_sent_by_check CHECK (sent_by IS NULL OR sent_by IN ('fnc', 'client'));
