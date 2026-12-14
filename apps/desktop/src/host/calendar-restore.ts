// Owns: removing only Calendar's local decision before a snapshot or set-aside profile goes live.
// Never: issues a proof or assumes that an older schema already has a kv table.

import { DatabaseSync } from 'node:sqlite';

export const RANGE_CONSENT = ['calendar', 'range-consent'] as const;

export function forgetRestoredCalendarConsent(file: string): void {
  const db = new DatabaseSync(file);
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kv'").get()) return;
    const present = db.prepare('SELECT 1 FROM kv WHERE ns = ? AND key = ?');
    if (!present.get(...RANGE_CONSENT)) return;
    db.prepare('DELETE FROM kv WHERE ns = ? AND key = ?').run(...RANGE_CONSENT);
    if (present.get(...RANGE_CONSENT)) {
      throw new Error('Could not clear restored calendar consent.');
    }
  } finally { db.close(); }
}
