-- The webmaster asks the board to take a document down; a board admin approves (the file is then archived, never deleted).
CREATE TABLE IF NOT EXISTS record_removals (
  id INT AUTO_INCREMENT PRIMARY KEY,
  association_id INT NOT NULL,
  file_id INT NOT NULL,
  requested_by INT NULL,
  reason VARCHAR(500) NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  decided_by INT NULL,
  decided_at DATETIME NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  KEY k_assoc (association_id, status),
  KEY k_file (file_id),
  FOREIGN KEY (association_id) REFERENCES associations(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Community rules and forms are public: they also show on the community website.
UPDATE record_folders SET visibility='public' WHERE slug='rules' AND visibility='residents';
UPDATE files x JOIN record_folders f ON f.id=x.folder_id SET x.visibility='public' WHERE f.slug='rules' AND f.visibility='public' AND x.visibility='residents';
