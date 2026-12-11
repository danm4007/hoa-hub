-- Legal: the board and the association's attorney, nobody else. Titles, messages, file names and file bytes
-- are encrypted (see server/secretbox.js). Nothing here is deleted automatically: these are the association's
-- privileged records, kept like its other official records and closed to owner inspection.
CREATE TABLE IF NOT EXISTS legal_matters (
  id INT AUTO_INCREMENT PRIMARY KEY,
  association_id INT NOT NULL,
  title_enc TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'open',
  next_date DATE NULL,
  next_note_enc TEXT NULL,
  created_by INT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  closed_at DATETIME NULL,
  KEY k_assoc (association_id, status),
  FOREIGN KEY (association_id) REFERENCES associations(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS legal_files (
  id INT AUTO_INCREMENT PRIMARY KEY,
  association_id INT NOT NULL,
  matter_id INT NOT NULL,
  name_enc TEXT NOT NULL,
  mime VARCHAR(120) NULL,
  size_bytes BIGINT NULL,
  storage_key VARCHAR(255) NOT NULL,
  uploaded_by INT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  KEY k_matter (matter_id),
  FOREIGN KEY (matter_id) REFERENCES legal_matters(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS legal_messages (
  id INT AUTO_INCREMENT PRIMARY KEY,
  association_id INT NOT NULL,
  matter_id INT NOT NULL,
  user_id INT NULL,
  body_enc MEDIUMTEXT NULL,
  file_id INT NULL,
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  KEY k_matter (matter_id, id),
  FOREIGN KEY (matter_id) REFERENCES legal_matters(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Who opened what, and when. Every Legal member can read it.
CREATE TABLE IF NOT EXISTS legal_access_log (
  id INT AUTO_INCREMENT PRIMARY KEY,
  association_id INT NOT NULL,
  user_id INT NULL,
  matter_id INT NULL,
  action VARCHAR(30) NOT NULL,
  item_id INT NULL,
  ip VARCHAR(64) NULL,
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  KEY k_assoc (association_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
