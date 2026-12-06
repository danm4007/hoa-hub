-- Folders inside folders (and inside year folders): vendors, months, projects, homes.
CREATE TABLE IF NOT EXISTS record_subfolders (
  id INT AUTO_INCREMENT PRIMARY KEY,
  association_id INT NOT NULL,
  folder_id INT NOT NULL,
  year SMALLINT NULL,
  parent_id INT NULL,
  name VARCHAR(120) NOT NULL,
  created_by INT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  KEY k_place (folder_id, year, parent_id),
  FOREIGN KEY (folder_id) REFERENCES record_folders(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE files ADD COLUMN subfolder_id INT NULL;
ALTER TABLE files ADD KEY k_subfolder (subfolder_id);
