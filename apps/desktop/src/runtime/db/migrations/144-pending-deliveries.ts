// Local outbox of message ids, never the text or the sender's live evidence. Deleting the message cancels delivery.
// Import the old crash candidates just once: the newest visible line in the last page, unread and without a wake
// or a turn (even a stopped turn counts). The runs_agent index also covers runs beyond the old 500-run page.
export const sql = /* sql */ `
CREATE TABLE pending_deliveries (
  message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  scoped INTEGER NOT NULL DEFAULT 0
) STRICT;

INSERT INTO pending_deliveries(message_id)
SELECT m.id FROM conversations c JOIN messages m ON m.id = (
  SELECT id FROM (SELECT id, kind, silent, state, seq FROM messages WHERE conversation_id=c.id ORDER BY seq DESC LIMIT 50)
  WHERE kind='text' AND silent=0 AND state!='streaming' ORDER BY seq DESC LIMIT 1
)
JOIN members a ON a.conversation_id=c.id AND a.kind='agent' AND a.left_at IS NULL
WHERE m.author_kind IN ('human','external') AND m.created_at >= unixepoch('now','-3 days') * 1000
GROUP BY m.id
HAVING MAX(a.read_seq) < m.seq
   AND NOT MAX(EXISTS (SELECT 1 FROM wakes WHERE agent_id=a.member_id AND conversation_id=c.id))
   AND NOT MAX(EXISTS (SELECT 1 FROM runs WHERE agent_id=a.member_id AND conversation_id=c.id AND started_at>=m.created_at));
`;
