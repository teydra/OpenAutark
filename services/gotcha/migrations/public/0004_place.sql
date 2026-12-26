-- The column net in texts, reports and steps now holds a hash for each text that stays the same over days (identity.mjs, placeOf).
-- The old daily ones mean nothing beside it.
UPDATE texts SET net = '' WHERE net <> '';
UPDATE reports SET net = '' WHERE net <> '';
UPDATE steps SET net = '' WHERE net <> '';
