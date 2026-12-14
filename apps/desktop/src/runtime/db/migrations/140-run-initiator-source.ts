// Private provenance on the owning run. A 139 person ID alone has no verifiable source. Never backfill from current chat.
export const sql = `
ALTER TABLE runs ADD COLUMN initiator_message_id TEXT;
ALTER TABLE runs ADD COLUMN initiator_message_seq INTEGER;
ALTER TABLE runs ADD COLUMN initiator_content_hash TEXT;
`;
