// Migration 124 (identity-sync P6c, 30.11.2026): what the record sync before the version-vector sync kept in kv goes – the
// cursors per PC (ns 'sync.ledger'), the rows owed to a PC ('sync.ledger.owed'), when this PC's record sync started
// ('sync.ledger.start'), how far a moved agent's record went to an employee's PC ('sync.ledger.moved') and the "settled"
// announcements a takeover waited for ('sync.settled'). The record entries are units of the sync now (kinds/record.ts,
// their versions in sync_units); the prints of a Forget still owed ('sync.ledger.forget') stay.
// Owns: that clean-up. Never: a record entry, a run or anything a kind still holds.
export const sql = `
DELETE FROM kv WHERE ns IN ('sync.ledger', 'sync.ledger.owed', 'sync.ledger.start', 'sync.ledger.moved', 'sync.settled');
`;
