// The turns from before a fresh start (EngineTurnInput.earlier) as each engine sends them: once, with their roles, in their order,
// ahead of the live block and the turn's input. Claude Code gets them as a transcript it resumes from, Codex as items of its
// new thread, the HTTP engines as messages of the request. What an engine cannot take as turns goes once as text, never both.
// Owns: these assertions only. Never: a real CLI, a provider or the disk (scripted over fakes.ts, http-fixture.ts).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { applyFold } from '../../../src/runtime/agents/compact.ts';
import { claudeHistory } from '../../../src/runtime/engines/claude/history.ts';
import { CodexEngine } from '../../../src/runtime/engines/codex/engine.ts';
import { AnthropicEngine } from '../../../src/runtime/engines/http/anthropic.ts';
import { CompatibleEngine } from '../../../src/runtime/engines/http/compatible.ts';
import { OpenAiEngine } from '../../../src/runtime/engines/http/openai.ts';
import { earlierText } from '../../../src/runtime/engines/shared.ts';
import type { EarlierTurn } from '../../../src/runtime/engines/types.ts';
import { claudeAccount, claudeSetup, type ClaudeScript } from './claude-fixture.ts';
import { account, fakeFinder, fakeSpawn, testSupervisor, turnInput } from './fakes.ts';
import { sendSse, serve } from './http-fixture.ts';
import { freshStart, freshText } from '../../../src/runtime/context/fresh-start.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { MAIN_THREAD } from '../../../src/shared/model/origin.ts';
import { setup } from '../agents/fixture.ts';

const EARLIER: EarlierTurn[] = [
  { role: 'user', text: 'Paint the fence green.' },
  { role: 'assistant', text: 'The fence is green.' },
  { role: 'user', text: 'Now the gate.' },
  { role: 'user', text: 'And oil its hinge.' },
];
const LIVE = '<live>\nVOLATILE\n</live>';
const TEXTS = [...EARLIER.map((turn) => turn.text), LIVE, 'hello'];
/** How often each text stands in what was sent. */
const times = (sent: unknown) => TEXTS.map((text) => JSON.stringify(sent).split(JSON.stringify(text).slice(1, -1)).length - 1);
const ONCE = TEXTS.map(() => 1);
const texts = (content: any[]): string[] => content.map((part) => part.text);

// ------------------------------------------------------------------ Claude Code

const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1]!;
const historyOf = (args: string[]) => args.find((arg) => arg.endsWith('.history.jsonl'));

/** One model call and its answer: a record of the turn is made at a model call. */
const CALL = { type: 'stream_event', event: { type: 'message_start', message: { usage: { input_tokens: 5 } } } };
const answered = (session: string) => [CALL, { type: 'result', subtype: 'success', is_error: false, result: 'Done.', session_id: session }];

function claude(script: ClaudeScript = {}) {
  const h = claudeSetup({ turn: (_call, session) => answered(session), ...script });
  const records: any[] = [];
  const run = (patch: Record<string, unknown> = {}) => h.engine.run(turnInput({ account: claudeAccount(), earlier: EARLIER, onRequest: (_boundary: string, body: unknown) => { records.push(body); }, ...patch }).input);
  const turns = () => h.cli.of('turn').map(({ args, child }) => ({ args, content: (child.lines.find((line: any) => line.type === 'user') as any)?.message.content as any[] | undefined }));
  return { ...h, records, run, turns };
}

test("claude: the transcript's rows are the turns up to my last answer, chained; the user turns after it are handed back", () => {
  let n = 0;
  const { transcript, rest } = claudeHistory(EARLIER, { cwd: '/work', uuid: () => `id-${++n}`, now: () => Date.UTC(2026, 11, 19, 9) });
  assert.ok(transcript!.endsWith('\n'));
  const rows = transcript!.trimEnd().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(rows.map((row) => [row.type, row.message.role, texts(row.message.content)]), [['user', 'user', ['Paint the fence green.']], ['assistant', 'assistant', ['The fence is green.']]]);
  assert.deepEqual(rows.map((row) => [row.parentUuid, row.uuid]), [[null, 'id-2'], ['id-2', 'id-3']]);
  assert.deepEqual([...new Set(rows.map((row) => `${row.sessionId} ${row.cwd} ${row.timestamp}`))], ['id-1 /work 2026-12-19T09:00:00.000Z']);
  assert.deepEqual(rest, EARLIER.slice(2));
  assert.deepEqual(claudeHistory([EARLIER[0]!], { cwd: '/work', uuid: () => 'id', now: () => 0 }), { rest: [EARLIER[0]] }, 'without an answer of mine there is no transcript');
  assert.deepEqual(claudeHistory([], { cwd: '/work', uuid: () => 'id', now: () => 0 }), { rest: [] });
});

test('claude: a fresh session resumes from the transcript under its own id; what came after my last answer leads the first message', async () => {
  const h = claude();
  const result = await h.run();
  assert.equal(result.stop, 'done');
  const [turn, ...more] = h.turns();
  assert.equal(more.length, 0);
  const file = historyOf(turn!.args)!;
  assert.equal(after(turn!.args, '--resume'), file);
  assert.ok(turn!.args.includes('--fork-session'));
  assert.equal(result.session?.ref, after(turn!.args, '--session-id'), 'the session is the new one, not the file');
  assert.deepEqual(texts(turn!.content!), ['Now the gate.', 'And oil its hinge.', LIVE, 'hello']);
  assert.deepEqual(times([h.written.get(file)!.split('\n').filter(Boolean).map((line) => JSON.parse(line)), turn!.content]), ONCE);
  assert.ok(h.removed.includes(file), 'the file goes when the turn ends');
  const [record] = h.records;
  assert.deepEqual(record.earlier, EARLIER.slice(0, 2));
  assert.deepEqual(times([record.earlier, record.stdin]), ONCE, 'the record has each once too');
});

test('claude: the transcript goes as soon as the CLI has named its session, not only when the turn ends', async () => {
  const h = claude();
  let gone: boolean | undefined;
  const result = await h.run({ onEvent: (event: { type: string }) => { if (event.type === 'usage') gone ??= h.removed.includes(historyOf(h.turns()[0]!.args)!); } });
  assert.equal(result.stop, 'done');
  assert.equal(gone, true, 'removed while the model works: a crash after it leaves nothing behind');
});

test('claude: a resumed session has its turns already and gets none again', async () => {
  const h = claude();
  const first = await h.run();
  await h.run({ runId: 'run_2', session: first.session });
  const second = h.turns()[1]!;
  assert.equal(historyOf(second.args), undefined);
  assert.equal(after(second.args, '--resume'), first.session!.ref);
  assert.deepEqual(texts(second.content!), [LIVE, 'hello']);
});

test('claude: a CLI that cannot take the transcript gets the same turns once as text, in a session of its own', async () => {
  const none = (session: string) => [{ type: 'result', subtype: 'error_during_execution', is_error: true, errors: [`No conversation found with session ID: ${session}`], session_id: session }];
  const scripts: Record<string, ClaudeScript> = {
    'ends without a line': { refuse: (args) => Boolean(historyOf(args)) },
    'finds no conversation': { turn: (call, session) => (historyOf(call.args) ? none(session) : answered(session)) },
  };
  for (const [name, script] of Object.entries(scripts)) {
    const h = claude(script);
    const result = await h.run();
    assert.deepEqual([result.stop, result.text], ['done', 'Done.'], name);
    const turns = h.turns();
    assert.deepEqual(turns.map((turn) => Boolean(historyOf(turn.args))), [true, false], name);
    assert.equal(turns[1]!.args.includes('--resume'), false, name);
    assert.deepEqual(texts(turns[1]!.content!), [earlierText(EARLIER), LIVE, 'hello'], name);
    assert.deepEqual(times(turns[1]!.content), ONCE, name);
    assert.equal(result.session?.ref, after(turns[1]!.args, '--session-id'), name);
    const record = h.records.at(-1);
    assert.deepEqual(times([record.earlier, record.stdin]), ONCE, name);
  }
});

test('claude: once a model call ran, or the account refused, the turn is not sent a second time', async () => {
  const failed = (text: string) => ({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: [text] });
  for (const lines of [[CALL, failed('No conversation found with session ID: x')], [failed('Not logged in')], [failed('something else')]]) {
    const h = claude({ turn: () => lines });
    const result = await h.run();
    assert.equal(result.stop, 'error');
    assert.equal(h.turns().length, 1, JSON.stringify(lines));
  }
});

// ------------------------------------------------------------------ Codex

function codex(inject: 'ok' | 'error' | 'silent' = 'ok') {
  const requests: any[] = [];
  let turns = 0;
  const { spawn } = fakeSpawn(({ child }) => {
    child.onLine = (msg) => {
      if (!msg.method) return;
      requests.push(msg);
      if (msg.id === undefined) return;
      switch (msg.method) {
        case 'initialize': child.send({ id: msg.id, result: { userAgent: 'workforce/0.177.4 (Windows)' } }); break;
        case 'thread/start': child.send({ id: msg.id, result: { thread: { id: 'thr_1' } } }); break;
        case 'thread/resume': child.send({ id: msg.id, result: { thread: { id: msg.params.threadId } } }); break;
        case 'thread/inject_items':
          if (inject === 'ok') child.send({ id: msg.id, result: {} });
          else if (inject === 'error') child.send({ id: msg.id, error: { code: -32601, message: 'unknown method' } });
          else child.exit(1); // the connection is gone: nobody knows whether the items arrived
          break;
        case 'turn/start': {
          const id = `turn_${++turns}`;
          child.send({ id: msg.id, result: { turn: { id, status: 'inProgress' } } });
          child.send({ method: 'item/completed', params: { threadId: msg.params.threadId, turnId: id, item: { id: `m${turns}`, type: 'agentMessage', text: 'ok' } } });
          child.send({ method: 'turn/completed', params: { threadId: msg.params.threadId, turn: { id, status: 'completed' } } });
          break;
        }
        default: child.send({ id: msg.id, error: { code: -32601, message: 'nope' } });
      }
    };
  });
  const engine = new CodexEngine({ supervisor: testSupervisor(spawn), finder: fakeFinder({ codex: '/bin/codex' }), cwd: '/engine-cwd', version: '0.2.0', realpath: async (dir) => dir });
  return { engine, requests, sent: (method: string) => requests.filter((request) => request.method === method).map((request) => request.params) };
}

test('codex: a new thread gets the turns as its items before its first turn and before the session is bound; the next turn gets none', async (t) => {
  const h = codex();
  t.after(() => h.engine.dispose());
  const records: any[] = [];
  const events: any[] = [];
  const first = await h.engine.run(turnInput({ earlier: EARLIER, onRequest: (_boundary: string, body: unknown) => records.push(structuredClone(body)), onEvent: (event: any) => { events.push([event.type, h.sent('thread/inject_items').length]); } }).input);
  assert.equal(first.stop, 'done');
  assert.deepEqual(h.sent('thread/inject_items'), [{
    threadId: 'thr_1',
    items: EARLIER.map(({ role, text }) => ({ type: 'message', role, content: [{ type: role === 'assistant' ? 'output_text' : 'input_text', text }] })),
  }]);
  const order = h.requests.map((request) => request.method);
  assert.ok(order.indexOf('thread/inject_items') < order.indexOf('turn/start'), order.join(' '));
  assert.deepEqual(events.find(([type]) => type === 'session'), ['session', 1], 'a bound session holds them');
  assert.deepEqual(texts(h.sent('turn/start')[0].input), [LIVE, 'hello']);
  assert.deepEqual(times([records[0].earlier, records[0].params.input]), ONCE);
  await h.engine.run(turnInput({ runId: 'run_2', earlier: EARLIER, session: first.session }).input);
  assert.equal(h.sent('thread/inject_items').length, 1);
  assert.deepEqual(texts(h.sent('turn/start')[1].input).filter((text) => EARLIER.some((turn) => text.includes(turn.text))), []);
});

test('codex: a server that refuses the items gets the same turns once as text ahead of the input', async (t) => {
  const h = codex('error');
  t.after(() => h.engine.dispose());
  const records: any[] = [];
  const result = await h.engine.run(turnInput({ earlier: EARLIER, onRequest: (_boundary: string, body: unknown) => records.push(structuredClone(body)) }).input);
  assert.equal(result.stop, 'done');
  const [start] = h.sent('turn/start');
  assert.deepEqual(times(start.input), ONCE);
  assert.ok(texts(start.input).includes(earlierText(EARLIER)));
  assert.deepEqual([records[0].earlier, times(records[0].params.input)], [undefined, ONCE]);
});

test('codex: when nobody knows whether the items arrived the thread is not used: no turn, no session', async (t) => {
  const h = codex('silent');
  t.after(() => h.engine.dispose());
  const { input, events } = turnInput({ earlier: EARLIER });
  const result = await h.engine.run(input);
  assert.deepEqual([result.stop, result.session], ['error', undefined]);
  assert.equal(h.sent('turn/start').length, 0);
  assert.equal(events.some((event: any) => event.type === 'session'), false);
});

// ------------------------------------------------------------------ HTTP engines

async function posted(t: TestContext, make: (url: string) => { engine: { run(input: any): Promise<any> }; acc: any }, events: unknown[], patch: Record<string, unknown> = {}) {
  const server = await serve((_req, res) => sendSse(res, events));
  t.after(() => server.close());
  const { engine, acc } = make(`${server.url}/v1`);
  const result = await engine.run(turnInput({ account: acc, earlier: EARLIER, ...patch }).input);
  assert.equal(result.stop, 'done', JSON.stringify(result.error));
  return server.requests.find((request) => request.method === 'POST')!.body;
}

const ANTHROPIC = [
  { type: 'message_start', message: { id: 'msg', type: 'message', role: 'assistant', content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ok' } }, { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }, { type: 'message_stop' },
];
const OPENAI = [{ type: 'response.output_text.delta', delta: 'ok' }, { type: 'response.completed', response: { id: 'resp', status: 'completed', output: [{ type: 'message', id: 'm', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text: 'ok', annotations: [] }] }], usage: { input_tokens: 1, output_tokens: 1 } } }];
const CHAT = [{ id: 'cc', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }] }, '[DONE]'];
const key = { apiKey: async () => 'test-key' };

test('anthropic: the turns are messages of the request ahead of this turn; the system prompt stays the stable part', async (t) => {
  const body = await posted(t, (url) => ({ engine: new AnthropicEngine({ ...key, readFile: async () => new Uint8Array() }), acc: account({ provider: 'anthropic', auth: 'api', baseUrl: url }) }), ANTHROPIC, { model: 'claude-opus-5-5' });
  assert.deepEqual(body.messages.slice(0, -1), EARLIER.map(({ role, text }) => ({ role, content: [{ type: 'text', text }] })));
  assert.deepEqual([body.messages.at(-1).role, texts(body.messages.at(-1).content)], ['user', [LIVE, 'hello']]);
  assert.deepEqual(texts(body.system), ['STABLE']);
  assert.deepEqual(times(body), ONCE);
});

test('openai: the turns are input items between the developer message and this turn', async (t) => {
  const body = await posted(t, (url) => ({ engine: new OpenAiEngine({ ...key, readFile: async () => new Uint8Array() }), acc: account({ provider: 'openai', auth: 'api', baseUrl: url }) }), OPENAI);
  assert.equal(body.input[0].role, 'developer');
  assert.deepEqual(body.input.slice(1, -1), EARLIER.map(({ role, text }) => ({ role, content: [{ type: role === 'assistant' ? 'output_text' : 'input_text', text }] })));
  assert.deepEqual([body.input.at(-1).role, texts(body.input.at(-1).content)], ['user', [LIVE, 'hello']]);
  assert.deepEqual(times(body), ONCE);
});

test('compatible: user and assistant alternate, as local chat templates ask; neighbours of one role are one message', async (t) => {
  const body = await posted(t, (url) => ({ engine: new CompatibleEngine(key), acc: account({ provider: 'compatible', auth: 'api_key', baseUrl: url }) }), CHAT);
  assert.deepEqual(body.messages.map((message: any) => message.role), ['system', 'user', 'assistant', 'user']);
  assert.deepEqual([body.messages[1].content, body.messages[2].content], ['Paint the fence green.', 'The fence is green.']);
  const said = JSON.stringify(body.messages[3].content);
  const places = ['Now the gate.', 'And oil its hinge.', 'VOLATILE', 'hello'].map((text) => said.indexOf(text));
  assert.ok(places.every((place, i) => place >= 0 && (i === 0 || place > places[i - 1]!)), said);
  assert.deepEqual(times(body), ONCE);
});

test('without turns from before, a request is what it was: one message of this turn', async (t) => {
  const body = await posted(t, (url) => ({ engine: new AnthropicEngine({ ...key, readFile: async () => new Uint8Array() }), acc: account({ provider: 'anthropic', auth: 'api', baseUrl: url }) }), ANTHROPIC, { model: 'claude-opus-5-5', earlier: undefined });
  assert.equal(body.messages.length, 1);
  const h = claude();
  await h.run({ earlier: undefined });
  assert.equal(h.turns()[0]!.args.includes('--resume'), false);
  assert.deepEqual(texts(h.turns()[0]!.content!), [LIVE, 'hello']);
});

// ------------------------------------------------------------------ the handover

const HANDOVER = 'Next: paint the gate. The fence is done and the green tin is empty, so a new one is needed first. The hinge was oiled on Monday and still squeaks: look at it again before the paint goes on, and check that the latch closes when both coats are dry.';
const HEAD = 'What came before:';

/** What a fresh start brings after `handover`, and with `line` after a line of the person since then and the agent's answer to it. */
function started({ handover = HANDOVER, head = HEAD, line = '' } = {}): EarlierTurn[] {
  const h = setup();
  Object.assign(h.services, { runs: new Journal({ db: h.db, bus: h.bus, clock: h.clock }) });
  if (handover) applyFold(h.db, h.tom.id, MAIN_THREAD, { handover }, [], h.clock.now());
  h.clock.advance(60_000);
  if (line) {
    h.chats.markRead(h.chat.id, h.tom.id, h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: line }).seq);
    h.clock.advance(60_000);
    h.chats.send({ conversationId: h.chat.id, authorId: h.tom.id, body: 'I look at it.' });
  }
  return freshStart(h.services as RuntimeServices, { agentId: h.tom.id, thread: MAIN_THREAD, ...(head ? { head } : {}) });
}

test('my handover is an assistant turn of its own; the line ahead of it and what people said are user turns', () => {
  assert.deepEqual(started(), [{ role: 'user', text: HEAD }, { role: 'assistant', text: `Where I stand:\n${HANDOVER}` }]);
  const more = started({ line: 'Now the gate.' });
  assert.deepEqual(more.slice(0, 4).map((turn) => turn.role), ['user', 'assistant', 'user', 'assistant']);
  assert.ok(more[1]!.text.includes(HANDOVER) && more[2]!.text.includes('Now the gate.') && more[3]!.text.includes('I look at it.'), JSON.stringify(more));
  const without = started({ handover: '', line: 'Now the gate.' });
  assert.deepEqual([without[0], without[1]!.role], [{ role: 'user', text: HEAD }, 'user'], 'without a handover the line follows the head');
  assert.ok(!JSON.stringify(without).includes('Where I stand'));
  assert.equal(freshText(started()), `${HEAD}\n\nWhere I stand:\n${HANDOVER}`, 'as text it reads as before');
});

test('without a line ahead of it the handover is a user turn: no conversation begins with my own words', () => {
  assert.deepEqual(started({ head: '' }), [{ role: 'user', text: `Where I stand:\n${HANDOVER}` }]);
});

test('a handover and nothing else: every request begins and ends with the user, and local chat templates see the roles alternate', async (t) => {
  const earlier = started();
  const mine = earlier[1]!.text;
  const chat = await posted(t, (url) => ({ engine: new CompatibleEngine(key), acc: account({ provider: 'compatible', auth: 'api_key', baseUrl: url }) }), CHAT, { earlier });
  assert.deepEqual(chat.messages.map((message: any) => message.role), ['system', 'user', 'assistant', 'user']);
  assert.deepEqual([chat.messages[1].content, chat.messages[2].content], [HEAD, mine]);
  const own = await posted(t, (url) => ({ engine: new AnthropicEngine({ ...key, readFile: async () => new Uint8Array() }), acc: account({ provider: 'anthropic', auth: 'api', baseUrl: url }) }), ANTHROPIC, { model: 'claude-opus-5-5', earlier });
  assert.deepEqual(own.messages.map((message: any) => [message.role, texts(message.content)]), [['user', [HEAD]], ['assistant', [mine]], ['user', [LIVE, 'hello']]]);
  const h = claude();
  await h.run({ earlier });
  const [turn, ...more] = h.turns();
  assert.equal(more.length, 0, 'sent once');
  const rows = h.written.get(historyOf(turn!.args)!)!.trimEnd().split('\n').map((line) => JSON.parse(line).message);
  assert.deepEqual(rows.map((row) => [row.role, texts(row.content)]), [['user', [HEAD]], ['assistant', [mine]]]);
  assert.deepEqual(texts(turn!.content!), [LIVE, 'hello']);
});

// ------------------------------------------------------------------ as text

test('as text, my own turn stands under its label (chat and number) as a reader without roles reads it, not under words anyone could write', () => {
  const h = setup();
  Object.assign(h.services, { runs: new Journal({ db: h.db, bus: h.bus, clock: h.clock }) });
  const services = h.services as RuntimeServices;
  h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: 'Paint the fence green.' });
  h.clock.advance(60_000);
  const mine = h.chats.send({ conversationId: h.chat.id, authorId: h.tom.id, body: 'The fence is green.' });
  const start = { agentId: h.tom.id, thread: MAIN_THREAD };
  const line = freshText(freshStart(services, { ...start, asText: true })).split('\n').find((one) => one.startsWith(`[${h.chat.id}`) && one.includes(` #${mine.seq}] `))!;
  const label = line.slice(0, line.indexOf('] ') + 1);
  const turns = freshStart(services, start);
  assert.equal(turns.find((turn) => turn.role === 'assistant')!.text, `<chat to="${h.chat.id}">The fence is green.</chat>`, 'in its role it stays as it was sent');
  const text = earlierText(turns);
  assert.ok(text.includes(`${label} <chat to="${h.chat.id}">The fence is green.</chat>`), text);
  assert.match(label, new RegExp(`^\\[${h.chat.id}\\b.* #${mine.seq}\\]$`));
  assert.doesNotMatch(text, /msg_[0-9a-z]{10,}/, 'no store id in what the model reads');
  assert.doesNotMatch(text, /I wrote then/);
});

test('with Beta on (a line goes out through chat.send alone) my own line comes back under its label, never as a turn of mine that wrote a block', () => {
  const h = setup();
  const settings = h.services.settings.get();
  Object.assign(h.services, {
    runs: new Journal({ db: h.db, bus: h.bus, clock: h.clock }),
    settings: { ...h.services.settings, get: () => ({ ...settings, preferences: { ...settings.preferences, betaVersions: true } }) },
  });
  h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, body: 'Paint the fence green.' });
  h.clock.advance(60_000);
  const mine = h.chats.send({ conversationId: h.chat.id, authorId: h.tom.id, body: 'The fence is green.' });
  const text = earlierText(freshStart(h.services as RuntimeServices, { agentId: h.tom.id, thread: MAIN_THREAD }));
  assert.match(text, new RegExp(`^\\[${h.chat.id}\\b.* #${mine.seq}\\] The fence is green\\.$`, 'm'));
  assert.doesNotMatch(text, /<chat/, 'I would write the next one the same way, and nothing reads it');
});
