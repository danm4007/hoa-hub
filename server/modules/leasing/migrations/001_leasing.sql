-- Lease and sale applications sent to the board for approval: new leases, lease renewals and home sales.
CREATE TABLE IF NOT EXISTS lease_applications (
  id INT AUTO_INCREMENT PRIMARY KEY,
  association_id INT NOT NULL,
  kind VARCHAR(10) NOT NULL,              -- lease, renewal or sale
  unit_id INT NULL,
  property_address VARCHAR(160) NOT NULL,
  owner_names VARCHAR(255) NULL,          -- the current owner(s)
  applicant_names VARCHAR(255) NOT NULL,  -- tenants for a lease or renewal, buyers for a sale
  applicant_email VARCHAR(160) NULL,
  applicant_phone VARCHAR(40) NULL,
  starts_on DATE NULL,                    -- lease start, or the expected closing date for a sale
  ends_on DATE NULL,                      -- lease end (none for a sale)
  notes TEXT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'submitted',
  for_meeting TINYINT NOT NULL DEFAULT 0,
  submitted_by INT NULL,
  decision VARCHAR(10) NULL,
  decision_note TEXT NULL,
  decided_by INT NULL,
  decided_at DATETIME NULL,
  decided_via VARCHAR(10) NULL,
  meeting_id INT NULL,
  meeting_date DATE NULL,
  votes_for INT NULL,
  votes_against INT NULL,
  votes_abstain INT NULL,
  end_reminded_at DATETIME NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  KEY k_assoc (association_id, status),
  KEY k_ends (association_id, ends_on),
  FOREIGN KEY (association_id) REFERENCES associations(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS lease_files (
  id INT AUTO_INCREMENT PRIMARY KEY,
  application_id INT NOT NULL,
  file_id INT NOT NULL,
  KEY k_app (application_id),
  KEY k_file (file_id),
  FOREIGN KEY (application_id) REFERENCES lease_applications(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS lease_events (
  id INT AUTO_INCREMENT PRIMARY KEY,
  application_id INT NOT NULL,
  user_id INT NULL,
  kind VARCHAR(12) NOT NULL DEFAULT 'event', -- event or comment
  body TEXT NOT NULL,
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  KEY k_app (application_id),
  FOREIGN KEY (application_id) REFERENCES lease_applications(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS lease_votes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  application_id INT NOT NULL,
  user_id INT NOT NULL,
  vote VARCHAR(10) NOT NULL,
  note TEXT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NULL,
  UNIQUE KEY u_vote (application_id, user_id),
  FOREIGN KEY (application_id) REFERENCES lease_applications(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
