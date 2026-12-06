// Migration 129 (06.12.2026, feedback: a plan paused by its provider after a failed payment still read "ok"): `hold` holds why
// an account was switched off by itself – JSON {reason: 'billing', since, message?} (shared/model/providers.ts AccountHold) –,
// set with enabled 0 when a provider refuses a plan for a payment problem (accounts/failure.ts), cleared by the next turn that
// succeeds on it. NULL for every account that exists.
// Owns: this column. Never: the switch itself (enabled).

export const sql = /* sql */ `
ALTER TABLE accounts ADD COLUMN hold TEXT;
`;