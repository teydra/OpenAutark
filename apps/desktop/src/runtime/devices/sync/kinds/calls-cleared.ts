// The calls the person took out of their list as a kind of the version-vector sync (1.1.33): one unit between one person's
// own PCs. Two PCs that took out different things at the same time end with both: a chat's later moment wins (calls/cleared.ts),
// and what this PC had more goes back as its own change.
// Owns: the kind. Never: which calls the list shows.

import type { RuntimeServices } from '../../../contracts.ts';
import { clearedCalls, clearedFrom, joinCleared } from '../../../calls/cleared.ts';
import type { Kind } from './kind.ts';

export const CALLS_CLEARED = 'calls_cleared';
/** The one unit's key. */
export const CLEARED_LIST = 'list';

export function callsClearedKind(s: RuntimeServices): Kind {
  const some = () => Object.keys(clearedCalls(s.db)).length > 0;
  return {
    name: CALLS_CLEARED,
    read: (key) => (key === CLEARED_LIST && some() ? { chats: clearedCalls(s.db) } : undefined),
    has: (key) => key === CLEARED_LIST && some(),
    keys: () => (some() ? [CLEARED_LIST] : []),
    write: (key, state, ctx) => {
      const chats = clearedFrom(state.chats);
      if (key !== CLEARED_LIST || !chats) throw new Error('not a list of calls taken out');
      return joinCleared(s.db, chats, ctx.at).more ? 'kept' : undefined;
    },
    drop: () => 'kept', // what was taken out stays out
    emit: () => s.bus.emit('calls.cleared', {}),
    listen: (changed) => s.bus.on('calls.cleared', () => changed(CALLS_CLEARED, CLEARED_LIST)),
  };
}
