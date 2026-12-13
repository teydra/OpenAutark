// Runtime-only initiating-account metadata, inserted on verified ingress. No public reader or access rule uses it.
// This value is not proof of human presence or provenance of the full turn. App-managed restores clear it.
export const sql = `ALTER TABLE runs ADD COLUMN initiator_person_id TEXT;`;
