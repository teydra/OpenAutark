// Migration 157 (23.12.2026, 3.1.8): every start looks for the effects the last stop left 'pending' (store/runs.ts
// markPendingUnknown). Without an index that read all of run_items from the disk, 573 MB and 16 to 46 s on teydra-server, with
// the window empty. Only the open effects are in this index, so it stays almost empty however much the agents have logged.
// Building it reads the table once, right after the safety copy of the same update has brought the file into memory.

export const sql = /* sql */ `
CREATE INDEX IF NOT EXISTS run_items_pending ON run_items(effect_status) WHERE effect_status = 'pending';
`;