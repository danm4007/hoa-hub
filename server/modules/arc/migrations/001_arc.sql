-- Architectural requests: an owner's application to change the outside of their home, reviewed by the manager and board.
CREATE TABLE IF NOT EXISTS arc_requests (
  id INT AUTO_INCREMENT PRIMARY KEY,
  association_id INT NOT NULL,
  unit_id INT NULL,
  requested_by INT NULL,
  owner_names VARCHAR(255) NOT NULL,
  property_address VARCHAR(255) NOT NULL,
  phone VARCHAR(40) NULL,
  email VARCHAR(190) NULL,
  categories TEXT NULL,
  other_text VARCHAR(255) NULL,
  description TEXT NOT NULL,
  attachments_checked TEXT NULL,
  commence_on VARCHAR(60) NULL,
  completion_time VARCHAR(120) NULL,
  initials VARCHAR(10) NULL,
  signature VARCHAR(160) NOT NULL,
  signed_at DATETIME NULL,
  signed_ip VARCHAR(64) NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'submitted',
  due_on DATE NULL,
  decision VARCHAR(20) NULL,
  decision_note TEXT NULL,
  decided_by INT NULL,
  decided_at DATETIME NULL,
  decision_file_id INT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY k_assoc (association_id, status),
  FOREIGN KEY (association_id) REFERENCES associations(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS arc_comments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  request_id INT NOT NULL,
  user_id INT NULL,
  kind VARCHAR(20) NOT NULL DEFAULT 'comment',
  internal TINYINT(1) NOT NULL DEFAULT 0,
  body TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  KEY k_req (request_id),
  FOREIGN KEY (request_id) REFERENCES arc_requests(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS arc_files (
  id INT AUTO_INCREMENT PRIMARY KEY,
  request_id INT NOT NULL,
  file_id INT NOT NULL,
  label VARCHAR(80) NULL,
  KEY k_req (request_id),
  FOREIGN KEY (request_id) REFERENCES arc_requests(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Decisions are filed in the records vault, by year.
INSERT INTO record_folders (association_id, slug, name, description, visibility, retention, sort, year_folders)
SELECT a.id, 'arc', 'Architectural applications', 'Exterior change applications, decisions and approval letters', 'staff', 'Permanent', 35, 1
FROM associations a WHERE NOT EXISTS (SELECT 1 FROM record_folders f WHERE f.association_id = a.id AND f.slug = 'arc');

-- Turn the module on for HOAs that already exist.
UPDATE associations SET enabled_modules = JSON_ARRAY_APPEND(enabled_modules, '$', 'arc')
  WHERE enabled_modules IS NOT NULL AND JSON_VALID(enabled_modules) AND JSON_SEARCH(enabled_modules, 'one', 'arc') IS NULL;
