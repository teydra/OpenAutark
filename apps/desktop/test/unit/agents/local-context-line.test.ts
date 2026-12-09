// #388: a local model whose context is too small ends the turn with one chat line – the server's numbers and the fix – as
// the turn's failed bubble, and nothing else happens: no account cools, no other model takes the turn (no failover), its
// wake does not go back to run into the same wall. The engine result comes from the real CompatibleEngine against a local
// test server (llama.cpp's refusal, and Ollama's own too-large check, engines/http/ollama-context.ts), then runs through
// TurnExecutor and finishTurn as a chat turn.
// Owns: these assertions only. Never: real model servers, accounts or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TurnExecutor } from '../../../src/runtime/agents/turn.ts';
import { CompatibleEngine } from '../../../src/runtime/engines/http/compatible.ts';
import type { EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import { Journal } from '../../../src/runtime/runs/journal.ts';
import { account, turnInput } from '../engines/fakes.ts';
import { sendJson, sendSse, serve, type Route } from '../engines/http-fixture.ts';
import { setup } from './fixture.ts';

async function engineResult(provider: string, route: Route, text = 'Summarize the report'): Promise<EngineTurnResult> {
  const server = await serve(route);
  try {
    const engine = new CompatibleEngine({ apiKey: async () => undefined });
    const acc = account({ provider, auth: 'local', baseUrl: `${server.url}/v1` });
    return await engine.run(turnInput({ account: acc, model: 'small', effort: 'none', input: [{ type: 'text', text }] }).input);
  } finally { await server.close(); }
}

async function chatTurn(result: EngineTurnResult) {
  const h = setup();
  const journal = new Journal({ db: h.db, bus: h.bus, clock: h.clock });
  const cooled: string[] = [];
  let routes = 0;
  Object.assign(h.services, { runs: journal, router: { route: async () => { routes++; return h.route; } } });
  Object.assign(h.services.accounts, {
    list: () => [{ ...h.account, state: 'ok' }],
    markLimited: (id: string) => { cooled.push(`limited ${id}`); },
    markUnavailable: (id: string, state: string) => { cooled.push(`${state} ${id}`); return true; },
  });
  Object.assign(h.services.catalog, { list: () => [] });
  h.state.script = async () => result;
  h.chats.send({ conversationId: h.chat.id, authorId: 'human', body: 'Summarize the report' });
  const outcome = await new TurnExecutor(() => h.services).execute(h.request({ runId: 'run_ctx' }));
  const own = h.chats.messages(h.chat.id, { limit: 50 }).filter((message) => message.authorId === h.tom.id);
  const status = h.chats.messages(h.chat.id, { limit: 50 }).filter((message) => message.kind === 'status');
  return { outcome, own, status, cooled, routes, run: journal.get(outcome.runId) };
}

const LLAMA = { error: { code: 400, message: 'request (21300 tokens) exceeds the available context size (16384 tokens), try increasing it', type: 'exceed_context_size_error', n_prompt_tokens: 21300, n_ctx: 16384 } };
const LLAMA_LINE = 'Your local model has a context of 16,384 tokens; this request needs 21,300. Fix: restart llama.cpp with --ctx-size 32768 (or larger).';

test('#388 llama.cpp\'s overflow is the turn\'s chat error – one failed bubble with the line; no cooling, no failover, no retry', async () => {
  const result = await engineResult('llamacpp', (_req, res) => sendJson(res, 400, LLAMA));
  const { outcome, own, status, cooled, routes, run } = await chatTurn(result);
  assert.equal(outcome.status, 'failed');
  assert.equal(outcome.error, LLAMA_LINE);
  assert.equal(own.length, 1, 'one line');
  assert.equal(own[0].state, 'failed');
  assert.equal(own[0].meta.error, LLAMA_LINE, 'the bubble shows the line');
  assert.equal(run?.error, LLAMA_LINE, 'the run keeps it');
  assert.deepEqual(cooled, [], 'no account cools');
  assert.equal(routes, 1, 'only the turn\'s own route – no failover route was asked for');
  assert.deepEqual(status.filter((line) => /switch|instead|Paused/i.test(line.body)), [], 'no switch or pause line');
  assert.equal(outcome.wait, undefined, 'its wake does not go back');
});

test('#388 Ollama\'s own too-large check reaches the chat the same way (before: an outage – cooled, failed over, no line)', async () => {
  const result = await engineResult('ollama', (req, res) => {
    if (req.path === '/api/show') sendJson(res, 200, { model_info: { 'llama.context_length': 8192 } });
    else sendSse(res, [{ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }, '[DONE]']);
  }, 'word '.repeat(6000));
  const { outcome, own, cooled, routes } = await chatTurn(result);
  assert.equal(outcome.status, 'failed');
  const required = result.error?.details?.modelContextRequired;
  assert.ok(typeof required === 'number' && required > 8192);
  assert.equal(own[0]?.meta.modelContextRequired, required);
  assert.equal(own[0]?.meta.modelContextRejected, "claude:claude-opus-5-5");
  assert.match(own[0]?.meta.error as string, /small's maximum context is 8192\. Choose a model with a larger context window\.$/);
  assert.deepEqual([cooled, routes, outcome.wait], [[], 1, undefined]);
});

test('#388 Ollama create HTTP 503 still cools the account and requests failover', async () => {
  const calls: string[] = [];
  const result = await engineResult('ollama', (req, res) => {
    calls.push(req.path);
    if (req.path === '/api/show') sendJson(res, 200, { model_info: { 'llama.context_length': 131072 } });
    else sendJson(res, 503, { error: 'Overloaded' });
  });
  assert.deepEqual(calls, ['/api/show', '/api/create'], 'do not send a completion to the small default');
  assert.equal(result.error?.code, 'unavailable');
  const { outcome, own, cooled, routes } = await chatTurn(result);
  assert.equal(outcome.status, 'interrupted');
  assert.deepEqual(own, []);
  assert.ok(cooled.length > 0, 'cooled');
  assert.equal(routes, 2, 'a failover route');
});
