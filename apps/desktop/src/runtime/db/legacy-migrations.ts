// The existing-database path to schema 113. These are the shipped steps (not the fresh install baseline), restored for
// direct upgrades: 092–103 as in v0.3.9, from data of the first public release (0.3.3, schema 91) on, and 104–113 as in
// v0.3.20. 111 and 112 are reserved.
// Owns: the ordered legacy migration list. Never: runs the migrations itself.

import type { Migration } from './migrate.ts';
import { sql as splitParentSession } from './migrations/092-split-parent-session.ts';
import { sql as taskFiles } from './migrations/093-task-files.ts';
import { sql as taskRouteKeys } from './migrations/094-task-route-keys.ts';
import { sql as accountCredits } from './migrations/095-account-credits.ts';
import { sql as splitTemperature } from './migrations/096-split-temperature.ts';
import { sql as templateEffort } from './migrations/097-template-effort.ts';
import { sql as wakeMailOrigin } from './migrations/098-wake-mail-origin.ts';
import { sql as runMailOrigin } from './migrations/099-run-mail-origin.ts';
import { sql as runUsage } from './migrations/100-run-usage.ts';
import { sql as splitChat } from './migrations/101-split-chat.ts';
import { sql as taskNext } from './migrations/102-task-next.ts';
import { run as taskStates } from './migrations/102-task-states.ts';
import { sql as secretUses } from './migrations/103-secret-uses.ts';
import { sql as accountExtraUsage } from './migrations/104-account-extra-usage.ts';
import { sql as accountThisPcOnly } from './migrations/105-account-this-pc-only.ts';
import { sql as mediaPreview } from './migrations/106-media-preview.ts';
import { sql as runCacheWrites } from './migrations/107-run-cache-writes.ts';
import { sql as sessionCostTotal } from './migrations/108-session-cost-total.ts';
import { sql as sessionFold } from './migrations/109-session-fold.ts';
import { run as quests } from './migrations/110-quests.ts';
import { sql as agentsMove } from './migrations/113-agents-move.ts';

export const LEGACY_MIGRATIONS: readonly Migration[] = [
  { version: 92, name: 'split-parent-session', sql: splitParentSession },
  { version: 93, name: 'task-files', sql: taskFiles },
  { version: 94, name: 'task-route-keys', sql: taskRouteKeys },
  { version: 95, name: 'account-credits', sql: accountCredits },
  { version: 96, name: 'split-temperature', sql: splitTemperature },
  { version: 97, name: 'template-effort', sql: templateEffort },
  { version: 98, name: 'wake-mail-origin', sql: wakeMailOrigin },
  { version: 99, name: 'run-mail-origin', sql: runMailOrigin },
  { version: 100, name: 'run-usage', sql: runUsage },
  { version: 101, name: 'split-chat', sql: splitChat },
  { version: 102, name: 'task-next', sql: taskNext, run: taskStates },
  { version: 103, name: 'secret-uses', sql: secretUses },
  { version: 104, name: 'account-extra-usage', sql: accountExtraUsage },
  { version: 105, name: 'account-this-pc-only', sql: accountThisPcOnly },
  { version: 106, name: 'media-preview', sql: mediaPreview },
  { version: 107, name: 'run-cache-writes', sql: runCacheWrites },
  { version: 108, name: 'session-cost-total', sql: sessionCostTotal },
  { version: 109, name: 'session-fold', sql: sessionFold },
  { version: 110, name: 'quests', run: quests, foreignKeysOff: true },
  { version: 113, name: 'agents-move', sql: agentsMove },
];
