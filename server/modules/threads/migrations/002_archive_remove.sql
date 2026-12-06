-- Messages can be removed (hidden but kept) and restored; threads record who archived them and when.
ALTER TABLE thread_messages ADD COLUMN removed_at DATETIME NULL, ADD COLUMN removed_by INT NULL;
ALTER TABLE threads ADD COLUMN archived_at DATETIME NULL, ADD COLUMN archived_by INT NULL;
