// The side pane as a kind of the version-vector sync (B-076, owner 05.11.2026: the side pane shows on the other PC
// "ziemlich das exakt dasselbe"; identity-sync P6b): one unit per space of <data>/side-tabs.json ('global', 'chat:<id>',
// 'agent:<id>') in its shared form (tabs-map.ts: this PC's websites as remote panels of this PC, its paths with its name),
// between one person's own PCs. When the file changes (its watcher announces 'tabs.changed', tabs.ts announcePane) each
// space is looked at; one whose form changed is recorded (kv 'sync.tabs': the last form, with the other PCs' websites
// closed here) and is a local change. The merge rule is in the write:
// - the closed set: the remote panels a PC closed travel with its space (`closed`, every PC's closes joined – a set that
//   only grows, sorted, the newest CLOSED_MAX kept), so their own PC closes them – also when the copy that named them lost
//   against a newer change there (the copy that won then lacks the close, and the merge here keeps it and sends it back);
//   a copy never brings back a website closed here;
// - this PC's own websites stay its own: one the copy names keeps its address at the copy's place, one it does not name
//   stays at the end (mergeSpace) – so a PC that joins keeps its websites; at the first sync the older PC's pane wins (both
//   at 0) and the joiner's websites travel back as its own change ('kept').
// A copy that wins is merged into the file and written atomically (main follows within a second), and the pane is
// announced (the phones, and the spaces the closes changed are recorded then).
// Owns: the space units and their records. Never: opens a website of this PC for another PC, or logs what a tab shows.

import { isSpace, type SideSpace, type SideSpaces } from '../../../../shared/api/workspace-browser.ts';
import type { RuntimeServices } from '../../../contracts.ts';
import { readSideTabs, sideTabsFile, writeSideTabs } from '../../../root/side-tabs.ts';
import { KvRepo } from '../../../store/kv.ts';
import { selfId } from '../home.ts';
import { announcePane } from '../tabs.ts';
import { closedBetween, mergeSpace, sharedSpace, withoutClosed, withoutIds } from '../tabs-map.ts';
import { hashOf } from '../units.ts';
import type { Changed, Kind, State } from './kind.ts';

const NS = 'sync.tabs';
/** Remote panels closed that a space keeps naming (their tab ids are never used again). */
export const CLOSED_MAX = 50;

/** A space as it travels and as this PC last recorded it: its shared form and the websites of other PCs closed. */
type SpaceRecord = SideSpace & { closed?: string[] };

const formOf = ({ closed: _closed, ...form }: SpaceRecord): SideSpace => form;
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string' && id.length <= 700) : []);
/** The closed set: every id once, none the form lists, sorted, the last CLOSED_MAX – every PC computes the same. */
const closedSet = (ids: readonly string[], form: SideSpace): string[] => {
  const listed = new Set(form.tabs.map((tab) => tab.id));
  return [...new Set(ids)].filter((id) => !listed.has(id)).sort().slice(-CLOSED_MAX);
};
const withClosed = (form: SideSpace, closed: string[]): SpaceRecord => ({ ...form, ...(closed.length ? { closed } : {}) });

export function tabsKind(s: RuntimeServices): Kind {
  const kv = new KvRepo(s.db);
  const file = () => sideTabsFile(s.paths.data);

  /** Records every space whose shared form changed in the file since its record; their keys. */
  const note = (): string[] => {
    const spaces = readSideTabs(file());
    if (!spaces) return []; // no tab file right now: nothing changes until it is one again
    const self = selfId(s.db);
    const out: string[] = [];
    for (const key of new Set([...Object.keys(spaces), ...kv.list<SpaceRecord>(NS, '').map(({ key }) => key)])) {
      if (!isSpace(key)) continue;
      const form = sharedSpace(spaces[key], self);
      const last = kv.get<SpaceRecord>(NS, key);
      if (last && hashOf(formOf(last)) === hashOf(form)) continue;
      kv.set(NS, key, withClosed(form, closedSet([...(last?.closed ?? []), ...closedBetween(last, form, self)], form)), s.clock.now());
      out.push(key);
    }
    return out;
  };

  return {
    name: 'tabs',
    read: (key) => {
      const last = kv.get<SpaceRecord>(NS, key);
      if (last) return last as unknown as State;
      const space = readSideTabs(file())?.[key];
      return space ? sharedSpace(space, selfId(s.db)) as unknown as State : undefined;
    },
    has: (key) => Boolean(kv.get(NS, key) || readSideTabs(file())?.[key]),
    keys: () => [...new Set([...Object.keys(readSideTabs(file()) ?? {}), ...kv.list(NS, '').map(({ key }) => key)])].filter(isSpace),
    write: (key, state) => {
      const current = readSideTabs(file());
      if (!current) throw new Error('side-tabs.json cannot be read right now'); // the unit comes again
      const self = selfId(s.db);
      const incoming = strings(state.closed);
      const closed = new Set(incoming);
      const last = kv.get<SpaceRecord>(NS, key);
      const merged = withoutIds(mergeSpace(current[key], state, self, closed), last?.closed ?? []); // closed here stays closed
      let next: SideSpaces = { ...current };
      if (merged.tabs.length) next[key] = merged;
      else delete next[key];
      next = withoutClosed(next, closed, self); // this PC's websites another PC closed, in every space
      const form = sharedSpace(next[key], self);
      kv.set(NS, key, withClosed(form, closedSet([...(last?.closed ?? []), ...incoming], form)), s.clock.now());
      if (JSON.stringify(next) !== JSON.stringify(current)) {
        writeSideTabs(file(), next);
        announcePane(s); // the phones; the spaces the closes changed are recorded and go as this PC's change
      }
      return 'kept'; // what the merge kept here (its own websites, a close) goes back
    },
    drop: () => {}, // a space goes by an empty copy
    emit: () => {},
    listen: (changed: Changed) => {
      for (const key of note()) changed('tabs', key); // what changed while no device was linked
      return s.bus.on('tabs.changed', () => { for (const key of note()) changed('tabs', key); });
    },
  };
}
