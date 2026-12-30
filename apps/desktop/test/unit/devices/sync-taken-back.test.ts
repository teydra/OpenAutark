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
import { CalendarRepo } from '../../../src/runtime/calendar/repo.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { authorFrom, pluginAuthor } from '../../../src/shared/model/external-contacts.ts';
import { hashOf } from '../../../src/runtime/devices/sync/feed.ts';
import type { Wire } from '../../../src/runtime/devices/sync/kinds/kind.ts';
import type { CalendarEvent } from '../../../src/shared/model/calendar.ts';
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

  test(`a to-do a plugin of her seat made for her, ${how} by her, goes from the company`, async () => {
    const { a, lena } = await start();
    const by = pluginAuthor('invoices', 'Invoices');
    const hers = todo(lena, 'Pay invoice 12', { createdBy: by });
    const kept = todo(lena, 'Keep the receipt', { createdBy: by });
    todo(a, 'Sign the contract', { createdBy: by });
    await settled();
    assert.deepEqual(titles(a), ['Keep the receipt', 'Pay invoice 12', 'Sign the contract']);
    a.h.db.run('UPDATE tasks SET created_by = ? WHERE id = ?', [authorFrom(by, TOM), kept.id]); // as the company holds it, a plugin of Tom's made it
    later(lena, () => { takeBack(lena, hers.id); takeBack(lena, kept.id); });
    await settled();
    assert.deepEqual(titles(a), ['Keep the receipt', 'Sign the contract']);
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

/** An appointment of the company for a to-do, as the calendar writes it. */
function talk(pc: Pc, taskId: string): void {
  const now = pc.h.clock.now();
  const event = { id: 'cal_talk', ownerId: 'company', kind: 'event', title: 'The talk', startAt: now, endAt: now + 3_600_000, sourceId: 'local', setBy: 'person', state: 'planned', createdBy: 'human', rev: 0, createdAt: now, updatedAt: now, taskId } as CalendarEvent;
  new CalendarRepo(pc.h.db).insert(event);
  pc.h.bus.emit('calendar.upserted', event);
}

test('what the company hung on a to-do she takes back stays with the company, on its own', async () => {
  const { net, a, lena } = await start();
  const slides = todo(lena, 'Prepare the slides');
  await settled();
  const under = a.h.tasks.create({ title: 'Check the numbers', assigneeKind: 'human', assigneeId: 'human', createdBy: 'human', parentId: slides.id });
  talk(a, slides.id);
  await settled();
  assert.ok(new CalendarRepo(lena.h.db).get('cal_talk'));
  later(lena, () => lena.h.tasks.remove(slides.id, 'human'));
  await back(net);
  assert.deepEqual(titles(a), ['Check the numbers']);
  assert.equal(a.h.db.get<{ up: string | null }>('SELECT parent_id AS up FROM tasks WHERE id = ?', [under.id])?.up, null);
  assert.equal(a.h.db.get<{ up: string | null }>("SELECT task_id AS up FROM calendar_events WHERE id = 'cal_talk'")?.up, null);
});

/** `title < the to-do it hangs on` of everything on a PC that hangs on one, and the bare title of what hangs on none. */
const tree = (pc: Pc): string[] => pc.h.db.all<{ line: string }>(
  "SELECT t.title || COALESCE(' < ' || up.title, '') AS line FROM tasks t LEFT JOIN tasks up ON up.id = t.parent_id ORDER BY 1").map((row) => row.line);
const under = (pc: Pc, title: string, parentId: string, more: { assigneeId?: string } = {}) => pc.h.tasks.create({ title, assigneeKind: 'human', createdBy: 'human', parentId, ...more });
const asksAgain = (pc: Pc, from: Pc): unknown => new KvRepo(pc.h.db).get<{ retry: unknown }>('sync.pos', from.id)?.retry;

test('a quest she makes private keeps its steps on her PC, the company keeps them on their own, and shared again it has them again', async () => {
  const { net, a, lena } = await start();
  const b = await office(net, a, lena);
  const quest = todo(lena, 'The fair');
  const stand = under(lena, 'Book the stand', quest.id);
  under(lena, 'Print the flyers', quest.id);
  await settled();
  const call = under(a, 'Call the printer', quest.id, { assigneeId: LENA });
  await settled();
  const whole = ['Book the stand < The fair', 'Call the printer < The fair', 'Print the flyers < The fair', 'The fair'];
  assert.deepEqual([a, b, lena].map(tree), [whole, whole, whole]);

  later(lena, () => lena.h.tasks.update(quest.id, { private: true }, 'human'));
  await back(net);
  const alone = ['Book the stand', 'Call the printer', 'Print the flyers'];
  assert.deepEqual([a, b, lena].map(tree), [alone, alone, whole]);

  later(a, () => a.h.tasks.update(call.id, { title: 'Call the print shop' }, 'human')); // a change on either side arrives, and moves nothing
  await settled();
  later(lena, () => lena.h.tasks.update(stand.id, { title: 'Book a big stand' }, 'human'));
  await settled();
  const extra = under(lena, 'Pack the car', quest.id); // a new one, shared under the private quest
  await back(net);
  await back(net);
  assert.deepEqual([a, b].map(tree), Array(2).fill(['Book a big stand', 'Call the print shop', 'Pack the car', 'Print the flyers']));
  const hers = ['Book a big stand < The fair', 'Call the print shop < The fair', 'Pack the car < The fair', 'Print the flyers < The fair', 'The fair'];
  assert.deepEqual(tree(lena), hers);
  assert.deepEqual([asksAgain(a, lena), asksAgain(b, lena), asksAgain(lena, a)], [[], [], []], 'nothing is asked for again and again');

  later(lena, () => lena.h.tasks.update(quest.id, { private: false }, 'human'));
  await back(net);
  assert.deepEqual([a, b, lena].map(tree), [hers, hers, hers]);
  later(a, () => a.h.tasks.update(extra.id, { parentId: null }, 'human')); // now the company knows the quest: what it takes out of it is out
  await back(net);
  assert.ok([a, b, lena].every((pc) => tree(pc).includes('Pack the car')));
  assert.equal(a.h.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM kv WHERE ns = 'sync.hung'")?.n, 0);
});

test('what she takes out of her private quest stays out of it when she shares it again', async () => {
  const { net, a, lena } = await start();
  const quest = todo(lena, 'The fair');
  const stand = under(lena, 'Book the stand', quest.id);
  await settled();
  later(lena, () => lena.h.tasks.update(quest.id, { private: true }, 'human'));
  await settled();
  later(lena, () => lena.h.tasks.update(stand.id, { parentId: null }, 'human'));
  await settled();
  later(lena, () => lena.h.tasks.update(quest.id, { private: false }, 'human'));
  await back(net);
  assert.deepEqual([a, lena].map(tree), [['Book the stand', 'The fair'], ['Book the stand', 'The fair']]);
});

for (const [what, change, title, status] of [
  ['renames', (pc: Pc, id: string) => pc.h.tasks.update(id, { title: 'Build a big stand' }, 'human'), 'Build a big stand', 'open'],
  ['finishes', (pc: Pc, id: string) => pc.h.tasks.finish(id, { status: 'done', summary: 'Built' }, 'human'), 'Build the stand', 'done'],
] as const) test(`a step someone else ${what} while she has its quest private is under it again once she shares it, with that change`, async () => {
  const { net, a, lena } = await start();
  person(a, TOM, 'Tom');
  const tom = makePc(net, 'dev_tom');
  joinToday(a, tom, TOM);
  await back(net);
  const quest = todo(lena, 'The fair');
  await settled();
  const step = under(a, 'Build the stand', quest.id, { assigneeId: TOM });
  await settled();
  const on = (pc: Pc) => { const row = pc.h.tasks.get(step.id); return row && [row.parentId ?? null, row.title, row.status]; };
  const was = on(a)!;
  assert.deepEqual([was[0], on(tom), on(lena)], [quest.id, was, was]);

  later(lena, () => lena.h.tasks.update(quest.id, { private: true }, 'human'));
  await back(net);
  assert.deepEqual([a, tom].map((pc) => on(pc)?.[0]), [null, null]);
  later(tom, () => change(tom, step.id)); // his row names no quest: the company took it away
  await back(net);
  const now = status === 'done' ? 'done' : was[2];
  assert.deepEqual([a, tom].map(on), [[null, title, now], [null, title, now]]);

  later(lena, () => lena.h.tasks.update(quest.id, { private: false }, 'human'));
  await back(net);
  await back(net);
  assert.deepEqual([a, tom, lena].map(on), Array(3).fill([quest.id, title, now]));
});

test('a step someone else moves under another to-do while she has its quest private stays there when she shares it again', async () => {
  const { net, a, lena } = await start();
  person(a, TOM, 'Tom');
  const tom = makePc(net, 'dev_tom');
  joinToday(a, tom, TOM);
  await back(net);
  const quest = todo(lena, 'The fair');
  const hall = todo(tom, 'The hall');
  await settled();
  const step = under(a, 'Build the stand', quest.id, { assigneeId: TOM });
  await settled();
  later(lena, () => lena.h.tasks.update(quest.id, { private: true }, 'human'));
  await back(net);
  later(tom, () => tom.h.tasks.update(step.id, { parentId: hall.id }, 'human'));
  await settled();
  later(tom, () => tom.h.tasks.update(step.id, { parentId: null }, 'human')); // and out of that one as well: it is on its own by his word
  await back(net);
  later(lena, () => lena.h.tasks.update(quest.id, { private: false }, 'human'));
  await back(net);
  assert.deepEqual([a, tom].map((pc) => pc.h.tasks.get(step.id)?.parentId ?? null), [null, null]);
});

/** Two PCs of the company, Lena's and Tom's, and her quest with a step of hers and one of his. */
async function twoOffices() {
  const { net, a, lena } = await start();
  const b = await office(net, a, lena);
  person(a, TOM, 'Tom');
  const tom = makePc(net, 'dev_tom');
  joinToday(a, tom, TOM); // linked with the first PC only: the second hears of his changes there
  await back(net);
  const quest = todo(lena, 'The fair');
  const hers = under(lena, 'Book the stand', quest.id);
  await settled();
  const his = under(a, 'Build the stand', quest.id, { assigneeId: TOM });
  await back(net);
  const share = async (on: boolean): Promise<void> => { later(lena, () => lena.h.tasks.update(quest.id, { private: !on }, 'human')); await back(net); await back(net); };
  const waiting = (pc: Pc): string[] => pc.h.db.all<{ key: string }>("SELECT key FROM kv WHERE ns = 'sync.hung' ORDER BY key").map((row) => row.key);
  return { net, a, b, lena, tom, quest, hers, his, share, waiting };
}
const WHOLE = ['Book the stand < The fair', 'Build the stand < The fair', 'The fair'];

test('what she takes out of her private quest stays out of it on both PCs of the company, also on the one that hears it from the other', async () => {
  const { net, a, b, lena, hers, his, share, waiting } = await twoOffices();
  assert.deepEqual([a, b].map(tree), [WHOLE, WHOLE]);
  await share(false);
  assert.deepEqual([a, b].map(waiting), Array(2).fill([`tasks/${hers.id}`, `tasks/${his.id}`].sort()));
  net.part(b, lena);
  later(lena, () => lena.h.tasks.update(hers.id, { parentId: null }, 'human'));
  await back(net);
  assert.deepEqual([a, b].map(waiting), Array(2).fill([`tasks/${his.id}`]));
  net.together(b, lena);
  await share(true);
  assert.deepEqual([a, b, lena].map(tree), Array(3).fill(['Book the stand', 'Build the stand < The fair', 'The fair']));
});

test('a step someone else moves away and out again stays out of her quest on both PCs of the company, also on the one his PC is not linked with', async () => {
  const { net, a, b, tom, his, share } = await twoOffices();
  const hall = todo(tom, 'The hall');
  await settled();
  await share(false);
  for (const parentId of [hall.id, null]) {
    later(tom, () => tom.h.tasks.update(his.id, { parentId }, 'human'));
    await back(net);
  }
  await share(true);
  assert.deepEqual([a, b, tom].map((pc) => pc.h.tasks.get(his.id)?.parentId ?? null), [null, null, null]);
});

test('a step only renamed while its quest is private is under it again on both PCs of the company', async () => {
  const { net, a, b, lena, tom, hers, his, share } = await twoOffices();
  await share(false);
  net.part(b, lena);
  later(tom, () => tom.h.tasks.update(his.id, { title: 'Build a big stand' }, 'human'));
  later(lena, () => lena.h.tasks.update(hers.id, { title: 'Book a big stand' }, 'human'));
  await back(net);
  assert.deepEqual([a, b].map(tree), Array(2).fill(['Book a big stand', 'Build a big stand']));
  net.together(b, lena);
  await share(true);
  assert.deepEqual([a, b, lena].map(tree), Array(3).fill(['Book a big stand < The fair', 'Build a big stand < The fair', 'The fair']));
});

test('a step she renamed is under her quest again also when the PC of the company that heard it from her is away as she shares it', async () => {
  const { net, a, b, lena, hers, share } = await twoOffices();
  await share(false);
  net.part(b, lena);
  later(lena, () => lena.h.tasks.update(hers.id, { title: 'Book a big stand' }, 'human'));
  await back(net);
  net.together(b, lena);
  net.part(a, b);
  net.part(a, lena);
  await share(true);
  assert.ok(tree(b).includes('Book a big stand < The fair'), tree(b).join(', '));
});

test('what she takes out stays out also when the company renames it before its other PC hears of that', async () => {
  const { net, a, b, lena, hers, share } = await twoOffices();
  await share(false);
  net.part(b, lena);
  net.part(a, b);
  later(lena, () => lena.h.tasks.update(hers.id, { parentId: null }, 'human'));
  await back(net);
  later(a, () => a.h.tasks.update(hers.id, { title: 'Book a small stand' }, 'human'));
  net.together(a, b);
  await back(net);
  net.together(b, lena);
  await share(true);
  assert.deepEqual([a, b, lena].map(tree), Array(3).fill(['Book a small stand', 'Build the stand < The fair', 'The fair']));
});

test('what she takes out of a private quest from before ids named a PC stays out of it when she shares it', async () => {
  const { net, a, lena } = await start();
  const quest = todo(lena, 'The fair', { private: true });
  lena.h.db.run("UPDATE tasks SET id = 'task_fair' WHERE id = ?", [quest.id]);
  const stand = under(lena, 'Book the stand', 'task_fair');
  await settled();
  assert.deepEqual(tree(a), ['Book the stand']);
  later(lena, () => lena.h.tasks.update(stand.id, { parentId: null }, 'human'));
  await settled();
  assert.equal(new KvRepo(a.h.db).has('sync.hung', `tasks/${stand.id}`), false);
});

test('her change of a step reaches the company also when she made its quest private right before or after it, offline', async () => {
  for (const order of [['quest', 'step'], ['step', 'quest']]) {
    const { net, a, lena } = await start();
    const quest = todo(lena, 'The fair');
    under(lena, 'Call the printer', quest.id);
    under(lena, 'Print the flyers', quest.id);
    const stand = under(lena, 'Book the stand', quest.id); // the last to be let go at the company
    await settled();
    net.part(a, lena);
    for (const what of order) later(lena, () => (what === 'quest' ? lena.h.tasks.update(quest.id, { private: true }, 'human') : lena.h.tasks.update(stand.id, { title: 'Book a big stand' }, 'human')));
    a.h.clock.advance(5 * 60_000);
    net.together(a, lena);
    await back(net);
    assert.deepEqual([a, lena].map(tree), [['Book a big stand', 'Call the printer', 'Print the flyers'], ['Book a big stand < The fair', 'Call the printer < The fair', 'Print the flyers < The fair', 'The fair']], order.join(', '));
  }
});

test('on her other PC the steps stay under the quest she made private as well', async () => {
  const { net, a, lena } = await start();
  const second = await secondSeat(net, a, lena);
  const quest = todo(lena, 'The fair');
  under(lena, 'Book the stand', quest.id);
  await settled();
  const whole = ['Book the stand < The fair', 'The fair'];
  assert.deepEqual([a, lena, second].map(tree), [whole, whole, whole]);
  later(lena, () => lena.h.tasks.update(quest.id, { private: true }, 'human'));
  await back(net);
  assert.deepEqual([a, lena, second].map(tree), [['Book the stand'], whole, whole]);
});

/** All that went to a PC since then, as text. */
const wentTo = (net: Net, pc: Pc, since: number): string => JSON.stringify(net.calls.slice(since).filter((call) => call.to === pc.id));

for (const who of ['Tom', 'the company'] as const) for (const away of [false, true]) {
  test(`a step ${who} takes out of her quest, or moves to another, goes from her PC and comes back with the step${away ? ' (her PC was away)' : ''}`, async () => {
    const { net, a, b, lena, tom, quest, his } = await twoOffices();
    const hall = todo(tom, 'The hall');
    await back(net);
    const pc = who === 'Tom' ? tom : a;
    for (const parentId of [null, hall.id]) {
      assert.deepEqual(tree(lena), WHOLE);
      const since = net.calls.length;
      if (away) { net.part(a, lena); net.part(b, lena); }
      later(pc, () => pc.h.tasks.update(his.id, { parentId, title: 'Build it at the lake' }, 'human'));
      await settled();
      if (away) { net.together(a, lena); net.together(b, lena); }
      await back(net);
      assert.deepEqual(tree(lena), ['Book the stand < The fair', 'The fair']);
      later(pc, () => pc.h.tasks.update(his.id, { title: 'Build it at the river' }, 'human')); // no more of it reaches her
      await back(net);
      assert.deepEqual(tree(lena), ['Book the stand < The fair', 'The fair']);
      assert.ok(wentTo(net, lena, since).includes(his.id), 'its removal is seen here');
      assert.doesNotMatch(wentTo(net, lena, since), /lake|river|The hall/);
      assert.deepEqual([a, b, tom].map((one) => one.h.tasks.get(his.id)?.parentId ?? null), Array(3).fill(parentId), 'the step itself stays');
      later(pc, () => pc.h.tasks.update(his.id, { parentId: quest.id, title: 'Build the stand' }, 'human'));
      await back(net);
    }
    assert.deepEqual(tree(lena), WHOLE);
  });
}

test('her own step taken out of her quest stays on her PC, and of a to-do she never had she hears nothing', async () => {
  const { net, a, lena, hers } = await twoOffices();
  const since = net.calls.length;
  const other = a.h.tasks.create({ title: 'Order the chairs', assigneeKind: 'human', createdBy: 'human', assigneeId: TOM });
  later(a, () => a.h.tasks.update(hers.id, { parentId: null }, 'human'));
  await back(net);
  later(a, () => a.h.tasks.update(other.id, { title: 'Order the tables' }, 'human'));
  await back(net);
  assert.deepEqual(tree(lena), ['Book the stand', 'Build the stand < The fair', 'The fair']);
  assert.ok(!wentTo(net, lena, since).includes(other.id));
});

test('a step the company changes while her quest is private stays under it on her PC', async () => {
  const { net, a, lena, his, share } = await twoOffices();
  await share(false);
  later(a, () => a.h.tasks.update(his.id, { title: 'Build a big stand' }, 'human'));
  await back(net);
  assert.ok(tree(lena).some((line) => line.endsWith('stand < The fair') && line.startsWith('Build')), tree(lena).join(', '));
  await share(true);
  assert.deepEqual(tree(lena), ['Book the stand < The fair', 'Build a big stand < The fair', 'The fair']);
});

test('a step taken out goes from both PCs of hers', async () => {
  const { net, a, lena } = await start();
  person(a, TOM, 'Tom');
  const second = await secondSeat(net, a, lena);
  const quest = todo(lena, 'The fair');
  await settled();
  const his = under(a, 'Build the stand', quest.id, { assigneeId: TOM });
  await back(net);
  assert.deepEqual([lena, second].map(tree), Array(2).fill(['Build the stand < The fair', 'The fair']));
  later(a, () => a.h.tasks.update(his.id, { parentId: null }, 'human'));
  await back(net);
  assert.deepEqual([a, lena, second].map(tree), [['Build the stand', 'The fair'], ['The fair'], ['The fair']]);
});

test('an appointment of the company for a to-do she made private stays with it on her PC, and is for it again at the company once she shares it', async () => {
  const { net, a, lena } = await start();
  const slides = todo(lena, 'Prepare the slides');
  await settled();
  talk(a, slides.id);
  await settled();
  const on = (pc: Pc) => pc.h.db.get<{ up: string | null }>("SELECT task_id AS up FROM calendar_events WHERE id = 'cal_talk'")?.up;
  assert.deepEqual([on(a), on(lena)], [slides.id, slides.id]);
  later(lena, () => lena.h.tasks.update(slides.id, { private: true }, 'human'));
  await back(net);
  assert.deepEqual([on(a), on(lena)], [null, slides.id]);
  later(lena, () => lena.h.tasks.update(slides.id, { private: false }, 'human'));
  await back(net);
  assert.deepEqual([on(a), on(lena)], [slides.id, slides.id]);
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

// Whichever of the two updates first: her PC's list has a new id with the new app; the company's PC reads the list again when
// its own place in it carries no mark of the new app (position.ts `back`).
for (const [which, older] of [
  ['her PC had it as well', "replace(value, '.back', '.areas')"], ['her PC had the new one already', "json_remove(value, '$.back')"],
] as const) test(`what she took back while an app before this one kept it at the company goes with the first link-up after the update (${which})`, async () => {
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
  a.h.db.run(`UPDATE kv SET value = ${older} WHERE ns = 'sync.pos' AND key = ?`, [lena.id]);
  a.restart();
  assert.deepEqual(titles(a), ['Book the room', 'Prepare the slides']);
  await back(net);
  assert.deepEqual([titles(a), titles(lena)], [[], ['Book the room']]);
  assert.equal(new KvRepo(a.h.db).get<{ back?: true }>('sync.pos', lena.id)?.back, true, 'once');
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
