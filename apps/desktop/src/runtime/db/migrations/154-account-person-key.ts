// Migration 154 (22.12.2026, 2.1.112): the key a person entered here themselves (`accounts.person_key`: its catalog entry or its
// variable's name, never the value) – only on that one do the agents run while paid use is off (shared/model/charge.ts
// enteredKey). Empty for every key from before: nobody recorded who entered it, so it stays behind the paid lock, as it was,
// until the person says so at the key.
export const sql = /* sql */ `
ALTER TABLE accounts ADD COLUMN person_key TEXT;
`;
