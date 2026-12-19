// The rules of the folder sync (devices/folders/core.ts): each of the CEO's five rules (19.12.2026), the sequences a second
// model found that could lose data, and a simulation of members that edit, delete, link, decide and sync in any order.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { decided, found, heads, secondName, step, token, type Count, type Row, type Rows } from '../../../src/runtime/devices/folders/core.ts';

const sha = (text: string): string => (text ? createHash('sha256').update(text).digest('hex') : '');

/** A row with everything its state has seen, kept without any vector: the simulation's own judge of what may replace what. */
interface Known extends Row { saw: Set<string> }
const union = (...sets: Iterable<string>[]): Set<string> => new Set(sets.flatMap((set) => [...set]));

/** Members that each hold one file, what they know of each other's rows, and the network between them. */
class World {
  disk = new Map<string, string>();
  known = new Map<string, Map<string, Known>>();
  links = new Map<string, string>();
  /** Asked before a step puts a version in the place of a file. */
  judge: (here: Known, next: Known, member: string) => void = () => {};
  private count = 0;

  constructor(...members: string[]) { for (const member of members) this.link(member); }
  /** Its app starts: from here on its changes count under a new name. */
  start(member: string): void { this.links.set(member, `m${member}${++this.count}`); }
  counted(member: string): Count { return { name: this.links.get(member)!, n: ++this.count }; }
  link(member: string, text?: string): void {
    this.start(member);
    if (!this.known.has(member)) this.known.set(member, new Map());
    this.known.get(member)!.delete(member);
    if (text !== undefined) this.disk.set(member, text);
    this.scan(member);
  }
  rows(member: string): ReadonlyMap<string, Known> { return this.known.get(member)!; }
  put(member: string, text: string, vv: Row['vv'], saw: Set<string>): void {
    this.known.get(member)!.set(member, { sha: sha(text), size: text.length, at: 0, vv, saw: union(saw, text ? [text] : []) });
  }
  scan(member: string): void {
    const text = this.disk.get(member) ?? '';
    const mine = this.rows(member).get(member);
    if (sha(text) === (mine?.sha ?? '')) return;
    const all = [...this.rows(member).values()];
    const same = all.filter((row) => row.sha === (mine ? mine.sha : sha(text)));
    const base = !mine && !same.length && all.every((row) => !row.sha) ? all : same;
    const copy = !mine && !same.length ? [`copy ${member}${++this.count}`] : [];
    this.put(member, text, found(this.rows(member), member, this.counted(member), sha(text)), union(copy, ...base.map((row) => row.saw)));
  }
  edit(member: string, text: string): this { this.disk.set(member, text); this.scan(member); return this; }
  /** `to` hears the row of `from`. */
  tell(from: string, to: string): void {
    if (from === to) return;
    const row = this.rows(from).get(from);
    if (row) this.known.get(to)!.set(from, row); else this.known.get(to)!.delete(from);
  }
  /** One step of `member`: takes or removes what its rows say; someone must hold the content. */
  act(member: string): string {
    const todo = step(this.rows(member), member);
    if (todo.do !== 'take' && todo.do !== 'remove') return todo.do;
    const text = todo.do === 'take' ? [...this.disk.values()].find((held) => sha(held) === todo.head.sha) : '';
    if (text === undefined) return 'nothing'; // nobody can hand it over now
    const saw = union(...todo.head.members.map((from) => this.rows(member).get(from)!.saw));
    const mine = this.rows(member).get(member);
    if (mine?.sha) this.judge(mine, { ...todo.head, saw }, member);
    this.disk.set(member, text);
    this.put(member, text, todo.head.vv, saw);
    return todo.do;
  }
  decide(member: string, text: string, shown: ReadonlyMap<string, Known> = new Map(this.rows(member))): void {
    this.disk.set(member, text);
    this.put(member, text, decided(shown, this.counted(member), sha(text)), union(...[...shown.values()].map((row) => row.saw)));
  }
  /** Everyone hears everyone and acts until nothing moves. */
  sync(...members: string[]): this {
    const all = members.length ? members : [...this.links.keys()];
    for (let round = 0; round < 20; round++) {
      for (const from of all) for (const to of all) this.tell(from, to);
      if (!all.map((member) => this.act(member)).some((what) => what === 'take' || what === 'remove')) return this;
    }
    throw new Error('it never settles');
  }
  texts(): string[] { return [...this.links.keys()].map((member) => this.disk.get(member) ?? ''); }
  waits(member: string): number { const todo = step(this.rows(member), member); return todo.do === 'wait' ? todo.heads.length : 0; }
}

test('rule 1: a new file on one member goes to all', () => {
  const w = new World('a', 'b', 'c').edit('a', 'one').sync();
  assert.deepEqual(w.texts(), ['one', 'one', 'one']);
});

test('rule 2: changed on one, untouched on the others: it goes to all without a question, also after several changes apart', () => {
  const w = new World('a', 'b', 'c').edit('a', 'one').sync().edit('b', 'two').edit('b', 'three').sync('a', 'b').edit('a', 'four').sync();
  assert.deepEqual(w.texts(), ['four', 'four', 'four']);
});

test('rule 3: changed on both apart: nobody moves, both versions are shown with who holds them', () => {
  const w = new World('a', 'b', 'c').edit('a', 'one').sync().edit('a', 'A').edit('b', 'B').sync();
  assert.deepEqual(w.texts(), ['A', 'B', 'one'], 'each keeps its own, the third waits with the old one');
  assert.deepEqual(heads(w.rows('c')).map((head) => [head.sha, head.members]), [[sha('A'), ['a']], [sha('B'), ['b']]]);
});

test('rule 4: a decision goes to all; a change after it was shown brings the conflict back', () => {
  const w = new World('a', 'b', 'c').edit('a', 'one').sync().edit('a', 'A').edit('b', 'B').sync();
  const before = token(w.rows('c'));
  w.decide('c', 'B');
  w.sync();
  assert.deepEqual(w.texts(), ['B', 'B', 'B']);

  const again = new World('a', 'b').edit('a', 'one').sync().edit('a', 'A').edit('b', 'B').sync();
  const shown = new Map(again.rows('a'));
  again.edit('b', 'B later'); // not known at a
  again.decide('a', 'A', shown);
  again.sync();
  assert.deepEqual(again.texts(), ['A', 'B later']);
  assert.equal(again.waits('a'), 2, 'shown anew');
  assert.notEqual(token(again.rows('a')), before);
  assert.notEqual(token(again.rows('a')), token(shown), 'the old token refers to nothing here any more');
});

test('rule 4: two members that decide differently apart are a conflict again; deciding the same settles it', () => {
  const start = () => new World('a', 'b').edit('a', 'one').sync().edit('a', 'A').edit('b', 'B').sync();
  const differ = start();
  differ.decide('a', 'B');
  differ.decide('b', 'A');
  differ.sync();
  assert.deepEqual(differ.texts(), ['B', 'A']);
  assert.equal(differ.waits('a'), 2);
  const agree = start();
  agree.decide('a', 'B');
  agree.decide('b', 'B');
  agree.sync();
  assert.deepEqual(agree.texts(), ['B', 'B']);
  assert.equal(agree.waits('a'), 0);
  agree.edit('a', 'next').sync();
  assert.deepEqual(agree.texts(), ['next', 'next']);
});

test('rule 5: a deletion follows where nothing changed; deleted here and changed there is a conflict and the file stays', () => {
  const w = new World('a', 'b', 'c').edit('a', 'one').sync().edit('a', '').sync();
  assert.deepEqual(w.texts(), ['', '', '']);
  w.edit('b', 'back').sync();
  assert.deepEqual(w.texts(), ['back', 'back', 'back'], 'made again after the deletion was known');
  w.edit('a', '').edit('b', 'changed').sync();
  assert.deepEqual(w.texts(), ['', 'changed', 'back']);
  assert.equal(w.waits('c'), 2);
  w.decide('c', '');
  w.sync();
  assert.deepEqual(w.texts(), ['', '', '']);
});

test('linking two filled folders: equal files are one at once, different ones a conflict, an old copy gives way', () => {
  const equal = new World('a');
  equal.edit('a', 'same');
  equal.link('b', 'same');
  equal.sync();
  assert.equal(equal.waits('a'), 0);
  equal.edit('b', 'next').sync();
  assert.deepEqual(equal.texts(), ['next', 'next']);

  const differ = new World('a');
  differ.edit('a', 'mine');
  differ.link('b', 'yours');
  differ.sync();
  assert.deepEqual(differ.texts(), ['mine', 'yours']);
  assert.equal(differ.waits('b'), 2);

  const old = new World('a');
  old.edit('a', 'first');
  old.edit('a', 'second');
  old.link('b', 'first'); // hears nothing of a yet
  old.sync();
  assert.deepEqual(old.texts(), ['second', 'second'], 'a grew out of what b linked');
});

test('linking never deletes: a deletion that did not know the copy leaves it, in either order', () => {
  const known = new World('a', 'b').edit('a', 'file').sync().edit('a', '').sync();
  known.link('c');
  known.tell('a', 'c');
  known.link('c', 'file');
  known.sync();
  assert.deepEqual(known.texts(), ['file', 'file', 'file'], 'the deletion was known when it was linked: it comes back');

  const unknown = new World('a').edit('a', 'file').edit('a', '');
  unknown.link('b', 'file');
  unknown.sync();
  assert.deepEqual(unknown.texts(), ['', 'file'], 'it was not: someone decides, the file stays');
  assert.equal(unknown.waits('b'), 2);
});

test('a linked copy stays when what grew out of its content is deleted elsewhere, also while a third member still holds that', () => {
  const w = new World('a', 'b', 'c').edit('a', 'one').edit('b', 'one').edit('c', 'one');
  w.edit('a', 'two').sync('a', 'b').edit('a', ''); // c was linked with the same content and has heard nothing yet
  w.sync();
  assert.deepEqual(w.texts(), ['', 'two', 'one'], 'the deletion never knew the copy of c, so nobody moves');
  assert.deepEqual(heads(w.rows('c')).map((head) => [head.sha, head.members]), [['', ['a']], [sha('one'), ['c']]]);
});

test('a member that lost its state counts under a new name: its new change is never taken for an old one', () => {
  const w = new World('a', 'b').edit('a', 'O').sync().edit('b', '1').edit('b', '2').edit('b', '3').sync().edit('a', 'T').sync();
  w.known.set('b', new Map());
  w.link('b', 'S');
  w.edit('b', 'S2');
  const shown = new Map(w.rows('a'));
  w.decide('a', 'T', shown);
  w.sync();
  assert.deepEqual(w.texts(), ['T', 'S2']);
  assert.equal(w.waits('a'), 2);
});

test('a member set back to an old state (a backup) changes on under its new name: two contents never share one version', () => {
  const w = new World('a', 'b', 'c').edit('a', 'X').sync().edit('b', '1').sync('b', 'c').edit('c', '2'); // a is away
  w.known.set('b', new Map());
  w.tell('a', 'b');
  w.link('b', 'X');
  w.edit('b', 'Y').sync();
  assert.deepEqual(w.texts(), ['X', 'Y', '2'], 'c built on the old 1, never on Y');
  assert.equal(w.waits('a'), 2);
});

test('a vector stays small enough to travel: from many names on a member counts under one it has there', () => {
  const content = (n: number): Row => ({ sha: sha(`text ${n}`), size: 0, at: 0, vv: {} });
  const run = (member: string, n: number): Count => ({ name: `${member}-------`.slice(0, 8) + String(n).padStart(4, '0'), n: 2 });
  let row = { ...content(0), vv: found(new Map(), 'a', run('a', 0), content(0).sha) };
  for (let n = 1; n < 1200; n++) { // each in a run of its own
    const next = { ...content(n), vv: found(new Map([['a', row]]), 'a', run('a', n), content(n).sha) };
    assert.deepEqual(heads(new Map([['a', next], ['b', row]])).map((head) => head.sha), [next.sha], `change ${n} came after the one before`);
    row = next;
  }
  assert.equal(Object.keys(row.vv).length, 500);
  const other = found(new Map([['a', row], ['b', row]]), 'b', run('b', 0), sha('from b'));
  assert.equal(Object.keys(other).length, 501, 'one that has no name there yet gets its first');
});

test('typing the other version by hand is a change of its own: a decision made apart never swallows what comes after it', () => {
  const w = new World('a', 'b', 'c').edit('a', 'one').sync().edit('a', 'A').edit('b', 'B').sync();
  w.edit('b', 'A').edit('b', 'C');
  w.decide('c', 'A'); // saw A and B, not C
  w.sync();
  assert.deepEqual(w.texts(), ['A', 'C', 'A']);
  assert.equal(w.waits('c'), 2);
});

test('a crash after a file was placed and before its row: it is recognised as the version it is', () => {
  const w = new World('a', 'b').edit('a', 'one').sync().edit('a', 'two');
  w.tell('a', 'b');
  w.edit('b', 'two'); // placed, the row was never written; the next scan finds it
  assert.deepEqual(w.rows('b').get('b')!.vv, w.rows('a').get('a')!.vv);
});

test('a version that arrived and is not placed yet stays beside a change made on the old one', () => {
  const w = new World('a', 'b').edit('a', 'one').sync().edit('a', 'two');
  w.tell('a', 'b');
  w.edit('b', 'mine').sync();
  assert.deepEqual(w.texts(), ['two', 'mine']);
  assert.equal(w.waits('b'), 2);
});

test('the second name says device and date of the version, is the same everywhere and holds nothing a system forbids', () => {
  const at = Date.UTC(2026, 11, 19, 10, 36);
  assert.equal(secondName('a/notes.md', 'Laptop', at), 'a/notes (Laptop 2026-12-19 10.36).md');
  assert.equal(secondName('.env', 'S: "9"/x', at), '.env (S 9 x 2026-12-19 10.36)');
});

test('simulation: whatever members do apart, they end the same or in a conflict, and no change is replaced unseen', () => {
  let seed = 20261219;
  const random = (n: number): number => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor((seed / 2 ** 32) * n); };
  let conflicts = 0;
  let replaced = 0;
  for (let run = 0; run < 5000; run++) {
    const members = ['a', 'b', 'c', 'd'].slice(0, 2 + random(3));
    const w = new World(...members);
    const name = new Map<string, string>([['', '']]);
    const history: string[] = [];
    w.judge = (here, next, member) => {
      replaced += 1;
      const text = name.get(here.sha)!;
      // a version must have seen the content it replaces; a deletion also the very copy it takes away
      const ok = next.sha ? next.saw.has(text) : [...here.saw].every((one) => next.saw.has(one));
      assert.ok(ok, `run ${run}: ${text} on ${member} gave way to ${name.get(next.sha) || 'a deletion'}, which never saw it (${history.join(' ')})`);
    };
    const backups = new Map<string, { known: Map<string, Known>; text: string }>();
    if (random(3) === 0) { // all had the same file before they were linked
      name.set(sha('t0'), 't0');
      for (const member of members) w.edit(member, 't0');
      history.push('all=t0');
    }
    for (let i = 0; i < 6 + random(14); i++) {
      const me = members[random(members.length)]!;
      const what = random(22);
      if (what < 4) {
        const text = `t${name.size}`;
        name.set(sha(text), text);
        w.edit(me, text);
        history.push(`${me}=${text}`);
      } else if (what === 4) { w.edit(me, ''); history.push(`${me}=deleted`); }
      else if (what === 5) { w.known.set(me, new Map()); w.link(me); history.push(`${me}:database lost`); }
      else if (what >= 20) {
        const back = backups.get(me);
        if (back) { w.known.set(me, new Map(back.known)); w.disk.set(me, back.text); w.start(me); }
        else backups.set(me, { known: new Map(w.rows(me)), text: w.disk.get(me) ?? '' });
        history.push(`${me}:${back ? 'restored' : 'backup'}`);
      } else if (what === 6) {
        const shown = heads(w.rows(me));
        const text = name.get(shown[random(shown.length)]?.sha ?? '')!;
        if (shown.length < 2 || (text && ![...w.disk.values()].includes(text))) continue; // nothing to decide, or nobody can hand it over
        w.decide(me, text);
        history.push(`${me} decides ${text || 'deleted'}`);
      } else if (what < 9) { const from = members[random(members.length)]!; w.tell(from, me); history.push(`${from}>${me}`); }
      else if (what < 12) history.push(`${me} ${w.act(me)}`);
      else { const other = members[random(members.length)]!; w.sync(me, other); history.push(`${me}<>${other}`); }
    }
    w.sync();
    const waiting = members.map((member) => w.waits(member));
    assert.equal(new Set(waiting).size, 1, `run ${run}: all see the same conflict or none (${history.join(' ')})`);
    if (waiting[0]) { conflicts += 1; continue; }
    assert.equal(new Set(w.texts()).size, 1, `run ${run}: settled and the same (${w.texts().join()} – ${history.join(' ')})`);
  }
  assert.ok(conflicts > 500 && conflicts < 4500 && replaced > 800, `${conflicts} of 5000 runs ended in a conflict, ${replaced} files gave way`);
});
