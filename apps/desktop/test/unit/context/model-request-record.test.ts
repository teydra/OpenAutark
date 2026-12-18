// What the runtime keeps for the Context view when an engine has a session of its own (context/model-request.ts): the offered
// tools, the prompt, the session's earlier turns and the journaled work – per engine, masked, and cut without losing tools.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bindModelRequest, finishModelRequest, modelRequest, modelRequestKind, recordModelRequest, type EngineOffer } from '../../../src/runtime/context/model-request.ts';
import { contextBlocks, type EngineContext } from '../../../src/shared/text/context-text.ts';
import { fixture } from './fixture.ts';

const TOOLS = [{ name: 'chat.send', description: 'Sends a line', inputSchema: { type: 'object', properties: { text: { type: 'string' } } }, run: () => 'never stored' }];

function setup() {
  const h = fixture(), s = h.services, id = h.vid.id;
  const read = () => JSON.parse(modelRequest(s, id)[0]!.text) as EngineContext & { left_out?: number };
  const begin = (runId: string, engine: string, body: unknown, offer: Partial<EngineOffer> = {}) => {
    s.runs.start({ id: runId, agentId: id, trigger: 'manual' });
    recordModelRequest(s, { agentId: id, runId, engine, model: 'm', at: 1, boundary: 'engine', body, offer: { tools: TOOLS, resumed: false, ...offer } });
  };
  const call = (runId: string, callId: string, name: string, args: unknown, result?: string) => {
    s.runs.item(runId, { kind: 'tool_call', name, data: { callId, args }, effectStatus: 'none' });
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
    ['claude', claude('Hi'), ['Read', 'Edit'], /Claude Code adds/],
    ['codex', codex('Hi'), undefined, /Codex adds its own tools/],
    ['gemini', acp('<my-instructions>\nI am Vic.\n</my-instructions>\n\nHi'), undefined, /This engine adds/],
  ] as const;
  for (const [engine, body, builtIn, unknown] of cases) {
    const h = setup();
    h.begin('run_1', engine, body);
    const row = h.read();
    assert.deepEqual(row.tools, [{ name: 'chat.send', description: 'Sends a line', inputSchema: TOOLS[0]!.inputSchema }], engine);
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
  h.call('run_1', 'c1', 'web.fetch', { url: 'https://x' }, 'password hunter2');
  h.note('run_1', { steered: true, said: 'Faster' });
  h.call('run_1', 'c2', 'Read', { file: 'a' });
  assert.deepEqual(h.read().work, [
    { kind: 'update', text: 'On it' },
    { kind: 'call', name: 'web.fetch', args: '{"url":"https://x"}', result: 'password secret://sec_pw', ok: true },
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
  assert.deepEqual(contextBlocks(modelRequest(h.s, h.id)[0]!.text).filter((block) => block.kind === 'user').map((block) => block.text), ['First', 'Faster', 'Second']);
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

test('a linked PC gets the row without the engine session, and keeps only the fields it knows', () => {
  const h = setup(), kind = modelRequestKind(h.s);
  h.begin('run_1', 'claude', claude('First'));
  bindModelRequest(h.s, h.id, 'run_1', 'ses_1');
  const sent = kind.read(h.id) as Record<string, unknown>;
  assert.deepEqual(Object.keys(sent).sort(), ['at', 'boundary', 'engine', 'model', 'runId', 'text']);
  kind.write(h.id, { ...sent, open: true, session: 'ses_9', extra: 1 }, undefined as never, true);
  assert.deepEqual(kind.read(h.id), sent);
  h.finish('run_1', 'Not mine.');
  assert.deepEqual(kind.read(h.id), sent, 'a row that arrived is never finished here');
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
  assert.match(row.input[0]!, /^Turn 5/);
  assert.deepEqual([row.tools.length, row.system], [1, 'I am Vic.']);
});
