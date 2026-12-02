-- HOAs created before this feature existed get it turned on (they can turn it off in Settings).
UPDATE associations SET enabled_modules = JSON_ARRAY_APPEND(enabled_modules, '$', 'dues')
  WHERE enabled_modules IS NOT NULL AND JSON_VALID(enabled_modules) AND JSON_SEARCH(enabled_modules, 'one', 'dues') IS NULL;
