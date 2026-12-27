-- The counts of a text, once more for voices with a chosen name that is older than a week.
-- worked, failed and gone stay the numbers of all voices; the difference is the new and the nameless ones.
ALTER TABLE texts ADD COLUMN worked_named INTEGER NOT NULL DEFAULT 0;
ALTER TABLE texts ADD COLUMN failed_named INTEGER NOT NULL DEFAULT 0;
ALTER TABLE texts ADD COLUMN gone_named INTEGER NOT NULL DEFAULT 0;
