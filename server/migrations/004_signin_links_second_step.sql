-- Sign-in links sent by email (used once, for 15 minutes), and the second step that protects the Legal
-- section: an authenticator app, or a 6-digit code sent by email. Tokens and codes are stored only as hashes.
CREATE TABLE IF NOT EXISTS login_links (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  expires_at DATETIME NOT NULL,
  used_at DATETIME NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  KEY k_user (user_id, created_at),
  FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS user_second_step (
  user_id INT PRIMARY KEY,
  totp_secret_enc TEXT NULL,
  totp_confirmed_at DATETIME NULL,
  totp_last_step BIGINT NULL,
  email_code_hash CHAR(64) NULL,
  email_code_expires_at DATETIME NULL,
  email_code_tries INT NOT NULL DEFAULT 0,
  FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
