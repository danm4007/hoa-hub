-- More for the community website: logo, location, board, committees and useful links.
ALTER TABLE site_settings ADD COLUMN logo_file_id INT NULL;
ALTER TABLE site_settings ADD COLUMN location TEXT NULL;
ALTER TABLE site_settings ADD COLUMN board TEXT NULL;
ALTER TABLE site_settings ADD COLUMN committees TEXT NULL;
ALTER TABLE site_settings ADD COLUMN links TEXT NULL;

-- Starter content for Whitemarsh Reserve, from its current website. The board switches the site on.
INSERT IGNORE INTO site_settings (association_id, enabled, domains, tagline, about, contact, amenities, location, board, committees, links)
SELECT a.id, 0, 'whitemarsh.ourhoaoffice.com',
  'A gated community of 186 townhomes on the South Fork of the St. Lucie River in Stuart, Florida.',
  'Whitemarsh Reserve is a boutique, gated community of 186 townhomes off Kanner Highway (SR 76) in Stuart. The homes were built from 2006 to 2012 with CBS construction, Spanish-style clay tile roofs and paver driveways.\n\nHomes range from about 1,100 sq. ft. with 2 bedrooms, 2 baths and a one-car garage, up to about 2,800 sq. ft. with 3 bedrooms, 2.5 baths and a two-car garage.',
  'Advantage Property Management\nAdam Townsend, LCAM, Property Manager\n1111 SE Federal Highway, Suite 100, Stuart, FL 34994\n(772) 334-8900',
  'Heated community pool and spa\nNature trail\nBasketball court\nChildren''s play area\nLandscaped grounds, with wetland and lake views from most homes',
  'Minutes from I-95 and the Florida Turnpike, and close to historic downtown Stuart with its shops, restaurants, parks and museums, plus golf, fishing and the beaches. Stuart''s public schools are highly rated.',
  'Dan Marteen, President\nJames Sweat, Vice President\nAngela Zeeman, Treasurer\nPatricia Abboud, Secretary\nRobert Goldberg, Secretary',
  'Finance: Angela Zeeman (board liaison), Michael Schmidt, Michael Matera, Patty D''Annolfo\nRoof: Dan Marteen (board liaison), Lisa Graff, Bob Goldberg, Michael Schmidt, Dan Brady, Jim Sweat\nParking: Dan Marteen (board liaison), Bob Goldberg, Jim Sweat, Janet O''Brien\nPreserve: Angela Zeeman (board liaison), Lisa Graff, Janet O''Brien, Lauren Provenzano, Jim Sweat, Patty D''Annolfo\nGrievance: Dan Marteen (board liaison), Kristi Chipley, Jim Mercurio, Jason Pawlina',
  'AlertMartin emergency alerts | https://www.martin.fl.us/AlertMartin\nMartin County Sheriff community outreach | https://www.mcsofl.org/159/Community-Outreach-Unit'
FROM associations a WHERE a.name LIKE '%Whitemarsh%';

INSERT INTO site_posts (association_id, title, body, audience, created_at)
SELECT a.id, '2027 budget approved', 'The board approved the 2027 budget. Owners can read it after signing in, under Documents, Budgets & financials.', 'public', '2026-11-13 12:00:00'
FROM associations a WHERE a.name LIKE '%Whitemarsh%' AND NOT EXISTS (SELECT 1 FROM site_posts p WHERE p.association_id=a.id);
