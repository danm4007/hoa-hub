-- Folders can be organized by year. Meetings & notices, Budgets & financials and Vendor contracts & quotes start that way.
ALTER TABLE record_folders ADD COLUMN year_folders TINYINT(1) NOT NULL DEFAULT 0;
UPDATE record_folders SET year_folders = 1 WHERE slug IN ('meetings', 'financials', 'contracts');

-- A year folder can exist before it holds any file, so past years can be added for older records.
CREATE TABLE IF NOT EXISTS record_years (
  folder_id INT NOT NULL,
  year SMALLINT NOT NULL,
  created_by INT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (folder_id, year),
  FOREIGN KEY (folder_id) REFERENCES record_folders(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
