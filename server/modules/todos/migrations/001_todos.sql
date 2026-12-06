-- To-do list for the board and management: who does what, by when. Open items show in "Needs attention" on Home.
CREATE TABLE IF NOT EXISTS todos (
  id INT AUTO_INCREMENT PRIMARY KEY,
  association_id INT NOT NULL,
  title VARCHAR(200) NOT NULL,
  detail TEXT NULL,
  audience VARCHAR(20) NOT NULL DEFAULT 'board_manager',
  owner_label VARCHAR(80) NULL,
  due_on DATE NULL,
  priority TINYINT NOT NULL DEFAULT 5,
  link VARCHAR(200) NULL,
  done_at DATETIME NULL,
  done_by INT NULL,
  done_note VARCHAR(500) NULL,
  created_by INT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  KEY k_assoc (association_id, done_at, priority),
  FOREIGN KEY (association_id) REFERENCES associations(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

UPDATE associations SET enabled_modules = JSON_ARRAY_APPEND(enabled_modules, '$', 'todos')
  WHERE enabled_modules IS NOT NULL AND JSON_VALID(enabled_modules) AND JSON_SEARCH(enabled_modules, 'one', 'todos') IS NULL;
