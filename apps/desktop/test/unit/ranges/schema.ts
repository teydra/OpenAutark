// Apply the standalone, unversioned schema to synthetic DBs only. Production migrate does not load it.
// Owns: loading the SQL fixture. Never: registration in the production migration list.

import { readFileSync } from 'node:fs';
import type { Db } from '../../../src/runtime/db/database.ts';

const sql = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');

export function applyRangeSchema(db: Db): void {
  db.exec(sql);
}
