BEGIN;

-- Why a requisition is needed, in the creator's own words (playbook #148). Asked on the New Requisition form for General Stock and
-- Project Supply, and required there; shown in the requisition's "All details". NULL on every requisition made before this column and
-- on the purposes that are not asked for it (manufacturing, direct supply). Not the same as `purpose`, which is the KIND of requisition.
ALTER TABLE requisitions
  ADD COLUMN IF NOT EXISTS reason TEXT;

COMMIT;
