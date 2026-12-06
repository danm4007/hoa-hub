-- Files carry a year so folders can be organized by year (2026, 2025, ...).
ALTER TABLE files ADD COLUMN year SMALLINT NULL;
UPDATE files SET year = YEAR(created_at) WHERE year IS NULL;
ALTER TABLE files ADD KEY k_folder_year (association_id, folder_id, year);

-- The creator is the person who runs this installation (the account that ran first-time setup).
-- They can sign in to any HOA that has creator support access on, and are the only ones who can delete permanently.
ALTER TABLE users ADD COLUMN is_creator TINYINT(1) NOT NULL DEFAULT 0;
UPDATE users SET is_creator = 1 WHERE id = (SELECT m.id FROM (SELECT MIN(id) AS id FROM users) m);

-- The activity log shows when the creator, not the HOA's own people, made a change.
ALTER TABLE audit_log ADD COLUMN by_creator TINYINT(1) NOT NULL DEFAULT 0;
