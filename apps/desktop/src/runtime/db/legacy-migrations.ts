// The existing-database path to schema 113. These are the shipped v0.3.20 steps (not the fresh
// install baseline), restored for direct upgrades from v0.3.9 (103). 111 and 112 are reserved.
// Owns: the ordered legacy migration list. Never: runs the migrations itself.

import type { Migration } from './migrate.ts';
import { sql as accountExtraUsage } from './migrations/104-account-extra-usage.ts';
import { sql as accountThisPcOnly } from './migrations/105-account-this-pc-only.ts';
import { sql as mediaPreview } from './migrations/106-media-preview.ts';
import { sql as runCacheWrites } from './migrations/107-run-cache-writes.ts';
import { sql as sessionCostTotal } from './migrations/108-session-cost-total.ts';
import { sql as sessionFold } from './migrations/109-session-fold.ts';
import { run as quests } from './migrations/110-quests.ts';
import { sql as agentsMove } from './migrations/113-agents-move.ts';

export const LEGACY_MIGRATIONS: readonly Migration[] = [
  { version: 104, name: 'account-extra-usage', sql: accountExtraUsage },
  { version: 105, name: 'account-this-pc-only', sql: accountThisPcOnly },
  { version: 106, name: 'media-preview', sql: mediaPreview },
  { version: 107, name: 'run-cache-writes', sql: runCacheWrites },
  { version: 108, name: 'session-cost-total', sql: sessionCostTotal },
  { version: 109, name: 'session-fold', sql: sessionFold },
  { version: 110, name: 'quests', run: quests, foreignKeysOff: true },
  { version: 113, name: 'agents-move', sql: agentsMove },
];
