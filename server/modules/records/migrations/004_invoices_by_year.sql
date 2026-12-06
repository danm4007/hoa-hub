-- Invoices & payments is organized by year, then vendor.
UPDATE record_folders SET year_folders = 1 WHERE slug = 'invoices';
