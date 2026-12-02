-- Payment requests (refunds, reimbursements, transfers) go through the same approval as invoices.
-- posted_* records when the bookkeeper entered the item in the HOA's accounting books.
ALTER TABLE invoices ADD COLUMN kind VARCHAR(20) NOT NULL DEFAULT 'invoice';
ALTER TABLE invoices ADD COLUMN category VARCHAR(60) NULL;
ALTER TABLE invoices ADD COLUMN approved_at DATETIME NULL;
ALTER TABLE invoices ADD COLUMN posted_at DATETIME NULL;
ALTER TABLE invoices ADD COLUMN posted_by INT NULL;
