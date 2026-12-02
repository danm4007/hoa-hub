CREATE TABLE IF NOT EXISTS record_folders (
  id INT AUTO_INCREMENT PRIMARY KEY,
  association_id INT NOT NULL,
  slug VARCHAR(60) NULL,
  name VARCHAR(120) NOT NULL,
  description VARCHAR(255) NULL,
  visibility VARCHAR(20) NOT NULL DEFAULT 'staff',
  retention VARCHAR(40) NULL,
  sort INT NOT NULL DEFAULT 100,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  KEY k_assoc (association_id),
  FOREIGN KEY (association_id) REFERENCES associations(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
