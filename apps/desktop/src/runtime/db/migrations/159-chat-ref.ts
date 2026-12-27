// A number can be reassigned. Give each existing chat its own opaque identity before the
// sync triggers start, without advancing its version. It comes from the number and the
// beginning of the chat (chat/conversation-repo.ts refFor), so PCs that update at different
// times agree. Where a number moved in between, devices/sync/chat-ref.ts settles it.
// A draft moved along with its chat's number, so it belongs to the chat it lies in, unless it
// is older than that chat: that one is preserved with its files outside the active slot.
export const sql = /* sql */ `
ALTER TABLE conversations ADD COLUMN chat_ref TEXT;
UPDATE conversations SET chat_ref = created_at || '_' || lower(hex(id));
CREATE UNIQUE INDEX conversations_ref ON conversations(chat_ref);

-- Give even an up-to-date PC the new column without winning over any pending
-- rename or removal. Move only the position, never the logical clock.
WITH replay AS MATERIALIZED (
  SELECT id, (SELECT MAX(seq) FROM feed) + ROW_NUMBER() OVER (ORDER BY seq) AS place
    FROM feed WHERE kind = 'conversations' AND gone = 0 AND id IN (SELECT id FROM conversations)
) UPDATE feed SET seq = replay.place FROM replay WHERE feed.kind = 'conversations' AND feed.id = replay.id;
-- The PC that wrote such a row hears it too: it may have updated before a number moved (devices/sync/chat-ref.ts goesAgain).
INSERT INTO kv (ns, key, value, updated_at)
  SELECT 'sync.again', CAST(MIN(seq) AS TEXT), CAST(MAX(seq) AS TEXT), 0 FROM feed
   WHERE kind = 'conversations' AND gone = 0 AND id IN (SELECT id FROM conversations) GROUP BY kind;

ALTER TABLE drafts ADD COLUMN chat_ref TEXT;
CREATE TABLE held_drafts (
  conversation_id TEXT NOT NULL, chat_ref TEXT, text TEXT NOT NULL, attachments TEXT NOT NULL,
  updated_at INTEGER NOT NULL, secret_ids TEXT NOT NULL
) STRICT;
UPDATE drafts SET chat_ref = (
  SELECT c.chat_ref FROM conversations c WHERE c.id = drafts.conversation_id AND c.created_at <= drafts.updated_at
);
INSERT INTO held_drafts SELECT conversation_id, chat_ref, text, attachments, updated_at, secret_ids FROM drafts WHERE chat_ref IS NULL;
DELETE FROM drafts WHERE chat_ref IS NULL;

-- A winning sync row without the previous reference must not inherit that chat's draft.
CREATE TRIGGER hold_replaced_draft BEFORE UPDATE OF chat_ref ON conversations
WHEN OLD.chat_ref IS NOT NEW.chat_ref BEGIN
  INSERT INTO held_drafts SELECT conversation_id, chat_ref, text, attachments, updated_at, secret_ids
    FROM drafts WHERE conversation_id = OLD.id;
  DELETE FROM drafts WHERE conversation_id = OLD.id;
END;
`;
