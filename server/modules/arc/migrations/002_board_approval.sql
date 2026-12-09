-- Architectural decisions are made by the whole board: at a board meeting, or by unanimous written consent
-- of every director. Each director's consent vote is kept, and the decision records how it was made.
CREATE TABLE IF NOT EXISTS arc_votes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  request_id INT NOT NULL,
  user_id INT NOT NULL,
  vote VARCHAR(10) NOT NULL,
  note TEXT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY u_vote (request_id, user_id),
  FOREIGN KEY (request_id) REFERENCES arc_requests(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE arc_requests
  ADD COLUMN for_meeting TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN decided_via VARCHAR(20) NULL,
  ADD COLUMN meeting_id INT NULL,
  ADD COLUMN meeting_date DATE NULL,
  ADD COLUMN votes_for INT NULL,
  ADD COLUMN votes_against INT NULL,
  ADD COLUMN votes_abstain INT NULL;
