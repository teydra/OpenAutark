// Migration 130 (07.12.2026, calls rebuilt P4b – DESIGN §5.2): `plan_voice` – the person switched on "Use this ChatGPT plan
// for calls" on a Codex account (Account.planVoice): calls may then speak with ChatGPT Live through that login (unofficial;
// runtime/calls/voice/engine-choice.ts). 0 for every account that exists – off until the person turns it on. It stays on this
// PC (devices/sync/tables.ts skips it): each PC's owner decides it there.
// Owns: this column. Never: the engine choice.

export const sql = /* sql */ `
ALTER TABLE accounts ADD COLUMN plan_voice INTEGER NOT NULL DEFAULT 0;
`;
