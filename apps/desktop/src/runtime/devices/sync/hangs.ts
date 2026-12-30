// What hangs on a to-do its person takes back from the company (access.ts outgoing): the to-dos under it and the
// appointments for it. At the company they stay, on their own, and hang on it again when it is shared again. On the
// person's PC they go on hanging where they are: the company cannot know of a to-do that is private there.
// Owns: these links, on both sides. Never: who may take a to-do back (access.ts) or which row is newer (apply.ts).

import type { RuntimeServices } from '../../contracts.ts';
import { KvRepo } from '../../store/kv.ts';
import type { Ctx, Wire } from './kinds/kind.ts';
import type { DeviceSync } from './pull.ts';

/** The column that names the to-do a row hangs on. */
const LINK: Readonly<Record<string, 'parent_id' | 'task_id'>> = { tasks: 'parent_id', calendar_events: 'task_id' };
/** kv, on a company's PC: `<kind>/<id>` → the member's to-do it hung on, which is not here now. */
const HUNG = 'sync.hung';

function hang(sync: DeviceSync, kind: string, id: string, on: string | null, ctx: Ctx): void {
  sync.s.db.run(`UPDATE ${kind} SET ${LINK[kind]} = ?${kind === 'tasks' ? ', rev = rev + 1' : ''} WHERE id = ?`, [on, id]); // an open window takes only a higher rev
  sync.kinds.get(kind)!.emit(id, ctx, true);
}

const remember = (s: RuntimeServices, kind: string, id: string, on: string): void => new KvRepo(s.db).set(HUNG, `${kind}/${id}`, on, s.clock.now());

/** A member's to-do goes from here: what hangs on it stays (an appointment only with a name of its own; one without is just that to-do's time). */
export function letGo(sync: DeviceSync, task: string, ctx: Ctx): void {
  for (const [kind, link] of Object.entries(LINK)) {
    const named = kind === 'calendar_events' ? " AND COALESCE(title, '') <> ''" : '';
    for (const { id } of sync.s.db.all<{ id: string }>(`SELECT id FROM ${kind} WHERE ${link} = ?${named}`, [task])) {
      remember(sync.s, kind, id, task);
      hang(sync, kind, id, null, ctx);
    }
  }
}

/**
 * A row came, from a member's PC or the company's other one: when the to-do it names is not here (private on a member's PC),
 * it hangs on it once that comes; else the word of who changed it counts. A member's row that names none is no word on a
 * to-do of someone else's (`others`): it was let go here, so their PC does not have it either. The note stays too when nobody
 * here knows who changed the row (apply.ts).
 *
 * Two rare orders of events still hang a step on it again that someone took out, and it has to be taken out once more:
 * - A company's PC was away since before the to-do was shared again, and someone else took their step out meanwhile. The row
 *   that PC gets is the same when they only renamed the step and the PC passing it on never knew where it hung. Read as
 *   taken out, that step would leave the to-do though nobody took it out.
 * - She takes her step out while the company changes it later without having heard of that. The later row counts as a whole,
 *   as it does for a to-do that was shared all along.
 */
export function waits(s: RuntimeServices, wire: Wire, others: (task: string) => boolean): void {
  const link = LINK[wire.k];
  if (!link || !wire.s) return;
  const on = wire.s[link];
  if (typeof on === 'string' && !s.db.get('SELECT 1 FROM tasks WHERE id = ?', [on])) remember(s, wire.k, wire.id, on);
  else {
    const kv = new KvRepo(s.db);
    const key = `${wire.k}/${wire.id}`;
    const noted = kv.get<string>(HUNG, key);
    if (noted !== undefined && (on || !others(noted))) kv.delete(HUNG, key);
  }
}

/** On a company's PC: whether a row waits for a to-do that is private on a member's PC now. */
export const isWaiting = (s: RuntimeServices, wire: Pick<Wire, 'k' | 'id'>): boolean => new KvRepo(s.db).get<string>(HUNG, `${wire.k}/${wire.id}`) !== undefined;

/**
 * To another PC of the company: a row that waits here for a to-do goes out with it. So that PC waits as well, and a row
 * without one says that it was taken out, not that the to-do is private.
 */
export function stillWaits(s: RuntimeServices, wire: Wire): Wire {
  const link = LINK[wire.k];
  if (!link || !wire.s || wire.s[link] || (wire.k === 'tasks' && wire.s.kind === 'quest')) return wire; // a quest hangs on none (hangAgain)
  const on = new KvRepo(s.db).get<string>(HUNG, `${wire.k}/${wire.id}`);
  return on === undefined ? wire : { ...wire, s: { ...wire.s, [link]: on } };
}

/** The to-do is here (again): what hung on it does so again, unless it hangs elsewhere by now. */
export function hangAgain(sync: DeviceSync, task: string, ctx: Ctx): void {
  const { db } = sync.s;
  if (!db.get('SELECT 1 FROM tasks WHERE id = ?', [task])) return;
  for (const { key } of db.all<{ key: string }>('SELECT key FROM kv WHERE ns = ? AND value = ?', [HUNG, JSON.stringify(task)])) {
    const cut = key.indexOf('/');
    const [kind, id] = [key.slice(0, cut), key.slice(cut + 1)];
    if (db.get(`SELECT 1 FROM ${kind} WHERE id = ? AND ${LINK[kind]} IS NULL${kind === 'tasks' ? " AND kind <> 'quest'" : ''}`, [id])) hang(sync, kind, id, task, ctx);
    new KvRepo(db).delete(HUNG, key);
  }
}

/** On a member's PC: the company's row, still on the to-do it hangs on here when that is private and the person's own (`own`). */
export function stillOn(s: RuntimeServices, wire: Wire, own: (task: string) => boolean): Wire {
  const link = LINK[wire.k];
  if (!link || !wire.s || wire.s[link]) return wire;
  const on = s.db.get<{ id: string }>(`SELECT up.id FROM ${wire.k} here JOIN tasks up ON up.id = here.${link} WHERE here.id = ? AND up.private = 1`, [wire.id])?.id;
  return on && own(on) ? { ...wire, s: { ...wire.s, [link]: on } } : wire;
}
