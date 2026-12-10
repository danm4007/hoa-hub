-- Current projects (name, description, status; never quotes or costs) show on the community website unless the board turns them off.
ALTER TABLE site_settings ADD COLUMN show_projects TINYINT(1) NOT NULL DEFAULT 1;
