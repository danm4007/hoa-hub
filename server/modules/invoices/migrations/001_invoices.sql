CREATE TABLE IF NOT EXISTS invoices (
  id INT AUTO_INCREMENT PRIMARY KEY,
  association_id INT NOT NULL,
  vendor VARCHAR(160) NOT NULL,
  description VARCHAR(255) NULL,
  amount_cents BIGINT NOT NULL,
  budget_line VARCHAR(120) NULL,
  invoice_number VARCHAR(60) NULL,
  due_on DATE NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  approvals_needed INT NOT NULL DEFAULT 1,
  file_id INT NULL,
  project_id INT NULL,
  uploaded_by INT NULL,
  paid_ref VARCHAR(120) NULL,
  paid_at DATETIME NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  KEY k_assoc (association_id, status),
  FOREIGN KEY (association_id) REFERENCES associations(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS invoice_events (
  id INT AUTO_INCREMENT PRIMARY KEY,
  invoice_id INT NOT NULL,
  user_id INT NULL,
  action VARCHAR(20) NOT NULL,
  note VARCHAR(500) NULL,
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  KEY k_inv (invoice_id),
  FOREIGN KEY (invoice_id) REFERENCES invoices(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
