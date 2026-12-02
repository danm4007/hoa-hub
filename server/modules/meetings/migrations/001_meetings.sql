CREATE TABLE IF NOT EXISTS meetings (
  id INT AUTO_INCREMENT PRIMARY KEY,
  association_id INT NOT NULL,
  kind VARCHAR(20) NOT NULL DEFAULT 'board',
  title VARCHAR(160) NOT NULL,
  starts_at DATETIME NOT NULL,
  location VARCHAR(200) NULL,
  agenda TEXT NULL,
  notice_hours INT NOT NULL DEFAULT 48,
  status VARCHAR(20) NOT NULL DEFAULT 'scheduled',
  minutes_file_id INT NULL,
  created_by INT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NULL,
  KEY k_assoc (association_id, starts_at),
  FOREIGN KEY (association_id) REFERENCES associations(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- A notice sent to owners: for a meeting, or a general announcement.
CREATE TABLE IF NOT EXISTS notices (
  id INT AUTO_INCREMENT PRIMARY KEY,
  association_id INT NOT NULL,
  meeting_id INT NULL,
  subject VARCHAR(200) NOT NULL,
  body TEXT NULL,
  audience VARCHAR(20) NOT NULL DEFAULT 'owners',
  sent_by INT NULL,
  sent_at DATETIME NOT NULL,
  deadline_at DATETIME NULL,
  on_time TINYINT(1) NULL,
  KEY k_assoc (association_id, sent_at),
  FOREIGN KEY (association_id) REFERENCES associations(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Proof of notice: one row per home (and per channel). Never edited after creation except to record a mailed letter.
CREATE TABLE IF NOT EXISTS notice_deliveries (
  id INT AUTO_INCREMENT PRIMARY KEY,
  notice_id INT NOT NULL,
  unit_id INT NULL,
  user_id INT NULL,
  channel VARCHAR(20) NOT NULL,
  address VARCHAR(255) NULL,
  status VARCHAR(30) NOT NULL,
  detail VARCHAR(255) NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NULL,
  KEY k_notice (notice_id),
  FOREIGN KEY (notice_id) REFERENCES notices(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS meeting_reminders (
  meeting_id INT NOT NULL,
  milestone VARCHAR(20) NOT NULL,
  sent_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (meeting_id, milestone)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
