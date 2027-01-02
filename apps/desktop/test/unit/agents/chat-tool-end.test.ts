// The chat as a tool call (Beta, agents/chat-tool.ts – CEO 20.12.2026): a chat.send with done: true is the turn's last step.
// The tool answers a short "sent" and asks the turn to end (only in a chat-tool turn, only when every line went out and none
// was held); the engine's look takes the ask once. Claude Code ends the turn from the host's PostToolUse hook
// (engines/claude/chat-end.ts: the initialize line before the first user line, continue: false on the callback); the HTTP tool
// loop stops after the round without another request. Without Beta nothing of this exists: no hook, done is no end.
// Owns: these assertions only. Never: real engines, timers or the network beyond loopback.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { chatTools } from '../../../src/runtime/tools/builtin/chat.ts';
import { askEnd, chatRunOf, endsAsked, noteChatRun } from '../../../src/runtime/agents/chat-tool.ts';
import { chatEndAnswer } from '../../../src/runtime/engines/claude/chat-end.ts';
import { hooksInit } from '../../../src/runtime/engines/claude/turn-hooks.ts';
import { CompatibleEngine } from '../../../src/runtime/engines/http/compatible.ts';
import { agent, harness } from '../chat/harness.ts';
import { account, turnInput } from '../engines/fakes.ts';
import { claudeAccount, claudeSetup } from '../engines/claude-fixture.ts';
import { sendSse, serve } from '../engines/http-fixture.ts';
import { setup as turnSetup } from './fixture.ts';
import { mergeAttempts, TurnExecutor } from '../../../src/runtime/agents/turn.ts';
import { STANDING_BACK, STANDING_CHANGED } from '../../../src/runtime/agents/stable-delta.ts';
import { SessionStore } from '../../../src/runtime/agents/sessions.ts';
import { sentTo } from '../../../src/runtime/agents/volatile-delta.ts';
import type { EngineTurnInput } from '../../../src/runtime/engines/types.ts';

function setup() {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  h.services.runs = { item: () => undefined, get: () => undefined } as never;
  const send = async (args: Record<string, unknown>, runId = 'run_ava') => {
    const ctx = { agent: h.org.get('ag_ava')!, runId, mode: 'general', services: h.services as RuntimeServices, signal: new AbortController().signal, status: () => {} } as ToolContext;
    const out = await chatTools.find((item) => item.name === 'chat.send')!.run(args as never, ctx);
    return { text: (out.content[0] as { text: string }).text, data: (out.structured ?? {}) as { ok?: boolean; held?: boolean; sent?: unknown[] } };
  };
  return { ...h, send };
}

test('a run noted as a chat-tool turn takes one ask to end, its look takes it once; released, the run is gone', () => {
  assert.equal(askEnd('run_none'), false, 'no chat-tool turn: nothing to end');
  const release = noteChatRun('run_x');
  const look = endsAsked('run_x');
  assert.equal(look(), false, 'nothing asked yet');
  assert.equal(askEnd('run_x'), true);
  assert.deepEqual([look(), look()], [true, false], 'taken by the first look');
  release();
  assert.equal(chatRunOf('run_x'), undefined);
  assert.equal(askEnd('run_x'), false);
});

test('chat.send with done: true in a chat-tool turn answers "sent" and asks the end; held, failed or without Beta it does not', async () => {
  const h = setup();
  const chat = h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID });
  const release = noteChatRun('run_ava');
  try {
    const look = endsAsked('run_ava');
    const plain = await h.send({ to: chat.id, text: 'Step one is done.' });
    assert.notEqual(plain.text, 'sent', 'without done the usual answer');
    assert.equal(look(), false);

    const last = await h.send({ to: chat.id, text: 'All done.', done: true });
    assert.equal(last.text, 'sent');
    assert.equal(last.data.ok, true);
    assert.equal(h.chats.messages(chat.id).at(-1)!.body, 'All done.', 'the line went out');
    assert.equal(look(), true, 'the turn is asked to end');

    const failed = await h.send({ to: 'ch_nowhere', text: 'Hello?', done: true });
    assert.notEqual(failed.text, 'sent');
    assert.equal(look(), false, 'a line that did not go out ends nothing');

    h.chats.send({ conversationId: chat.id, authorId: HUMAN_ID, authorKind: 'human', body: 'Wait, one more thing.', deliver: false });
    const held = await h.send({ to: chat.id, text: 'Bye.', done: true });
    assert.equal(held.data.held, true);
    assert.equal(look(), false, 'a held line ends nothing: the turn reads what came');
  } finally {
    release();
  }
  const off = await h.send({ to: chat.id, text: 'Old way.', done: true, force: true });
  assert.notEqual(off.text, 'sent', 'no chat-tool turn: done changes nothing');
});

test('claude: the hook line and its answer – continue: false when a send asked the end, an empty answer otherwise, nothing for other messages', () => {
  const init = JSON.parse(hooksInit(true, undefined)!);
  assert.equal(init.type, 'control_request');
  assert.equal(init.request.subtype, 'initialize');
  assert.deepEqual(init.request.hooks.PostToolUse.map((hook: { matcher: string }) => hook.matcher), ['mcp__workforce__chat__send', 'mcp__workforce__agents__split_tell', 'mcp__workforce__wake__me', 'mcp__workforce__tools__call']);
  const callback = { type: 'control_request', request_id: 'cb_1', request: { subtype: 'hook_callback', callback_id: init.request.hooks.PostToolUse[0].hookCallbackIds[0], input: {} } };
  const yes = JSON.parse(chatEndAnswer(callback, () => true)!);
  assert.deepEqual(yes, { type: 'control_response', response: { subtype: 'success', request_id: 'cb_1', response: { continue: false, stopReason: 'sent' } } });
  assert.deepEqual(JSON.parse(chatEndAnswer(callback, () => false)!).response.response, {});
  assert.equal(chatEndAnswer({ ...callback, request: { ...callback.request, callback_id: 'other' } }, () => true), undefined);
  assert.equal(chatEndAnswer({ type: 'control_request', request_id: 'p', request: { subtype: 'can_use_tool' } }, () => true), undefined);
  assert.equal(chatEndAnswer({ type: 'assistant' }, () => true), undefined);
});

const modelStart = () => ({ type: 'stream_event', event: { type: 'message_start', message: { id: 'step', model: 'claude-opus-5-5' } } });

for (const asked of [true, false]) {
  test(`claude: with input.ends the host registers its hook before the first user line and answers the callback (${asked ? 'end' : 'go on'})`, async () => {
    const answers: unknown[] = [];
    const h = claudeSetup({ exit: false, turn: (call, session) => {
      const prior = call.child.onLine;
      call.child.onLine = (message, child) => {
        if (message?.type === 'control_response' && message.response?.request_id === 'cb_1') {
          answers.push(message.response.response);
          child.send({ type: 'result', subtype: 'success', is_error: false, result: '', session_id: session });
          setImmediate(() => child.exit(0));
          return;
        }
        prior?.(message, child);
      };
      return [modelStart(), { type: 'control_request', request_id: 'cb_1', request: { subtype: 'hook_callback', callback_id: 'chat_end', input: {} } }];
    } });
    let looks = 0;
    const { input } = turnInput({ model: 'claude-opus-5-5', account: claudeAccount(), ends: () => { looks++; return asked; } });
    const result = await h.engine.run(input);
    assert.equal(result.stop, 'done');
    const lines = h.cli.of('turn')[0].child.lines as any[];
    assert.equal(lines[0].request?.subtype, 'initialize', 'the hook first');
    assert.equal(lines[1].type, 'user', 'then the first user line');
    assert.equal(looks, 1, 'one look per callback');
    assert.deepEqual(answers, [asked ? { continue: false, stopReason: 'sent' } : {}]);
  });
}

test('claude: without input.ends (no Beta) no hook line goes out', async () => {
  const h = claudeSetup();
  const { input } = turnInput({ model: 'claude-opus-5-5', account: claudeAccount() });
  assert.equal((await h.engine.run(input)).stop, 'done');
  const lines = h.cli.of('turn')[0].child.lines as any[];
  assert.equal(lines.some((line) => line?.type === 'control_request' && line.request?.subtype === 'initialize'), false);
});

test('a missed live hook retries the rollback and removal on that session, not the person’s lines', async () => {
  const h = turnSetup({ sessions: true });
  h.services.router = { route: async () => h.route } as typeof h.services.router;
  const key = { agentId: h.tom.id, conversationId: 'main', engine: 'claude' as const };
  const session = { ref: 'native', generation: 1 };
  let runs = 0;
  const run = async (standard: string, outcome: 'done' | 'missed' | 'stopped' = 'done') => {
    const runId = `run_live_${++runs}`;
    const line = h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, authorKind: 'human', body: `Line ${runs}` });
    const sections = standard === 'B' ? [{ name: 'models', text: '## Models\nNew' }] : [];
    h.context.prompt = () => ({ stable: standard, stableSections: [{ name: 'identity', text: standard }], volatile: '', sections });
    h.context.delta = () => ({ text: line.body, images: [], lastSeq: line.seq, shown: [line.id] });
    let sent: EngineTurnInput | undefined;
    h.state.script = async (input) => {
      sent = input;
      if (outcome === 'stopped') return { text: '', stop: 'interrupted', session };
      return { text: 'OK.', stop: 'done', session, ...(outcome === 'missed' ? { liveMissed: true as const } : {}) };
    };
    await new TurnExecutor(() => h.services).execute(h.request({ runId }));
    assert.ok(sent);
    if (runs > 1) assert.equal(sent.session?.ref, session.ref);
    if (outcome === 'missed') assert.ok(sentTo(h.db, key, session.ref)?.orders?.includes(line.id), 'the user input was delivered separately');
    return sent.system;
  };
  await run('A');
  assert.ok((await run('B')).standing?.startsWith(STANDING_CHANGED));
  const missed = await run('A', 'missed');
  assert.equal(missed.standing, STANDING_BACK);
  assert.match(missed.live!.own, /No longer current: Models\./);
  const retry = await run('A');
  assert.equal(retry.standing, STANDING_BACK);
  assert.equal(retry.live!.own, missed.live!.own);
  assert.doesNotMatch(retry.volatile, /Line 3/);
  const settled = await run('A');
  assert.equal(settled.standing, undefined);
  assert.equal(settled.live!.own, '');

  // Stop after accepting B: the thread may hold B even though A was its last completed turn.
  assert.ok((await run('B', 'stopped')).standing?.startsWith(STANDING_CHANGED));
  const reverted = await run('A');
  assert.equal(reverted.standing, STANDING_BACK);
  assert.match(reverted.live!.own, /No longer current: Models\./);
});

for (const failure of ['declined', 'threw', 'cut', 'early session'] as const) {
  test(`no returned session: the next turn retracts possible writes (${failure})`, async () => {
    const h = turnSetup({ sessions: true });
    h.services.router = { route: async () => h.route } as typeof h.services.router;
    const session = { ref: 'native', generation: 1 };
    const executor = new TurnExecutor(() => h.services);
    const inputs: EngineTurnInput[] = [];
    const run = async (changed: boolean) => {
      const runId = 'run_uncertain_' + inputs.length;
      const abort = new AbortController();
      const line = h.chats.send({ conversationId: h.chat.id, authorId: HUMAN_ID, authorKind: 'human', body: 'Line ' + inputs.length });
      const stable = changed && failure !== 'early session' ? 'B' : 'A';
      const sections = changed ? [{ name: 'skills', text: '# My skills\n- teaser – "Cut a teaser"' }] : [];
      h.context.prompt = () => ({ stable, stableSections: [{ name: 'identity', text: stable }], volatile: '', sections });
      h.context.delta = () => ({ text: line.body, images: [], lastSeq: line.seq, shown: [line.id] });
      h.state.script = async (input) => {
        inputs.push(input);
        if (!changed) return { text: 'OK.', stop: 'done', session };
        if (failure === 'early session') input.onEvent({ type: 'session', ...session });
        if (failure === 'declined') {
          input.onEvent({ type: 'usage', inputTokens: 1, outputTokens: 1, contextTokens: 12345 });
          return { text: '', stop: 'error', error: { code: 'unavailable', message: 'Declined.', details: { local: true, declined: true, category: 'bio' } } };
        }
        if (failure === 'cut') abort.abort();
        throw new Error('The stream closed');
      };
      return executor.execute(h.request({ runId, signal: abort.signal }));
    };
    if (failure !== 'early session') await run(false);
    const outcome = await run(true);
    if (failure === 'declined') assert.equal(outcome.declined, true);
    const attempted = inputs.at(-1)!;
    assert.match(attempted.system.live!.own, /Cut a teaser/);
    if (failure !== 'early session') assert.ok(attempted.system.standing?.startsWith(STANDING_CHANGED));
    const binding = new SessionStore(h.db).get(h.tom.id, 'main', 'claude');
    assert.equal(binding?.ref, session.ref);
    assert.notEqual(binding?.contextTokens, 12345, 'no binding from a rejected result');
    await run(false);
    const resumed = inputs.at(-1)!;
    assert.equal(resumed.session?.ref, session.ref);
    assert.match(resumed.system.live!.own, /No skills are available/);
    if (failure !== 'early session') assert.equal(resumed.system.standing, STANDING_BACK);
    await run(false);
    assert.doesNotMatch(inputs.at(-1)!.system.live!.own, /No skills are available/);
    assert.equal(inputs.at(-1)!.system.standing, undefined);
  });
}

test('retry: only the final session’s own delivery flags reach finishTurn', () => {
  const { attempt } = turnSetup();
  const first = attempt({ text: '', stop: 'error', session: { ref: 'one', generation: 1 }, liveMissed: true });
  const second = attempt({ text: 'OK.', stop: 'done', session: { ref: 'two', generation: 1 } });
  assert.deepEqual(mergeAttempts(first, second).result, second.result);
  assert.equal(mergeAttempts(second, first).result.liveMissed, true);
});

const chunk = (delta: Record<string, unknown>, finish: string | null = null) => ({ id: 'cc_1', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta, finish_reason: finish }] });

for (const asked of [true, false]) {
  test(`http: after a round whose send asked the end the loop stops without another request (${asked ? 'end' : 'go on'})`, async (t) => {
    const server = await serve((_req, res, index) => {
      if (index === 0) sendSse(res, [chunk({ content: 'Writing it.' }), chunk({ tool_calls: [{ index: 0, id: 'call_a', type: 'function', function: { name: 'tasks__create', arguments: '{"title":"X"}' } }] }), chunk({}, 'tool_calls'), '[DONE]']);
      else sendSse(res, [chunk({ content: 'Anything else?' }, 'stop'), '[DONE]']);
    });
    t.after(() => server.close());
    const engine = new CompatibleEngine({ apiKey: async () => 'sk-test' });
    let sent = false;
    const { input } = turnInput({
      account: account({ provider: 'compatible', auth: 'api', baseUrl: `${server.url}/v1` }), model: 'm',
      callTool: async () => { sent = true; return { content: [{ type: 'text', text: 'sent' }] }; },
      ends: () => sent && asked,
    });
    const result = await engine.run(input);
    assert.equal(result.stop, 'done');
    assert.equal(server.hits('/v1/chat/completions').length, asked ? 1 : 2);
    assert.equal(result.text, asked ? 'Writing it.' : 'Writing it.\n\nAnything else?');
  });
}
