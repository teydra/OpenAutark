// Runtime-only initiating-account metadata, inserted on verified ingress. No public reader or access rule uses it.
// Portable backups clear it. Any future replacement must clear incoming attribution before acceptance.
export const sql = `ALTER TABLE runs ADD COLUMN initiator_person_id TEXT;`;
