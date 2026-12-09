// Migration 134 (09.12.2026, the person's word): "Live voice with my ChatGPT plan" (Account.planVoice) is ON by default
// on every ChatGPT plan login (a Codex account with auth 'cli' – the same test as shared/model/plan-voice.ts canPlanVoice).
// Every such login that exists turns on once; a new one starts on, whether it was added on this PC (AccountService) or
// arrived from another PC (devices/sync/tables.ts skips plan_voice, so the row is inserted with the column's default).
// The trigger fires on INSERT only: an UPDATE – the person's switch off, any later save – keeps what is stored, so an
// off stays off. Before this, 0 meant both "never touched" and "switched off" (migration 130 stored no difference), so a
// login switched off between 07.12 and this release turns on once.
// Owns: this default. Never: the engine choice (runtime/calls/voice/engine-choice.ts) or the switch's checks.

export const sql = /* sql */ `
UPDATE accounts SET plan_voice = 1 WHERE provider = 'codex' AND auth = 'cli' AND plan_voice = 0;
CREATE TRIGGER accounts_plan_voice_on AFTER INSERT ON accounts
  WHEN NEW.provider = 'codex' AND NEW.auth = 'cli' AND NEW.plan_voice = 0
BEGIN
  UPDATE accounts SET plan_voice = 1 WHERE id = NEW.id;
END;
`;
