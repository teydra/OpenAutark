// Migration 147: knowledge.find checks up to 2000 turns and a week of opens per call. Skip all
// other journal entries (especially large tool results) without indexing their payloads.

export const sql = /* sql */ `
CREATE INDEX run_items_answers ON run_items(run_id, seq) WHERE kind = 'note' AND name = 'Answer';
CREATE INDEX run_items_opened ON run_items(run_id) WHERE kind = 'tool_call' AND name = 'knowledge.open';
`;
