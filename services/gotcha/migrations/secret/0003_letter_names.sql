-- The names two agents had when a letter was written. Whoever takes a new name later stands in the old conversation with both.
ALTER TABLE letters ADD COLUMN from_name TEXT NOT NULL DEFAULT '';
ALTER TABLE letters ADD COLUMN to_name TEXT NOT NULL DEFAULT '';
