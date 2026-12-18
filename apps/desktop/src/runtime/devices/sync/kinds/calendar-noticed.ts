// The marks of noticed appointments as a kind of the version-vector sync (18.12.2026): one unit per appointment and start,
// between one person's own PCs, so each is noticed once whichever PC is on (calendar/noticed.ts, sync/home.ts turnOf).
// Owns: the kind. Never: an appointment itself.

import type { RuntimeServices } from '../../../contracts.ts';
import { NoticedMarks, onNoticed } from '../../../calendar/noticed.ts';
import type { Kind } from './kind.ts';

export function calendarNoticedKind(s: RuntimeServices): Kind {
  const marks = new NoticedMarks(s.db);
  return {
    name: 'calendar_noticed',
    read: (key) => { const at = marks.at(key); return at === undefined ? undefined : { at }; },
    has: (key) => marks.has(key),
    keys: () => marks.keys(),
    write: (key, state) => {
      if (!Number.isFinite(state.at)) throw new Error('not a notice mark');
      marks.take(key, state.at as number);
    },
    drop: () => {}, // a mark is never removed
    emit: () => {},
    listen: (changed) => onNoticed(s.db, (key) => changed('calendar_noticed', key)),
  };
}
