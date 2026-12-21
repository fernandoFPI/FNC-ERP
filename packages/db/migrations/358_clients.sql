-- Clients: one shared list of the clients the group works for (playbook #189).
--
-- Projects used to carry the client as two free-text columns (projects.client_name, client_contact), typed again for
-- every project: on production 209 projects held about 80 spellings of fewer than 40 real clients ("Total Energies",
-- "Total energies", "TotalEnergies", "total energies" are one client, 67 projects). Like vendors, a client is now a
-- record, picked on the project form, and its details fill in by themselves.
--
-- ONE list for the whole group (the user's decision), so `clients` has no company_id: Total Energies is a client of
-- Al Watanyia and Nishtimani Yakam both and is set up once. What a company can still only see of its own is its PROJECTS
-- (the project count of a client is the caller's company's, never the group's). `created_by_company_id` records which
-- company set the client up.
--
-- A client has MANY contacts: Total Energies alone has 24 different contact people on production. The project keeps the
-- link (client_id, client_contact_id) AND the text it always had (client_name, client_contact), now filled by the server
-- from the chosen client, so project search, the contract screens and printed invoices keep working on the saved text,
-- and renaming a client later does not rewrite an old project or invoice. Existing projects are NOT linked (the user's
-- decision): they keep their typed text until someone picks a client.

CREATE TABLE clients (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name VARCHAR(255) NOT NULL CHECK (btrim(name) <> ''),
  legal_name VARCHAR(255),
  tax_id VARCHAR(100),
  address TEXT,
  city VARCHAR(100),
  country_code CHAR(2),
  phone VARCHAR(50),
  email VARCHAR(255),
  notes TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_by_company_id UUID REFERENCES companies(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One ACTIVE client per name, compared the way a person reads it (capitals and extra spaces ignored). The application
-- checks first and says which client already has the name; this index is what holds when two people save at once.
CREATE UNIQUE INDEX clients_active_name_key
  ON clients (lower(regexp_replace(btrim(name), '[[:space:]]+', ' ', 'g')))
  WHERE is_active;

CREATE TABLE client_contacts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  name VARCHAR(255) NOT NULL CHECK (btrim(name) <> ''),
  role VARCHAR(100),
  email VARCHAR(255),
  phone VARCHAR(50),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX client_contacts_client_idx ON client_contacts (client_id);

-- The link from a project. SET NULL: a client that is ever deleted leaves the project with its saved text.
ALTER TABLE projects
  ADD COLUMN client_id UUID REFERENCES clients(id) ON DELETE SET NULL,
  ADD COLUMN client_contact_id UUID REFERENCES client_contacts(id) ON DELETE SET NULL;
CREATE INDEX projects_client_idx ON projects (client_id) WHERE client_id IS NOT NULL;

-- ── Permissions ────────────────────────────────────────────────────────────────────────────────────────────────────
-- Inserted here (not left to the next `pnpm seed:permissions`) so the grants below can see them in this transaction;
-- the seed re-upserts the same rows harmlessly (same pattern as migration 225).
INSERT INTO permissions (key, module, submodule, action, label, sort_order) VALUES
  ('projects.clients.view', 'projects', 'clients', 'view', 'View Clients', 399),
  ('projects.clients.edit', 'projects', 'clients', 'edit', 'Manage Clients', 400)
ON CONFLICT (key) DO NOTHING;

-- Whoever can edit Bidding (the key createRFQ asks for, so: whoever can create a project) gets Manage Clients, and
-- whoever can see Bidding gets View Clients, so the picker works for them from the first day. Administrators pass
-- every permission check anyway. Nobody else is granted anything; an existing grant is never lowered.
INSERT INTO user_permissions (user_id, company_id, permission_key, access_level, granted_by)
SELECT up.user_id, up.company_id, 'projects.clients.edit', 'edit', up.user_id
  FROM user_permissions up
 WHERE up.permission_key = 'projects.bidding.edit' AND up.access_level IN ('edit', 'approve', 'admin')
ON CONFLICT (user_id, company_id, permission_key) DO NOTHING;

INSERT INTO user_permissions (user_id, company_id, permission_key, access_level, granted_by)
SELECT DISTINCT up.user_id, up.company_id, 'projects.clients.view', 'view', up.user_id
  FROM user_permissions up
 WHERE up.permission_key IN ('projects.bidding.view', 'projects.bidding.edit')
   AND up.access_level IN ('view', 'edit', 'approve', 'admin')
ON CONFLICT (user_id, company_id, permission_key) DO NOTHING;

-- Same module_admin sweep as migrations 224 and 225, now that the keys exist.
INSERT INTO user_permissions (user_id, company_id, permission_key, access_level, granted_by)
SELECT ucr.user_id, ucr.company_id, p.key, 'admin', ucr.user_id
  FROM user_company_roles ucr
  JOIN permissions p ON p.module = ucr.module
 WHERE ucr.role = 'module_admin' AND ucr.module = 'projects' AND ucr.is_active = true
   AND p.key IN ('projects.clients.view', 'projects.clients.edit')
ON CONFLICT (user_id, company_id, permission_key) DO UPDATE SET access_level = 'admin', updated_at = NOW();
