-- Resident reports: a problem or complaint from an owner or tenant, with photos, handled by the manager and board.
CREATE TABLE IF NOT EXISTS resident_requests (
  id INT AUTO_INCREMENT PRIMARY KEY,
  association_id INT NOT NULL,
  unit_id INT NULL,
  reported_by INT NULL,
  category VARCHAR(60) NOT NULL,
  location VARCHAR(255) NULL,
  description TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'submitted',
  resolution TEXT NULL,
  resolved_by INT NULL,
  resolved_at DATETIME NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY k_assoc (association_id, status),
  KEY k_reporter (association_id, reported_by),
  FOREIGN KEY (association_id) REFERENCES associations(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS resident_request_comments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  request_id INT NOT NULL,
  user_id INT NULL,
  kind VARCHAR(20) NOT NULL DEFAULT 'comment',
  internal TINYINT(1) NOT NULL DEFAULT 0,
  body TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  KEY k_req (request_id),
  FOREIGN KEY (request_id) REFERENCES resident_requests(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS resident_request_files (
  id INT AUTO_INCREMENT PRIMARY KEY,
  request_id INT NOT NULL,
  file_id INT NOT NULL,
  internal TINYINT(1) NOT NULL DEFAULT 0,
  KEY k_req (request_id),
  KEY k_file (file_id),
  FOREIGN KEY (request_id) REFERENCES resident_requests(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Photos are filed in the records vault, by year.
INSERT INTO record_folders (association_id, slug, name, description, visibility, retention, sort, year_folders)
SELECT a.id, 'requests', 'Resident reports', 'Problems and complaints residents reported, with their photos', 'staff', '7 years', 37, 1
FROM associations a WHERE NOT EXISTS (SELECT 1 FROM record_folders f WHERE f.association_id = a.id AND f.slug = 'requests');

-- Turn the module on for HOAs that already exist.
UPDATE associations SET enabled_modules = JSON_ARRAY_APPEND(enabled_modules, '$', 'requests')
  WHERE enabled_modules IS NOT NULL AND JSON_VALID(enabled_modules) AND JSON_SEARCH(enabled_modules, 'one', 'requests') IS NULL;
