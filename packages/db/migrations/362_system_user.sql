-- 362: a built-in System user, the creator of journals made by a background job with no person behind it (playbook #200).
--
-- journal_entries.created_by is NOT NULL, and the worker used to fill it with whichever user the database returned first
-- (`SELECT id FROM users LIMIT 1`), so an invoice journal showed a stranger as its creator. Journals now name the person
-- whose action caused them; when there is nobody (a scheduled run) they name this user. It cannot sign in (inactive, a
-- password hash nothing can match, no role in any company) and the admin user list leaves it out. The id is fixed in
-- packages/db/src/journalCreator.ts (SYSTEM_USER_ID). Additive and idempotent.
INSERT INTO users (id, email, password_hash, is_active, first_name, last_name, profile_completed)
VALUES (
  '00000000-0000-0000-0000-00000000f001',
  'system@fnc-erp.internal',
  '$2b$12$......................................................',
  false,
  'Automatic',
  'System',
  true
)
ON CONFLICT (id) DO NOTHING;
