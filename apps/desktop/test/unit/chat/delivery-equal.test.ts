// Tests for who is woken and who is notified when a line lands in a chat (src/runtime/chat/delivery-route.ts,
// chat/group-wake.ts, chat/delivery.ts notifyHumans) – the same for every author, the author never woken by its own line:
// 1. @mentioned agents are woken; 2. an important line wakes and steers EVERY agent and notifies EVERY human member;
// 3. a normal un-addressed line in a chat with two or more agents wakes the top agents (manager not a member; none → the
// lead) with a note, no model call; 4. one agent: woken; 5. a quiet line wakes and notifies nobody; 6. every human member
// gets what the owner gets; 7. CEO 14.12.2026: an agent's line wakes only the agents it names with @ (a push: urgently).
// Owns: these assertions only. Never: real engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { DecisionService } from '../../../src/runtime/contracts.ts';
import { GROUP_NOTE, topAgents } from '../../../src/runtime/chat/group-wake.ts';
import { setReplyMode } from '../../../src/runtime/chat/reply-modes.ts';
import { agent, harness } from './harness.ts';

const LISA = 'per_lisa0000000';
const BEN = 'per_ben00000000';

/** Tom, Mara, Lin, Ada; `reports` sets who manages whom ('ag_mara' → 'ag_tom'); a decision model that fails the test when asked. */
function team(reports: Record<string, string> = {}, ids = ['ag_tom', 'ag_mara', 'ag_lin'], people: string[] = []) {
  const asked: string[] = [];
  const decisions: DecisionService = { available: () => true, decide: async () => { asked.push('asked'); return { choice: 'Tom', confidence: 0.9, by: 'fake' }; } };
  const h = harness({ decisions });
  for (const [id, name] of [['ag_tom', 'Tom'], ['ag_mara', 'Mara'], ['ag_lin', 'Lin'], ['ag_ada', 'Ada']]) h.org.add(agent(id, name, reports[id] ? { managerId: reports[id] } : {}));
  for (const [id, name] of [[LISA, 'Lisa Berg'], [BEN, 'Ben Moor']]) h.db.run(`INSERT INTO people (id, name, status, created_at, updated_at) VALUES (?, ?, 'active', 0, 0)`, [id, name]);
  const chat = h.chats.create({ agentIds: ids, people, createdBy: HUMAN_ID, lead: ids[0] });
  const post = (authorId: string, body: string, extra: Record<string, unknown> = {}) =>
    h.chats.send({ conversationId: chat.id, authorId, authorKind: authorId.startsWith('ag_') ? 'agent' : 'human', body, ...extra });
  const woken = () => h.dueRows().map((row) => row.agent_id).sort();
  const clear = () => { h.db.run('DELETE FROM wakes'); h.urgent.length = 0; };
  const notices = () => h.of('person.notice');
  return { ...h, chat, post, woken, clear, notices, asked };
}

test('topAgents: members whose manager is not a member; none for a cycle or without an org', () => {
  const org = { get: (id: string) => ({ ag_a: {}, ag_b: { managerId: 'ag_a' }, ag_c: { managerId: 'ag_outside' }, ag_x: { managerId: 'ag_y' }, ag_y: { managerId: 'ag_x' } } as Record<string, { managerId?: string }>)[id] } as never;
  assert.deepEqual(topAgents(org, ['ag_a', 'ag_b', 'ag_c']), ['ag_a', 'ag_c']);
  assert.deepEqual(topAgents(org, ['ag_x', 'ag_y']), [], 'a cycle has no top');
  assert.deepEqual(topAgents(undefined, ['ag_a']), []);
});

test('rule 3: a person\'s normal line wakes every top agent with the group note – no model call, no provisional wake', () => {
  const t = team();
  t.clear();
  t.post(HUMAN_ID, 'Who can look at the invoice?');
  assert.deepEqual(t.woken(), ['ag_lin', 'ag_mara', 'ag_tom'], 'nobody has a manager in the chat: all three are tops');
  assert.ok(t.dueRows().every((row) => row.note === GROUP_NOTE && row.due_at === t.clock.now()), 'woken now, each with the note');
  assert.deepEqual(t.urgent, []);
  assert.deepEqual(t.asked, [], 'no decision call');
});

test('rule 3: when the manager is a member only the manager wakes; a manager outside the chat does not count', () => {
  const t = team({ ag_mara: 'ag_tom', ag_lin: 'ag_tom' });
  t.clear();
  t.post(HUMAN_ID, 'Status?');
  assert.deepEqual(t.woken(), ['ag_tom']);
  const below = t.chats.create({ agentIds: ['ag_mara', 'ag_lin'], createdBy: HUMAN_ID, lead: 'ag_lin' });
  t.clear();
  t.chats.send({ conversationId: below.id, authorId: HUMAN_ID, authorKind: 'human', body: 'Status?' });
  assert.deepEqual(t.woken(), ['ag_lin', 'ag_mara'], 'Tom is not in this chat: both are tops');
});

test('rule 3: no top found (a cycle) wakes the chat lead', () => {
  const t = team({ ag_tom: 'ag_mara', ag_mara: 'ag_tom' }, ['ag_tom', 'ag_mara']);
  t.clear();
  t.post(HUMAN_ID, 'Status?');
  assert.deepEqual(t.woken(), ['ag_tom']);
});

test('rule 7 (CEO 14.12.2026): an agent\'s line in a group wakes only the agents it names with @ – a manager\'s too', () => {
  const t = team();
  t.clear();
  t.post('ag_mara', 'Draft is done.');
  assert.deepEqual(t.woken(), [], 'named nobody: the others read it at their next turn');
  const hier = team({ ag_mara: 'ag_tom', ag_lin: 'ag_tom' });
  hier.clear();
  hier.post('ag_tom', 'Draft is done.');
  assert.deepEqual(hier.woken(), []);
  hier.post('ag_tom', '@Lin please review it.');
  assert.deepEqual(hier.woken(), ['ag_lin']);
  assert.deepEqual(hier.urgent, []);
});

test('rule 1: @mentioned agents are woken – only them', () => {
  const t = team();
  t.clear();
  t.post(HUMAN_ID, '@Mara and @Lin, please check the numbers');
  assert.deepEqual(t.woken(), ['ag_lin', 'ag_mara']);
  assert.ok(t.wakeRows().every((row) => row.note === null), 'a plain wake: no group note');
});

test('rule 2: a person\'s important line wakes and steers every agent – idle ones too – never its author', () => {
  const t = team({ ag_mara: 'ag_tom', ag_lin: 'ag_tom' });
  t.clear();
  t.post(HUMAN_ID, 'Stop everything, the client cancelled!', { priority: 'important' });
  assert.deepEqual(t.woken(), ['ag_lin', 'ag_mara', 'ag_tom']);
  assert.deepEqual(t.urgent.map((item) => item.agentId).sort(), ['ag_lin', 'ag_mara', 'ag_tom']);
  t.clear();
  t.post('ag_lin', 'The build is broken for everyone.', { priority: 'important' });
  assert.deepEqual(t.woken(), [], "an agent's push wakes only whom it names");
  t.post('ag_lin', '@Tom the build is broken for everyone.', { priority: 'important' });
  assert.deepEqual(t.woken(), ['ag_tom']);
  assert.deepEqual(t.urgent.map((item) => item.agentId), ['ag_tom']);
  t.clear();
  const withLisa = team({}, ['ag_tom', 'ag_mara'], [LISA]);
  withLisa.clear();
  withLisa.post(LISA, 'Please look at this today.', { priority: 'important' });
  assert.deepEqual(withLisa.woken(), ['ag_mara', 'ag_tom'], 'a colleague\'s important line counts the same');
});

test('rule 2: the colleague brake stays – the 6th important line of an agent counts as normal', () => {
  const t = team({ ag_mara: 'ag_tom', ag_lin: 'ag_tom' });
  for (let i = 0; i < 5; i++) { t.post('ag_lin', `@Tom now ${i}`, { priority: 'important' }); t.clock.advance(60_000); }
  t.clear();
  t.post('ag_lin', '@Tom now 5', { priority: 'important' });
  assert.deepEqual(t.urgent, [], 'no steering past the brake');
  assert.deepEqual(t.woken(), ['ag_tom'], 'a normal line to Tom: a plain wake');
});

test('rule 4: in a chat with one agent that agent is woken', () => {
  const t = team({}, ['ag_tom']);
  t.clear();
  t.post(HUMAN_ID, 'Hello');
  assert.deepEqual(t.woken(), ['ag_tom']);
  assert.equal(t.wakeRows()[0].note, null);
});

test('rule 5: a quiet line wakes nobody and rings nobody', () => {
  const t = team({}, ['ag_tom', 'ag_mara'], [LISA]);
  t.clear();
  t.post(HUMAN_ID, 'FYI the client called', { silent: true });
  t.post('ag_tom', 'Checked, all fine', { silent: true, priority: 'important' });
  assert.deepEqual(t.woken(), []);
  assert.deepEqual(t.urgent, []);
  assert.equal(t.notified.length, 0);
  assert.deepEqual(t.notices(), []);
});

test('rule 6: every human member gets what the owner gets – the owner a notification, each person a person.notice; the author none', () => {
  const t = team({}, ['ag_tom', 'ag_mara'], [LISA, BEN]);
  t.post('ag_tom', 'On it.');
  assert.deepEqual(t.notified.map((note) => [note.kind, note.body]), [['reply', 'On it.']], 'the owner');
  assert.ok(t.notified[0].title.startsWith('Tom · '), 'titled with the author');
  assert.deepEqual(t.notices().map((note) => [note.personId, note.kind, note.body]).sort(), [[BEN, 'reply', 'On it.'], [LISA, 'reply', 'On it.']], 'each person the same');
  assert.ok(t.notices().every((note) => note.title.startsWith('Tom · ')), 'with the same title rule');
  t.post('ag_mara', 'Server is down', { priority: 'important' });
  assert.equal(t.notified.at(-1)?.kind, 'important');
  assert.deepEqual(t.notices().slice(2).map((note) => [note.personId, note.kind]).sort(), [[BEN, 'important'], [LISA, 'important']]);
  const before = t.notices().length;
  t.post(LISA, 'Thanks, Lisa here.');
  assert.deepEqual(t.notices().slice(before).map((note) => note.personId), [BEN], 'a person writes: the other person is told, not the author');
  assert.equal(t.notified.at(-1)?.title.startsWith('Colleague · '), true, 'and the owner (no people service in the harness: a colleague)');
  t.post(HUMAN_ID, 'Owner here.');
  assert.deepEqual(t.notices().slice(before + 1).map((note) => note.personId).sort(), [BEN, LISA], 'the owner writes: both persons, the owner not');
});

test('rule 6: a chat level of "off" mutes a person like the owner', () => {
  const t = team({}, ['ag_tom', 'ag_mara'], [LISA]);
  t.chats.update(t.chat.id, { settings: { notifications: 'off' } }, HUMAN_ID);
  t.post('ag_tom', 'quiet please');
  assert.deepEqual(t.notices(), []);
});

test('reply modes: an \'all\' agent hears an un-addressed line too, a \'mentions\' top does not', () => {
  const t = team({ ag_mara: 'ag_tom' });
  setReplyMode(t.services, t.chat.id, 'ag_lin', 'all', HUMAN_ID);
  setReplyMode(t.services, t.chat.id, 'ag_tom', 'mentions', HUMAN_ID);
  t.clear();
  t.post(HUMAN_ID, 'Anyone?');
  assert.deepEqual(t.woken(), ['ag_lin'], 'Tom is top but answers only when mentioned; Mara has a manager in the chat');
});

test('reply modes: in a group of two agents a colleague\'s un-addressed line does not wake a \'mentions\' agent', () => {
  const t = team({ ag_mara: 'ag_tom' }, ['ag_tom', 'ag_mara']);
  setReplyMode(t.services, t.chat.id, 'ag_mara', 'mentions', HUMAN_ID);
  t.clear();
  t.post('ag_tom', 'Done with the draft.');
  assert.deepEqual(t.woken(), [], 'Mara answers only when mentioned, though she is the one agent left besides the author');
  t.post('ag_tom', '@Mara please look', { mentions: ['ag_mara'] });
  assert.deepEqual(t.woken(), ['ag_mara'], 'her @mention still wakes her');
});

test('a quiet line that @mentions a colleague tells that colleague – and nobody else', () => {
  const t = team({}, ['ag_tom', 'ag_mara'], [LISA, BEN]);
  t.clear();
  t.post(HUMAN_ID, '@Lisa Berg review later', { silent: true, mentions: [LISA] });
  assert.deepEqual(t.notices().map((note) => [note.personId, note.kind]), [[LISA, 'important']], 'Lisa, not Ben');
  t.post(BEN, '@Lisa Berg numbers are in the folder', { silent: true, mentions: [LISA] });
  assert.deepEqual(t.notices().slice(1).map((note) => [note.personId, note.kind]), [[LISA, 'important']], "a colleague's quiet @mention too");
  assert.deepEqual(t.woken(), [], 'no agent is woken');
  assert.deepEqual(t.urgent, []);
  assert.equal(t.notified.length, 0, 'the owner was not named');
  t.chats.update(t.chat.id, { settings: { notifications: 'off' } }, HUMAN_ID);
  t.post(HUMAN_ID, '@Lisa Berg and this', { silent: true, mentions: [LISA] });
  assert.equal(t.notices().length, 2, 'the chat level still holds');
});
