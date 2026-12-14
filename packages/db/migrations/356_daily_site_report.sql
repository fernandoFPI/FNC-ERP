-- Daily Site Report (playbook #182): the project's Daily Report becomes the site engineer's report of the day, replacing the
-- EPC-style progress template of migration 284.
--
-- A report is a DRAFT until the engineer submits it; a submitted report is locked (an administrator can reopen it). The new
-- sections are JSON on the same row, exactly as migration 284 did for its sections: each is always read and written as part of
-- one report, never queried on its own. Their shapes are enforced by the gateway (lib/dailySiteReport.ts), not by the database.
--
-- The old columns (progress_metrics, safety_stats, manpower, equipment_utilization ...) are left in place and unused: migrations are
-- forward-only and a code-only rollback must still find them. Production held no reports when this was written.
-- Photos are NOT stored here: a photo is a document_attachments row on the report (entity type 'daily_report', already allowed)
-- whose label is 'activity:<activity id>', so the CHECK on entity_type needs no change.

ALTER TABLE project_daily_reports
  ADD COLUMN status               VARCHAR(20)  NOT NULL DEFAULT 'draft',
  ADD COLUMN submitted_at         TIMESTAMPTZ,
  ADD COLUMN submitted_by_id      UUID         REFERENCES users(id),
  ADD COLUMN submitted_by_name    VARCHAR(255),
  ADD COLUMN site_location        VARCHAR(255),
  ADD COLUMN shift                VARCHAR(100),
  ADD COLUMN site_supervisor      VARCHAR(255),
  ADD COLUMN client_representative VARCHAR(255),
  ADD COLUMN activities           JSONB        NOT NULL DEFAULT '[]',
  ADD COLUMN company_workers      JSONB        NOT NULL DEFAULT '[]',
  ADD COLUMN daily_paid_workers   JSONB        NOT NULL DEFAULT '[]',
  ADD COLUMN equipment            JSONB        NOT NULL DEFAULT '[]',
  ADD COLUMN stoppages            JSONB        NOT NULL DEFAULT '[]',
  ADD COLUMN problems             JSONB        NOT NULL DEFAULT '[]',
  ADD COLUMN incomplete_activities JSONB       NOT NULL DEFAULT '[]',
  ADD COLUMN tomorrow_plan        JSONB        NOT NULL DEFAULT '[]',
  ADD CONSTRAINT project_daily_reports_status_check CHECK (status IN ('draft', 'submitted')),
  -- a submitted report says who and when; a draft carries neither
  ADD CONSTRAINT project_daily_reports_submitted_check CHECK (
    (status = 'submitted' AND submitted_at IS NOT NULL) OR (status = 'draft' AND submitted_at IS NULL)
  );

-- Reports filed on the old template were already "filed" (it had no draft step), so they stay readable and locked.
UPDATE project_daily_reports SET status = 'submitted', submitted_at = COALESCE(created_at, NOW()), submitted_by_name = created_by_name;
