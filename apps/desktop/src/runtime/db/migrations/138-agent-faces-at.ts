// 11.12.2026 (3.4.24 fix): agents.faces_at – when an agent's face (portrait, voice, look line) was last set or cleared on purpose.
// A PC that hands agents over or takes them back rewrites the whole agent row from its own copy and stamps it new; a copy that
// had not yet received a portrait wiped it on every other PC. The sync (devices/sync/tables.ts) now keeps the newer face of the
// two rows; this is the time it compares. An agent that already has a face starts at its row's last change.
export const sql = `
ALTER TABLE agents ADD COLUMN faces_at INTEGER;
UPDATE agents SET faces_at = updated_at
  WHERE avatar LIKE '%"image"%' OR (voice IS NOT NULL AND voice <> '') OR (look IS NOT NULL AND look <> '');
`;
