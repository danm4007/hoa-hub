-- The HOA's public community website, served from the app (e.g. whitemarsh.ourhoaoffice.com).
CREATE TABLE IF NOT EXISTS site_settings (
  association_id INT PRIMARY KEY,
  enabled TINYINT(1) NOT NULL DEFAULT 0,
  domains VARCHAR(500) NULL,
  tagline VARCHAR(255) NULL,
  about TEXT NULL,
  contact TEXT NULL,
  office_hours TEXT NULL,
  amenities TEXT NULL,
  photo_file_id INT NULL,
  updated_by INT NULL,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (association_id) REFERENCES associations(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- News posts on the community website (and in the app).
CREATE TABLE IF NOT EXISTS site_posts (
  id INT AUTO_INCREMENT PRIMARY KEY,
  association_id INT NOT NULL,
  title VARCHAR(160) NOT NULL,
  body TEXT NOT NULL,
  audience VARCHAR(20) NOT NULL DEFAULT 'public',
  pinned TINYINT(1) NOT NULL DEFAULT 0,
  archived TINYINT(1) NOT NULL DEFAULT 0,
  created_by INT NULL,
  updated_by INT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY k_assoc (association_id, archived, created_at),
  FOREIGN KEY (association_id) REFERENCES associations(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

UPDATE associations SET enabled_modules = JSON_ARRAY_APPEND(enabled_modules, '$', 'website')
  WHERE enabled_modules IS NOT NULL AND JSON_VALID(enabled_modules) AND JSON_SEARCH(enabled_modules, 'one', 'website') IS NULL;
