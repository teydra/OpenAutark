// #504: local owner attestations. Never sync them or trust the former ordinary-update bit.
// A hold survives connection edits/removal and vault replacement. Only owner reconfirmation clears it.
export const sql = `
UPDATE accounts SET prepaid_only = 0;
CREATE TABLE account_credit_owner (
  account_id TEXT PRIMARY KEY NOT NULL,
  secret_id TEXT NOT NULL,
  proof TEXT,
  revision TEXT,
  held INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX account_credit_owner_secret ON account_credit_owner(secret_id);
CREATE TABLE account_credit_salt (id INTEGER PRIMARY KEY CHECK (id = 1), salt BLOB NOT NULL) STRICT;
INSERT INTO account_credit_salt VALUES (1, randomblob(32));
CREATE TRIGGER credit_owner_account_change AFTER UPDATE OF provider, auth, base_url, secret_id, env_var, credits ON accounts
WHEN OLD.provider IS NOT NEW.provider OR OLD.auth IS NOT NEW.auth OR OLD.base_url IS NOT NEW.base_url
  OR OLD.secret_id IS NOT NEW.secret_id OR OLD.env_var IS NOT NEW.env_var OR OLD.credits IS NOT NEW.credits
BEGIN
  UPDATE account_credit_owner SET proof = NULL WHERE account_id = OLD.id;
END;
CREATE TRIGGER credit_owner_account_remove AFTER DELETE ON accounts BEGIN
  UPDATE account_credit_owner SET proof = NULL WHERE account_id = OLD.id;
END;
CREATE TRIGGER credit_owner_account_insert AFTER INSERT ON accounts BEGIN
  UPDATE account_credit_owner SET proof = NULL WHERE account_id = NEW.id;
END;
CREATE TRIGGER credit_owner_secret_change AFTER UPDATE OF cipher, kind, id ON secrets
WHEN OLD.cipher IS NOT NEW.cipher OR OLD.kind IS NOT NEW.kind OR OLD.id IS NOT NEW.id
BEGIN
  UPDATE account_credit_owner SET proof = NULL WHERE secret_id IN (OLD.id, NEW.id);
END;
CREATE TRIGGER credit_owner_secret_remove AFTER DELETE ON secrets BEGIN
  UPDATE account_credit_owner SET proof = NULL WHERE secret_id = OLD.id;
END;
CREATE TRIGGER credit_owner_secret_insert AFTER INSERT ON secrets BEGIN
  UPDATE account_credit_owner SET proof = NULL WHERE secret_id = NEW.id;
END;
`;
