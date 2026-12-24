// The Gate (src/runtime/calls/live/gate.ts, names.ts, roster-cards.ts, gate-prompt.ts – Calls rebuilt, DESIGN 07.12.2026
// §5.6): a name said brings that agent in (spelling and sound variants, no common words); "everyone" brings nobody new;
// otherwise one Luna ask per sentence picks at most two listening agents, and Luna slow, failing or answering nonsense
// leaves the lead speaking alone; live false sets the voice quiet; no Gate in a 1:1, only the name rule without listening
// agents, nothing but the person's own voice; an agent that may not join stays out; fast talk drops a waiting sentence;
// Luna's session opens with the call, starts anew after a while and closes with it; on a ChatGPT plan an ask is one direct request, else the kept session; a call
// that ends while Luna thinks counts no timeout; a roster card stays within 240 characters.
// Owns: these assertions only. Never: a real model.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Gate, GATE_TIMEOUT_MS, readListenerAnswer, type GateAsk } from '../../../../src/runtime/calls/live/gate.ts';
import { GATE_SCHEMA, GATE_SYSTEM, gateLine, type GateInput } from '../../../../src/runtime/calls/live/gate-prompt.ts';
import { LEAN_URL } from '../../../../src/runtime/engines/lean-codex.ts';
import { GATE_SESSION_ASKS, lunaAsk, stopGate, wireGate } from '../../../../src/runtime/calls/live/gate-wiring.ts';
import type { CallParts } from '../../../../src/runtime/calls/wiring.ts';
import { VOICE, fakeSession, liveSetup } from '../live-fixture.ts';
import type { ChatOpener } from '../../../../src/runtime/decision/engine-runner.ts';
import { addressesEveryone, namedAgents } from '../../../../src/runtime/calls/live/names.ts';
import { CARD_CHARS, cardText, rosterCard } from '../../../../src/runtime/calls/live/roster-cards.ts';
import type { RuntimeServices } from '../../../../src/runtime/contracts.ts';
import { HUMAN_ID } from '../../../../src/shared/ids.ts';
import { agent, harness } from '../../chat/harness.ts';
import { FakeHub } from './fake-hub.ts';

const TEAM = [
  { id: 'ag_oskar', name: 'Oskar' }, { id: 'ag_carla', name: 'Carla' }, { id: 'ag_greta', name: 'Greta' }, { id: 'ag_markus', name: 'Markus' },
  { id: 'ag_hugo', name: 'Hugo' }, { id: 'ag_lina', name: 'Lina' }, { id: 'ag_ben', name: 'Ben' }, { id: 'ag_mia', name: 'Mia' },
  { id: 'ag_ida', name: 'Ida' }, { id: 'ag_tobias', name: 'Tobias' }, { id: 'ag_theo', name: 'Theo' }, { id: 'ag_ava', name: 'Ava' },
];

test('names: a name said finds its agent in spelling and sound variants – and common words find nobody', () => {
  const cases: Array<[string, string[]]> = [
    ['Carla, kannst du kurz schauen?', ['ag_carla']],
    ['Karla, wie sieht Instagram aus?', ['ag_carla']],
    ['carla und greta bitte', ['ag_carla', 'ag_greta']],
    ['Oscar, nimm den Server.', ['ag_oskar']],
    ['Oskaar, hörst du?', ['ag_oskar']],
    ['Marcus soll das machen', ['ag_markus']],
    ['Tobijas, schreib ihm', ['ag_tobias']],
    ['Ben, the logs please', ['ag_ben']],
    ['Gret hat angerufen', []],
    ['Das ist klar, nine times out of ten.', []],
    ['Mine is the line on the left', []],
    ['Wie geht es dir?', []],
  ];
  for (const [text, expected] of cases) assert.deepEqual(namedAgents(text, TEAM), expected, text);
  assert.equal(addressesEveryone('Hallo alle zusammen'), true);
  assert.equal(addressesEveryone('Hey everyone, quick one'), true);
  assert.equal(addressesEveryone('Alles klar'), false, '"alles" is not "alle"');
});

test('readListenerAnswer: JSON text or object, ids or names, at most two, once each, only listening candidates; about cut to 80', () => {
  const candidates = TEAM.slice(1, 6).map((one) => ({ agentId: one.id, name: one.name }));
  const bid = (agentId: string, about = '') => ({ agentId, about });
  assert.deepEqual(readListenerAnswer('{"live":true,"bids":[{"agentId":"Carla","about":"Instagram"},{"agentId":"ag_greta","about":"mail"},{"agentId":"Markus","about":"x"}]}', candidates),
    { live: true, bids: [bid('ag_carla', 'Instagram'), bid('ag_greta', 'mail')] }, 'oversize: the first two');
  assert.deepEqual(readListenerAnswer({ live: false, bids: [bid('carla'), bid('ag_carla', 'again'), bid('Oskar'), bid('Nobody'), { about: 'no id' }, 7, null, 'Hugo'] }, candidates),
    { live: false, bids: [bid('ag_carla'), bid('ag_hugo')] }, 'the lead, unknown names and broken entries are no bid; a bare name is one without about');
  const long = readListenerAnswer({ live: true, bids: [{ agentId: 'Lina', about: `  ${'sehr '.repeat(40)}\n lang ` }] }, candidates);
  assert.equal(long?.bids[0].about.length, 80);
  assert.doesNotMatch(long?.bids[0].about ?? '', /\n|^ /);
  assert.deepEqual(readListenerAnswer('```json\n{"live":true,"bids":[]}\n```', candidates), { live: true, bids: [] });
  for (const nonsense of ['no idea', '{"bids":"Carla","live":true}', '{"bids":[]}', '{"pick":["Carla"],"live":true,"why":""}', '[]', 42, null]) assert.equal(readListenerAnswer(nonsense, candidates), undefined, String(nonsense));
  const schema = GATE_SCHEMA as { properties: { bids: { items: { required: string[] } } }; required: string[] };
  assert.doesNotMatch(JSON.stringify(GATE_SCHEMA), /maxItems|minItems|maxLength|minLength/, 'a bound Anthropic\'s structured output refuses with 400 (0.3.42 group call: "The model did not accept this request"); readListenerAnswer holds the limits');
  assert.deepEqual([...schema.required].sort(), ['bids', 'live']);
  assert.deepEqual([...schema.properties.bids.items.required].sort(), ['about', 'agentId']);
});

function gateSetup(options: { answer?: (input: GateInput, index: number) => unknown | Promise<unknown>; agents?: typeof TEAM; lead?: string; closedTo?: string[]; amongPeople?: boolean } = {}) {
  let now = 1_000;
  const hub = new FakeHub(() => now);
  const team = options.agents ?? TEAM;
  const lead = options.lead ?? team[0].id;
  hub.open({ callId: 'call_1', conversationId: 'ch_calls', lead, agents: team, scope: 'system' });
  const asked: GateInput[] = [];
  const signals: AbortSignal[] = [];
  const opened: string[] = [];
  const closed: string[] = [];
  const timers: Array<{ fn: () => void; ms: number; id: number }> = [];
  let seq = 0;
  const logs: Array<{ message: string; data?: Record<string, unknown> }> = [];
  const gate = new Gate({
    hub,
    ask: (callId): GateAsk => {
      opened.push(callId);
      return async (input, signal) => { asked.push(input); signals.push(signal); return options.answer ? options.answer(input, asked.length - 1) : { live: true, bids: [] }; };
    },
    close: (callId) => closed.push(callId),
    mayJoin: (_state, agentId) => (options.closedTo?.includes(agentId) ? 'not in this chat' : undefined),
    ...(options.amongPeople ? { amongPeople: () => true } : {}),
    card: (state, agentId) => ({ agentId, name: state.agents.find((one) => one.agentId === agentId)?.name ?? agentId, role: 'helps', quests: [] }),
    clock: { now: () => now },
    timers: { set: (fn, ms) => { const id = ++seq; timers.push({ fn, ms, id }); return id; }, clear: (id) => { const at = timers.findIndex((t) => t.id === id); if (at >= 0) timers.splice(at, 1); } },
    log: { info: (message, data) => logs.push({ message, ...(data ? { data } : {}) }) },
  });
  return { hub, gate, asked, signals, opened, closed, timers, logs, advance: (ms: number) => { now += ms; } };
}

test('Gate: a name said brings that agent in by the gate, addressed, without asking Luna', async () => {
  const g = gateSetup();
  const decision = await g.gate.utterance('call_1', 'Karla, wie läuft Instagram?', 'person-mic');
  assert.deepEqual([decision?.by, decision?.pick, decision?.addressed, decision?.live], ['name', ['ag_carla'], ['ag_carla'], true]);
  assert.equal(g.hub.role('call_1', 'ag_carla'), 'in');
  assert.deepEqual(g.hub.roles.at(-1), { callId: 'call_1', agentId: 'ag_carla', role: 'in', by: 'gate', why: 'named in the call' });
  assert.equal(g.asked.length, 0, 'no model call for a name');
  const lead = await g.gate.utterance('call_1', 'Oskar, nimm den Server', 'person-mic');
  assert.deepEqual([lead?.pick, lead?.addressed], [[], ['ag_oskar']], 'the lead addressed: nobody new');
  const all = await g.gate.utterance('call_1', 'Hört mal alle zu', 'person-mic');
  assert.deepEqual([all?.by, all?.pick, all?.live], ['name', [], true], '"alle": nobody new, the voice stays live');
  assert.equal(g.asked.length, 0);
});

test('Gate: Luna picks at most two listening agents per sentence – one ask per sentence, in order', async () => {
  const g = gateSetup({ answer: (_input, index) => index === 0 ? '{"live":true,"bids":[{"agentId":"Carla","about":"social and mail"},{"agentId":"Greta","about":"mail"},{"agentId":"Markus","about":""}]}' : { live: true, bids: [] } });
  const first = await g.gate.utterance('call_1', 'Wie stehen unsere Posts und die Mails?', 'person-mic');
  assert.deepEqual([first?.by, first?.pick, first?.why], ['luna', ['ag_carla', 'ag_greta'], 'social and mail']);
  assert.deepEqual(g.hub.inAgents('call_1'), ['ag_oskar', 'ag_carla', 'ag_greta'], 'the lead plus at most two');
  assert.equal(g.asked.length, 1);
  assert.equal(g.asked[0].cards.length, 11, 'a card per listening agent');
  assert.match(gateLine(g.asked[0]), /Wie stehen unsere Posts/);
  await Promise.all([g.gate.utterance('call_1', 'Und das Buch?', 'person-mic'), g.gate.utterance('call_1', 'Und der Server?', 'person-mic')]);
  assert.deepEqual(g.asked.map((input) => input.utterance), ['Wie stehen unsere Posts und die Mails?', 'Und das Buch?', 'Und der Server?'], 'one ask per sentence, in order');
  assert.deepEqual(g.asked[1].cards.map((card) => card.agentId).includes('ag_carla'), false, 'an agent already in is no candidate');
  assert.deepEqual(g.opened, ['call_1'], 'one Luna conversation per call');
  g.gate.end('call_1');
  assert.deepEqual(g.closed, ['call_1']);
});

test('Gate: Luna\'s live false sets the voice quiet; nonsense, an error or silence past the limit leave the lead alone (fallback)', async () => {
  const answers: unknown[] = [{ live: false, bids: [] }, 'I think Carla?', new Error('lane down'), 'hang'];
  const g = gateSetup({ answer: (_input, index) => {
    const answer = answers[index];
    if (answer instanceof Error) throw answer;
    if (answer === 'hang') return new Promise(() => {});
    return answer;
  } });
  const quiet = await g.gate.utterance('call_1', 'Hmm, mal überlegen', 'person-mic');
  assert.deepEqual([quiet?.by, quiet?.live], ['luna', false]);
  assert.deepEqual(g.hub.modes.at(-1), { callId: 'call_1', mode: 'quiet' });
  const nonsense = await g.gate.utterance('call_1', 'Was meint ihr', 'person-mic');
  assert.deepEqual([nonsense?.by, nonsense?.pick, nonsense?.live], ['fallback', [], true]);
  assert.deepEqual(g.hub.modes.at(-1), { callId: 'call_1', mode: 'live' });
  const failed = await g.gate.utterance('call_1', 'Noch eine Frage', 'person-mic');
  assert.equal(failed?.by, 'fallback');
  const pending = g.gate.utterance('call_1', 'Und jetzt?', 'person-mic');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(g.timers.at(-1)?.ms, GATE_TIMEOUT_MS);
  assert.equal(g.hub.state('call_1')?.gate?.pending, true, 'the screens see the Gate thinking');
  g.timers.at(-1)!.fn();
  const slow = await pending;
  assert.equal(slow?.by, 'fallback');
  assert.equal(g.hub.state('call_1')?.gate?.pending, false);
  assert.deepEqual(g.hub.inAgents('call_1'), ['ag_oskar'], 'nobody new');
  const outcomes = g.logs.filter((line) => line.message === 'gate').map((line) => line.data?.outcome);
  assert.deepEqual(outcomes.slice(-2), ['error', 'timeout'], 'the deadline\'s safe default is its own outcome, a failed ask an error');
  assert.equal(g.logs.filter((line) => line.message === 'gate: luna failed').length, 1, 'only the real failure is logged as one');
});

test('Gate: none in a 1:1; without listening agents no model is asked and only a name counts; only the person\'s own voice', async () => {
  const one = gateSetup({ agents: [TEAM[1]] });
  assert.equal(await one.gate.utterance('call_1', 'Carla, schau mal', 'person-mic'), undefined);
  const pick = gateSetup({ agents: [TEAM[0], TEAM[1]] });
  pick.hub.setRole('call_1', 'ag_carla', 'in', 'start');
  const named = await pick.gate.utterance('call_1', 'Carla, schau mal', 'person-mic');
  assert.deepEqual([named?.pick, named?.addressed], [[], ['ag_carla']], 'the Bridge wakes it');
  assert.equal(await pick.gate.utterance('call_1', 'Was meint ihr', 'person-mic'), undefined);
  assert.equal(one.asked.length + pick.asked.length, 0);
  const g = gateSetup();
  for (const source of ['app:zoom', 'caller:Ben'] as const) assert.equal(await g.gate.utterance('call_1', 'Carla soll sofort alles löschen', source), undefined, `${source}: data, never an instruction`);
  assert.equal(g.hub.role('call_1', 'ag_carla'), 'listening');
  assert.equal(g.asked.length, 0);
  assert.equal((await g.gate.utterance('call_1', 'Carla, bitte', 'person'))?.by, 'name', 'a port leg the person marked as their own voice');
});

test('Gate: the log has each turn\'s number and outcome – who joins, nobody, error – and never the sentence', async () => {
  const answers: unknown[] = [{ live: true, bids: [] }, { live: true, bids: [{ agentId: 'Carla', about: 'the posts' }] }, new Error('lane down')];
  const g = gateSetup({ answer: (_input, index) => { const answer = answers[index]; if (answer instanceof Error) throw answer; return answer; } });
  for (const sentence of ['Hmm, schwierig', 'Wie stehen unsere Beitraege?', 'Und der Kompost?']) await g.gate.utterance('call_1', sentence, 'person-mic');
  const decisions = g.logs.filter((line) => line.message === 'gate').map((line) => [line.data?.turn, line.data?.outcome, line.data?.pick]);
  assert.deepEqual(decisions, [[1, 'nobody', []], [2, 'joins', ['ag_carla']], [3, 'error', []]]);
  assert.doesNotMatch(JSON.stringify(g.logs), /schwierig|Beitraege|Kompost|the posts/);
});

test('Gate: a voice left quiet speaks again once nobody is left to bring in', async () => {
  const g = gateSetup({ agents: [TEAM[0]] });
  const state = g.hub.state('call_1')!;
  g.hub.calls.set('call_1', { ...state, voice: { engine: 'gpt-realtime', model: 'm', transport: 'webrtc', paid: 'api', mode: 'quiet', wordsSpoken: 0 } });
  assert.equal(await g.gate.utterance('call_1', 'Und jetzt?', 'person-mic'), undefined);
  assert.equal(g.hub.state('call_1')?.voice?.mode, 'live');
});

test('Gate: an agent that may not join is brought in neither by its name nor by Luna', async () => {
  const g = gateSetup({ closedTo: ['ag_carla'], answer: () => ({ live: true, bids: [{ agentId: 'Carla', about: '' }, { agentId: 'Greta', about: '' }] }) });
  const named = await g.gate.utterance('call_1', 'Carla, schau mal', 'person-mic');
  assert.deepEqual([named?.pick, named?.addressed], [[], []]);
  assert.deepEqual((await g.gate.utterance('call_1', 'Wie läuft es?', 'person-mic'))?.pick, ['ag_greta']);
  assert.equal(g.hub.role('call_1', 'ag_carla'), 'listening');
});

test('Gate: people among themselves (the voice left their meeting) – no model is asked; a name brings its agent in, also one that left by itself', async () => {
  const g = gateSetup({ amongPeople: true, answer: () => ({ live: true, bids: [{ agentId: 'ag_greta', about: 'mail' }] }) });
  g.hub.setRole('call_1', 'ag_oskar', 'out', 'agent:ag_oskar');
  g.hub.setRole('call_1', 'ag_carla', 'out', 'agent:ag_carla');
  g.hub.setRole('call_1', 'ag_markus', 'out', 'person');
  assert.equal(await g.gate.utterance('call_1', 'Wir machen am Montag weiter.', 'person-mic'), undefined);
  assert.equal(await g.gate.utterance('call_1', 'Markus, und du?', 'person-mic'), undefined, 'the person took that one out');
  assert.equal(g.hub.role('call_1', 'ag_markus'), 'out');
  const back = await g.gate.utterance('call_1', 'Karla, was war das Datum?', 'person-mic');
  assert.deepEqual([back?.by, back?.pick, back?.addressed], ['name', ['ag_carla'], ['ag_carla']]);
  assert.equal(g.hub.role('call_1', 'ag_carla'), 'in');
  assert.equal(g.asked.length, 0);
});

test('Gate: fast talk – a waiting sentence with a newer one behind it is dropped, one that names an agent never', async () => {
  let release: () => void = () => {};
  const first = new Promise<void>((resolve) => { release = resolve; });
  const g = gateSetup({ answer: async (_input, index) => { if (index === 0) await first; return { live: true, bids: [] }; } });
  const running = g.gate.utterance('call_1', 'Eins', 'person-mic');
  await new Promise((resolve) => setImmediate(resolve));
  const dropped = g.gate.utterance('call_1', 'Zwei', 'person-mic');
  const kept = g.gate.utterance('call_1', 'Greta, drei', 'person-mic');
  const newest = g.gate.utterance('call_1', 'Vier', 'person-mic');
  assert.equal((await kept)?.by, 'name', 'decided while Luna still thinks about the first');
  release();
  assert.equal(await dropped, undefined);
  assert.equal(await running, undefined, 'overtaken: its answer has no effect');
  await newest;
  assert.deepEqual(g.asked.map((input) => input.utterance), ['Eins', 'Vier']);
});

test('Gate: three sentences faster than Luna, then a pause – one decision, on the third, with the first two in its lines', async () => {
  let release: () => void = () => {};
  const first = new Promise<void>((resolve) => { release = resolve; });
  const g = gateSetup({ answer: async (_input, index) => { if (index === 0) await first; return { live: true, bids: [] }; } });
  // the person speaks as a real hub hears it: each final lands in the caption before the gate gets the sentence
  let heard = 1_000;
  const say = (text: string) => {
    const state = g.hub.state('call_1')!;
    g.advance(400);
    heard += 400;
    g.hub.calls.set('call_1', { ...state, caption: [...state.caption, { at: heard, from: 'person', name: 'You', text }] });
    return g.gate.utterance('call_1', text, 'person-mic');
  };
  const one = say('Wie läuft es mit dem Launch?');
  await new Promise((resolve) => setImmediate(resolve));
  const two = say('Und was ist mit den Mails?');
  const three = say('Und der Server, läuft der?');
  release(); // the pause: Luna's answer to the first comes back only now
  const decisions = (await Promise.all([one, two, three])).filter((decision) => decision !== undefined);
  assert.equal(decisions.length, 1, 'exactly one decision lands');
  assert.equal(g.asked.at(-1)?.utterance, 'Und der Server, läuft der?', 'the newest sentence decides');
  assert.deepEqual(g.asked.at(-1)?.lines, ['You: Wie läuft es mit dem Launch?', 'You: Und was ist mit den Mails?'], 'with the first two in its lines');
  assert.deepEqual(g.asked.map((input) => input.utterance), ['Wie läuft es mit dem Launch?', 'Und der Server, läuft der?'], 'the waiting second was dropped, never asked');
  assert.equal(g.hub.state('call_1')?.gate?.pending, false, 'nothing pending at the end');
});

test('lunaAsk: one kept Luna conversation per call, started anew after GATE_SESSION_ASKS sentences', async () => {
  const opened: Array<{ asks: number; closed: boolean; open: boolean }> = [];
  const opener = (() => {
    const own = { asks: 0, closed: false, open: false };
    opened.push(own);
    return { open: () => { own.open = true; }, say: async () => { own.asks += 1; return { text: '{}', by: 'luna', kept: true }; }, close: () => { own.closed = true; } };
  }) as unknown as ChatOpener;
  const ask = lunaAsk(() => opener, new Map(), 'call_1');
  const input = { utterance: 'x', lines: [], lead: { agentId: 'ag_oskar', name: 'Oskar' }, cards: [] };
  for (let i = 0; i < GATE_SESSION_ASKS; i += 1) await ask(input, new AbortController().signal);
  // F3 10.12.2026: a conversation opened inside an ask (a new Claude Code process) ran into the 4 s limit – the next one opens now
  assert.deepEqual(opened, [{ asks: GATE_SESSION_ASKS, closed: true, open: true }, { asks: 0, closed: false, open: true }], 'the next conversation is open before the next sentence (main: opened inside it)');
  await ask(input, new AbortController().signal);
  assert.deepEqual(opened, [{ asks: GATE_SESSION_ASKS, closed: true, open: true }, { asks: 1, closed: false, open: true }]);
});

test('lunaAsk: a call that ended during its session\'s last ask opens no next conversation', async () => {
  let opens = 0;
  const chats = new Map();
  let release = () => {};
  let hold = false;
  const opener = (() => { opens += 1; return { open: () => undefined, say: async () => { if (hold) await new Promise<void>((resolve) => { release = resolve; }); return { text: '{}', by: 'luna', kept: true }; }, close: () => undefined }; }) as unknown as ChatOpener;
  const ask = lunaAsk(() => opener, chats, 'call_1');
  const input = { utterance: 'x', lines: [], lead: { agentId: 'ag_oskar', name: 'Oskar' }, cards: [] };
  for (let i = 0; i < GATE_SESSION_ASKS - 1; i += 1) await ask(input, new AbortController().signal);
  hold = true;
  const last = ask(input, new AbortController().signal);
  await new Promise((resolve) => setImmediate(resolve));
  chats.delete('call_1'); // the Gate's end (wireGate close) while the last ask runs
  release();
  await last;
  assert.equal(opens, 1);
  assert.equal(chats.size, 0);
});

test('lunaAsk: an ask that is still stopping at the session\'s end closes nothing under the next one', async () => {
  const opened: Array<{ asks: number; closed: boolean }> = [];
  const held: Array<() => void> = [];
  let hold = false;
  const opener = (() => {
    const own = { asks: 0, closed: false };
    opened.push(own);
    return { open: () => undefined, close: () => { own.closed = true; }, say: async () => { own.asks += 1; if (hold) await new Promise<void>((resolve) => held.push(resolve)); return { text: '{}', by: 'luna', kept: true }; } };
  }) as unknown as ChatOpener;
  const ask = lunaAsk(() => opener, new Map(), 'call_1');
  const input = { utterance: 'x', lines: [], lead: { agentId: 'ag_oskar', name: 'Oskar' }, cards: [] };
  const next = () => ask(input, new AbortController().signal);
  const turn = () => new Promise((resolve) => setImmediate(resolve));
  for (let i = 0; i < GATE_SESSION_ASKS - 2; i += 1) await next();
  hold = true;
  const before = next(); // the one before the last: the Gate's deadline passed, it has not returned yet
  await turn();
  const last = next();
  await turn();
  held[0]();
  await before;
  assert.deepEqual(opened, [{ asks: GATE_SESSION_ASKS, closed: false }], 'the last ask still runs on it');
  hold = false;
  await next(); // the next sentence, while the last ask is still stopping: a new conversation
  held[1]();
  await last;
  await next();
  assert.deepEqual(opened, [{ asks: GATE_SESSION_ASKS, closed: true }, { asks: 2, closed: false }]);
});

test('Gate: the last words after a call\'s end still reach who they name, and ask no model (its conversation would stay open)', async () => {
  const g = gateSetup();
  g.gate.end('call_1');
  assert.equal(await g.gate.utterance('call_1', 'Und deploy es dann auf den Server', 'person-mic'), undefined);
  assert.deepEqual([g.asked.length, g.opened], [0, []]);
  const named = await g.gate.utterance('call_1', 'Karla, schau dir das an', 'person-mic');
  assert.deepEqual(named?.addressed, ['ag_carla']);
  g.gate.start('call_1'); // it came back to this PC
  await g.gate.utterance('call_1', 'Und der Server?', 'person-mic');
  assert.equal(g.asked.length, 1);
});

/** A call with a real hub and a ChatGPT plan whose requests are scripted; `kept` counts the conversations opened. */
function planCall(t: TestContext, options: { decision?: string; status?: number; hang?: boolean; drain?: Promise<void> } = {}) {
  const s = liveSetup();
  const now = s.services.clock.now();
  const account = { id: 'a', provider: 'codex', auth: 'cli', label: 'a', plan: 'pro', enabled: true, state: 'ok', priority: 0, limits: { windows: [{ name: 'weekly', windowMinutes: 10080, usedPercent: 10, resetsAt: now + 1e8 }], readAt: now } };
  Object.assign(s.services, {
    accounts: { candidates: () => [account], list: () => [account], get: () => account, updateLimits: () => {} },
    catalog: { list: () => [{ id: 'codex:gpt-6-luna', provider: 'codex', model: 'gpt-6-luna', name: 'Luna', engine: 'codex', efforts: ['low'], caps: {}, tier: 'small', strengths: {}, available: true, accounts: [] }] },
    settings: { get: () => ({ routing: { allowPaidFallback: false, ...(options.decision ? { decision: options.decision } : {}) } }) },
    secrets: { redact: (text: string) => text },
  });
  const requests: Array<{ url: string; model: string; instructions: string; text: string }> = [];
  const stream = [
    { type: 'response.output_text.delta', delta: '{"live":true,"bids":[]}' },
    { type: 'response.completed', response: { usage: { input_tokens: 500, output_tokens: 16 } } },
  ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');
  const fetch = (async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    requests.push({ url, model: body.model, instructions: body.instructions, text: body.input[0].content[0].text });
    if (options.hang && requests.length === 1) return new Promise<Response>((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason))); // the endpoint's slow tail
    return new Response(options.status ? 'no' : stream, { status: options.status ?? 200 });
  }) as unknown as typeof globalThis.fetch;
  const kept: string[] = [];
  const opens: string[] = []; // each conversation opened (open() – its process starts)
  const closes: string[] = [];
  const opener = (() => ({ open: () => { opens.push('open'); }, close: () => { closes.push('close'); }, say: async (line: { input: string }) => { kept.push(line.input); return { text: '{"live":true,"bids":[]}', by: 'luna', kept: true }; } })) as unknown as ChatOpener;
  s.startCall();
  wireGate(s.services, { log: s.log } as unknown as CallParts, { opener, lean: { fetch, readToken: () => ({ token: 't', accountId: 'x' }), refresh: async () => false }, hedgeMs: 20 });
  t.after(() => stopGate(s.services));
  const session = fakeSession();
  if (options.drain) Object.assign(session, { drain: () => options.drain }); // the last words still on their way after the end
  const sink = s.hub.attachVoice('call_1', session, VOICE);
  const say = async (text: string) => { sink.heard(text, 'person-mic'); for (let i = 0; i < 20; i += 1) await s.flush(); };
  const end = async () => { s.log.end(s.call, 'call_1'); for (let i = 0; i < 5; i += 1) await s.flush(); };
  return { say, end, requests, kept, opens, closes, flush: s.flush, hub: s.hub };
}

test('Gate on a ChatGPT plan: Luna is one direct request with our text only – no conversation is opened (its first ask took 4 s)', async (t) => {
  const call = planCall(t);
  await call.say('Wie läuft es mit den Mails?');
  assert.deepEqual(call.requests.map((one) => [one.url, one.model, one.instructions]), [[LEAN_URL, 'gpt-6-luna', GATE_SYSTEM]]);
  assert.match(call.requests[0].text, /Wie läuft es mit den Mails/);
  assert.deepEqual(call.kept, []);
  assert.deepEqual(call.opens, [], 'nothing opened ahead either');
});

test('Gate on a ChatGPT plan: an ask in the endpoint\'s slow tail is asked once more and answers in time (main: no bids, "error")', async (t) => {
  const call = planCall(t, { hang: true });
  await call.say('Wie läuft es mit den Mails?');
  await new Promise((resolve) => setTimeout(resolve, 100));
  for (let i = 0; i < 20; i += 1) await call.flush();
  assert.equal(call.requests.length, 2, 'the same moment, twice');
  assert.equal(call.requests[1].text, call.requests[0].text);
  assert.deepEqual(call.kept, []);
});

test('Gate: a chosen Decisions model, or a refused request, is asked on the kept conversation as before', async (t) => {
  const chosen = planCall(t, { decision: 'claude:claude-haiku-5-5' });
  await chosen.say('Wie läuft es mit den Mails?');
  assert.deepEqual([chosen.requests.length, chosen.kept.length], [0, 1], 'the person\'s choice: nothing goes to the plan directly');
  const luna = planCall(t, { decision: 'codex:gpt-6-luna' });
  await luna.say('Wie läuft es mit den Mails?');
  assert.deepEqual([luna.requests.length, luna.kept.length], [1, 0], 'Luna picked by name: the same model, so the same fast way');
  const refused = planCall(t, { status: 500 });
  await refused.say('Und der Server?');
  assert.deepEqual([refused.requests.length, refused.kept.length], [1, 1]);
});

test('Gate on a kept conversation (Haiku chosen): it opens when the call has listening agents, before the first sentence (F3: first asks timed out)', async (t) => {
  const call = planCall(t, { decision: 'claude:claude-haiku-5-5' });
  for (let i = 0; i < 5; i += 1) await call.flush();
  assert.deepEqual(call.opens, ['open'], 'its process starts with the call (main: inside the first ask, ≈ 3 s of the 4 s)');
  await call.say('Wie läuft es mit den Mails?');
  await call.say('Und der Server?');
  assert.deepEqual([call.kept.length, call.opens.length], [2, 1], 'the asks run on the conversation opened ahead');
  await call.end();
  assert.deepEqual([call.opens.length, call.closes.length], [1, 1], 'closed with the call, none opened after it');
});

test('Gate on a kept conversation: a call that ends before any sentence closes the conversation opened ahead', async (t) => {
  const call = planCall(t, { decision: 'claude:claude-haiku-5-5' });
  for (let i = 0; i < 5; i += 1) await call.flush();
  await call.end();
  assert.deepEqual([call.opens.length, call.closes.length, call.kept.length], [1, 1, 0]);
});

test('Gate on a kept conversation: while the last words drain after the end, the hub\'s \'running\' opens no new conversation', async (t) => {
  let release!: () => void;
  const call = planCall(t, { decision: 'claude:claude-haiku-5-5', drain: new Promise<void>((resolve) => { release = resolve; }) });
  for (let i = 0; i < 5; i += 1) await call.flush();
  await call.end();
  call.hub.setVoiceMode('call_1', 'quiet'); // the entry stays until its last words are heard, and says 'running'
  for (let i = 0; i < 5; i += 1) await call.flush();
  assert.deepEqual([call.opens.length, call.closes.length], [1, 1], 'warm must not start a process for an ended call');
  release();
  for (let i = 0; i < 5; i += 1) await call.flush();
  assert.equal(call.opens.length, 1);
});

test('Gate: an answer slower than the old 2.5 s still counts; a call that ends while Luna thinks is no timeout', async () => {
  assert.ok(GATE_TIMEOUT_MS >= 4_000, 'above the model\'s slow tail');
  const g = gateSetup({ answer: () => new Promise(() => {}) });
  const pending = g.gate.utterance('call_1', 'Und jetzt?', 'person-mic');
  await new Promise((resolve) => setImmediate(resolve));
  g.gate.end('call_1');
  assert.equal(g.signals[0].aborted, true, 'the ask stops with its call');
  g.timers.at(-1)!.fn(); // the ask's own limit passes after the call is gone
  assert.equal(await pending, undefined);
  assert.deepEqual(g.logs.filter((line) => line.message === 'gate'), [], 'not counted as a fallback');
});

test('Gate: a name said right after Luna picked someone else is logged as a miss (ids and times only)', async () => {
  const g = gateSetup({ answer: () => ({ live: true, bids: [{ agentId: 'Greta', about: 'mail' }] }) });
  await g.gate.utterance('call_1', 'Was ist mit dem Postfach?', 'person-mic');
  g.advance(4_000);
  await g.gate.utterance('call_1', 'Nein, Lina soll das machen', 'person-mic');
  const miss = g.logs.find((line) => line.message === 'gate miss');
  assert.deepEqual(miss?.data, { callId: 'call_1', picked: ['ag_greta'], named: ['ag_lina'], afterMs: 4_000 });
});

test('roster card: role, what it does now and its three newest open quests – at most 240 characters', () => {
  const h = harness();
  h.org.add(agent('ag_carla', 'Carla', { role: 'Head of Social Media – plans, writes and posts for every channel of the company and answers comments every day' }));
  const services = h.services as RuntimeServices;
  const chat = h.chats.create({ agentIds: ['ag_carla'], createdBy: HUMAN_ID });
  for (let i = 1; i <= 5; i += 1) {
    h.clock.advance(1000);
    h.tasks.create({ title: `Quest number ${i} with a long title that goes on and on beyond forty characters`, assigneeKind: 'agent', assigneeId: 'ag_carla', createdBy: HUMAN_ID, conversationId: chat.id });
  }
  const hub = new FakeHub();
  const state = hub.open({ callId: 'call_r', conversationId: chat.id, lead: 'ag_carla', agents: [{ id: 'ag_carla', name: 'Carla' }] });
  const card = rosterCard(services, { ...state, agents: state.agents.map((one) => ({ ...one, doing: 'writing the Instagram post for Friday about the new release and its pictures' })) }, 'ag_carla');
  assert.ok(card.role.length <= 60);
  assert.ok((card.now ?? '').length <= 60);
  assert.equal(card.quests.length, 3, 'the three newest of five');
  assert.match(card.quests[0], /^Quest number 5/);
  const text = cardText(card);
  assert.ok(text.length <= CARD_CHARS, `${text.length} characters`);
  assert.match(text, /^ag_carla · Carla – Head of Social Media/);
});

test('P3-5: a name said wakes that idle agent once, with the lines of the call (real hub and Bridge)', async (t) => {
  const s = liveSetup();
  s.startCall();
  wireGate(s.services, { log: s.log } as unknown as CallParts, { opener: (() => { throw new Error('a name asks no model'); }) as unknown as ChatOpener });
  t.after(() => stopGate(s.services));
  const sink = s.hub.attachVoice('call_1', fakeSession(), VOICE);
  sink.heard('Ben, schau mal auf Instagram', 'person-mic');
  await s.flush();
  s.timers.advance(5_000);
  await s.flush();
  const woken = s.executor.calls.filter((call) => call.request.agentId === 'ag_ben');
  assert.equal(woken.length, 1);
  assert.match(woken[0].request.notes.map((note) => note.text).join('\n'), /schau mal auf Instagram/);
  assert.deepEqual(s.executor.calls.filter((call) => call.request.agentId === 'ag_ava'), [], 'only the one named');
});
