-- Sidebar preferences (playbook #183): each person arranges their own sidebar. They can pin pages to a block at the top, hide pages or whole
-- sections they never use, put the sections in their own order, and choose between "pinned only" and "all pages".
--
-- This is a PREFERENCE, never an access rule: it only reorders and hides what the person's permissions already show them. A pinned page the
-- person later loses the permission for simply stops appearing; nothing here grants a page, and the server's permission checks are untouched.
--
-- One row per user (not per company): the entries are page paths, which mean the same in every company, and the sidebar filters them by the
-- permissions of whichever company is active. The paths are NOT checked against the sidebar's list here (that list lives in the web app); the
-- gateway checks their shape and size, and the web ignores a path it does not know (a page that was renamed or removed).

CREATE TABLE user_sidebar_preferences (
  user_id       UUID         PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  -- page paths, in the order the person pinned them
  pinned        JSONB        NOT NULL DEFAULT '[]',
  -- page paths, or 'section:<name>' for a whole section
  hidden        JSONB        NOT NULL DEFAULT '[]',
  -- section names, in the order the person wants them
  section_order JSONB        NOT NULL DEFAULT '[]',
  -- NULL = the default for the person's role (a system administrator with pins starts on 'pinned')
  view          VARCHAR(10),
  updated_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  CONSTRAINT user_sidebar_preferences_view_check CHECK (view IS NULL OR view IN ('pinned', 'all')),
  CONSTRAINT user_sidebar_preferences_lists_check CHECK (
    jsonb_typeof(pinned) = 'array' AND jsonb_typeof(hidden) = 'array' AND jsonb_typeof(section_order) = 'array'
  )
);
