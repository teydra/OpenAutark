// Two PCs used one number for two things while they were apart, and one of them deleted its own. The other one's is
// shown on every PC afterwards, and what was deleted goes from every PC that has it, in whatever order they meet again.
// Owns: these meetings, over the links of the rig. Never: real PCs or files.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { TaskRepo } from '../../../src/runtime/tasks/repo.ts';
import { threadOf } from '../../../src/runtime/tasks/thread.ts';
import { AgentRepo } from '../../../src/runtime/store/agents.ts';
import { restamp } from '../../../src/runtime/numbers/restamp.ts';
import { PULL_METHOD } from '../../../src/runtime/devices/sync/pull.ts';
import type { Page } from '../../../src/runtime/devices/sync/serve.ts';
import { chatRefOf } from '../../../src/shared/model/chat-ref.ts';
import { getNotes, saveNotes } from '../../../src/runtime/notes/store.ts';
import { agent } from '../chat/harness.ts';
import { AGENT, company, settled } from './ceo-net.ts';
import { joinToday, link, makePc, Net, type Pc } from './sync-net.ts';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const NUMBER = '1.1.70';

type Kind = 'chat' | 'task' | 'room';
const KINDS: readonly Kind[] = ['chat', 'task', 'room'];
type Name = 'a' | 'b' | 'c';
type Pair = readonly [Name, Name];
const AB: Pair = ['a', 'b'], BC: Pair = ['b', 'c'], CA: Pair = ['c', 'a'];
const ORDERS = [[AB, BC, CA], [AB, CA, BC], [BC, AB, CA], [BC, CA, AB], [CA, AB, BC], [CA, BC, AB]] as const;

/** All links down; `meet`: two PCs tell each other all they have, and part again. */
function between(net: Net, pcs: Pc[]) {
  for (const x of pcs) for (const y of pcs) if (x.id < y.id) net.part(x, y);
  const later = (ms: number) => { for (const { h } of pcs) h.clock.advance(ms); };
  const meet = async (x: Pc, y: Pc) => {
    net.together(x, y);
    await x.sync.catchUp(y.id);
    await y.sync.catchUp(x.id);
    await settled();
    net.part(x, y);
  };
  return { later, meet };
}

/** Three PCs of one person, apart. */
async function apart() {
  const net = new Net();
  const a = makePc(net, 'dev_a'), b = makePc(net, 'dev_b'), c = makePc(net, 'dev_c');
  joinToday(a, b);
  link(b, c);
  link(a, c);
  await settled();
  const createdAt = a.h.clock.now() - 20_000;
  for (const { h } of [a, b, c]) {
    const row = agent(AGENT, 'Otto', { createdAt });
    new AgentRepo(h.db).save(row);
    h.org.add(row);
  }
  return { a, b, c, ...between(net, [a, b, c]) };
}

/** B and C are one person's, Lena is another CEO; apart. */
async function withLena(t: TestContext) {
  const { net, make } = company(t);
  const b = make('dev_host', 1), c = make('dev_c', 1), lena = make('dev_lena', 2);
  link(b, c);
  link(b, lena);
  link(c, lena);
  await settled();
  return { b, c, lena, ...between(net, [b, c, lena]) };
}

/** Something called `title` begins on `pc` under the number. */
function make(pc: Pc, kind: Kind, title: string): void {
  const line = () => {
    pc.h.chats.send({ conversationId: NUMBER, authorId: 'human', authorKind: 'human', body: `${title}: a line` });
    saveNotes(pc.h.services, NUMBER, `${title}: a note`, 'human');
  };
  if (kind === 'chat') {
    pc.h.chats.create({ id: NUMBER, agentIds: [AGENT], createdBy: 'human', title });
    return line();
  }
  const now = pc.h.clock.now();
  new TaskRepo(pc.h.db).insert({ ...pc.h.tasks.create({ title: 'Other', assigneeKind: 'human', createdBy: 'human' }), id: NUMBER, title, createdAt: now, updatedAt: now });
  if (kind === 'task') return;
  threadOf(pc.h.services, NUMBER);
  line();
}
function remove(pc: Pc, kind: Kind): void {
  if (kind !== 'chat') pc.h.tasks.remove(NUMBER, 'human');
  if (pc.h.chats.get(NUMBER)) pc.h.chats.remove(NUMBER);
}
function rename(pc: Pc, kind: Kind, title: string): void {
  if (kind === 'chat') pc.h.chats.update(NUMBER, { title }, 'human');
  else pc.h.tasks.update(NUMBER, { title }, 'human');
}
/** What a person sees under the number: its title, the lines written there and its notes. */
const seen = (pc: Pc, kind: Kind) => [(kind === 'chat' ? pc.h.chats : pc.h.tasks).get(NUMBER)?.title,
  ...pc.h.db.all<{ body: string }>("SELECT body FROM messages WHERE conversation_id = ? AND author_kind = 'human' ORDER BY seq", [NUMBER]).map(({ body }) => body),
  getNotes(pc.h.services, NUMBER).text].filter((text) => text !== '');
const whole = (kind: Kind, title: string | undefined) => (!title ? [undefined] : kind === 'task' ? [title] : [title, 'Garden: a line', 'Garden: a note']);
/** Every line a page of its own: a room comes without its to-do, and the link can go down between them. */
const oneByOne = (pcs: Pc[]) => { for (const pc of pcs) (pc.sync.core as unknown as { pageSize: number }).pageSize = 1; };

type Trio = Awaited<ReturnType<typeof apart>>;
/** Garden is on A, Paint on B; C has a copy of one of them and stays offline while the others do this. */
const DEEDS: ReadonlyArray<{ name: string; copy: 'a' | 'b'; deed: (trio: Trio, kind: Kind) => void; end: string | undefined }> = [
  { name: 'Paint deleted, C still has it', copy: 'b', deed: ({ b }, kind) => remove(b, kind), end: 'Garden' },
  { name: 'both deleted, C still has Paint', copy: 'b', deed: ({ a, b }, kind) => { remove(a, kind); remove(b, kind); }, end: undefined },
  { name: 'both deleted, C still has Garden', copy: 'a', deed: ({ a, b }, kind) => { remove(b, kind); remove(a, kind); }, end: undefined },
  { name: 'Paint deleted, Garden renamed, C has the old Garden', copy: 'a', deed: ({ a, b }, kind) => { remove(b, kind); rename(a, kind, 'Garden 2'); }, end: 'Garden 2' },
];
for (const { name, copy, deed, end } of DEEDS) for (const kind of KINDS) for (const upgraded of kind === 'chat' ? [false, true] : [false]) {
  test(`${name}: ${kind}${upgraded ? ', its reference from an upgrade' : ''}, in every order of meeting`, async () => {
    await Promise.all(ORDERS.map(async (order) => {
      const trio = await apart(), { a, b, c, meet, later } = trio;
      make(a, kind, 'Garden');
      later(MINUTE);
      make(b, kind, 'Paint');
      await meet(trio[copy], c);
      if (upgraded) c.h.db.run('UPDATE conversations SET chat_ref = ? WHERE id = ?', [chatRefOf('1.1.71', c.h.chats.get(NUMBER)!.createdAt), NUMBER]);
      later(DAY);
      deed(trio, kind);
      later(MINUTE);
      const round = async () => { for (const [x, y] of order) await meet(trio[x], trio[y]); };
      for (let i = 0; i < 3; i++) await round();
      const said = order.map((pair) => pair.join('')).join(' ');
      for (const pc of [a, b, c]) assert.deepEqual(seen(pc, kind), whole(kind, end), `${pc.id} after ${said}`);
      const seqs = () => [a, b, c].map((pc) => pc.h.db.get<{ n: number }>("SELECT MAX(seq) AS n FROM feed WHERE kind IN ('tasks', 'conversations', 'messages', 'chat_notes')")!.n);
      const still = seqs();
      await round();
      assert.deepEqual(seqs(), still, `nothing goes round for ever after ${said}`);
    }));
  });
}

for (const kind of KINDS) for (const [x, y] of [AB, BC, CA]) test(`Paint deleted, every line in an answer of its own: ${kind}, ${x} meets ${y} first`, async () => {
  const trio = await apart(), { a, b, c, meet, later } = trio;
  oneByOne([a, b, c]);
  make(a, kind, 'Garden');
  later(MINUTE);
  make(b, kind, 'Paint');
  await meet(b, c);
  later(DAY);
  remove(b, kind);
  await meet(trio[x], trio[y]);
  for (let i = 0; i < 3; i++) for (const [m, n] of [AB, BC, CA]) await meet(trio[m], trio[n]);
  for (const pc of [a, b, c]) assert.deepEqual(seen(pc, kind), whole(kind, 'Garden'), pc.id);
});

test('a chat that keeps everything comes in over a deleted room of its number, with its lines', async (t) => {
  const { b, c, meet, later } = await withLena(t);
  make(b, 'room', 'Paint');
  remove(b, 'room');
  later(10 * MINUTE);
  c.h.chats.create({ id: NUMBER, agentIds: [AGENT], createdBy: 'human', title: 'Garden', settings: { history: 'full', keep: 'always' } });
  c.h.chats.send({ conversationId: NUMBER, authorId: 'human', authorKind: 'human', body: 'Garden: a line' });
  saveNotes(c.h.services, NUMBER, 'Garden: a note', 'human');
  for (let i = 0; i < 3; i++) await meet(b, c);
  for (const pc of [c, b]) assert.deepEqual(seen(pc, 'chat'), whole('chat', 'Garden'), pc.id);
});

for (const first of ['b', 'c'] as const) test(`the other CEO still has the deleted chat: it goes there too, ${first} asks first`, async (t) => {
  const { b, c, lena, meet, later } = await withLena(t);
  make(c, 'chat', 'Garden');
  later(MINUTE);
  make(b, 'chat', 'Paint');
  await meet(b, lena);
  assert.equal(seen(lena, 'chat')[0], 'Paint');
  later(DAY);
  remove(b, 'chat');
  await (first === 'b' ? meet(b, c) : meet(c, b));
  for (let i = 0; i < 3; i++) { await meet(b, lena); await meet(c, lena); await meet(b, c); }
  for (const pc of [b, c, lena]) assert.deepEqual(seen(pc, 'chat'), whole('chat', 'Garden'), pc.id);
});

for (const kind of KINDS) for (const first of ['c', 'lena'] as const) test(`the other CEO never had the deleted one and heard only that something went: ${kind}, ${first} asks first`, async (t) => {
  const { b, c, lena, meet, later } = await withLena(t);
  make(c, kind, 'Garden');
  later(MINUTE);
  make(b, kind, 'Paint');
  later(DAY);
  remove(b, kind);
  for (let i = 0; i < 3; i++) {
    await meet(b, lena);
    await meet(b, c);
    await (first === 'c' ? meet(c, lena) : meet(lena, c));
  }
  for (const pc of [b, c, lena]) assert.deepEqual(seen(pc, kind), whole(kind, 'Garden'), pc.id);
});

test('a private to-do does not go to the other CEO, the deletion of the other one does', async (t) => {
  const { b, c, lena, meet, later } = await withLena(t);
  make(c, 'task', 'Garden');
  c.h.db.run('UPDATE tasks SET private = 1 WHERE id = ?', [NUMBER]);
  later(MINUTE);
  make(b, 'task', 'Paint');
  await meet(b, lena);
  assert.equal(seen(lena, 'task')[0], 'Paint');
  later(DAY);
  remove(b, 'task');
  await meet(b, c);
  for (let i = 0; i < 3; i++) { await meet(b, lena); await meet(c, lena); await meet(b, c); }
  assert.deepEqual([b, c, lena].map((pc) => seen(pc, 'task')[0]), ['Garden', 'Garden', undefined]);
});

for (const kind of ['task', 'room'] as const) for (const edits of [1, 60]) test(`the other CEO changed the deleted one meanwhile and passes it on: ${kind}, ${edits}`, async (t) => {
  const { b, c, lena, meet, later } = await withLena(t);
  make(c, kind, 'Garden');
  later(MINUTE);
  make(b, kind, 'Paint');
  for (let i = 0; i < 7; i++) b.h.tasks.update(NUMBER, { notes: `coat ${i}` }, 'human');
  await meet(b, lena);
  assert.equal(seen(lena, kind)[0], 'Paint');
  for (let i = 0; i < edits; i++) lena.h.tasks.update(NUMBER, { notes: `two coats needed ${i}` }, 'human');
  later(DAY);
  remove(b, kind);
  await meet(b, c);
  assert.equal(seen(b, kind)[0], 'Garden');
  for (let i = 0; i < 3; i++) { await meet(b, lena); await meet(c, lena); await meet(b, c); }
  for (const pc of [b, c, lena]) assert.equal(seen(pc, kind)[0], 'Garden', pc.id);
});

for (const kind of KINDS) for (const both of [false, true]) test(`an older app on C, which still has Paint: ${kind}, ${both ? 'both deleted' : 'Paint deleted'}`, async () => {
  await Promise.all(ORDERS.map(async (order) => {
    const trio = await apart(), { a, b, c, meet, later } = trio;
    for (const pc of [a, b, c]) { // it names what it removes, but neither says nor hears what else had the number
      const pull = pc.handlers.get(PULL_METHOD)!;
      pc.handlers.set(PULL_METHOD, async (params, from) => {
        const older = pc === c || from === c.id;
        const page = await pull(older ? { ...(params as object), past: undefined } : params, from) as Page;
        if (older) { page.rows = page.rows.map(({ past: _past, ...wire }) => wire); delete page.past; }
        return page;
      });
    }
    make(a, kind, 'Garden');
    later(MINUTE);
    make(b, kind, 'Paint');
    await meet(b, c);
    later(DAY);
    remove(b, kind);
    later(MINUTE);
    if (both) remove(a, kind);
    const said = order.map((pair) => pair.join('')).join(' ');
    for (let i = 0; i < 4; i++) for (const [x, y] of order) { later(MINUTE); await meet(trio[x], trio[y]); }
    // C, and what was deleted on both, may keep or bring back a deleted one until C is updated: nothing that lives is lost by it.
    if (!both) for (const pc of kind === 'chat' ? [a, b] : [a, b, c]) assert.deepEqual(seen(pc, kind), whole(kind, 'Garden'), `${pc.id} after ${said}`);
    const lines = () => [a, b, c].map((pc) => pc.sync.core.feed.latest());
    const quiet = lines();
    for (const [x, y] of order) await meet(trio[x], trio[y]);
    assert.deepEqual(lines(), quiet, `nothing goes round any more after ${said}`);
  }));
});

// Her app may be an earlier one, which passes over what the line says of the deleted one (`over`).
for (const kind of KINDS) test(`the other CEO's earlier app costs nobody what lives: ${kind}`, async (t) => {
  const { b, c, lena, meet, later } = await withLena(t);
  let said = 0;
  for (const pc of [b, c]) {
    const pull = pc.handlers.get(PULL_METHOD)!;
    pc.handlers.set(PULL_METHOD, async (params, from) => {
      const page = await pull(params, from) as Page;
      if (from === lena.id) for (const row of page.rows) {
        assert.equal(row.past, undefined, 'names stay between a person\'s own PCs');
        if (row.over) { assert.deepEqual(Object.keys(row.over).sort(), ['at', 'by', 'l']); said++; }
        delete row.over;
      }
      return page;
    });
  }
  make(c, kind, 'Garden');
  later(MINUTE);
  make(b, kind, 'Paint');
  await meet(b, lena);
  later(DAY);
  remove(b, kind);
  await meet(b, c);
  for (let i = 0; i < 3; i++) { await meet(b, lena); await meet(c, lena); await meet(b, c); }
  assert.ok(said, 'an app of today is told');
  for (const pc of [b, c]) assert.deepEqual(seen(pc, kind), whole(kind, 'Garden'), pc.id);
});

test('what a number had before goes with it when it is renumbered', async () => {
  const { a, b, c, meet, later } = await apart();
  make(a, 'task', 'Garden');
  later(MINUTE);
  make(b, 'task', 'Paint');
  later(DAY);
  remove(b, 'task');
  await meet(a, b);
  const book = (id: string) => a.h.db.get<{ value: string }>("SELECT value FROM kv WHERE ns = 'sync.buried.tasks' AND key = ?", [id])?.value;
  const before = book(NUMBER);
  assert.ok(before);
  a.h.db.tx(() => restamp(a.h.db, new Map(), new Map([[1, 6]])));
  assert.deepEqual([book(NUMBER), book('1.6.70')], [undefined, before]);
  for (const pc of [a, b, c]) pc.h.db.close();
});
