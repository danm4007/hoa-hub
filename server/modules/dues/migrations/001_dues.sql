-- Delinquency reports the bookkeeper uploads (for example, an export from the HOA's bank or accounting
-- software). Each report is kept as sent; rows are never edited afterward.
CREATE TABLE IF NOT EXISTS dues_reports (
  id INT AUTO_INCREMENT PRIMARY KEY,
  association_id INT NOT NULL,
  as_of DATE NOT NULL,
  source VARCHAR(120) NULL,
  note VARCHAR(500) NULL,
  file_id INT NULL,
  accounts INT NOT NULL DEFAULT 0,
  total_cents BIGINT NOT NULL DEFAULT 0,
  submitted_by INT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  KEY k_assoc (association_id, as_of),
  FOREIGN KEY (association_id) REFERENCES associations(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS dues_accounts (
  id INT AUTO_INCREMENT PRIMARY KEY,
  report_id INT NOT NULL,
  association_id INT NOT NULL,
  unit_id INT NULL,
  unit_label VARCHAR(120) NOT NULL,
  owner_name VARCHAR(160) NULL,
  balance_cents BIGINT NOT NULL,
  days_past_due INT NULL,
  bucket VARCHAR(10) NOT NULL,
  last_payment_on DATE NULL,
  note VARCHAR(255) NULL,
  KEY k_report (report_id),
  KEY k_unit (association_id, unit_label),
  FOREIGN KEY (report_id) REFERENCES dues_reports(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Steps taken on a delinquent account: reminders, calls, payment plans, attorney referral.
CREATE TABLE IF NOT EXISTS dues_actions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  association_id INT NOT NULL,
  unit_label VARCHAR(120) NOT NULL,
  action VARCHAR(30) NOT NULL,
  note VARCHAR(500) NULL,
  user_id INT NULL,
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  KEY k_unit (association_id, unit_label),
  FOREIGN KEY (association_id) REFERENCES associations(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
