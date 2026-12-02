-- The HOA's own policies (property, liability, D&O, flood, wind ...). A renewal is a new row; the policy it
-- replaces is kept and marked replaced, so the history stays.
CREATE TABLE IF NOT EXISTS insurance_policies (
  id INT AUTO_INCREMENT PRIMARY KEY,
  association_id INT NOT NULL,
  coverage VARCHAR(20) NOT NULL,
  carrier VARCHAR(160) NOT NULL,
  policy_number VARCHAR(80) NULL,
  agent VARCHAR(160) NULL,
  agent_contact VARCHAR(160) NULL,
  limits VARCHAR(255) NULL,
  deductible VARCHAR(160) NULL,
  premium_cents BIGINT NULL,
  starts_on DATE NULL,
  ends_on DATE NOT NULL,
  file_id INT NULL,
  notes VARCHAR(500) NULL,
  replaced_by INT NULL,
  removed TINYINT(1) NOT NULL DEFAULT 0,
  created_by INT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  KEY k_assoc (association_id, ends_on),
  FOREIGN KEY (association_id) REFERENCES associations(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Homeowners' own policies, one row per policy uploaded, tied to the home.
CREATE TABLE IF NOT EXISTS owner_policies (
  id INT AUTO_INCREMENT PRIMARY KEY,
  association_id INT NOT NULL,
  unit_id INT NOT NULL,
  policy_type VARCHAR(20) NOT NULL,
  carrier VARCHAR(160) NOT NULL,
  policy_number VARCHAR(80) NOT NULL,
  starts_on DATE NULL,
  ends_on DATE NOT NULL,
  hoa_listed TINYINT(1) NOT NULL DEFAULT 0,
  file_id INT NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'on_file',
  review_note VARCHAR(500) NULL,
  reviewed_by INT NULL,
  reviewed_at DATETIME NULL,
  uploaded_by INT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  KEY k_unit (association_id, unit_id, ends_on),
  FOREIGN KEY (association_id) REFERENCES associations(id),
  FOREIGN KEY (unit_id) REFERENCES units(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Certificates of insurance from vendors who work on the property.
CREATE TABLE IF NOT EXISTS vendor_certificates (
  id INT AUTO_INCREMENT PRIMARY KEY,
  association_id INT NOT NULL,
  vendor VARCHAR(160) NOT NULL,
  coverages VARCHAR(200) NULL,
  carrier VARCHAR(160) NULL,
  ends_on DATE NOT NULL,
  hoa_insured TINYINT(1) NOT NULL DEFAULT 0,
  file_id INT NULL,
  notes VARCHAR(500) NULL,
  replaced_by INT NULL,
  removed TINYINT(1) NOT NULL DEFAULT 0,
  created_by INT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  KEY k_vendor (association_id, vendor),
  FOREIGN KEY (association_id) REFERENCES associations(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Which renewal and expiration reminders have gone out, so each is sent once.
CREATE TABLE IF NOT EXISTS insurance_reminders (
  kind VARCHAR(10) NOT NULL,
  ref_id INT NOT NULL,
  milestone INT NOT NULL,
  sent_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (kind, ref_id, milestone)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
