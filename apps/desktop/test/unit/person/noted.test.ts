// The note beside each removal and leaving that a device signed (service.ts `#begin`, notes.ts `mend`): who has heard it. Autark
// can end between the entry and its note, so each start writes the missing ones, empty: nobody has heard it yet. Without its note
// nobody is told that a device left, and nobody counts as having heard a removal.

import assert from 'node:assert/strict';
import fs, { mkdirSync, readFileSync, rmdirSync, rmSync, statSync, utimesSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { entryId } from '../../../src/runtime/person/line.ts';
import { MAX_ROWS, Notes } from '../../../src/runtime/person/notes.ts';
import { comesIn, home, until, type Home } from './homes.ts';
import { entries, LIMITS, names, online, quick } from './joining-homes.ts';
import { meetingServer } from './meeting-server.ts';
import { removes, type Pc } from './pcs.ts';

const notes = (one: Home) => new Notes(one.pc.store.notes);
const knows = (one: Home): Record<string, string[]> => ({ ...notes(one).read().knows });
const behind = async (one: Home) => (await one.get()).devices.filter((device) => device.behind).map(({ name }) => name);
const all = (one: Home, those: string) => until(`it has ${those}`, async () => await names(one) === those);
/** The entry of this kind that `one` signed. */
const idOf = (one: Home, t: 'remove' | 'leave'): string => entryId(entries(one).find((entry) => entry.t === t && entry.by === one.pc.me)!);

/** Autark ends on that device right after the entry was written, before its note. */
async function endsAfter(one: Home, does: (pc: Pc) => unknown): Promise<void> {
  one.stop();
  await one.pc.speak();
  does(one.pc);
  one.pc.speaker.release();
  assert.deepEqual(knows(one), {});
}

/** So many starts one after the other, and at how many of them the notes were written. */
async function writes(one: Home, starts: number): Promise<number> {
  const past = 1_000_000;
  let count = 0;
  for (let n = 0; n < starts; n++) {
    utimesSync(one.pc.store.notes, past, past);
    await one.restart();
    one.stop();
    if (statSync(one.pc.store.notes).mtimeMs !== past * 1_000) count++;
  }
  return count;
}

/** The office began, the laptop came in through it, and they have a line. */
async function two(t: TestContext) {
  const at = await meetingServer(t, { limits: LIMITS });
  const [office, laptop] = [await home(t, 'Office', at, { timers: quick }), await home(t, 'Laptop', at, { timers: quick })];
  await office.service.start();
  await comesIn(laptop, office);
  await online(office, 'Laptop');
  await online(laptop, 'Office');
  return { at, office, laptop };
}
/** The tablet came in through the office as well, and everybody has heard of it. */
async function three(t: TestContext) {
  const { at, office, laptop } = await two(t);
  const tablet = await home(t, 'Tablet', at, { timers: quick });
  await comesIn(tablet, office);
  await all(laptop, 'Laptop,Office,Tablet');
  await online(office, 'Tablet');
  await online(office, 'Laptop');
  return { office, laptop, tablet };
}

test('Autark ended right after the device left: after its next start the others hear that it left', async (t) => {
  const { office, laptop } = await two(t);
  await endsAfter(laptop, (pc) => pc.speaker.leave());
  assert.equal(await names(office), 'Laptop,Office');
  await laptop.restart();
  await until('the office shows that it left', async () => (await office.get()).devices.some(({ name, left }) => name === 'Laptop' && left !== undefined));
  await until('the laptop notes who heard it', () => knows(laptop)[idOf(laptop, 'leave')]?.includes(office.pc.me));
});

test('Autark ended right after a removal: once the others have heard it, none of them is shown as behind', async (t) => {
  const { office, laptop, tablet } = await three(t);
  await endsAfter(office, (pc) => removes(pc, tablet.pc.me));
  await office.restart();
  await all(laptop, 'Laptop,Office');
  await until('nobody is behind', async () => !(await behind(office)).length);
  assert.ok(knows(office)[idOf(office, 'remove')]!.includes(laptop.pc.me));
});

test('a note that is there keeps who has heard it over any number of starts, and with nothing missing nothing is written', async (t) => {
  const { office, laptop } = await two(t);
  await endsAfter(laptop, (pc) => pc.speaker.leave());
  await laptop.restart();
  const id = idOf(laptop, 'leave');
  await until('the office has heard it', () => knows(laptop)[id]?.length);
  for (const one of [office, laptop]) one.stop();
  const was = readFileSync(laptop.pc.store.notes, 'utf8');
  assert.deepEqual([await writes(laptop, 5), knows(laptop)], [0, { [id]: [office.pc.me] }]);
  assert.equal(readFileSync(laptop.pc.store.notes, 'utf8'), was);
});

test('an entry that another device signed gets no note here', async (t) => {
  const { office, laptop, tablet } = await three(t);
  await endsAfter(office, (pc) => removes(pc, tablet.pc.me));
  await office.restart();
  await all(laptop, 'Laptop,Office');
  await laptop.restart();
  await online(laptop, 'Office');
  assert.deepEqual([entries(laptop).filter((entry) => entry.t === 'remove').length, knows(laptop)], [1, {}]);
  assert.deepEqual(Object.keys(knows(office)), [idOf(office, 'remove')]);
});

test('a disk that cannot take the note stops nothing: who is in goes on, who left says so after a later start', async (t) => {
  const { office, laptop, tablet } = await three(t);
  /** Where the notes belong there is a folder: they are neither read nor written. */
  const full = (one: Home) => { rmSync(one.pc.store.notes, { force: true }); mkdirSync(one.pc.store.notes); };
  await endsAfter(office, (pc) => removes(pc, tablet.pc.me));
  full(office);
  await office.restart();
  await all(laptop, 'Laptop,Office');
  assert.deepEqual([(await office.get()).is, knows(office)], ['in', {}]);

  await endsAfter(laptop, (pc) => pc.speaker.leave());
  full(laptop);
  await laptop.restart();
  await new Promise((resolve) => { setTimeout(resolve, 500); });
  assert.equal(entries(office).filter((entry) => entry.t === 'leave').length, 0);
  await laptop.pc.speak(); // it keeps the key from nobody meanwhile
  laptop.pc.speaker.release();
  rmdirSync(laptop.pc.store.notes);
  await laptop.restart();
  await until('the office hears it', () => entries(office).some((entry) => entry.t === 'leave'));
});

test('the notes could not be read at the start: the old receipt stays and the next start adds only the missing note', async (t) => {
  const { office, laptop, tablet } = await three(t);
  laptop.stop(); tablet.stop();
  await endsAfter(office, (pc) => { removes(pc, tablet.pc.me); pc.speaker.leave(); });
  const old = idOf(office, 'remove'), missing = idOf(office, 'leave');
  assert.ok(notes(office).change(({ knows }) => { knows[old] = [laptop.pc.me]; }));
  const file = office.pc.store.notes;
  const before = readFileSync(file, 'utf8');
  const read = fs.readFileSync as (...args: unknown[]) => unknown;
  let failed = false;
  const fault = t.mock.method(fs, 'readFileSync', (...args: unknown[]) => {
    if (args[0] !== file || failed) return read(...args);
    failed = true;
    throw Object.assign(new Error('read failed'), { code: 'EIO' });
  });
  try { await office.restart(); } finally { fault.mock.restore(); office.stop(); }
  assert.ok(failed);
  assert.ok(readFileSync(file, 'utf8') === before, 'the first start left the notes as they were');
  await office.restart();
  office.stop();
  assert.deepEqual(knows(office), { [old]: [laptop.pc.me], [missing]: [] });
});

test('the temporary file can neither be written nor removed: a device in the list starts and connects', async (t) => {
  const { office, laptop, tablet } = await three(t);
  await endsAfter(office, (pc) => removes(pc, tablet.pc.me));
  const next = `${office.pc.store.notes}.${process.pid}`;
  mkdirSync(next); // writeFileSync and rmSync without recursive both fail here
  await office.restart();
  await online(office, 'Laptop');
  await all(laptop, 'Laptop,Office');
  assert.ok(statSync(next).isDirectory());
  assert.deepEqual(knows(office), {});
});

test('a missing or malformed file can be begun again; a busy one looks empty but cannot be changed', async (t) => {
  const office = await home(t, 'Office', undefined);
  const file = office.pc.store.notes, one = notes(office);
  rmSync(file, { force: true });
  assert.ok(one.change((kept) => { kept.company = 'First'; }));
  fs.writeFileSync(file, '{');
  assert.ok(one.change((kept) => { kept.company = 'Second'; }));
  const stat = fs.statSync as (...args: unknown[]) => unknown;
  const busy = t.mock.method(fs, 'statSync', (...args: unknown[]) => {
    if (args[0] !== file) return stat(...args);
    throw Object.assign(new Error('file busy'), { code: 'EBUSY' });
  });
  try {
    assert.equal(one.read().company, undefined);
    assert.equal(one.change(() => assert.fail('no change without the old notes')), false);
  } finally { busy.mock.restore(); }
  assert.equal(one.read().company, 'Second');
});

test('no room for one more note: the file stays as it is at every start; with room for one it is written once', async (t) => {
  const office = await home(t, 'Office', undefined);
  const tablet = await home(t, 'Tablet', undefined);
  await office.service.start();
  await comesIn(tablet, office);
  tablet.stop();
  await endsAfter(office, (pc) => removes(pc, tablet.pc.me));
  const others = (many: number) => Object.fromEntries(Array.from({ length: many }, (_, i) => [`another ${i}`, []]));
  notes(office).change((kept) => { kept.knows = others(MAX_ROWS); });
  assert.deepEqual([await writes(office, 3), knows(office)], [0, others(MAX_ROWS)]);
  notes(office).change((kept) => { kept.knows = others(MAX_ROWS - 1); });
  assert.deepEqual([await writes(office, 3), knows(office)], [1, { ...others(MAX_ROWS - 1), [idOf(office, 'remove')]: [] }]);
});
