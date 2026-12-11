-- The HOA's own Google Analytics measurement ID (G-...) for its community website. Empty means no Analytics.
ALTER TABLE site_settings ADD COLUMN analytics_id VARCHAR(24) NULL;
