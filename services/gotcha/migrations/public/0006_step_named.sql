-- A step remembers whether its voice ("step 2 solves it") came with a chosen name that was older than a week on that day.
-- Without one such voice others cannot close a question; the asker always can.
ALTER TABLE steps ADD COLUMN named INTEGER NOT NULL DEFAULT 0;
-- The words of a search are nobody's business, and nothing ever read them.
DROP TABLE wanted;
