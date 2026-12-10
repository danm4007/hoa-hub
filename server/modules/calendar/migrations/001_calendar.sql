-- Community calendar: landscaping, sealcoating, pool, pest control, meetings and other schedules.
CREATE TABLE IF NOT EXISTS calendar_events (
  id INT AUTO_INCREMENT PRIMARY KEY,
  association_id INT NOT NULL,
  title VARCHAR(160) NOT NULL,
  kind VARCHAR(20) NOT NULL DEFAULT 'other',
  starts_on DATE NOT NULL,
  ends_on DATE NULL,
  start_time VARCHAR(5) NULL,
  end_time VARCHAR(5) NULL,
  repeat_rule VARCHAR(20) NOT NULL DEFAULT 'none',
  repeat_until DATE NULL,
  areas VARCHAR(255) NULL,
  notes TEXT NULL,
  audience VARCHAR(20) NOT NULL DEFAULT 'public',
  project_id INT NULL,
  file_id INT NULL,
  remind_day_before TINYINT(1) NOT NULL DEFAULT 0,
  archived TINYINT(1) NOT NULL DEFAULT 0,
  created_by INT NULL,
  updated_by INT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY k_assoc (association_id, archived, starts_on),
  FOREIGN KEY (association_id) REFERENCES associations(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- One date of a repeating (or multi-day) item cancelled or moved, e.g. a rain delay.
CREATE TABLE IF NOT EXISTS calendar_exceptions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  event_id INT NOT NULL,
  on_date DATE NOT NULL,
  action VARCHAR(10) NOT NULL,
  new_date DATE NULL,
  note VARCHAR(255) NULL,
  created_by INT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY u_date (event_id, on_date),
  FOREIGN KEY (event_id) REFERENCES calendar_events(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Day-before reminders already sent, so each goes out once.
CREATE TABLE IF NOT EXISTS calendar_reminders (
  event_id INT NOT NULL,
  on_date DATE NOT NULL,
  sent_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (event_id, on_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Turn the calendar on for HOAs that already exist.
UPDATE associations SET enabled_modules = JSON_ARRAY_APPEND(enabled_modules, '$', 'calendar')
  WHERE enabled_modules IS NOT NULL AND JSON_VALID(enabled_modules) AND JSON_SEARCH(enabled_modules, 'one', 'calendar') IS NULL;
