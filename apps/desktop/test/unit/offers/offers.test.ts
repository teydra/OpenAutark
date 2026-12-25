// Offers (task 3.1.176): every card Autark shows by itself goes through runtime/offers/offers.ts – for somebody new
// to Autark only, never under an answer, once.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NEW_MS, offerMoment, QUIET_MS } from '../../../src/runtime/offers/offers.ts';
import { startFirstAnswer } from '../../../src/runtime/onboarding/first-answer.ts';
import { PromptTemplates } from '../../../src/runtime/context/templates.ts';
import { HandlerTable } from '../../../src/runtime/rpc/table.ts';
import { register as registerChats } from '../../../src/runtime/rpc/handlers/chats.ts';
import { register as registerSystem } from '../../../src/runtime/rpc/handlers/system.ts';
import { findOrCreateDirect } from '../../../src/runtime/chat/direct.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { readRow, TABLE } from '../../../src/runtime/devices/sync/tables.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { agent } from '../chat/harness.ts';
import { FakeNumbers, OWNER as FIRST } from '../devices/sync-net.ts';
import { OWNER, PHONE, TestClient, rpcFixture } from '../rpc/s1-helpers.ts';

const RESOURCES = path.resolve(import.meta.dirname, '../../../resources');

function setup(t: { after(fn: () => void): void }, options: { listen?: boolean; managerId?: string } = {}) {
  const table = new HandlerTable();
  registerChats(table);
  registerSystem(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  const s = f.services;
  Object.assign(s, { host: { app: { dataDir: 'first' } }, prompts: new PromptTemplates(() => path.join(RESOURCES, 'prompts')) });
  const managerId = options.managerId ?? 'ag_boss';
  f.org.add(agent(managerId, 'Boss', { mode: 'manager', template: 'manager', createdAt: f.clock.now() }));
  s.settings.update({ onboarding: { completed: true, step: 'done' } });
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
  assert.equal(offerMoment(f.s), false);
  f.later(QUIET_MS - 1000);
  assert.equal(offerMoment(f.s), false, 'the answer has only just landed');
  assert.equal(f.cards().length, 0);
  f.later(2000);
  assert.equal(offerMoment(f.s), true);
  assert.equal(f.cards().length, 1);
  assert.equal(f.cards()[0].body.match(/```ui/g)?.length, 1, 'one card in the line, never two');
  assert.equal(f.cards()[0].runId, undefined, 'its own line, part of no turn');
});

test('nothing before a first answer, and nothing while somebody works', (t) => {
  const f = setup(t);
  f.say('Hello');
  f.later();
  assert.equal(offerMoment(f.s), false, 'no answer yet');
  f.answered();
  f.dispatcher.active = [{ agentId: 'ag_boss' } as never];
  assert.equal(offerMoment(f.s), false, 'a run is working');
  f.dispatcher.active = [];
  assert.equal(offerMoment(f.s), true);
});

test('each once, and no star card – the star is a feed task (resources/tasks)', (t) => {
  const f = setup(t);
  f.answered();
  assert.equal(offerMoment(f.s), true);
  f.say('No, skip passwords');
  f.later();
  assert.equal(offerMoment(f.s), false, 'nothing is asked twice');
  assert.equal(f.cards().length, 1);
  assert.doesNotMatch(f.cards()[0].body, /autark-star/);
});

test('takeover on another PC: the synced card is the record', (t) => {
  const source = setup(t);
  source.answered();
  assert.equal(offerMoment(source.s), true);
  const card = source.cards()[0];

  // Apply the real sync row readers/writers on a separate DB.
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
  };
  const dismiss = (pc: ReturnType<typeof setup>) => pc.s.chats.send({
    conversationId: source.chat, body: 'Skip passwords', authorId: HUMAN_ID, authorKind: 'human', deliver: false,
  });
  const successor = setup(t, { managerId: 'ag_successor' });
  receive(successor);
  successor.later();
  dismiss(successor);
  successor.later();
  assert.equal(offerMoment(successor.s), false, 'the password card was shown on the other PC: never again');
  assert.equal(successor.cards().length, 0);
});

test('a company already worked in gets no card, however quiet it is (CEO 18.12.2026: it came after ten hours)', (t) => {
  const f = setup(t);
  f.say('Hello');
  f.reply();
  f.later(NEW_MS - 1);
  assert.equal(offerMoment(f.s), true, 'still new');
  const g = setup(t);
  g.say('Hello');
  g.reply();
  g.later(NEW_MS);
  assert.equal(offerMoment(g.s), false);
  assert.equal(g.cards().length, 0);
});

test('a new company beside another one on this PC gets no card: the person knows Autark', (t) => {
  const f = setup(t);
  const root = mkdtempSync(path.join(tmpdir(), 'offers-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'Companies');
  const second = path.join(dir, 'company-2');
  mkdirSync(second, { recursive: true });
  const at = (dataDir: string) => Object.assign(f.s.host.app, { dataDir, companies: { first: path.join(root, 'first'), dir } });
  f.answered();
  at(second);
  assert.equal(offerMoment(f.s), false, 'the second company');
  rmSync(second, { recursive: true });
  at(path.join(root, 'first'));
  assert.equal(offerMoment(f.s), true, 'the only one');
});

test('the Manager is at home on another PC: that PC offers', (t) => {
  const f = setup(t);
  f.answered();
  new DevicesRepo(f.s.db).upsert({ id: 'dev_tower', name: 'Tower', kind: 'pc', role: 'home', fingerprint: 'fp_tower', addresses: [], caps: {}, status: 'online', self: false });
  f.org.add(agent('ag_boss', 'Boss', { mode: 'manager', template: 'manager', createdAt: f.clock.now(), deviceId: 'dev_tower' }));
  assert.equal(offerMoment(f.s), false);
});

test('on the second CEO\'s PC the card comes in her own chat with the Manager, though the first CEO\'s is the newer one', (t) => {
  const f = setup(t); // the chat made here has no mark: the first CEO's, from before she came
  const numbers = new FakeNumbers(f.bus, { user: 2, device: 2 });
  for (const entry of [FIRST, { ...FIRST, n: 2, name: 'Lena', ref: 'per_lena000001' }]) numbers.know({ list: 'users', entry });
  f.s.numbers = numbers;
  const hers = findOrCreateDirect(f.s, HUMAN_ID, 'ag_boss', { createdBy: HUMAN_ID });
  assert.notEqual(hers, f.chat);
  f.clock.advance(1000);
  f.answered();
  assert.equal(offerMoment(f.s), true);
  assert.equal(f.cards().length, 0);
  assert.equal(f.s.chats.messages(hers).length, 1);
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

test('the GitHub star is no offer: ui.opened names only the password card (the star is a feed task, CEO 13.12.2026: "der kommt jetzt jedes Mal")', () => {
  const table = new HandlerTable();
  registerSystem(table);
  const said = JSON.stringify(table.get('ui.opened')?.params ?? {});
  assert.match(said, /browser passwords/);
  assert.doesNotMatch(said, /star/i);
});

test('no shipped task asks the person with a card of its own: a card is an offer (offers.ts)', () => {
  const dir = path.join(RESOURCES, 'tasks');
  let names: string[] = [];
  try { names = readdirSync(dir); } catch { /* no task shipped */ }
  for (const name of names) assert.doesNotMatch(readFileSync(path.join(dir, name), 'utf8'), /```ui/, name);
});
