// A number can be reassigned. Give each existing chat its own opaque identity before the
// sync triggers start, without advancing its version. Independently upgraded copies are
// not proof of each other until the same reference arrives on the conversation row.
// An old draft does not contain such proof. Preserve it and its files outside the active slot.
export const sql = /* sql */ `
ALTER TABLE conversations ADD COLUMN chat_ref TEXT;
UPDATE conversations SET chat_ref = 'prior_' || lower(hex(randomblob(16)));
CREATE UNIQUE INDEX conversations_ref ON conversations(chat_ref);

-- Give even an up-to-date PC the new column without winning over any pending
-- rename or removal. Move only the position, never the logical clock.
WITH replay AS MATERIALIZED (
  SELECT id, (SELECT MAX(seq) FROM feed) + ROW_NUMBER() OVER (ORDER BY seq) AS place
    FROM feed WHERE kind = 'conversations' AND gone = 0 AND id IN (SELECT id FROM conversations)
) UPDATE feed SET seq = replay.place FROM replay WHERE feed.kind = 'conversations' AND feed.id = replay.id;

ALTER TABLE drafts ADD COLUMN chat_ref TEXT;
CREATE TABLE held_drafts (
  conversation_id TEXT NOT NULL, chat_ref TEXT, text TEXT NOT NULL, attachments TEXT NOT NULL,
  updated_at INTEGER NOT NULL, secret_ids TEXT NOT NULL
) STRICT;
INSERT INTO held_drafts SELECT conversation_id, chat_ref, text, attachments, updated_at, secret_ids FROM drafts;
DELETE FROM drafts;

-- A winning sync row without the previous reference must not inherit that chat's draft.
CREATE TRIGGER hold_replaced_draft BEFORE UPDATE OF chat_ref ON conversations
WHEN OLD.chat_ref IS NOT NEW.chat_ref BEGIN
  INSERT INTO held_drafts SELECT conversation_id, chat_ref, text, attachments, updated_at, secret_ids
    FROM drafts WHERE conversation_id = OLD.id;
  DELETE FROM drafts WHERE conversation_id = OLD.id;
END;
`;
