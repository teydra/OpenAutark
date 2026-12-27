// What the runtime keeps for the Context view when an engine has a session of its own (context/model-request.ts): the offered
// tools as it names them, the prompt, the session's earlier turns and the journaled work – per engine, masked, and cut without
// losing tools; what the record doesn't hold is said, never filled.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bindModelRequest, finishModelRequest, modelRequest, modelRequestKind, recordedOn, recordModelRequest, type EngineOffer } from '../../../src/runtime/context/model-request.ts';
import { contextJson, overlay, wholeText, type EngineContext } from '../../../src/shared/text/context-text.ts';
import { fixture } from './fixture.ts';

const TOOLS = [{ name: 'chat.send', description: 'Sends a line', inputSchema: { type: 'object', properties: { text: { type: 'string' } } }, run: () => 'never stored' }];

function setup() {
  const h = fixture(), s = h.services, id = h.vid.id;
  const read = () => JSON.parse(modelRequest(s, id)[0]!.text) as EngineContext & { left_out?: number };
  const begin = (runId: string, engine: string, body: unknown, offer: Partial<EngineOffer> = {}) => {
    s.runs.start({ id: runId, agentId: id, trigger: 'manual' });
    recordModelRequest(s, { agentId: id, runId, engine, model: 'm', at: 1, boundary: 'engine', body, offer: { tools: TOOLS, resumed: false, seq: 0, ...offer } });
  };
  const call = (runId: string, callId: string, name: string, args: unknown, result?: string, more: Record<string, unknown> = {}) => {
    s.runs.item(runId, { kind: 'tool_call', name, data: { callId, args, ...more }, effectStatus: 'none' });
    if (result !== undefined) s.runs.item(runId, { kind: 'tool_result', name, data: { callId, ok: true, output: { content: [{ type: 'text', text: result }] } }, effectStatus: 'none' });
  };
  const note = (runId: string, data: Record<string, unknown>) => s.runs.item(runId, { kind: 'note', data, effectStatus: 'none' });
  const finish = (runId: string, answer: string, session = 'ses_1') => finishModelRequest(s, { agentId: id, runId, session, answer, at: 2 });
  return { s, id, read, begin, call, note, finish };
}

const claude = (text: string, system = 'I am Vic.') => ({ system, builtIn: ['Read', 'Edit'], stdin: { type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } } });
const codex = (text: string) => ({ baseInstructions: 'I am Vic.', method: 'turn/start', params: { threadId: 'thr_1', input: [{ type: 'text', text }] } });
const acp = (text: string) => ({ method: 'session/prompt', params: { sessionId: 's', prompt: [{ type: 'text', text }] } });

test('Claude Code, Codex and an ACP agent: each row has the offered tools, the prompt and the input, and says what stays unknown', () => {
  const cases = [
    ['claude', claude('Hi'), ['Read', 'Edit'], 'mcp__workforce__chat__send', /^This Claude Code doesn't hand out its request, so from here on this is Autark's own record/],
    ['codex', codex('Hi'), undefined, 'chat__send', /^This Codex doesn't hand out its request, so from here on this is Autark's own record/],
    ['gemini', acp('<my-instructions>\nI am Vic.\n</my-instructions>\n\nHi'), undefined, 'chat.send', /^This engine doesn't hand out its request, so from here on this is Autark's own record/],
  ] as const;
  for (const [engine, body, builtIn, name, unknown] of cases) {
    const h = setup();
    h.begin('run_1', engine, body);
    const row = h.read();
    assert.deepEqual(row.tools, [{ name, description: 'Sends a line', [engine === 'claude' ? 'input_schema' : 'inputSchema']: TOOLS[0]!.inputSchema }], `${engine}: the schema under its own field`);
    assert.deepEqual([row.system, row.input, row.builtIn, row.earlier], ['I am Vic.', ['Hi'], builtIn && [...builtIn], []], engine);
    assert.match(row.unknown!, unknown);
    assert.equal(row.gap, undefined, 'a fresh session misses nothing');
  }
});

test('a running turn shows its work so far; the next turn of the session has the whole turn before it', () => {
  const h = setup();
  h.begin('run_1', 'claude', claude('First'));
  bindModelRequest(h.s, h.id, 'run_1', 'ses_1');
  h.note('run_1', { commentary: true, text: 'On it' });
  h.call('run_1', 'c1', 'chat.send', { text: 'Hi' }, 'password hunter2');
  h.note('run_1', { steered: true, said: 'Faster' });
  h.call('run_1', 'c2', 'Read', { file: 'a' });
  assert.deepEqual(h.read().work, [
    { kind: 'update', text: 'On it' },
    { kind: 'call', name: 'mcp__workforce__chat__send', args: '{"text":"Hi"}', result: 'password secret://sec_pw', ok: true },
    { kind: 'said', text: 'Faster' },
    { kind: 'call', name: 'Read', args: '{"file":"a"}' },
  ]);
  h.finish('run_1', 'Done.');
  assert.deepEqual(h.read().work.at(-1), { kind: 'answer', text: 'Done.' });

  h.begin('run_2', 'claude', claude('Second', 'A newer prompt'), { session: 'ses_1', resumed: true });
  const row = h.read();
  assert.deepEqual(row.earlier.map((turn) => [turn.input, turn.work.length]), [[['First'], 5]]);
  assert.deepEqual([row.system, row.input, row.work, row.gap], ['I am Vic.', ['Second'], [], undefined], 'Claude Code keeps its session\'s first prompt');
  const text = JSON.stringify(modelRequest(h.s, h.id));
  assert.doesNotMatch(text, /hunter2|never stored|ses_1/);
  assert.deepEqual(overlay(wholeText(modelRequest(h.s, h.id)[0]!.text)).filter((block) => block.kind === 'user').map((block) => block.body), ['First', 'Faster', 'Second']);
});

test('a resumed Codex session without a raw trace keeps the earlier developer input separate from chat and the answer', () => {
  const h = setup();
  const first = codex('quoted chat');
  first.params.input.push({ type: 'text', text: 'human ask' });
  const developer = { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'live' }] };
  h.begin('run_1', 'codex', { ...first, developer });
  h.finish('run_1', 'OK', 'thr_1');
  h.begin('run_2', 'codex', codex('Next'), { session: 'thr_1', resumed: true });

  const blocks = overlay(wholeText(modelRequest(h.s, h.id)[0]!.text));
  assert.deepEqual(blocks.filter(({ head }) => head.startsWith('earlier ')).map(({ kind, body }) => [kind, body]), [
    ['system', 'live'], ['user', 'quoted chat'], ['user', 'human ask'], ['agent', 'OK'],
  ]);
});

test('a record made after the first steps has them: its work starts where the journal stood when the engine was sent the turn', () => {
  const h = setup();
  h.s.runs.start({ id: 'run_1', agentId: h.id, trigger: 'manual' });
  h.note('run_1', { steered: true, said: 'went out with the input' });
  const seq = h.s.runs.items('run_1').at(-1)!.seq;
  h.call('run_1', 'c1', 'Read', { file: 'a' }, 'text');
  recordModelRequest(h.s, { agentId: h.id, runId: 'run_1', engine: 'claude', model: 'm', at: 1, boundary: 'engine', body: claude('First'), offer: { tools: TOOLS, resumed: false, seq } });
  assert.deepEqual(h.read().work, [{ kind: 'call', name: 'Read', args: '{"file":"a"}', result: 'text', ok: true }]);
});

test('arguments the journal keeps only in part are marked; a call inside a script shows only where the script itself is not recorded', () => {
  const h = setup();
  h.begin('run_1', 'codex', codex('First'));
  h.call('run_1', 'c1', 'shell', '{"command":"a\n[… 9 characters cut …]\nz"}', 'ok', { argsChars: 2100 });
  h.call('run_1', 'c2', 'chat.send', '{"text":"abc…');
  h.call('run_1', 'c3', 'chat.send', '{"text":"and so on…"}');
  h.call('run_1', 'exec-1', 'chat.send', '{}', 'sent');
  assert.deepEqual(h.read().work.map((work) => work.kind === 'call' && [work.name, work.cut, work.script]), [['shell', true, undefined], ['chat__send', true, undefined], ['chat__send', undefined, undefined], ['chat__send', undefined, true]]);
  h.call('run_1', 'c4', 'exec', 'await tools.chat__send({})', 'sent', { own: true });
  h.call('run_1', 'exec-2', 'shell', '{}', 'inner', { nested: true, parent: 'c4' });
  assert.deepEqual(h.read().work.map((work) => work.kind === 'call' && work.name), ['shell', 'chat__send', 'chat__send', 'exec'], 'the model has the script and its output, not the calls inside');
});

test("a login in a person's own settings is masked by its name, also one no list of secrets knows; a handle and a count stay", () => {
  const h = setup();
  const body = { max_tokens: 9, mcp_servers: [{ type: 'url', url: 'https://x', authorization_token: 'unknown-marker' }], headers: { 'x-api-key': 'unknown-marker', cookie: 'unknown-marker' }, metadata: { password: 'secret://sec_pw', session: 's1' } };
  recordModelRequest(h.s, { agentId: h.id, runId: 'run_1', engine: 'claude', model: 'm', at: 1, boundary: 'http', body });
  assert.deepEqual(h.read(), { ...body, mcp_servers: [{ ...body.mcp_servers[0], authorization_token: '[redacted]' }], headers: { 'x-api-key': '[redacted]', cookie: '[redacted]' } });
});

test('a provider request is kept as it was sent: only secrets and attachment bytes are masked', () => {
  const h = setup();
  const body = {
    system: 'I am Vic.', tools: [{ name: 'put', input_schema: { properties: { data: { type: 'string' }, api_key: { type: 'string' } } } }],
    messages: [
      { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'put', input: { data: 'a,b\n1,2', api_key: 'k-1' } }, { type: 'redacted_thinking', data: 'opaque' }] },
      { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }, { type: 'input_image', image_url: 'data:image/png;base64,BBBB' }, { type: 'text', text: 'hunter2' }] },
    ],
  };
  recordModelRequest(h.s, { agentId: h.id, runId: 'run_1', engine: 'claude', model: 'm', at: 1, boundary: 'http', body });
  const want = structuredClone(body) as any;
  want.messages[0].content[0].input.api_key = want.messages[0].content[1].data = want.messages[1].content[0].source.data = want.messages[1].content[1].image_url = '[redacted]';
  want.messages[1].content[2].text = 'secret://sec_pw';
  assert.deepEqual(h.read(), want);
  h.finish('run_1', 'Done.');
  assert.deepEqual(h.read(), want, 'the answer was not in the request');
  h.begin('run_2', 'claude', claude('Second'), { session: 'ses_1', resumed: true });
  assert.match(h.read().gap!, /aren't recorded here/);
});

test('a finished turn is taken as it was stored, not read from the journal again; one a restart cut off is read from there', () => {
  const h = setup();
  h.begin('run_1', 'claude', claude('First'));
  h.note('run_1', { commentary: true, text: 'On it' });
  h.finish('run_1', 'Done.');
  h.note('run_1', { commentary: true, text: 'after the end' });
  h.begin('run_2', 'claude', claude('Second'), { session: 'ses_1', resumed: true });
  h.note('run_2', { commentary: true, text: 'cut off here' });
  h.begin('run_3', 'claude', claude('Third'), { session: 'ses_1', resumed: true });
  assert.deepEqual(h.read().earlier.map((turn) => turn.work), [[{ kind: 'update', text: 'On it' }, { kind: 'answer', text: 'Done.' }], [{ kind: 'update', text: 'cut off here' }]]);
});

test('a linked PC gets which request it was and which PC has it, never its text or the engine session, and keeps only the fields it knows', () => {
  const h = setup(), kind = modelRequestKind(h.s);
  h.begin('run_1', 'claude', claude('First'));
  bindModelRequest(h.s, h.id, 'run_1', 'ses_1');
  const sent = kind.read(h.id) as Record<string, unknown>;
  assert.deepEqual(Object.keys(sent).sort(), ['at', 'boundary', 'engine', 'model', 'runId', 'text']);
  const place = JSON.parse(sent.text as string);
  assert.deepEqual(Object.keys(place), ['on_pc', 'note']);
  assert.match(place.note, /on another PC/, 'an older app shows it as the text, so it says it in words');
  assert.equal(recordedOn(h.s, h.id), undefined, 'its text is here');
  sent.text = JSON.stringify({ ...place, on_pc: 'dev_b' });
  kind.write(h.id, { ...sent, open: true, session: 'ses_9', extra: 1 }, undefined as never, true);
  assert.deepEqual(kind.read(h.id), sent, 'passed on, it still names the PC that has the text');
  assert.equal(recordedOn(h.s, h.id), 'dev_b');
  assert.equal(modelRequest(h.s, h.id)[0]!.text, '', 'where the text lies is never shown as the text');
  h.finish('run_1', 'Not mine.');
  assert.deepEqual(kind.read(h.id), sent, 'a row that arrived is never finished here');
  kind.write(h.id, { ...sent, text: '{"system":"I am Vic."}' }, undefined as never, true);
  assert.deepEqual([recordedOn(h.s, h.id), modelRequest(h.s, h.id)[0]!.text], [undefined, '{"system":"I am Vic."}'], 'an older app still sends the text itself: it is shown from here');
});

test('earlier turns that are not recorded are named as a gap; another session or engine brings none of them along', () => {
  const h = setup();
  h.begin('run_1', 'codex', codex('First'));
  h.finish('run_1', 'Done.');
  h.begin('run_2', 'codex', codex('Second'), { session: 'ses_other', resumed: true });
  assert.deepEqual(h.read().earlier, []);
  assert.match(h.read().gap!, /aren't recorded here/);
  h.finish('run_2', 'Done.', 'ses_other');
  h.begin('run_3', 'codex', codex('Third'), { session: 'ses_other', resumed: true });
  assert.deepEqual([h.read().earlier.length, /aren't recorded/.test(h.read().gap!)], [1, true], 'the gap stays named');
  h.finish('run_3', 'Done.', 'ses_other');
  h.begin('run_4', 'claude', claude('New'));
  assert.deepEqual([h.read().earlier, h.read().gap], [[], undefined]);
});

test('the turns a fresh session was given are its earlier turns, there and in the next turn of the session', () => {
  const h = setup();
  h.begin('run_1', 'claude', { ...claude('Second'), earlier: [{ role: 'user', text: 'First' }, { role: 'assistant', text: 'Did it.' }] });
  const given = [{ input: ['First'], work: [{ kind: 'answer', text: 'Did it.' }] }];
  assert.deepEqual([h.read().earlier, h.read().input, h.read().gap], [given, ['Second'], undefined]);
  h.finish('run_1', 'Done.');
  h.begin('run_2', 'claude', claude('Third'), { session: 'ses_1', resumed: true });
  assert.deepEqual(h.read().earlier, [...given, { input: ['Second'], work: [{ kind: 'answer', text: 'Done.' }] }]);
});

test('after the engine summarized its session, the turns before it are gone from the model and from the view', () => {
  const h = setup();
  h.begin('run_1', 'claude', claude('First'));
  h.note('run_1', { commentary: true, text: 'before' });
  h.note('run_1', { compacted: 'engine' });
  h.note('run_1', { commentary: true, text: 'after' });
  h.finish('run_1', 'Done.');
  h.begin('run_2', 'claude', claude('Second'), { session: 'ses_1', resumed: true });
  const [turn, ...more] = h.read().earlier;
  assert.deepEqual([turn!.input, turn!.work.map((work) => work.kind), more], [[], ['compacted', 'update', 'answer'], []]);
  assert.doesNotMatch(JSON.stringify(h.read()), /First|before/);
});

test('a context too long to keep loses its oldest turns and says how many; tools, prompt and the new input stay', () => {
  const h = setup();
  for (let i = 1; i <= 5; i++) {
    h.begin(`run_${i}`, 'codex', codex(`Turn ${i} ${'x'.repeat(600_000)}`), { session: 'ses_1', resumed: i > 1 });
    h.finish(`run_${i}`, 'Done.');
  }
  const part = modelRequest(h.s, h.id)[0]!, row = h.read();
  assert.ok(Buffer.byteLength(part.text) < 2_000_000);
  assert.equal(part.cut, true);
  assert.equal(row.earlier.length + row.left_out!, 4, 'kept and left out are all earlier turns');
  const newest = row.input[0];
  assert.ok(typeof newest === 'string');
  assert.match(newest, /^Turn 5/);
  assert.deepEqual([row.tools.length, row.system], [1, 'I am Vic.']);
});

test("a request too long to keep loses its oldest messages with the live texts that came between them; only the prompt that leads stays", () => {
  const h = setup();
  const turn = (n: number) => [{ role: 'user', content: `Turn ${n} ${'x'.repeat(700_000)}` }, { role: 'system', content: `Live ${n}` }, { role: 'assistant', content: `Answer ${n}` }];
  const lead = [{ role: 'developer', content: 'I am Vic.' }, { role: 'system', content: 'House rules.' }];
  const next = [{ role: 'developer', content: 'Before turn 2' }, ...turn(2), ...turn(3), { role: 'system', content: 'Live 4' }, { role: 'user', content: 'Turn 4' }];
  recordModelRequest(h.s, { agentId: h.id, runId: 'run_1', engine: 'openai', model: 'm', at: 1, boundary: 'http', body: { input: [...lead, ...turn(1), ...next] } });
  const row = JSON.parse(modelRequest(h.s, h.id)[0]!.text) as { input: unknown[]; left_out: number };
  assert.deepEqual(row.input, [...lead, ...next]);
  assert.equal(row.left_out, 3, 'the first user, live text and answer go together');
});

test('even when the newest turn alone is too long, a user tool result stays with its call and live text', () => {
  const h = setup();
  const messages = [
    { role: 'user', content: 'Older' }, { role: 'assistant', content: 'Answer' },
    { role: 'user', content: 'Now' }, { role: 'system', content: 'Live' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'a', name: 'lookup', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: 'x'.repeat(2_100_000) }] },
  ];
  recordModelRequest(h.s, { agentId: h.id, runId: 'run_1', engine: 'claude', model: 'm', at: 1, boundary: 'http', body: { messages } });
  const row = JSON.parse(modelRequest(h.s, h.id)[0]!.text) as { messages: unknown[]; left_out: number };
  assert.equal(row.left_out, 2);
  assert.deepEqual(row.messages.slice(0, -1), messages.slice(2, -1));
  assert.match(JSON.stringify(row.messages.at(-1)), /characters left out here/);
});

test('a request whose newest message alone is too long stays JSON: its many long texts lose their middle, none of them goes', () => {
  const h = setup();
  const parts = Array.from({ length: 150 }, (_, i) => ({ type: 'text', text: `Part ${i} ${'x'.repeat(19_000)} end ${i}` }));
  const body = { system: 'I am Vic.', tools: [{ name: 'put' }], messages: [{ role: 'user', content: 'Older' }, { role: 'user', content: parts }] };
  recordModelRequest(h.s, { agentId: h.id, runId: 'run_1', engine: 'claude', model: 'm', at: 1, boundary: 'http', body });
  const part = modelRequest(h.s, h.id)[0]!;
  assert.ok(contextJson(part.text), 'Copy as JSON has something to copy');
  assert.ok(Buffer.byteLength(JSON.stringify(part.text)) <= 2_000_000);
  const row = JSON.parse(part.text) as { system: string; tools: unknown[]; left_out: number; messages: Array<{ content: Array<{ text: string }> }> };
  assert.deepEqual([part.cut, row.system, row.tools, row.left_out, row.messages.length], [true, 'I am Vic.', body.tools, 1, 1]);
  assert.equal(row.messages[0]!.content.length, 150);
  row.messages[0]!.content.forEach(({ text }, i) => assert.match(text, new RegExp(`^Part ${i} x+\\n… \\[[\\d,]+ characters left out here\\] …\\nx+ end ${i}$`)));
});

test('a text shortened when the turn began and again when it ended still says how much of it is left out', () => {
  const h = setup();
  const texts = Array.from({ length: 90 }, (_, i) => `Part ${i} ${'x'.repeat(30_000)} end ${i}`);
  h.begin('run_1', 'codex', { baseInstructions: 'I am Vic.', method: 'turn/start', params: { threadId: 'thr_1', input: texts.map((text) => ({ type: 'text', text })) } });
  h.call('run_1', 'c1', 'chat.send', { text: 'Hi' }, 'Sent.');
  h.finish('run_1', `Done ${'y'.repeat(300_000)}`);
  const part = modelRequest(h.s, h.id)[0]!, row = h.read();
  assert.ok(Buffer.byteLength(part.text) <= 2_000_000);
  assert.equal(row.input.length, 90);
  row.input.forEach((text, i) => {
    assert.ok(typeof text === 'string');
    const note = /\n… \[([\d,]+) characters left out here\] …\n/.exec(text);
    assert.ok(note && text.startsWith(`Part ${i} `) && text.endsWith(` end ${i}`), `text ${i} keeps its start and end around one note`);
    assert.equal(text.length - note[0].length + Number(note[1]!.replaceAll(',', '')), texts[i]!.length, `text ${i}: kept and left out add up`);
  });
});
