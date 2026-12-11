-- QuickBooks Online connection (one per HOA). Tokens are encrypted (server/secretbox.js).
CREATE TABLE IF NOT EXISTS qbo_connections (
  association_id INT PRIMARY KEY,
  environment VARCHAR(20) NOT NULL,
  realm_id VARCHAR(40) NOT NULL,
  company_name VARCHAR(200) NULL,
  access_enc TEXT NOT NULL,
  refresh_enc TEXT NOT NULL,
  access_expires_at DATETIME NOT NULL,
  refresh_expires_at DATETIME NULL,
  connected_by INT NULL,
  connected_at DATETIME NOT NULL,
  last_sync_at DATETIME NULL,
  last_error VARCHAR(500) NULL,
  FOREIGN KEY (association_id) REFERENCES associations(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Invoices brought in from QuickBooks remember the bill they came from, so a bill is imported once and the
-- board's decision can be written back on it.
ALTER TABLE invoices ADD COLUMN source VARCHAR(20) NULL;
ALTER TABLE invoices ADD COLUMN external_id VARCHAR(40) NULL;
ALTER TABLE invoices ADD COLUMN qbo_note VARCHAR(20) NULL;
ALTER TABLE invoices ADD COLUMN qbo_note_error VARCHAR(255) NULL;
ALTER TABLE invoices ADD UNIQUE KEY u_external (association_id, source, external_id);
