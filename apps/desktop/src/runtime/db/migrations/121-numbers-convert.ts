// Migration 121 (identity-sync P4, 30.11.2026): the existing users and devices get their numbers, in this migration's one
// transaction, before anything else opens the database – the device's own row must not take number 1 at start just because
// it is stored first. The order is the one every device of a company computes alike (runtime/numbers/ensure.ts); nothing
// else is renumbered – chats, tasks, messages, agents and people keep their ids (docs/plans/identity-sync.md §4 "Built").
// A one-time conversion would be a bridge (runtime/bridge/*), but those run after the start; this one is the same function
// each start runs for rows without a number, so it stays after the release.
// Owns: that step. Never: changes an id.

import type { Db } from '../database.ts';
import { numberMissing } from '../../numbers/index.ts';

export function run(db: Db): void {
  numberMissing(db, Date.now());
}
