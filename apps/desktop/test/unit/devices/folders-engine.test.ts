// The loop of the folder sync (devices/folders/engine.ts) on real folders and databases: several members, a network that can
// be cut, and everything that breaks off in between. Throwaway folders only.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { test, type TestContext } from 'node:test';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { step, token } from '../../../src/runtime/devices/folders/core.ts';
import { diskSource } from '../../../src/runtime/devices/folders/disk.ts';
import { Engine, SAID } from '../../../src/runtime/devices/folders/engine.ts';
import { OWN, WHY, type Source } from '../../../src/runtime/devices/folders/source.ts';
import { FolderStore } from '../../../src/runtime/devices/folders/store.ts';

const F = 'f1';
const shaOf = (text: string | Buffer): string => createHash('sha256').update(text).digest('hex');
let tick = Date.UTC(2026, 0, 2);

/** One member: its database, its folder and its engine. */
class Pc {
  db = new Db(':memory:');
  store: FolderStore;
  root: string;
  engine!: Engine;
  source: Source;
  online = true;
  /** Every piece others asked for, and whether this member hands any out. */
  asked: number[] = [];
  free = Infinity;
  readonly name: string;
  private readonly net: Net;

  constructor(net: Net, name: string) {
    this.net = net;
    this.name = name;
    migrate(this.db);
    this.store = new FolderStore(this.db, () => Date.now());
    this.store.changed = () => {};
    this.root = mkdtempSync(path.join(tmpdir(), `folders-engine-${name}-`));
    this.source = diskSource(this.root, async () => this.free);
  }
  start(source: Source = this.source): void {
    this.engine = new Engine({
      id: F, store: this.store.of(F, this.name), source, everyMs: 60_000, settleMs: 40, nameOf: (member) => `PC ${member}`, log: () => {},
      fetch: async (member, sha, offset) => {
        const from = this.net.pcs.get(member)!;
        if (!from.online || !this.online) return undefined;
        from.asked.push(offset);
        return this.net.cut?.(from, offset) ? undefined : from.engine.piece(sha, offset);
      },
    });
  }
  file(rel: string): string { return path.join(this.root, rel); }
  /** Writes a file whose own time is long past, so it counts as finished. */
  write(rel: string, text: string | Buffer, at = (tick += 60_000)): this {
    mkdirSync(path.dirname(this.file(rel)), { recursive: true });
    writeFileSync(this.file(rel), text);
    utimesSync(this.file(rel), at / 1000, at / 1000);
    return this;
  }
  remove(rel: string): this { rmSync(this.file(rel), { recursive: true }); return this; }
  read(rel: string): string | undefined { return existsSync(this.file(rel)) ? readFileSync(this.file(rel), 'utf8') : undefined; }
  /** Every file with its content's hash, without what the sync keeps for itself; none while the folder is away. */
  tree(): Record<string, string> {
    const out: Record<string, string> = {};
    if (!existsSync(this.root)) return out;
    for (const entry of readdirSync(this.root, { recursive: true, withFileTypes: true })) {
      const rel = path.relative(this.root, path.join(entry.parentPath, entry.name)).split(path.sep).join('/');
      if (entry.isFile() && !rel.startsWith(OWN)) out[rel] = shaOf(readFileSync(this.file(rel)));
    }
    return out;
  }
  trash(): string[] {
    const dir = this.file(`${OWN}/trash`);
    return existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => readFileSync(path.join(entry.parentPath, entry.name), 'utf8')).sort() : [];
  }
  conflicts(): string[] { return this.store.open(F).filter((rel) => step(this.store.rows(F, rel), this.name).do === 'wait'); }
  settle(rel: string, keep: string, shown = token(this.store.rows(F, rel))): Promise<string | undefined> { return this.engine.settle(rel, shown, keep); }
}

class Net {
  pcs = new Map<string, Pc>();
  /** Whether a piece does not arrive. */
  cut: ((from: Pc, offset: number) => boolean) | undefined;

  constructor(t: TestContext, ...names: string[]) {
    for (const name of names) this.pcs.set(name, new Pc(this, name));
    for (const pc of this.pcs.values()) for (const name of names) pc.store.setMember(F, name, { name: 'Test', device: name, path: this.pcs.get(name)!.root });
    t.after(async () => {
      for (const pc of this.pcs.values()) { await pc.engine?.stop(); pc.db.close(); rmSync(pc.root, { recursive: true, force: true }); }
    });
  }
  start(): this { for (const pc of this.pcs.values()) pc.start(); return this; }
  /** Everyone online hears everyone's own rows, as they are now. */
  tell(): void {
    const on = [...this.pcs.values()].filter((pc) => pc.online);
    for (const from of on) {
      const rows = from.db.all<{ rel: string }>('SELECT rel FROM folder_files WHERE member = ?', [from.name]);
      for (const to of on) {
        if (to === from) continue;
        to.db.tx(() => {
          to.db.run('DELETE FROM folder_files WHERE member = ?', [from.name]);
          for (const { rel } of rows) to.store.setRow(F, from.name, rel, from.store.row(F, from.name, rel)!);
        });
        to.engine.poke(0);
      }
    }
  }
  /** Until nothing moves any more: every engine looked anew four times and all of it stayed the same. Counts looks, not time. */
  async calm(): Promise<void> {
    let last = '';
    for (let same = 0, rounds = 0; same < 4; rounds++) {
      assert.ok(rounds < 400, 'it never comes to rest');
      this.tell();
      const before = [...this.pcs.values()].map((pc) => pc.engine['listing']);
      for (const pc of this.pcs.values()) pc.engine.look();
      await sleep(40);
      for (const pc of this.pcs.values()) await pc.engine['queue'];
      const looked = [...this.pcs.values()].every((pc, i) => pc.engine.hold || pc.engine['stopped'] || pc.engine['listing'] !== before[i]);
      const state = JSON.stringify([...this.pcs.values()].map((pc) => [pc.tree(), pc.engine.hold, pc.store.open(F), pc.db.all('SELECT rel, sha, vv, seen FROM folder_files WHERE member = ?', [pc.name]), pc.db.all("SELECT key FROM kv WHERE ns = 'folders.note'")]));
      same = state !== last ? 0 : looked ? same + 1 : same;
      last = state;
    }
  }
  off(...names: string[]): void { for (const pc of this.pcs.values()) pc.online = !names.includes(pc.name); }
}
async function setup(t: TestContext, names: string[], files: Record<string, string> = {}): Promise<[Net, ...Pc[]]> {
  const net = new Net(t, ...names);
  const pcs = [...net.pcs.values()];
  for (const [rel, text] of Object.entries(files)) pcs[0].write(rel, text);
  net.start();
  await net.calm();
  return [net, ...pcs];
}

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
  b.free = Infinity;
  await net.calm();
  assert.deepEqual(b.tree(), a.tree());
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
  a.start({ ...a.source, list: async () => { const all = await a.source.list(); all.files.delete('f'); all.files.delete('d/g'); return { ...all, unread: ['f', 'd'] }; } });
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
