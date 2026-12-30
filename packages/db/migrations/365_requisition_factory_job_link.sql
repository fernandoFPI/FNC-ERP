-- ── MIGRATION 365: a requisition can be raised FOR a factory job (playbook #212) ───────────────────────────
-- Accepting a factory job used to copy the requester's lines into one factory requisition (factory_jobs.mirror_requisition_id). But what
-- the requester writes is only a DESCRIPTION of what is to be made. The factory now raises its own requisitions for the job, as many as it
-- needs, and each one points at the job here. Marking the job done and the job invoice read every requisition tied to the job.
-- The link is the factory's own General Stock requisition, never a factory-job requisition of the requester (that one is the job itself).
-- mirror_requisition_id stays on factory_jobs, unused and null from now on (migrations are forward-only; production had no mirrored job).
ALTER TABLE requisitions
  ADD COLUMN IF NOT EXISTS factory_job_id UUID REFERENCES factory_jobs(id);

CREATE INDEX IF NOT EXISTS idx_requisitions_factory_job ON requisitions (factory_job_id) WHERE factory_job_id IS NOT NULL;

ALTER TABLE requisitions DROP CONSTRAINT IF EXISTS requisitions_factory_job_link_check;
ALTER TABLE requisitions
  ADD CONSTRAINT requisitions_factory_job_link_check CHECK (factory_job_id IS NULL OR COALESCE(purpose, 'stock') = 'stock');
