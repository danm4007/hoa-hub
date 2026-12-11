-- HOAs created before this feature existed get it turned on (they can turn it off in Settings).
-- Only the board and management see it.
UPDATE associations SET enabled_modules = JSON_ARRAY_APPEND(enabled_modules, '$', 'leasing')
  WHERE enabled_modules IS NOT NULL AND JSON_VALID(enabled_modules) AND JSON_SEARCH(enabled_modules, 'one', 'leasing') IS NULL;
