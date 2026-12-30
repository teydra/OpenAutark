// OpenAiEngine against a local server speaking the Responses API SSE: text and reasoning-summary
// deltas, function calls, encrypted reasoning carried statelessly between tool rounds, tool
// errors and images, structured output, usage, limits and cut-offs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { modelRequest, recordModelRequest } from '../../../src/runtime/context/model-request.ts';
import { Context } from '../../../src/runtime/context/service.ts';
import { PromptTemplates } from '../../../src/runtime/context/templates.ts';
import { agentPrompt, setAgentText, setCompanyText } from '../../../src/runtime/texts/blocks.ts';
import { paidOffError } from '../../../src/runtime/accounts/paid-lock.ts';
import { OpenAiEngine } from '../../../src/runtime/engines/http/openai.ts';
import { fixture, route } from '../context/fixture.ts';
import { account, turnInput } from './fakes.ts';
import { sendJson, sendSse, serve, type Route } from './http-fixture.ts';

const KEY = 'sk-proj-abcdefghijklmnop';

const reasoning = { type: 'reasoning', id: 'rs_1', summary: [{ type: 'summary_text', text: 'Planning' }], encrypted_content: 'ENC1' };
const message = (id: string, text: string) => ({ type: 'message', id, status: 'completed', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }] });
const call = { type: 'function_call', id: 'fc_1', status: 'completed', call_id: 'call_1', name: 'tasks__create', arguments: '{"title":"X"}' };
const completed = (output: unknown[], input: number, out: number, cached?: number) => ({ type: 'response.completed', response: { id: 'resp', status: 'completed', output, usage: { input_tokens: input, output_tokens: out, ...(cached === undefined ? {} : { input_tokens_details: { cached_tokens: cached } }) } } });

async function setup(route: Route) {
  const server = await serve(route);
  const engine = new OpenAiEngine({ apiKey: async () => KEY, readFile: async () => new Uint8Array([9]) });
  return { server, engine, acc: account({ provider: 'openai', auth: 'api', baseUrl: `${server.url}/v1` }) };
}

test('openai: after a standard update the instructions preview, Responses request and Context record agree', async (t) => {
  const data = mkdtempSync(path.join(tmpdir(), 'wf-instructions-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const { services, vid, manager } = fixture();
  Object.assign(services.paths, { data });
  let work = '# How I work\nCheck the sound.';
  const templates = new PromptTemplates(() => undefined, undefined, {
    data: () => data, standard: (rel) => rel === 'prompts/work.md' ? work : undefined,
  });
  services.prompts = templates;
  const context = new Context({ services: () => services, templates });
  setCompanyText(services, 'instructions', '# Our checks\n{{how}}\nCheck the captions.');
  const preview = () => agentPrompt(services, vid.id).parts.map((part) => part.text).join('\n\n');
  assert.equal(preview(), '# Our checks\nCheck the sound.\nCheck the captions.');
  work = '# How I work\nCheck both channels.';
  templates.invalidateStandards();
  const shown = preview();
  assert.equal(shown, '# Our checks\nCheck both channels.\nCheck the captions.');

  const { server, engine, acc } = await setup((_req, res) => sendSse(res, [completed([message('m', 'ok')], 1, 1)]));
  t.after(() => server.close());
  let requests = 0;
  const verify = async (agent: typeof vid, expected: string) => {
    const rendered = agentPrompt(services, agent.id).parts.map((part) => part.text).join('\n\n');
    assert.equal(rendered, expected);
    const system = context.prompt({ agent, mode: services.modes.get(agent.mode), route: { ...route('openai:gpt-6.1'), engine: engine.id } });
    const { input } = turnInput({ agentId: agent.id, account: acc, model: 'gpt-6.1', system });
    input.onRequest = (boundary: 'http' | 'engine', body: unknown) => recordModelRequest(services, {
      agentId: agent.id, runId: input.runId, engine: engine.id, model: input.model, at: 1, boundary, body,
    });
    assert.equal((await engine.run(input)).stop, 'done');
    const hits = server.hits('/v1/responses');
    assert.equal(hits.length, ++requests);
    const sent = hits.at(-1)!;
    assert.deepEqual(sent.body.input[0], { role: 'developer', content: [{ type: 'input_text', text: rendered }] });
    assert.deepEqual(JSON.parse(modelRequest(services, agent.id)[0]!.text).input[0], sent.body.input[0]);
  };
  await verify(vid, shown);
  setAgentText(services, vid.id, 'instructions', '# My checks\n{{how}}\nReview the cut.');
  await verify(vid, '# My checks\nCheck both channels.\nReview the cut.');
  await verify(manager, shown);
  work = '# How I work\nCheck the mix.';
  templates.invalidateStandards();
  const personal = '# My checks\nCheck the mix.\nReview the cut.';
  await verify(vid, personal);
  await verify(manager, '# Our checks\nCheck the mix.\nCheck the captions.');
  setCompanyText(services, 'instructions', 'Updated team template.');
  await verify(vid, personal);
  await verify(manager, 'Updated team template.');
  setAgentText(services, vid.id, 'instructions', null);
  await verify(vid, 'Updated team template.');
  await verify(manager, 'Updated team template.');
});

test('openai: reasoning summary + text deltas, function call round with encrypted reasoning, usage summed', async (t) => {
  const { server, engine, acc } = await setup((_req, res, index) => {
    if (index === 0) sendSse(res, [
      { type: 'response.created', response: { id: 'resp_1', status: 'in_progress' } },
      { type: 'response.output_item.added', output_index: 0, item: { type: 'reasoning', id: 'rs_1', summary: [] } },
      { type: 'response.reasoning_summary_text.delta', delta: 'Planning' },
      { type: 'response.output_item.done', output_index: 0, item: reasoning },
      { type: 'response.output_text.delta', delta: 'Creating ' },
      { type: 'response.output_text.delta', delta: 'it.' },
      { type: 'response.output_item.done', output_index: 1, item: message('msg_1', 'Creating it.') },
      { type: 'response.function_call_arguments.delta', delta: '{"title"' },
      { type: 'response.output_item.done', output_index: 2, item: call },
      completed([reasoning, message('msg_1', 'Creating it.'), call], 100, 20),
    ]);
    else sendSse(res, [{ type: 'response.output_text.delta', delta: 'Done.' }, completed([message('msg_2', 'Done.')], 150, 5, 120)]);
  });
  t.after(() => server.close());
  const { input, events, toolCalls } = turnInput({ account: acc, model: 'gpt-6.1', effort: 'max' });
  const snapshots: unknown[] = [];
  input.onRequest = (boundary: string, body: unknown) => snapshots.push([boundary, JSON.parse(JSON.stringify(body))]);
  const result = await engine.run(input);
  assert.equal(result.stop, 'done');
  assert.equal(result.text, 'Creating it.\n\nDone.');
  assert.deepEqual(result.usage, { inputTokens: 250, outputTokens: 25, cachedInputTokens: 120 }, 'the cached part of the input comes along');
  assert.deepEqual(toolCalls, [{ name: 'tasks.create', args: { title: 'X' }, callId: 'call_1' }]);
  const [first, second] = server.hits('/v1/responses');
  assert.deepEqual(snapshots, [['http', first.body], ['http', second.body]], 'exact bodies for both sends, without authorization');
  assert.equal(first.headers.authorization, `Bearer ${KEY}`);
  assert.equal(first.body.instructions, undefined, 'the stable prompt rides in the input, where it is cached');
  assert.equal(first.body.store, false);
  assert.equal(first.body.stream, true);
  assert.equal(first.body.previous_response_id, undefined);
  assert.deepEqual(first.body.include, ['reasoning.encrypted_content']);
  assert.deepEqual(first.body.reasoning, { effort: 'xhigh', summary: 'auto' });
  assert.deepEqual(first.body.tools, [{ type: 'function', name: 'tasks__create', description: 'Create a task', parameters: input.tools[0].inputSchema, strict: false }]);
  assert.deepEqual(first.body.input, [
    { role: 'developer', content: [{ type: 'input_text', text: 'STABLE' }] },
    { role: 'user', content: [{ type: 'input_text', text: '<live>\nVOLATILE\n</live>' }, { type: 'input_text', text: 'hello' }] },
  ], 'the stable prompt first, then the live context');
  assert.deepEqual(second.body.input.slice(2), [
    reasoning, // reasoning keeps its id and encrypted content
    { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Creating it.', annotations: [] }] },
    { type: 'function_call', call_id: 'call_1', name: 'tasks__create', arguments: '{"title":"X"}' },
    { type: 'function_call_output', call_id: 'call_1', output: 'created {"title":"X"}' },
  ]);
  assert.deepEqual(events.filter((e: any) => e.type === 'reasoning').map((e: any) => e.delta), ['Planning']);
  assert.deepEqual(events.filter((e: any) => e.type === 'reasoning_end'), [{ type: 'reasoning_end', id: 'rs_1' }], 'D5: the reasoning item\'s end closes its block');
  assert.deepEqual(events.filter((e: any) => e.type === 'text').map((e: any) => e.delta), ['Creating ', 'it.', 'Done.']);
});

test('openai: failing tool and tool images go back as function_call_output + image message; images in input', async (t) => {
  const { server, engine, acc } = await setup((_req, res, index) => {
    const calls = [{ ...call, call_id: 'c_err' }, { ...call, id: 'fc_2', call_id: 'c_img' }];
    if (index === 0) sendSse(res, [completed(calls, 1, 1)]);
    else sendSse(res, [completed([message('m', 'ok')], 1, 1)]);
  });
  t.after(() => server.close());
  const callTool = async (_name: string, _args: unknown, callId: string) => {
    if (callId === 'c_err') throw new Error('disk full');
    return { content: [{ type: 'text' as const, text: 'see image' }, { type: 'image' as const, mime: 'image/png', dataBase64: 'AAAA' }] };
  };
  const { input, events } = turnInput({ account: acc, effort: 'none', callTool, input: [{ type: 'image', path: '/a.png', mime: 'image/png' }] });
  const result = await engine.run(input);
  assert.equal(result.stop, 'done');
  const [first, second] = server.hits('/v1/responses');
  assert.equal(first.body.reasoning, undefined);
  assert.deepEqual(first.body.input[1].content, [{ type: 'input_text', text: '<live>\nVOLATILE\n</live>' }, { type: 'input_image', image_url: 'data:image/png;base64,CQ==' }]);
  const tail = second.body.input.slice(-3);
  assert.deepEqual(tail[0], { type: 'function_call_output', call_id: 'c_err', output: 'ERROR: disk full' });
  assert.deepEqual(tail[1], { type: 'function_call_output', call_id: 'c_img', output: 'see image\n[image image/png]' });
  assert.deepEqual(tail[2], { role: 'user', content: [{ type: 'input_text', text: 'Images returned by the tool calls above:' }, { type: 'input_image', image_url: 'data:image/png;base64,AAAA' }] });
  assert.deepEqual(events.filter((e: any) => e.type === 'tool_end').map((e: any) => e.ok), [false, true]);
});

test('openai: structured output is requested as json_schema and parsed from the text', async (t) => {
  const { server, engine, acc } = await setup((_req, res) => sendSse(res, [{ type: 'response.output_text.delta', delta: '{"pick":2}' }, completed([message('m', '{"pick":2}')], 3, 4)]));
  t.after(() => server.close());
  const schema = { type: 'object', properties: { pick: { type: 'number' } } };
  const result = await engine.run(turnInput({ account: acc, outputSchema: schema }).input);
  assert.deepEqual(result.structured, { pick: 2 });
  assert.deepEqual(server.requests[0].body.text, { format: { type: 'json_schema', name: 'result', schema, strict: false } });
});

test('openai: rate-limit failure → limit; incomplete → cut off with its usage counted; missing completion → error', async (t) => {
  let mode = 'failed';
  const { server, engine, acc } = await setup((_req, res) => {
    if (mode === 'failed') sendSse(res, [{ type: 'response.failed', response: { status: 'failed', error: { code: 'rate_limit_exceeded', message: 'slow down' } } }]);
    else if (mode === 'incomplete') sendSse(res, [{ type: 'response.output_text.delta', delta: 'Half' }, { type: 'response.incomplete', response: { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, usage: { input_tokens: 7, output_tokens: 900 } } }]);
    else sendSse(res, [{ type: 'response.output_text.delta', delta: 'Half' }]);
  });
  t.after(() => server.close());
  const limited = await engine.run(turnInput({ account: acc }).input);
  assert.equal(limited.stop, 'limit');
  assert.equal(limited.error?.code, 'rate_limited');
  mode = 'incomplete';
  const cut = await engine.run(turnInput({ account: acc }).input);
  assert.equal(cut.stop, 'error');
  assert.equal(cut.error?.message, 'The model response was cut off.');
  assert.deepEqual(cut.usage, { inputTokens: 7, outputTokens: 900 });
  mode = 'truncated';
  const open = await engine.run(turnInput({ account: acc }).input);
  assert.equal(open.stop, 'error');
  assert.equal(open.error?.message, 'The model response did not complete.');
});

test('openai: a content filter or a refusal part ends the turn declined, never as an empty answer', async (t) => {
  let mode = 'filtered';
  const { server, engine, acc } = await setup((_req, res) => {
    if (mode === 'filtered') sendSse(res, [{ type: 'response.incomplete', response: { status: 'incomplete', incomplete_details: { reason: 'content_filter' } } }]);
    else sendSse(res, [completed([{ type: 'message', id: 'm', role: 'assistant', content: [{ type: 'refusal', refusal: 'I cannot help with that.' }] }], 3, 4)]);
  });
  t.after(() => server.close());
  for (mode of ['filtered', 'refusal']) {
    const result = await engine.run(turnInput({ account: acc }).input);
    assert.deepEqual([result.stop, result.error?.code, result.error?.details?.declined], ['error', 'unavailable', true], mode);
  }
});

test('openai: 401 is unavailable without the key; efforts per model family in listModels', async (t) => {
  let models = false;
  const { server, engine, acc } = await setup((req, res) => {
    if (models) return sendJson(res, 200, { data: ['gpt-4.1', 'gpt-6.1', 'gpt-6-sol', 'gpt-6-astra', 'gpt-6.1-sol', 'o4-mini'].map((id) => ({ id })) });
    sendJson(res, 401, { error: { message: `bad key ${KEY}` } });
  });
  t.after(() => server.close());
  const { input, events } = turnInput({ account: acc });
  const denied = await engine.run(input);
  assert.equal(denied.error?.code, 'unavailable');
  assert.ok(!JSON.stringify({ denied, events }).includes(KEY));
  models = true;
  const list = await engine.listModels(acc);
  assert.deepEqual(Object.fromEntries(list.map((m) => [m.model, m.efforts.join(' ')])), {
    'gpt-4.1': 'none', 'gpt-6.1': 'none low medium high xhigh', 'gpt-6-sol': 'none low medium high xhigh',
    'gpt-6-astra': 'low medium high xhigh', 'gpt-6.1-sol': 'low medium high xhigh', 'o4-mini': 'low medium high xhigh',
  }, 'B-083: GPT-6 Astra, GPT-6.1 Sol and the o-series refuse effort none, so it is not offered');
});

test('openai (Fest 22.11.2026): a later gpt generation lists with reasoning efforts from its first day', async (t) => {
  const { server, engine, acc } = await setup((_req, res) => sendJson(res, 200, { data: ['gpt-7', 'gpt-7.1-luna', 'gpt-10-sol', 'gpt-7-codex', 'o5-mini', 'gpt-4o'].map((id) => ({ id })) }));
  t.after(() => server.close());
  const list = await engine.listModels(acc);
  assert.deepEqual(Object.fromEntries(list.map((m) => [m.model, m.efforts.join(' ')])), {
    'gpt-7': 'none low medium high xhigh', 'gpt-7.1-luna': 'none low medium high xhigh', 'gpt-10-sol': 'none low medium high xhigh',
    'gpt-7-codex': 'low medium high xhigh', 'o5-mini': 'low medium high xhigh', 'gpt-4o': 'none',
  }, 'before: gpt-7 listed with effort none only, so its effort could not be chosen');
});

test('paid lock at HTTP dispatch: a late refusal sends no inference request', async (t) => {
  const { server, engine, acc } = await setup(() => assert.fail('no paid request may arrive'));
  t.after(() => server.close());
  const beforeDispatch = () => { throw paidOffError('The test settings changed'); };
  const result = await engine.run(turnInput({ account: acc, model: 'gpt-6.1', beforeDispatch }).input);
  assert.equal(result.error?.details?.reason, 'paid_fallback_off');
  assert.equal(server.hits('/v1/responses').length, 0);
});

test('account check identifies only HTTP 401 as a refused stored or environment key', async (t) => {
  let status = 401;
  const server = await serve((_req, res) => sendJson(res, status, {}));
  t.after(() => server.close());
  let key: string | undefined = 'synthetic-key-123456';
  const engine = new OpenAiEngine({ apiKey: async () => key, readFile: async () => new Uint8Array() });
  for (const auth of ['api_key', 'env'] as const) {
    const acc = account({ provider: 'openai', auth, baseUrl: `${server.url}/v1` });
    status = 401;
    assert.equal((await engine.checkAccount(acc)).state, 'key_refused');
    status = 403;
    assert.equal((await engine.checkAccount(acc)).state, 'error');
    key = undefined;
    assert.equal((await engine.checkAccount(acc)).state, 'needs_login');
    key = 'synthetic-key-123456';
  }
});

test('openai: Ultrafast is asked for at OpenAI itself, never at another server that speaks its API', async () => {
  const asked: { url: string; tier: unknown }[] = [];
  const fetch = async (url: string, init: { body?: unknown }) => {
    asked.push({ url: String(url), tier: JSON.parse(String(init.body)).service_tier });
    return new Response('{}', { status: 400 });
  };
  const engine = new OpenAiEngine({ apiKey: async () => KEY, fetch: fetch as never });
  const run = async (baseUrl: string | undefined, serviceTier?: 'ultrafast') => {
    await engine.run(turnInput({ account: account({ provider: 'openai', auth: 'api', baseUrl }), model: 'gpt-6.2-sol', serviceTier }).input); // the refusal ends it
    return asked.at(-1)!.tier;
  };
  assert.equal(await run(undefined, 'ultrafast'), 'ultrafast');
  assert.equal(await run(undefined), undefined);
  assert.equal(await run('http://127.0.0.1:9/v1', 'ultrafast'), undefined);
  assert.equal(asked.length, 3);
});
