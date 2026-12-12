// The PCs of one person for the calendar-writer tests (task 24.4.85): each PC is its own world (own database, own clock), all
// share one fake Google; the writer record travels between them the way the sync kind carries it (take + ack). A PC is
// unlinked by taking it out of the others' peer lists (it keeps its own world, as a PC that was switched off would).
// Owns: fixtures only. Never imported by src/.

import { ackSeen } from '../../../src/runtime/calendar/writer.ts';
import { tick, type Peer } from './fixture.ts';
import { FakeGoogle } from './google-fake.ts';
import { setup, person } from './google-world.ts';
import { vienna } from './ics-fixtures.ts';

export const DAY = '2026-10-24';
export type Pc = Awaited<ReturnType<typeof setup>>['w'];
const NAMES = ['Desk', 'Laptop', 'Tablet'];
const LETTERS = ['a', 'b', 'c'];
const keyOf = (index: number): string => `key_${LETTERS[index]}`;

export interface Pcs {
  google: FakeGoogle;
  /** The PCs in order (Desk, Laptop, Tablet). */
  all: Pc[];
  /** What PC i knows of its peers (the lists the fixture's devices and numbers read). */
  sees: Peer[][];
  /** The id of the Google source of PC `index` after it connected. */
  connect: (index: number) => Promise<string>;
  /** PC `gone` is not linked to the others any more (its own world stays as it was). */
  unlink: (gone: number) => void;
  /** PC `index` is off (true) or on again, as the others see it. */
  setOff: (index: number, off: boolean) => void;
}

/** `count` PCs of the person, all on and linked, each able to connect the same Google account. */
export async function pcsOf(count: number): Promise<Pcs> {
  const google = new FakeGoogle();
  const sees: Peer[][] = [];
  const setups: Array<Awaited<ReturnType<typeof setup>>> = [];
  for (let i = 0; i < count; i++) {
    const peers: Peer[] = [];
    for (let j = 0; j < count; j++) if (j !== i) peers.push({ key: keyOf(j), name: NAMES[j], online: true });
    sees.push(peers);
    setups.push(await setup({ google, pc: { pcId: `dev_${LETTERS[i]}`, pcKey: keyOf(i), pcName: NAMES[i], peers } }));
  }
  return {
    google, sees, all: setups.map((one) => one.w),
    connect: async (index) => (await setups[index].connect()).source.id,
    unlink: (gone) => sees.forEach((peers, viewer) => { const at = peers.findIndex((peer) => peer.key === keyOf(gone)); if (viewer !== gone && at >= 0) peers.splice(at, 1); }),
    setOff: (index, off) => sees.forEach((peers) => { const peer = peers.find((one) => one.key === keyOf(index)); if (peer) peer.online = !off; }),
  };
}

/** The units `from` holds reach `to` (the sync's take), without `to` acking. */
export function carry(from: Pc, to: Pc): void {
  const sent = from.sources.pcWriter.record;
  for (const key of sent.keys()) to.sources.pcWriter.record.take(key, sent.get(key) as never);
}

/** The record travels between all `pcs` until nothing new arrives; each PC acks the one proposal it then sees. */
export function exchange(...pcs: Pc[]): void {
  for (let round = 0; round < 3; round++) {
    for (const from of pcs) for (const to of pcs) {
      if (from === to) continue;
      carry(from, to);
      ackSeen(to.s);
    }
  }
}
/** A to-do with a time: its row is what the mirror writes. */
export function place(w: Pc, title: string, hhmm: string) {
  const task = w.todo(title);
  w.tasks.update(task.id, { at: vienna(DAY, hhmm), minutes: 30 }, 'human');
  person(w).saved(); // as calendar.add / calendar.move do for the person
  return w.calendar.repo.get(task.id)!;
}

export const changes = (google: FakeGoogle): string[] => google.apiCalls().filter((call) => /^(PUT|POST|PATCH|DELETE) /.test(call));
export const settle = async (): Promise<void> => { for (let i = 0; i < 20; i++) await tick(); };

/** The key of the writer-record unit a PC holds of the PC named device (the record's keys end with the device). */
export const unitKeyOf = (w: Pc, device: string): string => [...w.sources.pcWriter.record.keys()].find((key) => key.endsWith(device))!;
