// The calendar's writer record as a kind of the version-vector sync (task 24.4.85): one unit per (owner, Google account,
// PC) between one person's own PCs (calendar/writer-record.ts – a unit is written only by its own PC, its rev decides, a
// removal's tombstone stands against a stale copy). When a unit arrives this PC acks the one proposal it then sees
// (writer.ts ackSeen) – that ack is this PC's own unit, so it travels back by itself. Never a token or a calendar entry.
// Owns: the kind. Never: who may write (calendar/writer.ts).

import type { RuntimeServices } from '../../../contracts.ts';
import { ackSeen } from '../../../calendar/writer.ts';
import { onUnitChange, WriterRecord } from '../../../calendar/writer-record.ts';
import type { Changed, Kind, State } from './kind.ts';

export function calendarWriterKind(s: RuntimeServices): Kind {
  const record = new WriterRecord(s);
  return {
    name: 'calendar_writer',
    read: (key) => record.get(key) as unknown as State | undefined,
    has: (key) => record.has(key),
    keys: () => record.keys(),
    write: (key, state) => (record.take(key, state) ? undefined : 'kept'), // a copy with a lower rev: what is here goes back
    drop: () => {}, // a unit is never removed: its tombstone says so
    emit: () => { ackSeen(s); },
    listen: (changed: Changed) => {
      ackSeen(s);
      return onUnitChange(s.db, (key) => changed('calendar_writer', key));
    },
  };
}
