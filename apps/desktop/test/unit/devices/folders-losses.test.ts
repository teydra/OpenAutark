// Where a file could get lost or travel twice (devices/folders/engine.ts), beside folders-engine.test.ts: renames, one place
// used by two devices, a wrong clock, names that meet, and records that are gone. Throwaway folders only.

import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { SAID } from '../../../src/runtime/devices/folders/said.ts';
import { OWN, WHY } from '../../../src/runtime/devices/folders/source.ts';
import { F, Net, setup, shaOf } from './folders-engine-rig.ts';

const quiet = (...pcs: Array<{ asked: number[] }>) => { for (const pc of pcs) pc.asked = []; };

test('a renamed or moved file and a renamed folder travel as names only: no piece is fetched and nothing lies twice', async (t) => {
  const [net, a, b, c] = await setup(t, ['a', 'b', 'c'], { 'old.bin': 'the content', 'trip/1.jpg': 'one', 'trip/in/2.jpg': 'two', stays: 's' });
  quiet(a, b, c);
  mkdirSync(a.file('moved'));
  renameSync(a.file('old.bin'), a.file('moved/new.bin'));
  renameSync(a.file('trip'), a.file('holiday'));
  await net.calm();
  assert.deepEqual(a.tree(), { 'holiday/1.jpg': shaOf('one'), 'holiday/in/2.jpg': shaOf('two'), 'moved/new.bin': shaOf('the content'), stays: shaOf('s') });
  for (const pc of [b, c]) assert.deepEqual([pc.tree(), pc.trash(), existsSync(pc.file('trip'))], [a.tree(), [], false]);
  assert.deepEqual([a.asked, b.asked, c.asked], [[], [], []], 'nothing is fetched');
  // Two files that change names with each other: what each replaces is the other's content.
  renameSync(b.file('holiday/1.jpg'), b.file('x'));
  renameSync(b.file('stays'), b.file('holiday/1.jpg'));
  renameSync(b.file('x'), b.file('stays'));
  await net.calm();
  for (const pc of [a, b, c]) assert.deepEqual([pc.read('stays'), pc.read('holiday/1.jpg'), pc.conflicts()], ['one', 's', []]);
  assert.deepEqual([a.asked, b.asked, c.asked], [[], [], []]);
});

test('one slow answer does not put off the next look for minutes; a folder that is slow every time is looked at less often', async (t) => {
  const net = new Net(t, 'a');
  const a = net.pcs.get('a')!.write('x', 'x');
  let time = 0, ms = 0, looks = 0; // a clock of its own: how busy the PC is must not count
  t.mock.method(performance, 'now', () => time);
  a.start({ ...a.source, watch: () => () => {}, list: async () => { looks++; time += ms; return a.source.list(); } }, 1000);
  /** One more look; how long the one after it is put off. */
  const look = async () => {
    const before = looks;
    time = Math.max(time + 100, a.engine['rested']);
    a.engine.look();
    while (looks === before || a.engine['lookAt'] === Infinity) await sleep(10);
    return a.engine['lookAt'] - time;
  };
  await look(); await look();
  ms = 400; // the phone was on its way from one network to the other
  assert.equal(await look(), 6000, 'the next look comes soon');
  assert.equal(await look(), 18_000);
  assert.equal(await look(), 24_000, 'slow three times: 60 times as long as a look takes');
});

test('a folder whose list alone takes longer than a pass may hash: what is new or changed there is recorded all the same', async (t) => {
  const net = new Net(t, 'a');
  const a = net.pcs.get('a')!.write('x', 'one').write('y', 'y');
  const real = performance.now.bind(performance);
  let ahead = 0;
  t.mock.method(performance, 'now', () => real() + ahead);
  a.start({ ...a.source, watch: () => () => {}, list: async () => { const all = await a.source.list(); ahead += 31_000; return all; } });
  /** Until this member's record of `rel` is `text`, or it is clear that it never will be. */
  const recorded = async (rel: string, text: string) => {
    for (let i = 0; i < 100 && a.store.row(F, 'a', rel)?.sha !== shaOf(text); i++) { a.engine['rested'] = 0; a.engine.look(); await sleep(50); }
    return a.store.row(F, 'a', rel)?.sha === shaOf(text);
  };
  assert.deepEqual([await recorded('x', 'one'), await recorded('y', 'y')], [true, true]);
  a.write('x', 'two');
  assert.ok(await recorded('x', 'two'));
});

test('a folder where finding out what has to come takes longer than a pass may place: all of it arrives all the same', async (t) => {
  const [net, a, b] = await setup(t, ['a', 'b'], { x: 'one', y: 'y' });
  const real = performance.now.bind(performance);
  let ahead = 0;
  t.mock.method(performance, 'now', () => real() + ahead);
  const { open } = b.store;
  b.store.open = function* (folder) { yield* open.call(b.store, folder); ahead += 31_000; };
  a.write('x', 'two').write('z', 'new').remove('y');
  const there = () => JSON.stringify(b.tree()) === JSON.stringify(a.tree());
  for (let i = 0; i < 100 && !there(); i++) {
    a.engine['rested'] = 0; a.engine.look(); await sleep(50);
    await b.engine['queue']; // never read in the middle of a move
    net.tell();
  }
  assert.deepEqual([b.read('x'), b.read('y'), b.read('z')], ['two', undefined, 'new']);
});

test('a write-protected file is renamed, replaced and deleted like any other', async (t) => {
  const [net, a, b] = await setup(t, ['a', 'b'], { 'contract.pdf': 'signed', k: 'k' });
  for (const pc of [a, b]) chmodSync(pc.file('contract.pdf'), 0o444);
  quiet(a, b);
  renameSync(a.file('contract.pdf'), a.file('contract 2026.pdf'));
  await net.calm();
  assert.deepEqual([b.tree(), a.asked, b.engine.problems().size], [a.tree(), [], 0]);
  chmodSync(a.file('contract 2026.pdf'), 0o644);
  a.write('contract 2026.pdf', 'signed by both');
  await net.calm();
  assert.equal(b.read('contract 2026.pdf'), 'signed by both');
  a.remove('contract 2026.pdf');
  await net.calm();
  assert.deepEqual([b.read('contract 2026.pdf'), b.trash()], [undefined, ['signed by both']]);
});

test('a rename whose set-aside content is gone or was altered: the content comes from another device, whole', async (t) => {
  for (const spoil of ['gone', 'altered'] as const) {
    const [net, a, b] = await setup(t, ['a', 'b'], { old: 'the content', stays: 's' });
    await b.engine.stop();
    let damaged = 0;
    b.start({
      ...b.source,
      put: async (rel, change) => {
        if (change.from) {
          damaged++;
          const at = b.file(`${OWN}/${change.from}`);
          if (spoil === 'gone') rmSync(at); else writeFileSync(at, 'something');
        }
        return b.source.put(rel, change);
      },
    });
    quiet(a, b);
    // B must hear both names together. With only the new one it can copy the old file before it is set aside.
    net.off('b');
    renameSync(a.file('old'), a.file('new'));
    await net.calm();
    net.off();
    await net.calm();
    assert.equal(damaged, 1, spoil);
    assert.deepEqual([b.read('new'), b.read('old'), a.asked], ['the content', undefined, [0]], spoil);
    assert.equal(b.trash().join(), spoil === 'altered' ? 'something' : '', 'what is not that content stays where it lay');
  }
});

test('renamed on one, changed on the other: the change stays and waits, the new name travels', async (t) => {
  const [net, a, b] = await setup(t, ['a', 'b'], { 'plan.md': 'plan', k: 'k' });
  net.off('b');
  renameSync(a.file('plan.md'), a.file('plan 2.md'));
  b.write('plan.md', 'what b wrote');
  await net.calm();
  net.off();
  await net.calm();
  for (const pc of [a, b]) assert.deepEqual([pc.conflicts(), pc.read('plan 2.md')], [['plan.md'], 'plan']);
  assert.deepEqual([a.read('plan.md'), b.read('plan.md')], [undefined, 'what b wrote']);
  assert.equal(await a.settle('plan.md', 'b'), undefined);
  await net.calm();
  assert.deepEqual([a.tree(), a.read('plan.md')], [b.tree(), 'what b wrote']);
});

test('two devices on the very same folder (a network share): the one set up later has it, the other rests and says why', async (t) => {
  const net = new Net(t, 'a', 'b', 'c');
  const [a, b, c] = [...net.pcs.values()];
  a.write('f', 'one').write('g', 'g');
  a.start(); b.start(); c.start();
  await net.calm();
  await b.engine.stop();
  const own = b.root;
  t.after(() => rmSync(own, { recursive: true, force: true }));
  // b is set up once more, now where a's copy lies.
  b.db.run("DELETE FROM kv WHERE ns = 'folders.link'");
  b.db.run('DELETE FROM folder_files WHERE member = ?', ['b']);
  b.at(a.root);
  b.start();
  await net.calm(); // it comes to rest at all: they do not take the mark from each other for ever
  assert.deepEqual([a.engine.hold, b.engine.hold], [SAID.sameFolder, undefined]);
  b.write('f', 'two');
  c.write('g', 'from c');
  await net.calm();
  assert.deepEqual([c.read('f'), b.read('g'), a.conflicts(), b.conflicts(), c.conflicts()], ['two', 'from c', [], [], []]);
  assert.deepEqual(Object.keys(c.tree()), ['f', 'g']);
});

test('no clock decides, a wrong one neither: files from the year 2040 are carried, changed and deleted like any other', async (t) => {
  const ahead = Date.UTC(2040, 0, 1);
  const [net, a, b] = await setup(t, ['a', 'b'], { f: 'old', g: 'g' });
  a.write('f', 'from the future', ahead);
  await net.calm();
  assert.deepEqual([b.read('f'), statSync(b.file('f')).mtimeMs], ['from the future', ahead]);
  b.write('f', 'today');
  await net.calm();
  assert.deepEqual([a.read('f'), a.conflicts()], ['today', []]);
  net.off('b');
  a.write('g', 'A', ahead); b.write('g', 'B');
  await net.calm();
  net.off();
  await net.calm();
  assert.deepEqual([a.read('g'), b.read('g'), a.conflicts(), b.conflicts()], ['A', 'B', ['g'], ['g']], 'the later time is no reason');
});

test('a file on one and a folder of that name on the other: both stay as they are and it is said', async (t) => {
  const [net, a, b] = await setup(t, ['a', 'b'], { k: 'k' });
  net.off('b');
  a.write('x', 'a file'); b.write('x/y', 'in a folder');
  await net.calm();
  net.off();
  await net.calm();
  assert.deepEqual([a.read('x'), b.read('x/y')], ['a file', 'in a folder']);
  assert.deepEqual([a.engine.problems().get('x/y'), b.engine.problems().get('x')], [WHY.blocked, WHY.blocked]);
  let during: string | undefined;
  const place = b.engine['place'].bind(b.engine);
  b.engine['place'] = (rel) => { during = b.engine.problems().get('x'); return place(rel); };
  b.engine.poke(0);
  await net.calm();
  assert.equal(during, WHY.blocked, 'who asks in the middle of a pass hears it too');
  a.write('k', 'k2');
  await net.calm();
  assert.equal(b.read('k'), 'k2', 'the rest goes on');
  renameSync(a.file('x'), a.file('x.txt'));
  await net.calm();
  for (const pc of [a, b]) assert.deepEqual([pc.read('x/y'), pc.read('x.txt'), pc.engine.problems().size], ['in a folder', 'a file', 0]);
});

test('two names that differ only in their letters, made apart: neither replaces the other, and it is said', async (t) => {
  const [net, a, b] = await setup(t, ['a', 'b'], { k: 'k' });
  net.off('b');
  a.write('Read.md', 'A'); b.write('read.md', 'B');
  await net.calm();
  net.off();
  await net.calm();
  assert.equal(readFileSync(a.file('Read.md'), 'utf8'), 'A');
  assert.equal(readFileSync(b.file('read.md'), 'utf8'), 'B');
  for (const pc of [a, b]) assert.ok([...pc.engine.problems().values()].includes(WHY.clash), pc.name);
  renameSync(a.file('Read.md'), a.file('other.md'));
  await net.calm();
  for (const pc of [a, b]) assert.deepEqual([pc.read('read.md'), pc.read('other.md')], ['B', 'A']);
});

test('a folder renamed to other letters arrives under its new name, with everything in it', async (t) => {
  const [net, a, b] = await setup(t, ['a', 'b'], { 'Docs/one.md': '1', 'Docs/in/two.md': '2', k: 'k' });
  quiet(a, b);
  renameSync(a.file('Docs'), a.file('docs'));
  await net.calm();
  assert.deepEqual([b.tree(), a.tree()], [a.tree(), { 'docs/in/two.md': shaOf('2'), 'docs/one.md': shaOf('1'), k: shaOf('k') }]);
  assert.deepEqual(readdirSync(b.root).filter((name) => /docs/i.test(name)), ['docs']);
  assert.deepEqual([a.asked, b.trash()], [[], []]);
});

test('the rows are gone but the folder was linked (a build from between two migrations): it goes on, and nothing is lost', async (t) => {
  const [net, a, b] = await setup(t, ['a', 'b'], { same: 's', f: 'f', gone: 'x' });
  net.off('b');
  a.write('f', 'A'); b.write('f', 'B').write('new', 'n'); a.remove('gone');
  await net.calm();
  for (const pc of [a, b]) { await pc.engine.stop(); pc.db.run('DELETE FROM folder_files'); }
  net.off();
  a.start(); b.start();
  await net.calm();
  assert.deepEqual([a.read('f'), b.read('f'), a.conflicts(), b.conflicts()], ['A', 'B', ['f'], ['f']]);
  for (const pc of [a, b]) assert.deepEqual([pc.read('same'), pc.read('new'), pc.read('gone')], ['s', 'n', 'x'], 'at worst a deleted file is back');
  // A mark of that time names no member; it still holds.
  await a.engine.stop();
  const mark = `${F} 0123456789abcdef`;
  writeFileSync(a.file(`${OWN}/mark`), mark);
  a.store.of(F, 'a').setLink({ marks: [mark] });
  a.start();
  await net.calm();
  assert.equal(a.engine.hold, undefined);
  assert.equal(readFileSync(path.join(a.root, OWN, 'mark'), 'utf8'), mark, 'and is not linked anew');
});
