// What the runtime keeps for the Context view when an engine has a session of its own (context/model-request.ts): the offered
// tools as it names them, the prompt, the session's earlier turns and the journaled work – per engine, masked, and cut without
// losing tools; what the record doesn't hold is said, never filled.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bindModelRequest, finishModelRequest, modelRequest, modelRequestKind, recordedOn, recordModelRequest, type EngineOffer } from '../../../src/runtime/context/model-request.ts';
import { overlay, wholeText, type EngineContext } from '../../../src/shared/text/context-text.ts';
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
