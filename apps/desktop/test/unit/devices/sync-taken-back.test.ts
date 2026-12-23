// A member's PC that is only their seat takes a to-do of the person's own back from their company (devices/sync/access.ts
// outgoing, wentThere, ownerOf; apply.ts): deleted or made private there, it goes from the company's PCs, and none of its
// words travel any more; shared again, it is there again. The company's own tasks go only when the company removes them,
// whatever a member's PC says.
// Owns: these assertions. Never: how a to-do gets to the company (sync-employee-b078.test.ts), a real channel.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { hashOf } from '../../../src/runtime/devices/sync/feed.ts';
import type { Wire } from '../../../src/runtime/devices/sync/kinds/kind.ts';
import { joinToday, link, makePc, Net, record, relink, settle, unitsIn, type Pc } from './sync-net.ts';

const LENA = 'per_lena000001';
const TOM = 'per_tom0000001';
const WEEK = 7 * 24 * 60 * 60_000;
const settled = async (): Promise<void> => { for (let i = 0; i < 4; i++) await settle(); };
const todo = (pc: Pc, title: string, more: { private?: boolean; createdBy?: string } = {}) => pc.h.tasks.create({ title, assigneeKind: 'human', createdBy: 'human', ...more });
const titles = (pc: Pc): string[] => pc.h.db.all<{ title: string }>('SELECT title FROM tasks ORDER BY title').map((row) => row.title);
const back = async (net: Net): Promise<void> => { relink(net); await settled(); };
/** A change on a PC some time later. */
const later = (pc: Pc, change: () => unknown): void => { pc.h.clock.advance(60_000); change(); };
/** Three changes at the company, so that its version is above the one a member's PC makes next. */
const renamed = (pc: Pc, id: string): void => { for (const title of ['Prepare all slides', 'Prepare all the slides', 'Prepare every slide']) later(pc, () => pc.h.tasks.update(id, { title }, 'human')); };
const person = (pc: Pc, id: string, name: string): void => { pc.h.db.run("INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, ?, 'active', 0, 0)", [id, name]); };

/** The company Lena joins today with a PC that is only her seat. */
async function start(): Promise<{ net: Net; a: Pc; lena: Pc }> {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  person(a, LENA, 'Lena');
  a.h.db.run("INSERT INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES ('ag_boss', 'Boss', '{}', 'human', 500, 500)");
  a.h.clock.advance(WEEK);
  const lena = makePc(net, 'dev_lena');
  lena.h.clock.advance(60_000);
  joinToday(a, lena, LENA);
  await back(net);
  lena.h.clock.advance(60_000);
  return { net, a, lena };
}
/** A second PC of the company, linked with the first and with Lena's. */
async function office(net: Net, a: Pc, lena: Pc): Promise<Pc> {
  const b = makePc(net, 'dev_b');
  b.h.clock.advance(WEEK);
  link(a, b);
  b.numbers.know({ list: 'devices', entry: lena.device });
  b.repo.upsert(record(lena.id, { personId: LENA }));
  lena.numbers.know({ list: 'devices', entry: b.device });
  lena.repo.upsert(record(b.id, { joinedAs: 'employee' }));
  await back(net);
  return b;
}
/** Her second PC, added from her first, only her seat as well. */
async function secondSeat(net: Net, a: Pc, first: Pc): Promise<Pc> {
  const second = makePc(net, 'dev_second');
  second.h.clock.advance(WEEK);
  joinToday(a, second, LENA, { by: first, mine: [first] });
  link(first, second);
  first.h.db.run('UPDATE devices SET n = ?, user_n = ?, added_by = ?, added_at = ? WHERE id = ?', [second.device.n, second.device.user, first.device.n, second.h.clock.now(), second.id]);
  await back(net);
  second.h.clock.advance(60_000);
  return second;
}

const WAYS = [
  ['deleted', (pc: Pc, id: string) => pc.h.tasks.remove(id, 'human'), []],
  ['made private', (pc: Pc, id: string) => pc.h.tasks.update(id, { private: true, title: 'See the doctor' }, 'human'), ['See the doctor']],
] as const;

for (const [how, takeBack, left] of WAYS) {
  test(`a to-do ${how} on her seat goes from the company, and only the removal travels`, async () => {
    const { net, a, lena } = await start();
    const slides = todo(lena, 'Prepare the slides');
    todo(lena, 'Book the room');
    await settled();
    assert.deepEqual(titles(a), ['Book the room', 'Prepare the slides']);
    const mark = net.calls.length;
    later(lena, () => takeBack(lena, slides.id));
    await settled();
    assert.deepEqual(titles(a), ['Book the room']);
    assert.doesNotMatch(JSON.stringify(net.calls.slice(mark).filter((call) => call.from === lena.id)), /slides|doctor/);
    await back(net);
    assert.deepEqual([titles(a), titles(lena)], [['Book the room'], ['Book the room', ...left]], 'on her PC it is as she left it');
  });

  test(`a to-do ${how} while her PC was offline goes at the next link-up, over a change made at the company meanwhile, and a second time does nothing`, async () => {
    const { net, a, lena } = await start();
    const slides = todo(lena, 'Prepare the slides');
    await settled();
    net.part(a, lena);
    later(lena, () => takeBack(lena, slides.id));
    renamed(a, slides.id);
    assert.ok(a.sync.core.feed.get('tasks', slides.id)!.l > lena.sync.core.feed.get('tasks', slides.id)!.l, 'the company\'s change is the newer one');
    net.together(a, lena);
    await back(net);
    assert.deepEqual([titles(a), titles(lena)], [[], left]);
    const { l, at } = lena.sync.core.feed.get('tasks', slides.id)!;
    await a.sync.receive([{ k: 'tasks', id: slides.id, l, at, by: lena.id, s: null }], lena.id);
    await back(net);
    assert.deepEqual([titles(a), titles(lena)], [[], left]);
  });

  for (const first of ['dev_a', 'dev_b']) {
    test(`a to-do ${how} on her seat goes from both PCs of the company, also from one that was away and changed it (${first} asks first)`, async () => {
      const { net, a, lena } = await start();
      const b = await office(net, a, lena);
      const slides = todo(lena, 'Prepare the slides');
      await settled();
      assert.deepEqual([titles(a), titles(b)], [['Prepare the slides'], ['Prepare the slides']]);
      net.part(a, b);
      net.part(b, lena);
      renamed(b, slides.id);
      later(lena, () => takeBack(lena, slides.id));
      await settled();
      assert.deepEqual([titles(a), titles(b)], [[], ['Prepare every slide']]);
      net.together(a, b);
      const [asks, other] = first === 'dev_a' ? [a, b] : [b, a];
      await asks.sync.catchUp(other.id);
      await back(net);
      assert.deepEqual([titles(a), titles(b), titles(lena)], [[], [], left]);
    });
  }

  test(`a to-do ${how} while her PC was offline stays so there when it is the first to ask, whatever the company changed`, async () => {
    const { net, a, lena } = await start();
    const slides = todo(lena, 'Prepare the slides');
    await settled();
    net.part(a, lena);
    later(lena, () => takeBack(lena, slides.id));
    renamed(a, slides.id);
    net.together(a, lena);
    net.apart.add(`${a.id}|${lena.id}`); // the company's PC cannot ask yet, so it does not know
    const page = net.calls.length;
    await lena.sync.catchUp(a.id);
    const came = net.calls.slice(page).filter((call) => call.to === lena.id && call.method === 'rows').flatMap((call) => unitsIn(call, 'tasks'));
    assert.deepEqual(came.map((row) => row?.title), ['Prepare every slide']);
    assert.deepEqual([titles(a), titles(lena)], [['Prepare every slide'], left]);
    net.together(a, lena);
    await back(net);
    assert.deepEqual([titles(a), titles(lena)], [[], left]);
  });

  test(`a to-do ${how} on her seat goes from whichever PC of the company is there`, async () => {
    for (const there of [0, 1]) {
      const { net, a, lena } = await start();
      const offices = [a, await office(net, a, lena)];
      const slides = todo(lena, 'Prepare the slides');
      await settled();
      const [on, off] = [offices[there], offices[1 - there]];
      net.part(on, off);
      net.part(off, lena);
      later(lena, () => takeBack(lena, slides.id));
      await settled();
      assert.deepEqual([titles(on), titles(off)], [[], ['Prepare the slides']]);
    }
  });

  test(`a to-do of one of her PCs, ${how} on her other one, goes from the company and is on both of hers as she left it`, async () => {
    const { net, a, lena } = await start();
    const second = await secondSeat(net, a, lena);
    const slides = todo(lena, 'Prepare the slides');
    await settled();
    assert.deepEqual([a, second].map(titles), [['Prepare the slides'], ['Prepare the slides']]);
    net.part(lena, second); // they hear of each other through the company only
    const mark = net.calls.length;
    later(second, () => takeBack(second, slides.id));
    await settled();
    assert.deepEqual(titles(a), []);
    net.together(lena, second);
    await back(net);
    assert.deepEqual([a, lena, second].map(titles), [[], left, left]);
    assert.doesNotMatch(JSON.stringify(net.calls.slice(mark).filter((call) => call.to === a.id && call.method === 'rows')), /doctor/);
  });
}

test('a to-do she shares again reaches the company again, and its later changes follow', async () => {
  const { net, a, lena } = await start();
  const b = await office(net, a, lena);
  const slides = todo(lena, 'Prepare the slides');
  await settled();
  net.part(b, lena);
  for (let round = 0; round < 2; round++) {
    net.part(a, lena);
    renamed(a, slides.id);
    later(lena, () => lena.h.tasks.update(slides.id, { private: true }, 'human'));
    net.together(a, lena);
    await back(net);
    assert.deepEqual([titles(a), titles(b)], [[], []]);
    later(lena, () => lena.h.tasks.update(slides.id, { private: false, title: `Slides ${round}` }, 'human'));
    await settled();
    assert.deepEqual([titles(a), titles(b)], [[`Slides ${round}`], [`Slides ${round}`]]);
    later(lena, () => lena.h.tasks.update(slides.id, { title: `Slides ${round}, short` }, 'human'));
    await settled();
    assert.deepEqual([titles(a), titles(b)], [[`Slides ${round}, short`], [`Slides ${round}, short`]]);
  }
  net.together(b, lena);
  later(a, () => a.h.tasks.update(slides.id, { title: 'Slides for Monday' }, 'human'));
  await back(net);
  assert.deepEqual(titles(lena), ['Slides for Monday'], 'the company\'s changes reach her again');
  later(lena, () => lena.h.tasks.finish(slides.id, { status: 'done', summary: 'Sent' }, 'human'));
  await settled();
  assert.deepEqual([a, b].map((pc) => pc.h.tasks.get(slides.id)?.status), ['done', 'done']);
});

test('a to-do she shares again counts over a change made at the company meanwhile, also when her PC fetched nothing from there in between', async () => {
  const { net, a, lena } = await start();
  const slides = todo(lena, 'Prepare the slides');
  await settled();
  const sent = net.calls.flatMap((call) => (call.from === lena.id && call.method === 'rows' ? (call.params as { rows: Wire[] }).rows : [])).findLast((row) => row.id === slides.id)!;
  net.part(a, lena);
  renamed(a, slides.id);
  /** What her PC says of it now, as the company's PC would fetch it. */
  const says = async (title: string | undefined): Promise<void> => {
    later(lena, () => lena.h.tasks.update(slides.id, title ? { private: false, title } : { private: true }, 'human'));
    const { l, at, by } = lena.sync.core.feed.get('tasks', slides.id)!;
    assert.ok(l <= a.sync.core.feed.get('tasks', slides.id)!.l, 'by the count alone the company\'s would be the newer one');
    await a.sync.receive([{ ...sent, l, at, by, s: title ? { ...sent.s, title, updated_at: at } : null }], lena.id);
  };
  for (const [title, there] of [[undefined, []], ['Slides', ['Slides']], ['Slides, short', ['Slides, short']]] as const) {
    await says(title);
    assert.deepEqual(titles(a), there);
  }
});

test('the company\'s own task never goes because a member\'s PC says so', async () => {
  const { net, a, lena } = await start();
  const theirs = a.h.tasks.create({ title: 'Call the client', assigneeKind: 'human', assigneeId: LENA, createdBy: 'human' });
  const mine = todo(lena, 'Prepare the slides');
  const agents = todo(lena, 'Send the offer', { createdBy: 'ag_boss' }); // an agent of the company made it for her, on her PC
  const desk = a.h.tasks.create({ title: 'Book the desk', assigneeKind: 'human', assigneeId: LENA, createdBy: LENA }); // her own, made at the company's PC
  await settled();
  const all = ['Book the desk', 'Call the client', 'Prepare the slides', 'Send the offer'];
  assert.deepEqual([titles(a), titles(lena)], [all, all]);
  for (const task of [theirs, agents, desk]) later(lena, () => lena.h.tasks.remove(task.id, 'human'));
  await back(net);
  assert.deepEqual(titles(a), all, 'she deletes her copy');
  const says = (id: string, by: string) => a.sync.receive([{ k: 'tasks', id, l: 1e6, at: a.h.clock.now() + WEEK, by, s: null }], lena.id);
  for (const by of [lena.id, a.id, 'dev_nobody', '']) for (const task of [theirs, agents, desk]) await says(task.id, by);
  for (const by of [a.id, 'dev_nobody', '']) await says(mine.id, by); // her own, but not said by a PC of hers
  await settled();
  assert.deepEqual(titles(a), all);
  a.h.tasks.remove(theirs.id, 'human');
  await settled();
  assert.deepEqual(titles(a), ['Book the desk', 'Prepare the slides', 'Send the offer'], 'the company removes its own');
});

test('nobody else\'s PC takes a to-do of hers from the company, nor does hers one the company gave to someone else', async () => {
  const { net, a, lena } = await start();
  person(a, TOM, 'Tom');
  const tom = makePc(net, 'dev_tom');
  joinToday(a, tom, TOM);
  const [slides, badge] = [todo(lena, 'Prepare the slides'), todo(lena, 'Order the badge')];
  await back(net);
  const removal = (id: string, by: string) => ({ k: 'tasks', id, l: 1e6, at: a.h.clock.now() + WEEK, by, s: null });
  for (const pc of [lena, tom]) await a.sync.receive([removal(slides.id, pc.id)], tom.id);
  a.h.db.run('UPDATE tasks SET assignee_id = ? WHERE id = ?', [TOM, badge.id]);
  await a.sync.receive([removal(badge.id, lena.id)], lena.id);
  assert.deepEqual(titles(a), ['Order the badge', 'Prepare the slides']);
});

test('what the company hung on a to-do she takes back stays with the company, on its own', async () => {
  const { net, a, lena } = await start();
  const slides = todo(lena, 'Prepare the slides');
  await settled();
  const under = a.h.tasks.create({ title: 'Check the numbers', assigneeKind: 'human', assigneeId: 'human', createdBy: 'human', parentId: slides.id });
  a.h.db.run(`INSERT INTO calendar_events (id, owner_id, kind, title, start_at, end_at, task_id, set_by, created_by, created_at, updated_at) VALUES ('cal_talk', 'company', 'event', 'The talk', 1, 2, ?, 'person', 'human', 1, 1)`, [slides.id]);
  await settled();
  later(lena, () => lena.h.tasks.remove(slides.id, 'human'));
  await back(net);
  assert.deepEqual(titles(a), ['Check the numbers']);
  assert.equal(a.h.db.get<{ up: string | null }>('SELECT parent_id AS up FROM tasks WHERE id = ?', [under.id])?.up, null);
  assert.equal(a.h.db.get<{ up: string | null }>("SELECT task_id AS up FROM calendar_events WHERE id = 'cal_talk'")?.up, null);
});

test('a to-do that rested as private work before she shared it leaves nothing at the company when she deletes it', async (t) => {
  const { net, a, lena } = await start();
  const data = mkdtempSync(join(tmpdir(), 'autark-areas-'));
  t.after(() => rmSync(data, { force: true, recursive: true }));
  a.h.services.paths = { data } as typeof a.h.services.paths; // where the company's PC keeps what it only passes on
  const slides = todo(lena, 'Prepare the slides', { private: true });
  await settled();
  const area = `${hashOf(LENA)}/tasks/${slides.id}`;
  assert.equal(a.sync.core.feed.get('area', area)?.gone, false);
  later(lena, () => lena.h.tasks.update(slides.id, { private: false }, 'human'));
  await settled();
  assert.deepEqual(titles(a), ['Prepare the slides']);
  later(lena, () => lena.h.tasks.remove(slides.id, 'human'));
  await back(net);
  assert.deepEqual(titles(a), []);
  assert.equal(a.sync.core.feed.get('area', area)?.gone, true);
});

test('that her PC held a company of her own stays known after what showed it was deleted', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  person(a, LENA, 'Lena');
  a.h.clock.advance(WEEK);
  const lena = makePc(net, 'dev_lena');
  const old = todo(lena, 'Pick up the prescription');
  lena.h.clock.advance(WEEK);
  joinToday(a, lena, LENA);
  await back(net);
  todo(lena, 'Call the bank');
  await settled();
  assert.equal(new KvRepo(lena.h.db).has('sync.own_company', 'held'), true);
  lena.h.tasks.remove(old.id, 'human');
  lena.restart();
  await back(net);
  later(lena, () => todo(lena, 'Dentist'));
  await back(net);
  assert.deepEqual(titles(a), []);
});

test('what she took back while an app before this one kept it from the company goes with the first link-up after the update', async () => {
  const { net, a, lena } = await start();
  const [slides, room] = [todo(lena, 'Prepare the slides'), todo(lena, 'Book the room')];
  await settled();
  const kept = [slides, room].map((task) => a.h.db.get<Record<string, unknown>>('SELECT * FROM tasks WHERE id = ?', [task.id])!);
  const lines = [slides, room].map((task) => a.sync.core.feed.get('tasks', task.id)!);
  later(lena, () => { lena.h.tasks.remove(slides.id, 'human'); lena.h.tasks.update(room.id, { private: true }, 'human'); });
  await settled();
  // As that app left it: both still at the company, whose place in her PC's list is past the two changes.
  for (const [i, row] of kept.entries()) {
    a.h.db.run(`INSERT INTO tasks (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`, Object.values(row) as never[]);
    a.sync.core.feed.put('tasks', String(row.id), lines[i]);
  }
  const places = a.h.db.all<{ value: string }>("SELECT value FROM kv WHERE ns = 'sync.pos' AND key = ?", [lena.id]);
  assert.match(places[0].value, /\.back/);
  a.h.db.run("UPDATE kv SET value = replace(value, '.back', '.areas') WHERE ns = 'sync.pos' AND key = ?", [lena.id]);
  a.restart();
  assert.deepEqual(titles(a), ['Book the room', 'Prepare the slides']);
  await back(net);
  assert.deepEqual([titles(a), titles(lena)], [[], ['Book the room']]);
});

for (const [name, off] of [['ahead of', -1], ['behind', 1]] as const) {
  test(`with her clock an hour ${name} the company's, a to-do from just before she joined still makes that company hers, and one from after it is work`, async () => {
    for (const held of [true, false]) {
      const net = new Net();
      const a = makePc(net, 'dev_a');
      person(a, LENA, 'Lena');
      a.h.clock.advance(WEEK);
      const lena = makePc(net, 'dev_lena');
      lena.h.clock.advance(WEEK);
      if (held) todo(lena, 'Pick up the prescription');
      lena.h.clock.advance(60_000);
      joinToday(a, lena, LENA, { at: lena.h.clock.now() + off * 60 * 60_000 });
      await back(net);
      later(lena, () => todo(lena, 'Book the room'));
      await settled();
      assert.deepEqual(titles(a), held ? [] : ['Book the room']);
    }
  });
}
