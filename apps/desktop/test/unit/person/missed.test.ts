// Notes that could not be written (person/missed.ts, notes.ts): when each is tried again, what a reader sees until then, when a file
// counts as lost and what goes aside, and what stays when the lock goes. The disk fails as the test says and the test moves the clock.
// Whole devices with the same faults: notes-heal.test.ts.

import assert from 'node:assert/strict';
import fs, { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { Departure } from '../../../src/runtime/person/departure.ts';
import { healing } from '../../../src/runtime/person/healing.ts';
import { entryId } from '../../../src/runtime/person/line.ts';
import { LOST_MS, MOST_MISSED, type Healing, type Work } from '../../../src/runtime/person/missed.ts';
import { Notes, type Kept } from '../../../src/runtime/person/notes.ts';
import { MAX_TAKEN, takeNumber } from '../../../src/runtime/person/number.ts';
import { BEGIN, joins, pc } from './pcs.ts';
import { fakeTimers } from './timers.ts';

const MINUTE = 60_000, HOUR = 60 * MINUTE;

/** A file of notes on a disk that fails while `reads`, `writes` or `moves` (putting it aside) is false. */
function onDisk(t: TestContext, file: string, more: Partial<Healing> = {}) {
  const aside = `${file}.unreadable`, next = `${file}.${process.pid}`;
  const time = fakeTimers(BEGIN);
  const disk = { reads: true, writes: true, moves: true };
  /** What the service was told, and when a write was tried, from the beginning on. */
  const told: string[] = [], tried: number[] = [];
  const broken = () => { throw Object.assign(new Error('disk'), { code: 'EIO' }); };
  const { readFileSync: read, writeFileSync: write, renameSync: move } = fs as unknown as Record<string, (...args: unknown[]) => unknown>;
  t.mock.method(fs, 'readFileSync', (...args: unknown[]) => (args[0] === file && !disk.reads ? broken() : read!(...args)));
  t.mock.method(fs, 'writeFileSync', (...args: unknown[]) => {
    if (args[0] === next) tried.push(time.at - BEGIN);
    return args[0] === next && !disk.writes ? broken() : write!(...args);
  });
  t.mock.method(fs, 'renameSync', (...args: unknown[]) => {
    if (args[1] !== aside) return move!(...args);
    if (!disk.moves) broken();
    disk.reads = true; // it was that file, not the disk
    return move!(...args);
  });
  const heals: Healing = {
    clock: { now: time.now }, timers: time.timers,
    written: () => { told.push('written'); }, begun: () => { told.push('begun'); },
    fresh: () => (kept) => { kept.company = 'Office'; kept.knows.mine ??= []; },
    ...more,
  };
  /** The file alone, as another process reads it. */
  const inFile = (): Kept => new Notes(file).read();
  return { file, aside, time, disk, told, tried, heals, notes: new Notes(file, heals), inFile };
}
function setup(t: TestContext, more?: Partial<Healing>) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'my-id-missed-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return { dir, ...onDisk(t, path.join(dir, 'notes'), more) };
}
/** Notes with something in them that only the old file knows. */
const OLD = JSON.stringify({ v: 1, company: 'Before', number: 'the root', cards: { L: { name: 'Laptop', kind: 'pc', own: true } }, agents: {}, heard: {}, knows: {}, told: {} });
const number: Work = (kept) => { kept.number = 'the root'; };
/** This device said that it holds the same list, so it knows of every removal there is by now. */
const have = (key: string): Work => ({ knows }) => { for (const row of Object.values(knows)) if (!row.includes(key)) row.push(key); };
const plainly = <T extends object>(rows: T): T => ({ ...rows });

test('what could not be written counts here at once, is tried again after 5 s and then ever later, up to 5 min, and rests once it stands there', (t) => {
  const { notes, time, disk, told, tried, inFile } = setup(t);
  notes.hold();
  disk.writes = false;
  assert.equal(notes.change(number, 'number'), true);
  assert.deepEqual([notes.read().number, inFile().number, notes.missed], ['the root', undefined, true]);
  time.run(1_000_000);
  assert.deepEqual(tried.map((at, i) => (at - (tried[i - 1] ?? 0)) / 1_000), [0, 5, 10, 20, 40, 80, 160, 300, 300]);
  assert.deepEqual(told, []);
  disk.writes = true;
  time.run(300_000);
  assert.deepEqual([inFile().number, notes.missed, told, time.waiting()], ['the root', false, ['written'], 0]);
  // The next one that fails begins with the short wait again.
  disk.writes = false;
  notes.change((kept) => { kept.company = 'Office'; }, 'company');
  const [last] = tried.slice(-1);
  time.run(5_000);
  assert.equal(tried.at(-1)! - last!, 5_000);
});

test('the next change that can be written takes along what waits', (t) => {
  const { notes, time, disk, told, inFile } = setup(t);
  notes.hold();
  disk.writes = false;
  notes.change(number, 'number');
  notes.signed('x', 'Scout');
  disk.writes = true;
  notes.change((kept) => { kept.heard.L = 1; });
  const { number: root, agents, heard } = inFile();
  assert.deepEqual([root, plainly(agents), plainly(heard), told], ['the root', { x: 'Scout' }, { L: 1 }, []]);
  time.run(0);
  assert.deepEqual([told, time.waiting()], [['written'], 0]);
});

test('without the lock nothing waits: a change that cannot be written is not made', (t) => {
  const { file, notes, time, disk, heals } = setup(t);
  disk.writes = false;
  const alone = new Notes(file); // and nobody who would wait for it
  alone.hold();
  for (const one of [notes, new Notes(file, heals), alone]) {
    assert.equal(one.change(number, 'number'), false);
    assert.deepEqual([one.read().number, one.missed], [undefined, false]);
  }
  assert.equal(time.waiting(), 0);
});

const short: Record<string, (its: ReturnType<typeof setup>) => void> = {
  '59 minutes long, while everybody looks': ({ notes, time }) => {
    for (let i = 0; i < 59; i++) { time.run(MINUTE); for (let look = 0; look < 20; look++) notes.read(); }
  },
  'twice 50 minutes long, and readable once in between': ({ notes, time, disk }) => {
    time.run(50 * MINUTE);
    disk.reads = true;
    notes.read();
    disk.reads = false;
    time.run(50 * MINUTE);
  },
  'over a night in which the PC slept, however often somebody looks': ({ notes, time }) => {
    time.run(20_000);
    time.at += 9 * HOUR;
    for (let look = 0; look < 100; look++) notes.read();
    time.run(MINUTE);
  },
};
for (const [how, passes] of Object.entries(short)) {
  test(`a file that cannot be read ${how}: it is not put aside, and gets what waited`, (t) => {
    const its = setup(t);
    const { file, aside, notes, time, disk, told, inFile } = its;
    writeFileSync(file, OLD);
    notes.hold();
    disk.reads = false;
    notes.signed('x', 'Scout');
    passes(its);
    assert.deepEqual([existsSync(aside), readFileSync(file, 'utf8') === OLD, told], [false, true, []]);
    disk.reads = true;
    time.run(10 * MINUTE);
    const { number: root, cards, agents } = inFile();
    assert.deepEqual([root, cards.L?.name, plainly(agents), told, time.waiting()], ['the root', 'Laptop', { x: 'Scout' }, ['written'], 0]);
  });
}

test('a file nobody could read for over an hour goes aside as it is, under one name only, and a new one begins with what waited', (t) => {
  const { dir, file, aside, notes, time, disk, told, inFile } = setup(t);
  writeFileSync(aside, 'one from before');
  writeFileSync(file, OLD);
  notes.hold();
  disk.reads = false;
  notes.change(have('L'), 'have L'); // of what is signed here since, the laptop said nothing
  notes.signed('x', 'Scout');
  time.run(LOST_MS - MINUTE);
  assert.equal(readFileSync(aside, 'utf8'), 'one from before');
  time.run(2 * MINUTE);
  assert.deepEqual([readdirSync(dir).sort(), readFileSync(aside, 'utf8')], [['notes', 'notes.unreadable'], OLD]);
  const { company, number: root, knows, agents } = inFile();
  assert.deepEqual([company, root, plainly(knows), plainly(agents)], ['Office', undefined, { x: [], mine: [] }, { x: 'Scout' }]);
  assert.deepEqual([told, notes.missed, time.waiting()], [['begun', 'written'], false, 0]);
});

for (const why of ['it cannot be put aside', 'what a new one begins with is not to be had'] as const) {
  test(`a file nobody can read for hours, but ${why}: everything stays as it is until it can be read again`, (t) => {
    const moves = why !== 'it cannot be put aside';
    const { dir, file, notes, time, disk, told, inFile } = setup(t, moves ? { fresh: () => { throw new Error('no list'); } } : {});
    writeFileSync(file, OLD);
    notes.hold();
    Object.assign(disk, { reads: false, moves });
    notes.signed('x', 'Scout');
    time.run(5 * HOUR);
    assert.deepEqual([readdirSync(dir), readFileSync(file, 'utf8') === OLD, told], [['notes'], true, []]);
    assert.equal(notes.read().agents.x, 'Scout');
    disk.reads = true;
    time.run(5 * MINUTE);
    const { number: root, agents } = inFile();
    assert.deepEqual([root, plainly(agents), told], ['the root', { x: 'Scout' }, ['written']]);
  });
}

test('who said that it holds the same list knows of the removals from before that word, not of a later one', (t) => {
  const { notes, time, disk, inFile } = setup(t);
  notes.hold();
  disk.writes = false;
  notes.signed('first');
  notes.change(have('L'), 'have L');
  notes.signed('second');
  assert.deepEqual(plainly(notes.read().knows), { first: ['L'], second: [] });
  disk.writes = true;
  time.run(MINUTE);
  assert.deepEqual(plainly(inFile().knows), { first: ['L'], second: [] });
  // Its newer word counts from where it stands, not from where the older one stood.
  disk.writes = false;
  notes.change(have('P'), 'have P');
  notes.signed('third');
  notes.change(have('P'), 'have P');
  disk.writes = true;
  time.run(MINUTE);
  assert.deepEqual(plainly(inFile().knows), { first: ['L', 'P'], second: ['P'], third: ['P'] });
});

test('more than fit do not wait: the oldest words of others go, never what was signed here or what the server said', (t) => {
  const { notes, time, disk, inFile } = setup(t);
  notes.hold();
  disk.writes = false;
  notes.signed('x', 'Scout');
  notes.change(number, 'number');
  for (let i = 0; i < MOST_MISSED; i++) notes.change(have(`P${i}`), `have P${i}`);
  disk.writes = true;
  time.run(MINUTE);
  const { knows: { x = [] }, agents, number: root } = inFile();
  assert.deepEqual([x.length, x[0], x.at(-1)], [MOST_MISSED - 2, 'P2', `P${MOST_MISSED - 1}`]);
  assert.deepEqual([agents.x, root], ['Scout', 'the root']);
});

test('before the lock goes it is tried once more', (t) => {
  const { notes, time, disk, inFile } = setup(t);
  notes.hold();
  disk.writes = false;
  notes.change(number, 'number');
  disk.writes = true;
  notes.rest();
  assert.deepEqual([inFile().number, notes.missed, time.waiting()], ['the root', false, 0]);
});

test('without the lock only what was signed here goes on waiting, and it never replaces what another process wrote since', (t) => {
  const { file, notes, time, disk, inFile } = setup(t);
  notes.hold();
  disk.writes = false;
  notes.change(number, 'number');
  notes.signed('x', 'Scout');
  notes.rest();
  assert.equal(time.waiting(), 0);
  assert.deepEqual([notes.read().number, plainly(notes.read().agents)], [undefined, { x: 'Scout' }]);
  disk.writes = true;
  const theirs = OLD.replace('the root', 'a newer root');
  writeFileSync(file, theirs);
  time.run(HOUR);
  assert.equal(readFileSync(file, 'utf8'), theirs);
  notes.hold();
  time.run(5_000);
  const { number: root, cards, knows, agents } = inFile();
  assert.deepEqual([root, cards.L?.name, plainly(knows), plainly(agents)], ['a newer root', 'Laptop', { x: [] }, { x: 'Scout' }]);
});

test('a file that could not be read when somebody looked, with nothing to write: the service hears when it can be read again', (t) => {
  const { file, notes, time, disk, told, tried } = setup(t);
  writeFileSync(file, OLD);
  notes.hold();
  disk.reads = false;
  assert.equal(notes.read().number, undefined);
  time.run(MINUTE);
  assert.deepEqual(told, []);
  disk.reads = true;
  time.run(MINUTE);
  assert.deepEqual([told, tried, notes.missed, time.waiting()], [['written'], [], false, 0]);
});

test('a new file gets the number only when the server has said yes to it, and an empty row for each removal signed here', async (t) => {
  const [office, laptop] = [await pc(t, 'Office'), await pc(t, 'Laptop')];
  await office.speaker.begin();
  assert.equal(await joins(laptop, office), 'in');
  office.speaker.remove(laptop.me, { asked: [], mine: [] });
  const { root, list = [] } = office.store.look();
  const id = entryId(list.find((entry) => entry.t === 'remove')!);
  const time = fakeTimers(BEGIN);
  const begins = (speaking?: { waits: 'offline' | 'soon' | undefined }): Kept => {
    const { fresh } = healing({ store: office.store, company: 'Office', clock: { now: time.now }, timers: time.timers },
      () => speaking && { links: { reach: () => undefined, again: () => undefined }, meeting: speaking }, () => undefined);
    const kept = new Notes(`${office.store.notes}.none`).read();
    fresh()(kept);
    return kept;
  };
  assert.deepEqual([begins({ waits: undefined }), begins({ waits: 'soon' }), begins({ waits: 'offline' }), begins()].map((kept) => kept.number), [root, undefined, undefined, undefined]);
  const { company, knows } = begins();
  assert.deepEqual([company, plainly(knows)], ['Office', { [id]: [] }]);
});

test('numbers that belong to somebody else are counted while the disk fails, and a yes counts without its note', async (t) => {
  const one = await pc(t, 'Office');
  await one.speaker.begin();
  const { notes, time, disk, inFile } = onDisk(t, one.store.notes);
  notes.hold();
  disk.writes = false;
  const asked: string[] = [];
  const round = (yes: boolean) => takeNumber({ store: one.store, speaker: one.speaker, notes, clock: { now: time.now }, ask: async (command) => { asked.push(command); return { yes }; } });
  for (let i = 1; i < MAX_TAKEN; i++) assert.deepEqual(await round(false), { is: 'other' });
  assert.equal((await round(false))!.is, 'wait');
  assert.equal((await round(true))!.is, 'wait');
  assert.deepEqual([asked.length, inFile().taken], [MAX_TAKEN, undefined]);
  disk.writes = true;
  time.run(MINUTE);
  assert.equal(inFile().taken?.count, MAX_TAKEN);
  // A day later the server says yes.
  time.at += 25 * HOUR;
  disk.writes = false;
  assert.deepEqual(await round(true), { is: 'have' });
  const { root } = one.store.look();
  assert.deepEqual([notes.read().number === root, inFile().number], [true, undefined]);
  disk.writes = true;
  time.run(MINUTE);
  assert.deepEqual([inFile().number === root, inFile().taken], [true, undefined]);
  assert.deepEqual(asked.slice(MAX_TAKEN), ['take', 'have']);
});

test('a device that left: with notes it cannot read it looks again later, and it is quiet only when who knows of it stands in the file', async (t) => {
  const [laptop, office] = [await pc(t, 'Laptop'), await pc(t, 'Office')];
  await laptop.speaker.begin();
  assert.equal(await joins(office, laptop), 'in');
  const id = entryId(laptop.speaker.leave());
  const { notes, time, disk } = onDisk(t, laptop.store.notes, { written: () => departure.check() });
  let quiet = 0;
  const departure: Departure = new Departure({ clock: { now: time.now }, timers: time.timers }, notes, () => { quiet++; departure.stop(); });
  const look = () => laptop.store.look();
  notes.signed(id);

  disk.reads = false;
  let looks = 0;
  for (; departure.pending(look()) === 'unread'; looks++) { assert.ok(looks < 1_000, 'it gives up some time'); time.at += 30_000; }
  assert.equal(looks, LOST_MS / 30_000); // the file is lost: all of them hear it once more
  disk.reads = true;
  assert.equal(typeof departure.pending(look()), 'object');
  disk.reads = false;
  assert.equal(departure.pending(look()), 'unread'); // it could be read in between, so that counts anew
  disk.reads = true;

  notes.hold();
  assert.equal(departure.start(look()), true);
  disk.writes = false;
  notes.change(({ knows }) => { knows[id] = [office.me]; }, `have ${office.me}`);
  departure.check();
  time.run(4_000);
  assert.equal(quiet, 0);
  disk.writes = true;
  time.run(MINUTE);
  assert.deepEqual([quiet, time.waiting()], [1, 0]);
  assert.equal(departure.pending(look()), undefined);
});
