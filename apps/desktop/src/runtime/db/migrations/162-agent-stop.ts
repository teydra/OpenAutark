// Migration 162 (29.12.2026): the chat's one Stop (agents/team-stop.ts). `stopped_at`: when a person last stopped all work of this
// agent; `goes_on_at`: when a person last asked it for something again. It rests while the first is the later one. Two times
// instead of a state, so that every linked PC keeps the larger of each and the order in which they arrive does not matter.

export const sql = /* sql */ `
ALTER TABLE agents ADD COLUMN stopped_at INTEGER;
ALTER TABLE agents ADD COLUMN goes_on_at INTEGER;
`;
