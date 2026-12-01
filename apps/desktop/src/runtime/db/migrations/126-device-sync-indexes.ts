// Device-sync cursors and settlement lookups: additive indexes, no change to row semantics.
export const sql = `CREATE INDEX IF NOT EXISTS context_items_agent_changed ON context_items(agent_id, changed);
CREATE INDEX IF NOT EXISTS context_items_local_changed ON context_items(changed, agent_id) WHERE pc IS NULL;
CREATE INDEX IF NOT EXISTS kv_ns_updated_key ON kv(ns, updated_at, key);
CREATE INDEX IF NOT EXISTS runs_agent_ended ON runs(agent_id, ended_at);`;
