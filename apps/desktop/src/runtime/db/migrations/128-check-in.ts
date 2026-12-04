// Migration 128 (round 04.12.2026, DESIGN-2 §3 and §4): what two names of before the round left behind goes.
// - The check-in's wakes under its earlier source 'not-done': the check-in is ORIGINS.checkIn ('check-in') now; one that goes
//   is armed again at the agent's next turn end or at the runtime's start (runtime/idle/turn-end.ts armIfOpen).
// - The library's voter id (kv library/voter): ratings are signed with this installation's own key now (library/key.ts).
// Owns: that clean-up. Never: a wake of any other source, or another library entry.
export const sql = `
DELETE FROM wakes WHERE source = 'not-done';
DELETE FROM kv WHERE ns = 'library' AND key = 'voter';
`;
