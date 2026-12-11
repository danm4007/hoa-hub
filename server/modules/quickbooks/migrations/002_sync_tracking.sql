-- Payment in QuickBooks is tracked apart from the board's approval, and the amount the board approved is kept
-- even when the bill changes in QuickBooks later.
ALTER TABLE invoices ADD COLUMN approved_amount_cents BIGINT NULL;
ALTER TABLE invoices ADD COLUMN qbo_balance_cents BIGINT NULL;
ALTER TABLE invoices ADD COLUMN qbo_paid_at DATETIME NULL;
ALTER TABLE invoices ADD COLUMN qbo_flag VARCHAR(40) NULL;
ALTER TABLE invoices ADD COLUMN qbo_files_checked_at DATETIME NULL;
UPDATE invoices SET approved_amount_cents=amount_cents WHERE status IN ('approved','paid') AND approved_amount_cents IS NULL;

-- Where the bill import has got to, per QuickBooks company. Kept when QuickBooks is disconnected, so connecting
-- the same company again brings in the bills entered while it was disconnected.
CREATE TABLE IF NOT EXISTS qbo_sync_state (
  association_id INT NOT NULL,
  realm_id VARCHAR(40) NOT NULL,
  bills_since DATETIME NOT NULL,
  updated_at DATETIME NULL,
  PRIMARY KEY (association_id, realm_id),
  FOREIGN KEY (association_id) REFERENCES associations(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
INSERT IGNORE INTO qbo_sync_state (association_id, realm_id, bills_since) SELECT association_id, realm_id, connected_at FROM qbo_connections;

-- Each file attached to a bill in QuickBooks, so a failed download is tried again and a file added later is found.
CREATE TABLE IF NOT EXISTS qbo_attachments (
  invoice_id INT NOT NULL,
  attachable_id VARCHAR(60) NOT NULL,
  file_id INT NULL,
  status VARCHAR(20) NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  last_error VARCHAR(255) NULL,
  updated_at DATETIME NULL,
  PRIMARY KEY (invoice_id, attachable_id),
  FOREIGN KEY (invoice_id) REFERENCES invoices(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
