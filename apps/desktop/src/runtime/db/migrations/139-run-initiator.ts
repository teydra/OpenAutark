// Reserved for a future verified local-human ingress. No production writer or reader exists yet.
// A database backup contains this column: restored values must not be trusted without lineage checks.
export const sql = `ALTER TABLE runs ADD COLUMN initiator_person_id TEXT;`;
