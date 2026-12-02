CREATE TABLE IF NOT EXISTS projects (
  id INT AUTO_INCREMENT PRIMARY KEY,
  association_id INT NOT NULL,
  name VARCHAR(160) NOT NULL,
  scope TEXT NULL,
  funding VARCHAR(120) NULL,
  budget_cents BIGINT NULL,
  quotes_wanted INT NOT NULL DEFAULT 3,
  stage VARCHAR(20) NOT NULL DEFAULT 'upcoming',
  status_note VARCHAR(255) NULL,
  selected_quote_id INT NULL,
  final_cost_cents BIGINT NULL,
  created_by INT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  started_at DATETIME NULL,
  completed_at DATETIME NULL,
  KEY k_assoc (association_id, stage),
  FOREIGN KEY (association_id) REFERENCES associations(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS project_quotes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  project_id INT NOT NULL,
  vendor VARCHAR(160) NOT NULL,
  amount_cents BIGINT NOT NULL,
  received_on DATE NULL,
  expires_on DATE NULL,
  scope_note VARCHAR(500) NULL,
  file_id INT NULL,
  added_by INT NULL,
  withdrawn TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  KEY k_proj (project_id),
  FOREIGN KEY (project_id) REFERENCES projects(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS project_events (
  id INT AUTO_INCREMENT PRIMARY KEY,
  project_id INT NOT NULL,
  user_id INT NULL,
  text VARCHAR(500) NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  KEY k_proj (project_id),
  FOREIGN KEY (project_id) REFERENCES projects(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
