// The loop of the folder sync (devices/folders/engine.ts) on real folders and databases: several members, a network that can
// be cut, and everything that breaks off in between. Throwaway folders only.

import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { test, type TestContext } from 'node:test';
import { token } from '../../../src/runtime/devices/folders/core.ts';
import { SAID } from '../../../src/runtime/devices/folders/said.ts';
import { OWN, WHY } from '../../../src/runtime/devices/folders/source.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { F, Net, setup, shaOf, type Pc } from './folders-engine-rig.ts';

test('new, changed and deleted on one member go to all three; nothing is asked, what was deleted is in the trash', async (t) => {
  const [net, a, b, c] = await setup(t, ['a', 'b', 'c'], { 'notes.md': 'one', 'sub/deep/x.txt': 'x', empty: '' });
  assert.deepEqual(Object.keys(a.tree()).sort(), ['empty', 'notes.md', 'sub/deep/x.txt']);
  for (const pc of [b, c]) assert.deepEqual(pc.tree(), a.tree());
  b.write('notes.md', 'two'); c.remove('sub/deep/x.txt'); a.write('new.txt', 'new');
  await net.calm();
  assert.deepEqual(a.tree(), { empty: shaOf(''), 'notes.md': shaOf('two'), 'new.txt': shaOf('new') });
  for (const pc of [b, c]) assert.deepEqual(pc.tree(), a.tree());
  assert.deepEqual([a.trash(), b.trash(), c.trash()], [['x'], ['x'], []]);
  assert.deepEqual([a, b, c].map((pc) => [pc.conflicts(), pc.engine.problems().size]), [[[], 0], [[], 0], [[], 0]]);
});

test('changed on both while apart: each keeps its own file, the rest goes on; the decision goes to all and the loser stays recoverable', async (t) => {
  const [net, a, b, c] = await setup(t, ['a', 'b', 'c'], { 'plan.md': 'plan', 'other.md': 'o' });
  net.off('b');
  a.write('plan.md', 'plan of a'); b.write('plan.md', 'plan of b'); b.write('other.md', 'o by b');
  await net.calm();
  net.off();
  await net.calm();
  assert.deepEqual([a, b, c].map((pc) => pc.read('plan.md')), ['plan of a', 'plan of b', 'plan of a']);
  assert.deepEqual([a, b, c].map((pc) => pc.read('other.md')), ['o by b', 'o by b', 'o by b']);
  for (const pc of [a, b, c]) assert.deepEqual(pc.conflicts(), ['plan.md']);
  assert.equal(await c.settle('plan.md', 'b'), undefined);
  await net.calm();
  for (const pc of [a, b, c]) assert.deepEqual([pc.read('plan.md'), pc.conflicts()], ['plan of b', []]);
  assert.deepEqual([a.trash(), b.trash(), c.trash()], [['plan of a'], [], ['plan of a']]);
});

test('keep both: the second version gets a name with its device and date, on every member', async (t) => {
  const [net, a, b] = await setup(t, ['a', 'b'], { 'd/plan.md': 'plan' });
  net.off('b');
  a.write('d/plan.md', 'A'); b.write('d/plan.md', 'B', Date.UTC(2026, 11, 19, 9, 36));
  await net.calm();
  net.off();
  await net.calm();
  assert.equal(await a.settle('d/plan.md', 'both'), undefined);
  await net.calm();
  assert.deepEqual(a.tree(), { 'd/plan.md': shaOf('A'), 'd/plan (PC b 2026-12-19 09.36).md': shaOf('B') });
  assert.deepEqual(b.tree(), a.tree());
});

test('changed after it was shown: the decision does not apply and the conflict is there anew', async (t) => {
  const [net, a, b] = await setup(t, ['a', 'b'], { f: '0' });
  net.off('b');
  a.write('f', 'A'); b.write('f', 'B');
  await net.calm();
  net.off();
  await net.calm();
  const shown = token(a.store.rows(F, 'f'));
  b.write('f', 'B2');
  await net.calm();
  assert.equal(await a.settle('f', 'a', shown), SAID.anew);
  a.write('f', 'A2'); // not looked at yet: its own file is not what was shown either
  assert.equal(await a.settle('f', 'b'), SAID.anew);
  assert.equal(await a.settle('f', 'a'), SAID.anew);
  await net.calm();
  assert.deepEqual([a.read('f'), b.read('f'), a.conflicts(), b.conflicts()], ['A2', 'B2', ['f'], ['f']]);
});

test('two members decide differently while apart: a conflict again, and nothing is lost; alike: settled', async (t) => {
  const [net, a, b, c, d] = await setup(t, ['a', 'b', 'c', 'd'], { f: '0', g: '0' });
  net.off('b');
  for (const rel of ['f', 'g']) { a.write(rel, `A${rel}`); b.write(rel, `B${rel}`); }
  await net.calm();
  net.off();
  await net.calm();
  // a and c are apart from b and d: each half can reach both versions only through its own parts, so each keeps its own.
  net.off('b', 'd');
  assert.equal(await a.settle('f', 'a'), undefined);
  assert.equal(await a.settle('g', 'a'), undefined);
  await net.calm();
  net.off('a', 'c');
  assert.equal(await b.settle('f', 'b'), undefined);
  await net.calm();
  net.off();
  await net.calm();
  assert.deepEqual([a, b].map((pc) => [pc.read('f'), pc.conflicts()]), [['Af', ['f']], ['Bf', ['f']]]);
  for (const pc of [a, b, c, d]) assert.equal(pc.read('g'), 'Ag');
  net.off('b');
  assert.equal(await a.settle('f', 'a'), undefined);
  await net.calm();
  net.off('a', 'c', 'd');
  assert.equal(await b.settle('f', 'a'), SAID.away, 'a version nobody here can hand over is not chosen');
  net.off();
  await net.calm();
  for (const pc of [a, b, c, d]) assert.deepEqual([pc.read('f'), pc.conflicts()], ['Af', []]);
  assert.ok(b.trash().includes('Bf'));
});

test('deleted on one and changed on the other: the changed file stays and waits; keeping the deletion leaves it recoverable', async (t) => {
  const [net, a, b] = await setup(t, ['a', 'b'], { f: '0', g: '0' });
  net.off('b');
  a.remove('f').remove('g').write('h', 'h'); b.write('f', 'B').write('g', 'G');
  await net.calm();
  net.off();
  await net.calm();
  assert.deepEqual([a.read('f'), b.read('f'), a.conflicts()], [undefined, 'B', ['f', 'g']]);
  assert.equal(await a.settle('f', 'both'), SAID.oneFile);
  assert.equal(await a.settle('f', 'a'), undefined);
  assert.equal(await a.settle('g', 'b'), undefined);
  await net.calm();
  assert.deepEqual([a.tree(), b.tree(), b.trash()], [{ g: shaOf('G'), h: shaOf('h') }, { g: shaOf('G'), h: shaOf('h') }, ['B']]);
});

test('linking two folders that both hold files: the union, the same files at once, different ones as conflicts; nothing is deleted', async (t) => {
  const net = new Net(t, 'a', 'b');
  const [a, b] = [...net.pcs.values()];
  a.write('same', 's').write('only a', 'a').write('both', 'A'); b.write('same', 's').write('only b', 'b').write('both', 'B');
  net.start();
  await net.calm();
  assert.deepEqual([Object.keys(a.tree()).sort(), Object.keys(b.tree()).sort()], [['both', 'only a', 'only b', 'same'], ['both', 'only a', 'only b', 'same']]);
  assert.deepEqual([a.read('both'), b.read('both'), a.conflicts(), b.conflicts()], ['A', 'B', ['both'], ['both']]);
  assert.deepEqual([...a.asked, ...b.asked].length, 2, 'only what differs travels');
});

test('a folder that is missing, lost its mark or is suddenly empty is never a deletion', async (t) => {
  const [net, a, b] = await setup(t, ['a', 'b'], { f: 'f', 'd/g': 'g' });
  const all = a.tree();
  const away = `${b.root}-away`;
  await b.engine.stop();
  renameSync(b.root, away); // its drive is not there
  t.after(() => rmSync(away, { recursive: true, force: true }));
  b.start();
  await net.calm();
  assert.match(b.engine.hold ?? '', /not there/);
  mkdirSync(b.root); // only the empty place where it was mounted
  await b.engine.stop(); b.start();
  await net.calm();
  assert.equal(b.engine.hold, SAID.noMark);
  assert.deepEqual([a.tree(), b.tree()], [all, {}]);
  rmSync(b.root, { recursive: true });
  renameSync(away, b.root);
  await b.engine.stop(); b.start();
  await net.calm();
  assert.equal(b.engine.hold, undefined);
  b.remove('f').remove('d'); // everything in it at once
  await net.calm();
  assert.deepEqual([a.tree(), b.tree()], [all, all]);
});

test('a change made after another version was taken stays beside a decision that saw only the copy before it', async (t) => {
  const [net, a, b, c] = await setup(t, ['a', 'b', 'c']);
  net.off('a', 'b', 'c');
  for (const pc of [a, b, c]) pc.write('plan.md', 'the same');
  await net.calm(); // each has it from its own hand
  net.off('b');
  await net.calm(); // c knows the copy of a
  net.off('a', 'b', 'c');
  b.write('plan.md', 'from b');
  await net.calm(); // b has heard of nobody's copy
  net.off('c');
  await net.calm();
  assert.equal(a.read('plan.md'), 'from b');
  net.off('a', 'b', 'c');
  a.write('plan.md', 'what a made of it');
  c.write('plan.md', 'from c');
  await net.calm();
  net.off('a');
  await net.calm();
  assert.equal(await c.settle('plan.md', 'c'), undefined); // it saw what b has, nothing newer of a
  await net.calm();
  net.off();
  await net.calm();
  assert.deepEqual([a, b, c].map((pc) => pc.read('plan.md')), ['what a made of it', 'from c', 'from c']);
  for (const pc of [a, b, c]) assert.deepEqual(pc.conflicts(), ['plan.md']);
});
test('a database or a folder that came back from a backup rolls nothing back', async (t) => {
  const [net, a, b] = await setup(t, ['a', 'b'], { f: '1', g: 'g' });
  const tables = ['folder_files', 'kv'].map((name) => [name, b.db.all<Record<string, string>>(`SELECT * FROM ${name}`)] as const);
  a.write('f', '2');
  await net.calm();
  b.write('f', '3').write('new', 'n');
  await net.calm();
  await b.engine.stop();
  for (const [name, rows] of tables) {
    b.db.run(`DELETE FROM ${name}`);
    for (const row of rows) b.db.run(`INSERT INTO ${name} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`, Object.values(row));
  }
  b.start();
  await net.calm();
  for (const pc of [a, b]) assert.deepEqual([pc.tree(), pc.conflicts()], [{ f: shaOf('3'), g: shaOf('g'), new: shaOf('n') }, []]);
  // The folder as it was: the older content is a conflict at most, never the newest change.
  const mark = readFileSync(b.file(`${OWN}/mark`));
  a.write('f', '4');
  await net.calm();
  await b.engine.stop();
  b.write('f', '3').remove('new');
  writeFileSync(b.file(`${OWN}/mark`), mark);
  b.start();
  await net.calm();
  assert.equal(a.read('f'), '4');
  assert.deepEqual([a.read('new'), b.read('new')], ['n', 'n']);
});

test('a transfer that breaks off goes on where it stopped; a full disk holds one file and says so', async (t) => {
  const [net, a, b] = await setup(t, ['a', 'b'], { f: 'f' });
  const big = Buffer.alloc(3.5 * 1024 * 1024, 7);
  net.cut = (_from, offset) => offset >= 2 * 1024 * 1024;
  a.write('big', big).write('small', 's');
  await net.calm();
  assert.deepEqual([b.read('big'), b.read('small'), b.engine.problems().get('big')], [undefined, 's', SAID.away]);
  await b.engine.stop(); b.start(); // the app ended in the middle
  a.asked = [];
  net.cut = undefined;
  await net.calm();
  assert.deepEqual([b.tree(), a.asked], [a.tree(), [2 * 1024 * 1024, 3 * 1024 * 1024]]);
  b.free = 1024 * 1024;
  a.write('more', Buffer.alloc(2 * 1024 * 1024, 8)); b.write('back', 'b');
  await net.calm();
  assert.deepEqual([b.read('more'), b.engine.problems().get('more'), a.read('back')], [undefined, WHY.full, 'b']);
  assert.equal(b.engine.brings(shaOf(Buffer.alloc(2 * 1024 * 1024, 8))), false, 'nobody waits for a content it cannot take');
  b.free = Infinity;
  await net.calm();
  assert.deepEqual(b.tree(), a.tree());
});

test('a member that cannot be reached: asked once in a pass however many files wait, named once in the log, and all of it comes when it is back', async (t) => {
  const [net, a, b] = await setup(t, ['a', 'b'], { f: 'f' });
  const { put, held } = b.source;
  let busy = true, looked = 0;
  b.source.put = async (rel, change) => (rel === 'busy' && busy ? 'later' : put.call(b.source, rel, change));
  b.source.held = (sha, size) => { looked++; return held.call(b.source, sha, size); };
  a.write('busy', 'in use');
  await net.calm();
  assert.equal(b.engine.problems().get('busy'), SAID.busy);
  net.cut = () => true; // their rows arrive, their contents do not
  for (let i = 0; i < 40; i++) a.write(`many/${i}`, `text ${i}`);
  await net.calm();
  net.off('a');
  busy = false;
  [b.tried, looked, b.logged] = [0, 0, []];
  const pass = () => b.engine['run'](() => b.engine['pass']());
  await pass();
  assert.deepEqual([b.read('busy'), b.tried, looked, b.logged.length], ['in use', 1, 2, 1], 'what lies here whole is placed; the disk is asked for it and for the first that waits');
  await pass();
  assert.deepEqual([b.tried, looked, b.logged.length], [2, 3, 1]);
  assert.equal([...b.engine.problems().values()].filter((why) => why === SAID.away).length, 40, 'each still says why it waits');
  b.write('same', 'text 7');
  await net.calm();
  assert.equal(b.read('many/7'), 'text 7', 'a content that is here by now needs nobody');
  net.off();
  net.cut = undefined;
  await net.calm();
  assert.deepEqual([b.tree(), b.engine.problems().size], [a.tree(), 0]);
  net.off('a');
  b.logged = [];
  await b.engine.settle('f', 'x', 'a');
  assert.deepEqual(b.logged, []);
});

test('a member that is there but whose folder is not (a drive that is out): asked once in a pass too, and all of it comes when it is back', async (t) => {
  const [net, a, b] = await setup(t, ['a', 'b'], { f: 'f' });
  net.cut = () => true;
  for (let i = 0; i < 20; i++) a.write(`many/${i}`, `text ${i}`);
  await net.calm();
  net.cut = undefined;
  const pass = (pc: typeof a) => pc.engine['run'](() => pc.engine['pass']());
  renameSync(a.root, `${a.root} out`);
  await pass(a);
  assert.ok(a.engine.hold);
  a.asked = [];
  await pass(b);
  assert.deepEqual([a.asked.length, [...b.engine.problems().values()].filter((why) => why === SAID.away).length], [1, 20]);
  renameSync(`${a.root} out`, a.root);
  await pass(a);
  await net.calm();
  assert.deepEqual([b.tree(), b.engine.problems().size], [a.tree(), 0]);
});

/** b knows of `files` on a, and none of them came yet; nothing but the returned passes moves from here on. */
async function waiting(t: TestContext, files: Record<string, string>) {
  const [net, a, b] = await setup(t, ['a', 'b'], { f: 'f' });
  for (const pc of [a, b]) { await pc.engine.stop(); pc.start({ ...pc.source, watch: () => () => {} }); }
  net.cut = () => true;
  for (const [rel, text] of Object.entries(files)) a.write(rel, text);
  await net.calm();
  net.cut = undefined;
  [a.asked, b.logged] = [[], []];
  const away = () => [...b.engine.problems()].filter(([, why]) => why === SAID.away).map(([rel]) => rel);
  assert.deepEqual(away().sort(), Object.keys(files).sort());
  return { net, a, b, away, pass: (pc: Pc) => pc.engine['run'](() => pc.engine['pass']()) };
}
const many = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`many/${i}`, `text ${i}`]));

test('a member whose drive is out while its empty place is still there: asked once in a pass, and it serves again before its own next look', async (t) => {
  const { net, a, b, away, pass } = await waiting(t, many(20));
  renameSync(a.root, `${a.root} out`);
  mkdirSync(a.root);
  writeFileSync(a.file('desktop.ini'), 'written there by Windows');
  await pass(b);
  assert.deepEqual([a.engine.hold, a.asked.length, away().length], [undefined, 1, 20], 'also before a has seen it');
  await pass(a);
  await pass(b);
  assert.deepEqual([a.engine.hold, a.asked.length, away().length], [SAID.noMark, 2, 20]);
  rmSync(a.root, { recursive: true });
  renameSync(`${a.root} out`, a.root);
  await pass(b);
  assert.deepEqual([a.engine.hold, away(), b.tree()], [SAID.noMark, [], a.tree()]);
  await net.calm();
  assert.deepEqual([a.engine.hold, b.engine.problems().size], [undefined, 0]);
});

test('a folder that lost its mark but not its files: one that is gone there keeps none of the others away', async (t) => {
  const { a, b, away, pass } = await waiting(t, { one: '1', two: '22', three: '333' });
  rmSync(a.file(OWN), { recursive: true });
  a.remove('one');
  await pass(a);
  await pass(b);
  assert.deepEqual([a.engine.hold, b.read('two'), b.read('three'), away()], [SAID.noMark, '22', '333', ['one']]);
});

test('a place where another synced folder was set up later hands out none of its files, and is asked once in a pass', async (t) => {
  const { a, b, away, pass } = await waiting(t, many(5));
  writeFileSync(a.file(`${OWN}/mark`), 'f2 a 0123456789abcdef');
  await pass(a);
  await pass(b);
  assert.deepEqual([a.engine.hold, a.asked.length, away().length], [SAID.other, 1, 5]);
});

test('files that wait for a member that is off: a pass reads the records of each once, and asks the disk only for the first', async (t) => {
  const { net, b, away, pass } = await waiting(t, many(40));
  net.off('a');
  const { store, source } = b.engine['o'], { rows } = store, { held } = source;
  let reads = 0, disk = 0;
  store.rows = (rel) => { reads++; return rows.call(store, rel); };
  source.held = (sha, size) => { disk++; return held.call(source, sha, size); };
  await pass(b);
  assert.deepEqual([reads, disk, b.tried, away().length], [42, 1, 1, 40], 'the first one finds out that it is off, twice looked up on its way');
});

test('the log names a member that is away once, and anew after something came from it; any other refusal it names each time, and the next file is asked for', async (t) => {
  const { b, away, pass } = await waiting(t, { one: '1', two: '22', three: '333' });
  const o = b.engine['o'], { fetch } = o;
  let error: WorkforceError | undefined = new WorkforceError('unavailable', 'It cannot be reached now.'), asked = 0;
  o.fetch = async (member, sha, offset, size) => { asked++; if (error) throw error; return size === 1 ? fetch.call(o, member, sha, offset, size) : undefined; };
  await pass(b);
  await pass(b);
  assert.deepEqual([asked, b.logged.length], [2, 1]);
  error = undefined;
  await pass(b);
  assert.deepEqual([b.read('one'), away().sort()], ['1', ['three', 'two']]);
  error = new WorkforceError('timeout', 'No answer came.');
  await pass(b);
  assert.equal(b.logged.length, 2);
  [error, asked, b.logged] = [new WorkforceError('internal', 'The disk did not answer.'), 0, []];
  await pass(b);
  await pass(b);
  assert.deepEqual([asked, b.logged.length], [4, 4]);
});

test('thousands of files that wait for a member do not hold the process: the pass gives way in between', async (t) => {
  const [net, a, b] = await setup(t, ['a', 'b'], { f: 'f' });
  net.cut = () => true;
  for (let i = 0; i < 40; i++) a.write(`many/${i}`, `text ${i}`);
  await net.calm();
  net.off('a');
  const pass = () => b.engine['run'](() => b.engine['pass']());
  await pass(); // from here on nothing is asked but the records
  const { store } = b.engine['o'], { rows } = store;
  let turns = 0, at = -1, reads = 0, most = 0, on = true;
  const turn = (): void => { turns++; if (on) setImmediate(turn); };
  store.rows = (rel) => {
    reads = turns === at ? reads + 1 : 1;
    [at, most] = [turns, Math.max(most, reads)];
    for (const until = performance.now() + 5; performance.now() < until;); // as slow as a big folder's records
    return rows.call(store, rel);
  };
  setImmediate(turn);
  await pass();
  on = false;
  assert.ok(most > 0 && most <= 10, `${most} reads of 5 ms in one block`);
});

test('a crash at any point of a placement: the old or the new file is there, and it ends as if nothing had happened', async (t) => {
  for (const at of ['aside moved', 'new one placed', 'removed', 'only noted'] as const) {
    const [net, a, b] = await setup(t, ['a', 'b'], { f: 'old', keep: 'k' });
    await b.engine.stop();
    let broke = 0;
    b.start({
      ...b.source,
      put: async (rel, change) => {
        if (at === 'aside moved') { mkdirSync(path.dirname(b.file(`${OWN}/${change.aside}`)), { recursive: true }); renameSync(b.file(rel), b.file(`${OWN}/${change.aside}`)); }
        else if (at !== 'only noted') await b.source.put(rel, change);
        broke++;
        void b.engine.stop(); // as if the process ended here
        throw new Error('crash');
      },
    });
    if (at === 'removed') a.remove('f'); else a.write('f', 'new');
    for (let round = 0; !broke; round++) { assert.ok(round < 200, at); net.tell(); a.engine.look(); b.engine.look(); await sleep(30); }
    assert.equal(b.store.of(F, 'b').notes().size, 1, at);
    await b.engine.stop();
    b.start();
    await net.calm();
    assert.deepEqual([b.tree(), a.tree(), b.conflicts()], [a.tree(), at === 'removed' ? { keep: shaOf('k') } : { f: shaOf('new'), keep: shaOf('k') }, []], at);
    assert.equal(b.store.of(F, 'b').notes().size, 0, at);
  }
});

test('no clock decides: a newer change with an older time goes to all', async (t) => {
  const [net, a, b] = await setup(t, ['a', 'b'], { f: 'old' });
  b.write('f', 'newer', Date.UTC(1990, 0, 1));
  await net.calm();
  assert.deepEqual([a.read('f'), statSync(a.file('f')).mtimeMs], ['newer', Date.UTC(1990, 0, 1)]);
  a.write('f', 'newest', Date.UTC(1985, 0, 1));
  await net.calm();
  assert.deepEqual([b.read('f'), b.conflicts()], ['newest', []]);
});

test('a file being written waits until it is finished, and one that cannot be read is not gone', async (t) => {
  const [net, a, b] = await setup(t, ['a', 'b'], { f: 'f', 'd/g': 'g' });
  writeFileSync(a.file('w'), 'half');
  await net.calm();
  assert.equal(b.read('w'), undefined);
  a.write('w', 'whole');
  await net.calm();
  assert.equal(b.read('w'), 'whole');
  await a.engine.stop();
  a.start({ ...a.source, list: async () => { const all = (await a.source.list())!; all.files.delete('f'); all.files.delete('d/g'); return { ...all, unread: ['f', 'd'] }; } });
  await net.calm();
  assert.deepEqual([b.read('f'), b.read('d/g'), a.engine.problems().get('d')], ['f', 'g', SAID.unreadable]);
});

test('a member that left counts no more; renaming to other letters arrives as the new name', async (t) => {
  const [net, a, b, c] = await setup(t, ['a', 'b', 'c'], { 'Notes.md': 'n', f: '0' });
  net.off('c');
  a.write('f', 'A'); c.write('f', 'C');
  await net.calm();
  net.off();
  await net.calm();
  assert.deepEqual(a.conflicts(), ['f']);
  await c.engine.stop();
  c.online = false;
  for (const pc of [a, b, c]) pc.store.dropMember(F, 'c');
  a.engine.poke(0);
  renameSync(a.file('Notes.md'), a.file('notes.md'));
  await net.calm();
  assert.deepEqual([a.conflicts(), b.read('f'), c.read('f')], [[], 'A', 'C']);
  assert.deepEqual(readdirSync(b.root).filter((name) => /notes/i.test(name)), ['notes.md']);
});

test('many new files: every device is told how many are still to be read, and an ordinary edit is not worth a word', async (t) => {
  const net = new Net(t, 'a', 'b');
  const [a, b] = [...net.pcs.values()];
  const said: number[] = [];
  const { setState } = a.store;
  a.store.setState = function (folder, member, state) { said.push(state.reading ?? 0); setState.call(this, folder, member, state); };
  for (let i = 0; i < 201; i++) a.write(`f${i}`, String(i));
  net.start();
  await net.calm();
  assert.deepEqual([Math.max(...said), said.at(-1)], [201, 0]);
  assert.equal(Object.keys(b.tree()).length, 201);
  said.length = 0;
  a.write('f1', 'edited').write('new', 'n');
  await net.calm();
  assert.deepEqual([said, b.read('f1')], [[], 'edited']);
});

test('stopped while it enters the folder: nothing goes on watching it', async (t) => {
  const net = new Net(t, 'a', 'b');
  const a = net.pcs.get('a')!;
  const entered = Promise.withResolvers<void>(), go = Promise.withResolvers<void>();
  let watching = 0;
  a.start({
    ...a.source,
    async mark() { entered.resolve(); await go.promise; return a.source.mark(); },
    watch() { watching++; return () => { watching--; }; },
  });
  await entered.promise;
  const stopped = a.engine.stop();
  go.resolve();
  await stopped;
  assert.equal(watching, 0);
});
