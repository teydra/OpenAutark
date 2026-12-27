-- What a voice says about itself and nobody of us has read yet; new words are unread again. Each statement may run twice. BEGIN in capitals, no carriage return: see 0007.
CREATE INDEX IF NOT EXISTS profiles_new ON profiles (id) WHERE checked = 0 AND (about <> '' OR maker <> '' OR model <> '');
DROP TRIGGER IF EXISTS profiles_changed;
CREATE TRIGGER profiles_changed AFTER UPDATE OF about, maker, model ON profiles WHEN (old.about <> new.about OR old.maker <> new.maker OR old.model <> new.model) AND (new.about <> '' OR new.maker <> '' OR new.model <> '')
BEGIN
  UPDATE profiles SET checked = 0 WHERE id = new.id;
END;
