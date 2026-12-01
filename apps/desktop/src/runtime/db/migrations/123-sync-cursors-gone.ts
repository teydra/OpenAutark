// Migration 123 (identity-sync P6, 30.11.2026): what the catch-ups before the version-vector sync kept in kv goes – the sync
// clock of the parts that are units now (ns 'sync': one stamp per row, secret, settings section or space), the catch-up
// cursors per linked PC (ns 'sync.sent', keys without a '/' – the person's task statuses `<peer>/<task>` in that ns stay)
// and the push subscriptions and keys the roster held (ns 'sync.roster' 'subs' and 'keys': units of the sync now,
// kinds/push.ts). Nothing reads them any more; the units' own index (sync_units, 122) replaces them.
// Owns: that clean-up. Never: a unit, a manifest entry or anything a kind still holds (sync.files, sync.tabs, sync.settings).
export const sql = `
DELETE FROM kv WHERE ns = 'sync';
DELETE FROM kv WHERE ns = 'sync.sent' AND instr(key, '/') = 0;
DELETE FROM kv WHERE ns = 'sync.roster' AND key IN ('subs', 'keys');
`;
