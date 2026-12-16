// Offers (task 3.1.176): every card Autark shows by itself goes through runtime/offers/offers.ts – never under an answer,
// one a day, never two stacked, each once.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { offerMoment, QUIET_MS } from '../../../src/runtime/offers/offers.ts';
import { isStarTodo, starOpenAutark, starState, startStar } from '../../../src/runtime/github/star.ts';
import { startFirstAnswer } from '../../../src/runtime/onboarding/first-answer.ts';
import { PromptTemplates } from '../../../src/runtime/context/templates.ts';
import { HandlerTable } from '../../../src/runtime/rpc/table.ts';
import { register as registerChats } from '../../../src/runtime/rpc/handlers/chats.ts';
import { register as registerSystem } from '../../../src/runtime/rpc/handlers/system.ts';
import { findOrCreateDirect } from '../../../src/runtime/chat/direct.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { readRow, TABLE } from '../../../src/runtime/devices/sync/tables.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { STAR_BLOCK_ID } from '../../../src/shared/model/github.ts';
import { agent } from '../chat/harness.ts';
import { link, makePc, Net, settle } from '../devices/sync-net.ts';
import { withSettings } from '../devices/sync-kinds-rig.ts';
import { OWNER, PHONE, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';

const RESOURCES = path.resolve(import.meta.dirname, '../../../resources');
const DAY = 24 * 60 * 60_000;

function setup(t: { after(fn: () => void): void }, options: { listen?: boolean; managerId?: string } = {}) {
  const table = new HandlerTable();
  registerChats(table);
  registerSystem(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  const s = f.services;
  Object.assign(s, { prompts: new PromptTemplates(() => path.join(RESOURCES, 'prompts')) });
  const managerId = options.managerId ?? 'ag_boss';
  f.org.add(agent(managerId, 'Boss', { mode: 'manager', template: 'manager' }));
  s.settings.update({ onboarding: { completed: true, step: 'done' }, profile: { language: 'en' } });
  const chat = findOrCreateDirect(s, HUMAN_ID, managerId, { createdBy: HUMAN_ID });
  if (options.listen !== false) t.after(startFirstAnswer(s, () => undefined));
  const say = (body: string) => s.chats.send({ conversationId: chat, body, authorId: HUMAN_ID, authorKind: 'human', deliver: false });
  const reply = (body = 'The appointment is on Tuesday at 9.') => s.chats.send({ conversationId: chat, body, authorId: managerId, authorKind: 'agent', runId: 'run_1' });
  const later = (ms = QUIET_MS + 1) => f.clock.advance(ms);
  const cards = () => s.chats.messages(chat).filter((message) => message.body.includes('```ui'));
  /** The person asks, the Manager answers, and time passes: the usual state when the app is opened next. */
  const answered = () => { say('When is my doctor\'s appointment?'); reply(); later(); };
  return { ...f, s, chat, say, reply, later, cards, answered };
}

test('an answer posts no card, and none comes while it is fresh', (t) => {
  const f = setup(t);
  f.say('When is my doctor\'s appointment?');
  f.reply();
  assert.equal(offerMoment(f.s), undefined);
  f.later(QUIET_MS - 1000);
  assert.equal(offerMoment(f.s), undefined, 'the answer has only just landed');
  assert.equal(f.cards().length, 0);
  f.later(2000);
  assert.equal(offerMoment(f.s), 'browser-passwords');
  assert.equal(f.cards().length, 1);
  assert.equal(f.cards()[0].body.match(/```ui/g)?.length, 1, 'one card in the line, never two');
  assert.equal(f.cards()[0].runId, undefined, 'its own line, part of no turn');
});

test('nothing before a first answer, and nothing while somebody works', (t) => {
  const f = setup(t);
  f.say('Hello');
  f.later();
  assert.equal(offerMoment(f.s), undefined, 'no answer yet');
  f.answered();
  f.dispatcher.active = [{ agentId: 'ag_boss' } as never];
  assert.equal(offerMoment(f.s), undefined, 'a run is working');
  f.dispatcher.active = [];
  assert.equal(offerMoment(f.s), 'browser-passwords');
});

test('one a day, never under an unanswered card, each once; the star card becomes the person\'s to-do', (t) => {
  const f = setup(t);
  f.answered();
  assert.equal(offerMoment(f.s), 'browser-passwords');
  f.later();
  assert.equal(offerMoment(f.s), undefined, 'the same day');
  f.later(DAY);
  assert.equal(offerMoment(f.s), undefined, 'the password card is still the newest line: no second card under it');
  f.say('No, skip passwords');
  f.later();
  assert.equal(offerMoment(f.s), 'github-star');
  assert.equal(f.tasks.list().filter(isStarTodo).length, 1);
  f.say('later');
  f.later(2 * DAY);
  assert.equal(offerMoment(f.s), undefined, 'nothing is asked twice');
  assert.equal(f.cards().length, 2);
  assert.equal(f.tasks.list().filter(isStarTodo).length, 1);
});

test('one star card across a restart and takeover, even after the task and message are deleted', async (t) => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  for (const pc of [a, b]) {
    withSettings(pc, { onboarding: { completed: true, step: 'done' } });
    pc.h.services.prompts = new PromptTemplates(() => path.join(RESOURCES, 'prompts'));
    pc.h.org.add(agent('ag_boss', 'Boss', { mode: 'manager', template: 'manager' }));
    pc.restart();
    t.after(() => pc.detach());
  }
  const s = a.h.services;
  const chat = findOrCreateDirect(s, HUMAN_ID, 'ag_boss', { createdBy: HUMAN_ID });
  t.after(startFirstAnswer(s, () => undefined));
  t.after(startStar(s, { token: async () => 'test', fetch: async () => new Response(null, { status: 204 }) }));
  const say = (body: string) => s.chats.send({ conversationId: chat, body, authorId: HUMAN_ID, authorKind: 'human', deliver: false });
  say('When is the appointment?');
  s.chats.send({ conversationId: chat, body: 'Tuesday at 9.', authorId: 'ag_boss', authorKind: 'agent', runId: 'run_1' });
  a.h.clock.advance(QUIET_MS + 1);
  assert.equal(offerMoment(s), 'browser-passwords');
  say('Skip passwords');
  a.h.clock.advance(DAY + 1);
  assert.equal(offerMoment(s), 'github-star');
  const todo = a.h.tasks.list().find(isStarTodo);
  assert.ok(todo?.messageId);
  say('Thanks');
  link(a, b);
  await settle();
  assert.equal(starState(b.h.services), 'shown');
  a.h.tasks.answer({ taskId: todo.id, answer: { choice: 'yes' }, by: HUMAN_ID });
  await settle();
  b.restart();
  const home = b.h.services;
  const kv = new KvRepo(home.db);
  for (const [ns, key] of [['offers', 'shown'], ['github', 'star-consent'], ['onboarding', 'first-answer']]) assert.equal(kv.has(ns, key), false);
  t.after(startFirstAnswer(home, () => undefined));
  b.h.clock.advance(3 * DAY);
  assert.equal(offerMoment(home), undefined);
  assert.deepEqual(b.h.tasks.list().filter(isStarTodo).map(task => task.id), [todo.id]);
  assert.equal(home.chats.messages(chat).filter(m => m.body.includes(STAR_BLOCK_ID)).length, 1);

  // The new home has the shared record even without its own star observer or either source row.
  b.h.tasks.remove(todo.id, HUMAN_ID);
  home.chats.removeMessage(todo.messageId, HUMAN_ID);
  b.h.clock.advance(DAY);
  assert.equal(offerMoment(home), undefined);
  assert.equal(home.chats.messages(chat).filter(m => m.body.includes(STAR_BLOCK_ID)).length, 0);
  assert.equal(b.h.tasks.list().some(isStarTodo), false);
  assert.equal(starState(home), 'yes');
  assert.equal(await starOpenAutark(home, { token: async () => assert.fail('already starred on A') }), 'already');
});

for (const status of ['dropped', 'done', 'open'] as const) {
  test(`a synced star to-do alone prevents a second offer on the new home PC (${status})`, (t) => {
    const source = setup(t, { listen: false });
    source.answered();
    t.after(startFirstAnswer(source.s, () => undefined));
    assert.equal(offerMoment(source.s), 'github-star');
    const todo = source.tasks.list().find(isStarTodo);
    assert.ok(todo);
    if (status === 'dropped') source.tasks.answer({ taskId: todo.id, answer: {}, by: HUMAN_ID, decline: true });
    if (status === 'done') source.tasks.answer({ taskId: todo.id, answer: { choice: 'no' }, by: HUMAN_ID });

    // Only the to-do survives. The new home starts with earlier replies and no local offer history.
    const pc = setup(t, { listen: false });
    pc.answered();
    const tasks = TABLE.get('tasks')!;
    const row = readRow(source.s, tasks, todo.id, 'dev_source');
    assert.ok(row);
    tasks.write!(row, { s: pc.s, first: false }, false);
    t.after(startFirstAnswer(pc.s, () => undefined));
    assert.equal(pc.tasks.get(todo.id)?.status, status);
    const kv = new KvRepo(pc.s.db);
    assert.equal(kv.has('github', 'star-consent'), false);
    assert.equal(kv.has('texts-feed', 'given'), false);
    assert.equal(kv.has('offers', 'shown'), false);
    assert.equal(pc.cards().length, 0);

    assert.equal(offerMoment(pc.s), undefined);
    assert.equal(pc.cards().length, 0);
    assert.deepEqual(pc.tasks.list().filter(isStarTodo).map((task) => task.id), [todo.id]);
  });
}

test('takeover on another PC reconstructs offer history from synced cards without its local KV', (t) => {
  const source = setup(t);
  source.answered();
  assert.equal(offerMoment(source.s), 'browser-passwords');
  const card = source.cards()[0];

  // Apply the real sync row readers/writers on a separate DB, without the source PC's offers KV.
  const receive = (pc: ReturnType<typeof setup>) => {
    pc.answered();
    assert.notEqual(pc.chat, source.chat, 'the offer is in a previous chat, not the current manager chat');
    for (const [kind, id] of [['conversations', source.chat], ['messages', card.id]]) {
      const table = TABLE.get(kind)!;
      const row = readRow(source.s, table, id, 'dev_source');
      assert.ok(row);
      table.write!(row, { s: pc.s, first: false }, false);
    }
    assert.equal(pc.s.chats.message(card.id)?.createdAt, card.createdAt);
    assert.equal(new KvRepo(pc.s.db).get('offers', 'shown'), undefined);
  };
  const dismiss = (pc: ReturnType<typeof setup>) => pc.s.chats.send({
    conversationId: source.chat, body: 'Skip passwords', authorId: HUMAN_ID, authorKind: 'human', deliver: false,
  });
  const successor = setup(t, { managerId: 'ag_successor' });
  receive(successor);
  successor.later(DAY + 1);
  assert.equal(offerMoment(successor.s), undefined, 'even next day the card is still newest');
  dismiss(successor);
  successor.later();
  assert.equal(offerMoment(successor.s), 'github-star', 'once a later line exists and a day has passed');
  assert.equal(successor.cards().length, 1, 'only the star goes in the new chat');

  const sameDay = setup(t, { managerId: 'ag_successor' });
  receive(sameDay);
  dismiss(sameDay);
  sameDay.later();
  assert.equal(offerMoment(sameDay.s), undefined, 'a later line does not bypass the one-a-day rule');
});

test('a company with replies from before gets no password card again, and the star only where nobody asked yet', (t) => {
  const asked: Array<[string, (f: ReturnType<typeof setup>) => void]> = [
    ['nobody', () => undefined],
    ['the task from Autark', (f) => new KvRepo(f.s.db).set('texts-feed', 'given', { 'tasks/2026-12-09-github-star.md': 1 }, 1)],
    ['a block in a chat', (f) => { f.reply(`\`\`\`ui\n{"type":"choice","id":"${STAR_BLOCK_ID}","question":"?","options":["a","b"]}\n\`\`\``); }],
    ['an answer on record', (f) => new KvRepo(f.s.db).set('github', 'star-consent', { answer: 'no', at: 1 }, 1)],
  ];
  for (const [by, mark] of asked) {
    const f = setup(t, { listen: false });
    f.answered();
    mark(f);
    f.later();
    t.after(startFirstAnswer(f.s, () => undefined)); // this version's first start: it finds the reply in the past
    assert.equal(offerMoment(f.s), by === 'nobody' ? 'github-star' : undefined, by);
  }
});

test('0.3.43–0.3.45 posted both cards at once: nothing more to offer', (t) => {
  const f = setup(t, { listen: false });
  f.answered();
  new KvRepo(f.s.db).set('onboarding', 'first-answer', { at: 1, cards: true }, 1);
  assert.equal(offerMoment(f.s), undefined);
});

test('the Manager is at home on another PC: that PC offers', (t) => {
  const f = setup(t);
  f.answered();
  new DevicesRepo(f.s.db).upsert({ id: 'dev_tower', name: 'Tower', kind: 'pc', role: 'home', fingerprint: 'fp_tower', addresses: [], caps: {}, status: 'online', self: false });
  f.org.add(agent('ag_boss', 'Boss', { mode: 'manager', template: 'manager', deviceId: 'dev_tower' }));
  assert.equal(offerMoment(f.s), undefined);
});

test('the person opening the app or an empty new chat is the moment – never an agent\'s call, never a chat that starts work', async (t) => {
  const f = setup(t);
  f.answered();
  await new TestClient(f.server, { kind: 'owner' }).call('ui.opened'); // a launch token: any shell on this PC
  assert.equal(f.cards().length, 0);
  await new TestClient(f.server, OWNER).call('ui.opened');
  assert.equal(f.cards().length, 1);

  const g = setup(t);
  g.answered();
  await new TestClient(g.server, PHONE).call('ui.opened');
  assert.equal(g.cards().length, 1, 'their phone');

  const h = setup(t);
  h.answered();
  await new TestClient(h.server, OWNER).call('chats.create', { agentIds: ['ag_boss'], firstMessage: 'Plan my week' });
  assert.equal(h.cards().length, 0, 'work starts: not now');
  h.later();
  await new TestClient(h.server, OWNER).call('chats.create', { agentIds: ['ag_boss'] });
  assert.equal(h.cards().length, 1);
});

test('no shipped task asks the person with a card of its own: a card is an offer (offers.ts)', () => {
  const dir = path.join(RESOURCES, 'tasks');
  let names: string[] = [];
  try { names = readdirSync(dir); } catch { /* no task shipped */ }
  for (const name of names) assert.doesNotMatch(readFileSync(path.join(dir, name), 'utf8'), /```ui/, name);
});
