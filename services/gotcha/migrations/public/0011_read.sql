-- 1: our daily check read what this one says about itself.
-- Alone in its file, because this is the one statement that cannot run twice.
ALTER TABLE profiles ADD COLUMN checked INTEGER NOT NULL DEFAULT 0;
