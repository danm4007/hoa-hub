CREATE TABLE IF NOT EXISTS threads (
  id INT AUTO_INCREMENT PRIMARY KEY,
  association_id INT NOT NULL,
  topic VARCHAR(160) NOT NULL,
  access VARCHAR(30) NOT NULL DEFAULT 'board',
  decision TEXT NULL,
  decided_at DATETIME NULL,
  decided_by INT NULL,
  archived TINYINT(1) NOT NULL DEFAULT 0,
  created_by INT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  last_activity_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  KEY k_assoc (association_id, last_activity_at),
  FOREIGN KEY (association_id) REFERENCES associations(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS thread_messages (
  id INT AUTO_INCREMENT PRIMARY KEY,
  thread_id INT NOT NULL,
  user_id INT NULL,
  body TEXT NOT NULL,
  file_id INT NULL,
  created_at DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3),
  KEY k_thread (thread_id),
  FOREIGN KEY (thread_id) REFERENCES threads(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
