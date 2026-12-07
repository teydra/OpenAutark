// Calls rebuilt (DESIGN 07.12.2026 §2.1): the call sheet's rules (src/ui/calls/call-sheet-model.ts) – the main button's
// label for a 1:1, a group, picked rows and the whole system; who is offered in a chat and with Whole system (agents
// first, then people, searched over name and role); the Luna line; what calls.start gets (no scope for this chat's call,
// pick, system); the engine line with its price and "unofficial"; what a row of "+ Add" does.
// Owns: these assertions. Never: renders (test/ui/calls-sheet-window.test.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addRow, chosenEngine,engineLabel, lunaLine, mainButtonLabel, namesLine, offeredMembers, sheetEngines, startParams, todayEngines, type SheetMember } from '../../../src/ui/calls/call-sheet-model.ts';
import { FAKE_ENGINES } from '../../../src/ui/calls/fake-live.ts';

const ava: SheetMember = { id: 'a-ava', kind: 'agent', name: 'Ava', role: 'Head of Software' };
const ben: SheetMember = { id: 'a-ben', kind: 'agent', name: 'Ben', role: 'Social Media' };
const cleo: SheetMember = { id: 'a-cleo', kind: 'agent', name: 'Cleo', role: 'Communication' };
const max: SheetMember = { id: 'p-max', kind: 'person', name: 'Max', role: 'Partner', devices: 'PC, phone' };
const abe: SheetMember = { id: 'p-abe', kind: 'person', name: 'Abe', role: 'Designer' };

test('main button: 1:1 "Call Ava", group "Call everyone here", picked "Call Ben" / "Call 2", whole system "Call everyone"', () => {
  assert.equal(mainButtonLabel({ direct: 'Ava', wholeSystem: false, picked: [] }), 'Call Ava');
  assert.equal(mainButtonLabel({ wholeSystem: false, picked: [] }), 'Call everyone here');
  assert.equal(mainButtonLabel({ wholeSystem: false, picked: ['Ben'] }), 'Call Ben');
  assert.equal(mainButtonLabel({ wholeSystem: false, picked: ['Ben', 'Cleo'] }), 'Call 2');
  assert.equal(mainButtonLabel({ wholeSystem: true, picked: [] }), 'Call everyone');
  assert.equal(mainButtonLabel({ wholeSystem: true, picked: ['Ava', 'Ben', 'Max'] }), 'Call 3', 'whole system with a pick counts the pick');
  assert.equal(mainButtonLabel({ direct: 'Ava', wholeSystem: true, picked: [] }), 'Call everyone', 'Whole system wins over the 1:1');
});

test('in a chat the sheet offers the chat\'s members in the chat\'s order; the search only applies to the whole system', () => {
  assert.deepEqual(offeredMembers({ chat: [cleo, max, ava], system: [ava, ben, cleo, max, abe], wholeSystem: false, query: 'zzz' }).map((m) => m.name), ['Cleo', 'Max', 'Ava']);
});

test('whole system: every agent first, then people, each by name; the search matches every word in name or role', () => {
  const system = [max, cleo, abe, ben, ava];
  assert.deepEqual(offeredMembers({ chat: [], system, wholeSystem: true, query: '' }).map((m) => m.name), ['Ava', 'Ben', 'Cleo', 'Abe', 'Max']);
  assert.deepEqual(offeredMembers({ chat: [], system, wholeSystem: true, query: 'media' }).map((m) => m.name), ['Ben']);
  assert.deepEqual(offeredMembers({ chat: [], system, wholeSystem: true, query: 'head soft' }).map((m) => m.name), ['Ava']);
  assert.deepEqual(offeredMembers({ chat: [], system, wholeSystem: true, query: 'MAX' }).map((m) => m.name), ['Max'], 'case does not matter');
  assert.deepEqual(offeredMembers({ chat: [], system, wholeSystem: true, query: 'nobody' }), []);
});

test('Luna\'s line shows when more than one agent is reached and nobody is picked', () => {
  assert.equal(lunaLine({ agents: 1, wholeSystem: false, picked: 0 }), undefined);
  assert.equal(lunaLine({ agents: 3, wholeSystem: false, picked: 0 }), "Luna listens and brings in who's needed");
  assert.equal(lunaLine({ agents: 1, wholeSystem: true, picked: 0 }), "Luna listens and brings in who's needed");
  assert.equal(lunaLine({ agents: 3, wholeSystem: true, picked: 2 }), undefined);
});

test('the faces\' caption shows four names, then +N', () => {
  assert.equal(namesLine(['Ava', 'Ben']), 'Ava · Ben');
  assert.equal(namesLine(['Ava', 'Ben', 'Cleo', 'Dan', 'Eva', 'Fay']), 'Ava · Ben · Cleo · Dan +2');
});

test('calls.start: this chat\'s call carries no scope, a pick its members in tap order, the whole system "system"', () => {
  assert.deepEqual(startParams({ conversationId: 'c1', wholeSystem: false, picked: [] }), { conversationId: 'c1' });
  assert.deepEqual(startParams({ conversationId: 'c1', wholeSystem: false, picked: ['a-ben', 'a-ava'] }), { conversationId: 'c1', scope: { kind: 'pick', members: ['a-ben', 'a-ava'] } });
  assert.deepEqual(startParams({ conversationId: '', wholeSystem: true, picked: [] }), { conversationId: '', scope: { kind: 'system' } });
  assert.deepEqual(startParams({ conversationId: 'c1', wholeSystem: true, picked: ['p-max'] }), { conversationId: 'c1', scope: { kind: 'pick', members: ['p-max'] } });
});

test('the engine line says the price of an API engine and "unofficial" where it is', () => {
  assert.equal(engineLabel(FAKE_ENGINES[0]), 'ChatGPT Live · your plan · unofficial');
  assert.equal(engineLabel(FAKE_ENGINES[1]), 'GPT-Live · API key · ~$0.05/min');
  assert.equal(engineLabel(FAKE_ENGINES[2]), 'Free voice – runs on this PC, a bit slower');
  assert.equal(engineLabel({ label: 'Realtime', paid: 'api', perMinuteUsd: 0.3 }), 'Realtime · ~$0.3/min');
});

test('the chosen engine: the person\'s pick when it can run, else Auto, else the first that can run – never one that cannot', () => {
  assert.equal(chosenEngine(FAKE_ENGINES, 'codex-live', 'talker')?.id, 'talker');
  assert.equal(chosenEngine(FAKE_ENGINES, 'codex-live', 'gpt-live')?.id, 'codex-live', 'a pick that cannot run now falls back to Auto');
  assert.equal(chosenEngine(FAKE_ENGINES, undefined, null)?.id, 'codex-live');
  assert.equal(chosenEngine([FAKE_ENGINES[1]], undefined, null), undefined);
});

test('a linked PC on an older Autark: today\'s one voice', () => {
  assert.equal(todayEngines('auto')[0].id, 'gpt-realtime');
  assert.equal(todayEngines('off')[0].id, 'talker');
  assert.equal(todayEngines(undefined)[0].label, 'Free voice – runs on this PC, a bit slower');
});

test('the sheet leaves ChatGPT Live out until a Codex account has the switch on (review U-3)', () => {
  const off = FAKE_ENGINES.map((offer) => (offer.id === 'codex-live' ? { ...offer, available: false, why: 'turn on the switch' } : offer));
  const ids = (accounts: { provider: string; planVoice?: boolean }[], list = off) => sheetEngines(list, accounts).map((offer) => offer.id);
  assert.ok(!ids([]).includes('codex-live'));
  assert.ok(!ids([{ provider: 'codex' }, { provider: 'openai', planVoice: true }]).includes('codex-live'));
  assert.ok(ids([{ provider: 'codex', planVoice: true }]).includes('codex-live'), 'switched on but not able to run now: listed with why');
  assert.ok(ids([], [...FAKE_ENGINES]).includes('codex-live'), 'the runtime says it can run: listed');
  assert.equal(ids([]).length, off.length - 1, 'every other voice stays');
});

test('+ Add: in, bring in, let in, add, ring – and a person outside the chat is not rung', () => {
  const state = {
    agents: [{ agentId: ava.id, role: 'in' }, { agentId: ben.id, role: 'knocking' }, { agentId: cleo.id, role: 'listening' }],
    people: [],
  } as unknown as Parameters<typeof addRow>[0];
  const inChat = new Set([ava.id, max.id]);
  assert.deepEqual(addRow(state, ava, inChat), { label: 'In the call' });
  assert.deepEqual(addRow(state, ben, inChat), { label: 'Let in', tap: 'in' });
  assert.deepEqual(addRow(state, cleo, inChat), { label: 'Bring in', tap: 'in' });
  assert.deepEqual(addRow(state, { id: 'a-new', kind: 'agent' }, inChat), { label: 'Add', tap: 'invite' });
  assert.deepEqual(addRow(state, max, inChat), { label: 'Ring', tap: 'invite' });
  assert.deepEqual(addRow(state, abe, inChat), { label: 'Not in this chat' });
});
