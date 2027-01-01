// Codex engine over a scripted app-server: thread start/resume, the volatile context block on
// reused threads, streaming, tools, approvals, limits, interrupt/steer, the reported context
// window, ended sessions (details.rebase – also a loaded thread whose turn runs in another folder,
// marked details.folder), models and account checks. B-080: the final text holds the agent messages Codex completed (a
// sampling it dropped for a steered line or a retry stays out); Codex's "no rollout found" for thread/delete means gone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paidOffError } from '../../../src/runtime/accounts/paid-lock.ts';
import { CodexEngine, threadGone } from '../../../src/runtime/engines/codex/engine.ts';
import { RpcError } from '../../../src/runtime/engines/codex/rpc.ts';
import type { EngineEvent } from '../../../src/runtime/engines/types.ts';
import { fakeSpawn, fakeFinder, testSupervisor, turnInput, account, tick, untilSeen, type FakeChild } from './fakes.ts';
import { VERIFIED_CODEX_AGENT, codexHome, managedStore } from './managed-fixture.ts';

/** B-049 F7: a session also names the native turn id; these tests check the thread and its generation. */
const bare = (session: { ref: string; generation: number } | undefined) => session && { ref: session.ref, generation: session.generation };

/** A scripted app-server. `onTurn` drives what happens after turn/start. */
function appServer(options: { onTurn?: (child: FakeChild, msg: any, state: any) => void; turnStatus?: string; userAgent?: string } = {}) {
  const state: any = { requests: [] as any[], replies: new Map<number, any>(), threads: 0 };
  const { spawn, calls } = fakeSpawn(({ child }) => {
    child.onLine = (msg) => {
      if (msg.method) state.requests.push(msg);
      if (msg.id !== undefined && !msg.method) { state.replies.set(msg.id, msg); state.onReply?.(msg); return; }
      switch (msg.method) {
        case 'initialize': child.send({ id: msg.id, result: { userAgent: options.userAgent ?? 'fake' } }); break;
        case 'thread/start': child.send({ id: msg.id, result: { thread: { id: `thr_${++state.threads}` } } }); break;
        case 'thread/resume':
          if (state.refuseResume) child.send({ id: msg.id, error: { code: -32600, message: 'thread not found' } });
          else child.send({ id: msg.id, result: { thread: { id: msg.params.threadId } } });
          break;
        case 'thread/inject_items': child.send({ id: msg.id, result: {} }); break;
        case 'turn/start':
          child.send({ id: msg.id, result: { turn: { id: 'turn_1', status: 'inProgress' } } });
          options.onTurn?.(child, msg, state);
          break;
        case 'turn/interrupt':
          child.send({ id: msg.id, result: {} });
          child.send({ method: 'turn/completed', params: { threadId: msg.params.threadId, turn: { id: 'turn_1', status: 'interrupted' } } });
          break;
        case 'turn/steer': child.send({ id: msg.id, result: { turnId: 'turn_1' } }); break;
        case 'model/list': child.send({ id: msg.id, result: { data: [
          { model: 'gpt-x', displayName: 'GPT X', hidden: false, inputModalities: ['text', 'image'], defaultReasoningEffort: 'medium', supportedReasoningEfforts: [{ reasoningEffort: 'low', description: '' }, { reasoningEffort: 'medium', description: '' }, { reasoningEffort: 'xhigh', description: '' }] },
          { model: 'hidden-1', displayName: 'H', hidden: true, supportedReasoningEfforts: [] },
        ], nextCursor: null } }); break;
        case 'account/read': child.send({ id: msg.id, result: { account: { type: 'chatgpt', email: 'a@b.c', planType: 'plus' }, requiresOpenaiAuth: true } }); break;
        case 'account/rateLimits/read': child.send({ id: msg.id, result: { rateLimits: { primary: { usedPercent: 10, windowDurationMins: 300, resetsAt: 2000 }, secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: 3000 } } } }); break;
        default: if (msg.id !== undefined) child.send({ id: msg.id, error: { code: -32601, message: 'nope' } });
      }
    };
  });
  return { spawn, calls, state };
}

function engine(spawn: any, extra: Record<string, unknown> = {}) {
  return new CodexEngine({ supervisor: testSupervisor(spawn), finder: fakeFinder({ codex: '/bin/codex' }), cwd: '/tmp', version: '0.2.0', ...extra });
}

test('codex: thread/start carries instructions, sandbox and dynamic tools; streams text; answers item/tool/call', async () => {
  const fake = appServer({
    onTurn: (child, msg) => {
      const threadId = msg.params.threadId;
      child.send({ method: 'item/agentMessage/delta', params: { threadId, turnId: 'turn_1', itemId: 'm1', delta: 'Hel' } });
      child.send({ method: 'item/agentMessage/delta', params: { threadId, turnId: 'turn_1', itemId: 'm1', delta: 'lo' } });
      child.send({ id: 900, method: 'item/tool/call', params: { threadId, turnId: 'turn_1', callId: 'c1', tool: 'tasks__create', namespace: null, arguments: { title: 'X' } } });
    },
  });
  fake.state.onReply = (reply: any) => {
    if (reply.id !== 900) return;
    const child = fake.calls[0].child;
    child.send({ method: 'thread/tokenUsage/updated', params: { threadId: 'thr_1', turnId: 'turn_1', tokenUsage: { last: { inputTokens: 100, outputTokens: 20, totalTokens: 120, cachedInputTokens: 0, reasoningOutputTokens: 0 }, total: {} } } });
    child.send({ method: 'item/completed', params: { threadId: 'thr_1', turnId: 'turn_1', item: { id: 'm1', type: 'agentMessage', text: 'Hello done' } } });
    child.send({ method: 'turn/completed', params: { threadId: 'thr_1', turn: { id: 'turn_1', status: 'completed' } } });
  };
  const e = engine(fake.spawn);
  const { input, events, toolCalls } = turnInput();
  const result = await e.run(input);
  assert.equal(result.stop, 'done');
  assert.equal(result.text, 'Hello done');
  assert.deepEqual(bare(result.session), { ref: 'thr_1', generation: 1 }); // B-049 F7 adds the native turn id
  assert.deepEqual(result.usage, { inputTokens: 100, outputTokens: 20, cachedInputTokens: 0 });
  const args = fake.calls[0].args;
  assert.deepEqual(args.slice(0, 3), ['app-server', '--listen', 'stdio://']);
  const start = fake.state.requests.find((r: any) => r.method === 'thread/start');
  assert.equal(start.params.baseInstructions, 'STABLE');
  assert.equal(start.params.developerInstructions, undefined, 'the live context is never in the instructions');
  assert.equal(start.params.sandbox, 'read-only', 'the workspace-write sandbox comes with each turn (codex-isolation.test.ts)');
  assert.equal(start.params.approvalPolicy, 'never');
  assert.deepEqual(start.params.dynamicTools[0], { type: 'function', name: 'tasks__create', description: 'Create a task', inputSchema: input.tools[0].inputSchema });
  const init = fake.state.requests.find((r: any) => r.method === 'initialize');
  assert.equal(init.params.capabilities.experimentalApi, true);
  assert.deepEqual(toolCalls, [{ name: 'tasks.create', args: { title: 'X' }, callId: 'c1' }]);
  const reply = fake.state.replies.get(900);
  assert.equal(reply.result.success, true);
  assert.deepEqual(reply.result.contentItems[0], { type: 'inputText', text: 'created {"title":"X"}' });
  assert.deepEqual(events.filter((ev: any) => ev.type === 'text').map((ev: any) => ev.delta), ['Hel', 'lo']);
  assert.ok(events.some((ev: any) => ev.type === 'tool_start' && ev.name === 'tasks.create' && ev.own === false));
  await e.dispose();
});

test('codex: commentary becomes work updates, separate from the final answer', async () => {
  const fake = appServer({ onTurn: (child, msg) => {
    const params = { threadId: msg.params.threadId, turnId: 'turn_1' };
    child.send({ method: 'item/started', params: { ...params, item: { id: 'c1', type: 'agentMessage', phase: 'commentary' } } });
    child.send({ method: 'item/agentMessage/delta', params: { ...params, itemId: 'c1', delta: 'Checking the files.' } });
    child.send({ method: 'item/completed', params: { ...params, item: { id: 'c1', type: 'agentMessage', phase: 'commentary', text: 'Checking the files.' } } });
    child.send({ method: 'item/completed', params: { ...params, item: { id: 'f1', type: 'agentMessage', phase: 'final_answer', text: 'Done.' } } });
    child.send({ method: 'turn/completed', params: { threadId: params.threadId, turn: { id: 'turn_1', status: 'completed' } } });
  } });
  const e = engine(fake.spawn);
  const { input, events } = turnInput();
  const result = await e.run(input);
  assert.equal(result.text, 'Done.');
  assert.deepEqual(events.filter((event: EngineEvent) => event.type === 'commentary'), [{ type: 'commentary', text: 'Checking the files.' }]);
  assert.equal(events.filter((event: EngineEvent) => event.type === 'text').length, 0);
  await e.dispose();
});

test('codex: a provider outage (codexErrorInfo serverOverloaded / lost stream) ends the turn unavailable, not as a model failure (B-059 #184)', async () => {
  for (const info of ['serverOverloaded', { responseStreamDisconnected: { httpStatusCode: 502 } }]) {
    const fake = appServer({
      onTurn: (child, msg) => child.send({ method: 'turn/completed', params: { threadId: msg.params.threadId, turn: { id: 'turn_1', status: 'failed', error: { message: 'down', codexErrorInfo: info } } } }),
    });
    const e = engine(fake.spawn);
    const result = await e.run(turnInput().input);
    assert.equal(result.stop, 'error');
    assert.equal(result.error?.code, 'unavailable', JSON.stringify(info));
    assert.equal(result.error?.message, 'OpenAI is overloaded or unreachable right now.');
    await e.dispose();
  }
  const bad = appServer({ onTurn: (child, msg) => child.send({ method: 'turn/completed', params: { threadId: msg.params.threadId, turn: { id: 'turn_1', status: 'failed', error: { message: 'bad', codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 400 } } } } } }) });
  const e = engine(bad.spawn);
  assert.equal((await e.run(turnInput().input)).error?.code, 'internal', 'a 4xx stays a failure');
  await e.dispose();
});

test('codex: a policy refusal ends the turn declined – the account untouched (agents/declined.ts)', async () => {
  const fake = appServer({ onTurn: (child, msg) => child.send({ method: 'turn/completed', params: { threadId: msg.params.threadId, turn: { id: 'turn_1', status: 'failed', error: { message: 'This request was flagged for potentially high-risk cyber activity.', codexErrorInfo: 'cyberPolicy' } } } }) });
  const e = engine(fake.spawn);
  const result = await e.run(turnInput().input);
  assert.deepEqual([result.stop, result.error?.code, result.error?.details?.declined, result.error?.details?.local, result.error?.details?.category], ['error', 'unavailable', true, true, 'cyber']);
  await e.dispose();
});

test('codex: a plan refused for a payment problem ends the turn unavailable with details.billing (06.12.2026)', async () => {
  const fake = appServer({ onTurn: (child, msg) => child.send({ method: 'turn/completed', params: { threadId: msg.params.threadId, turn: { id: 'turn_1', status: 'failed', error: { message: 'Your payment method was declined.', codexErrorInfo: 'other' } } } }) });
  const e = engine(fake.spawn);
  const result = await e.run(turnInput().input);
  assert.deepEqual([result.stop, result.error?.code, result.error?.details?.billing], ['error', 'unavailable', true]);
  assert.match(result.error!.message, /^OpenAI refused this plan for a payment problem \(billing\): "Your payment method was declined\."/);
  await e.dispose();
});

test('codex: a ChatGPT plan without Codex is refused, a used-up Free plan is a limit, although both come with the same code and link (01.01.2027)', async () => {
  // Word for word from Codex 0.180.0.
  const without = 'To use Codex with your ChatGPT plan, upgrade to Plus: https://chatgpt.com/explore/plus.';
  const usedUp = 'You\u2019ve hit your usage limit. Upgrade to Plus to continue using Codex (https://chatgpt.com/explore/plus), or try again at 3:00 PM.';
  const run = async (message: string) => {
    const fake = appServer({ onTurn: (child, msg) => child.send({ method: 'turn/completed', params: { threadId: msg.params.threadId, turn: { id: 'turn_1', status: 'failed', error: { message, codexErrorInfo: 'usageLimitExceeded' } } } }) });
    const e = engine(fake.spawn);
    const result = await e.run(turnInput().input);
    await e.dispose();
    return result;
  };
  const refused = await run(without);
  assert.deepEqual([refused.stop, refused.error?.code, refused.error?.details?.billing, refused.error?.details?.why], ['error', 'unavailable', true, 'plan']);
  const limit = await run(usedUp);
  assert.deepEqual([limit.stop, limit.error?.code, limit.error?.details?.billing], ['limit', 'rate_limited', undefined]);
});

test('codex: usage limit → stop limit with retryAfterMs from pushed limits; limits event forwarded', async () => {
  const now = 1_000_000;
  const fake = appServer({
    onTurn: (child, msg) => {
      child.send({ method: 'account/rateLimits/updated', params: { rateLimits: { primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: (now + 60_000) / 1000 }, rateLimitReachedType: 'rate_limit_reached' } } });
      child.send({ method: 'turn/completed', params: { threadId: msg.params.threadId, turn: { id: 'turn_1', status: 'failed', error: { message: 'limit', codexErrorInfo: 'usageLimitExceeded' } } } });
    },
  });
  const pushed: any[] = [];
  const e = engine(fake.spawn, { now: () => now, onLimits: (id: string, limits: unknown) => pushed.push({ id, limits }) });
  const { input, events } = turnInput();
  const result = await e.run(input);
  assert.equal(result.stop, 'limit');
  assert.equal(result.error?.code, 'rate_limited');
  assert.equal(result.error?.retryAfterMs, 60_000);
  assert.equal(pushed[0].id, 'acc_test');
  assert.equal(pushed[0].limits.windows[0].name, '5h');
  assert.ok(events.some((ev: any) => ev.type === 'limits'));
  await e.dispose();
});

test('codex: abort sends turn/interrupt; steer sends turn/steer', async () => {
  let started!: () => void;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const fake = appServer({ onTurn: () => started() });
  const e = engine(fake.spawn);
  const controller = new AbortController();
  const { input } = turnInput({ signal: controller.signal });
  const running = e.run(input);
  await ready;
  await tick();
  assert.equal(await e.steer('run_1', 'important'), true);
  const steer = fake.state.requests.find((r: any) => r.method === 'turn/steer');
  assert.equal(steer.params.expectedTurnId, 'turn_1');
  controller.abort();
  const result = await running;
  assert.equal(result.stop, 'interrupted');
  assert.ok(fake.state.requests.some((r: any) => r.method === 'turn/interrupt'));
  await e.dispose();
});

const complete = (child: FakeChild, msg: any) => child.send({ method: 'turn/completed', params: { threadId: msg.params.threadId, turn: { id: 'turn_1', status: 'completed' } } });
const turnStarts = (fake: { state: any }) => fake.state.requests.filter((r: any) => r.method === 'turn/start');

test('codex: every turn – new, reused or resumed thread – gets the current live context in front of its input, never in the instructions', async () => {
  // 0.3.19: the restart below resumes on the thread's persistent mark – a verified Codex, its rollout as the last turn left it.
  const home = codexHome(['thr_1']);
  const { store } = managedStore();
  const fake = appServer({ onTurn: complete, userAgent: VERIFIED_CODEX_AGENT });
  const e = engine(fake.spawn, { managed: store, env: { CODEX_HOME: home.dir } });
  const snapshots: unknown[] = [];
  const onRequest = (boundary: string, body: unknown) => snapshots.push([boundary, JSON.parse(JSON.stringify(body))]);
  const first = await e.run(turnInput({ onRequest, system: { stable: 'STABLE', volatile: 'VOLATILE1' } }).input);
  assert.deepEqual(snapshots, [['engine', { baseInstructions: 'STABLE', method: 'turn/start', params: turnStarts(fake)[0].params }]]);
  assert.deepEqual(bare(first.session), { ref: 'thr_1', generation: 1 }); // B-049 F7 adds the native turn id
  assert.equal(fake.state.requests.find((r: any) => r.method === 'thread/start').params.developerInstructions, undefined);
  const firstInput = turnStarts(fake)[0].params.input;
  assert.deepEqual(firstInput[0], { type: 'text', text: '<live>\nVOLATILE1\n</live>', text_elements: [] }, 'a new thread gets it in the input too');
  assert.deepEqual(firstInput.at(-1), { type: 'text', text: 'hello', text_elements: [] });

  const second = await e.run(turnInput({ session: { ref: 'thr_1', generation: 1 }, system: { stable: 'STABLE', volatile: 'VOLATILE2' }, input: [{ type: 'text', text: 'next' }] }).input);
  assert.equal(second.stop, 'done');
  assert.equal(fake.state.requests.filter((r: any) => r.method === 'thread/start' || r.method === 'thread/resume').length, 1, 'the loaded thread is reused as is');
  const input = turnStarts(fake)[1].params.input;
  assert.equal(input[0].type, 'text');
  assert.ok(input[0].text.startsWith('<live>\n') && input[0].text.includes('VOLATILE2') && input[0].text.endsWith('\n</live>'), input[0].text);
  assert.ok(!input[0].text.includes('VOLATILE1'));
  assert.deepEqual(input[1], { type: 'text', text: 'next', text_elements: [] });

  // An empty volatile part adds nothing.
  await e.run(turnInput({ session: { ref: 'thr_1', generation: 1 }, system: { stable: 'STABLE', volatile: '  ' } }).input);
  assert.deepEqual(turnStarts(fake)[2].params.input, [{ type: 'text', text: 'hello', text_elements: [] }]);
  await e.dispose();

  // After a restart the thread is resumed (not started), and the block still travels with the turn.
  const fake2 = appServer({ onTurn: complete, userAgent: VERIFIED_CODEX_AGENT });
  const e2 = engine(fake2.spawn, { managed: store, env: { CODEX_HOME: home.dir } });
  const resumed = await e2.run(turnInput({ session: { ref: 'thr_1', generation: 3 }, system: { stable: 'STABLE', volatile: 'VOLATILE3' } }).input);
  assert.deepEqual(bare(resumed.session), { ref: 'thr_1', generation: 3 }); // B-049 F7 adds the native turn id
  assert.ok(fake2.state.requests.some((r: any) => r.method === 'thread/resume' && r.params.threadId === 'thr_1'));
  assert.ok(!fake2.state.requests.some((r: any) => r.method === 'thread/start' || r.method === 'thread/inject_items'));
  assert.match(turnStarts(fake2)[0].params.input[0].text, /^<live>\nVOLATILE3\n<\/live>$/);
  await e2.dispose();
  home.cleanup();
});

test('codex: reports the model context window; a full context or a refused resume ends the session (details.rebase)', async () => {
  const fake = appServer({
    onTurn: (child, msg) => {
      const threadId = msg.params.threadId;
      child.send({ method: 'thread/tokenUsage/updated', params: { threadId, turnId: 'turn_1', tokenUsage: { last: { inputTokens: 900, outputTokens: 10, totalTokens: 910 }, total: {}, modelContextWindow: 258_400 } } });
      const full = msg.params.input.some((item: any) => item.text === 'overflow');
      child.send({ method: 'turn/completed', params: { threadId, turn: { id: 'turn_1', status: full ? 'failed' : 'completed', error: full ? { message: 'too long', codexErrorInfo: 'contextWindowExceeded' } : null } } });
    },
  });
  const e = engine(fake.spawn);
  const ok = await e.run(turnInput().input);
  assert.equal(ok.contextWindow, 258_400);
  assert.equal(ok.contextTokens, 910);
  const full = await e.run(turnInput({ session: { ref: 'thr_1', generation: 1 }, input: [{ type: 'text', text: 'overflow' }] }).input);
  assert.equal(full.stop, 'error');
  assert.equal(full.error?.code, 'conflict');
  assert.equal(full.error?.details?.rebase, true);
  await e.dispose();

  // A thread the new server refuses to resume (e.g. gone from the account home) cannot continue.
  const refusing = appServer({ onTurn: complete });
  refusing.state.refuseResume = true;
  const e2 = engine(refusing.spawn);
  const gone = await e2.run(turnInput({ session: { ref: 'thr_gone', generation: 2 } }).input);
  assert.equal(gone.stop, 'error');
  assert.equal(gone.error?.details?.rebase, true);
  assert.ok(!refusing.state.requests.some((r: any) => r.method === 'turn/start'));
  await e2.dispose();
});

test('codex: a loaded thread opened in a task worktree is not reused in another folder (details.rebase)', async () => {
  const fake = appServer({ onTurn: complete });
  const e = engine(fake.spawn);
  const worktree = '/work/.worktrees/tsk_1';
  const first = await e.run(turnInput({ cwd: worktree }).input);
  assert.deepEqual(bare(first.session), { ref: 'thr_1', generation: 1 }); // B-049 F7 adds the native turn id
  const same = await e.run(turnInput({ cwd: `${worktree}/`, session: { ref: 'thr_1', generation: 1 } }).input);
  assert.equal(same.stop, 'done', 'the same folder (another spelling) keeps the thread');

  const moved = await e.run(turnInput({ cwd: '/work', session: { ref: 'thr_1', generation: 1 } }).input);
  assert.equal(moved.stop, 'error');
  assert.equal(moved.error?.code, 'conflict');
  assert.equal(moved.error?.details?.rebase, true, 'the executor renews the session');
  assert.equal(moved.error?.details?.folder, true, 'quietly: a folder change, not a lost session');
  assert.equal(turnStarts(fake).length, 2, 'no turn ran on the old thread in the new folder');
  const renewed = await e.run(turnInput({ cwd: '/work' }).input);
  assert.deepEqual(bare(renewed.session), { ref: 'thr_2', generation: 1 }); // B-049 F7 adds the native turn id
  assert.equal(fake.state.requests.filter((r: any) => r.method === 'thread/start').at(-1).params.cwd, '/work');
  await e.dispose();
});

test('codex: listModels filters hidden and normalizes efforts; checkAccount reads account + limits', async () => {
  const fake = appServer();
  const e = engine(fake.spawn, { now: () => 5 });
  const models = await e.listModels(account());
  assert.deepEqual(models.map((m) => m.model), ['gpt-x']);
  assert.deepEqual(models[0].efforts, ['low', 'medium', 'xhigh']);
  const check = await e.checkAccount(account());
  assert.equal(check.state, 'ok');
  assert.equal(check.plan, 'plus');
  assert.equal(check.email, 'a@b.c');
  assert.deepEqual(check.limits?.windows.map((w) => [w.name, w.usedPercent, w.resetsAt]), [['5h', 10, 2_000_000], ['weekly', 40, 3_000_000]]);
  // Einfach-Runde 2, point 2: with no server running each reading has a short process of its own, ended by closing its input
  assert.equal(fake.calls.length, 2);
  assert.ok(fake.calls.every((call) => call.child.stdin.writableEnded), 'each reading\'s process ended right after it');
  // with a running server (work started it) both read on it
  await e.prewarm(account());
  await e.listModels(account());
  await e.checkAccount(account());
  assert.equal(fake.calls.length, 3, 'one more process, for the work');
  assert.equal(fake.calls[2].child.stdin.writableEnded, false, 'the readings leave a working server running');
  await e.dispose();
});

// 22.12.2026 (engines/cli-update.ts: Codex changed on this PC while agents worked without a pause between turns).
test('codex: after cliChanged the model list comes from the new program while a turn runs on the old one; the next turn moves over', async () => {
  const finish = (child: FakeChild, threadId: string) => {
    child.send({ method: 'item/completed', params: { threadId, turnId: 'turn_1', item: { id: 'm1', type: 'agentMessage', text: 'Done.' } } });
    child.send({ method: 'turn/completed', params: { threadId, turn: { id: 'turn_1', status: 'completed' } } });
  };
  let turns = 0;
  const fake = appServer({ onTurn: (child, msg) => { if (turns++ > 0) finish(child, msg.params.threadId); } }); // the first turn runs until the test ends it
  const paths: Record<string, string | null> = { codex: '/bin/codex' };
  const e = engine(fake.spawn, { finder: fakeFinder(paths) });
  const person = account();
  const turn = e.run(turnInput({ account: person }).input);
  await untilSeen(() => fake.state.requests.some((r: any) => r.method === 'turn/start'), 'the first turn running');

  paths.codex = '/programs/codex/0.180.0/codex';
  await e.cliChanged();
  assert.deepEqual((await e.listModels(person)).map((m) => m.model), ['gpt-x']);
  assert.deepEqual(fake.calls.map((call) => call.command), ['/bin/codex', '/programs/codex/0.180.0/codex'], 'the list was read by the new program');
  assert.equal(fake.calls[1].child.stdin.writableEnded, true, 'its process ended right after the list');
  assert.equal(fake.calls[0].child.stdin.writableEnded, false, 'the running turn\'s process is left alone');
  assert.equal(fake.calls[0].child.killed, false);

  finish(fake.calls[0].child, 'thr_1');
  assert.equal((await turn).stop, 'done', 'the turn on the old program finished');
  const next = await e.run(turnInput({ account: person }).input);
  assert.equal(next.stop, 'done');
  assert.deepEqual(fake.calls.map((call) => call.command), ['/bin/codex', '/programs/codex/0.180.0/codex', '/programs/codex/0.180.0/codex'], 'between turns: the server restarted onto the new program');
  await untilSeen(() => fake.calls[0].child.exitCode !== null, 'the old process ended');
  await e.dispose();
});

test('codex: a turn holds its server from the moment it takes it – a restart for a changed Codex lands before it, never under its opening', async () => {
  const fake = appServer({ onTurn: (child, msg) => {
    child.send({ method: 'item/completed', params: { threadId: msg.params.threadId, turnId: 'turn_1', item: { id: 'm1', type: 'agentMessage', text: 'Done.' } } });
    child.send({ method: 'turn/completed', params: { threadId: msg.params.threadId, turn: { id: 'turn_1', status: 'completed' } } });
  } });
  const paths: Record<string, string | null> = { codex: '/bin/codex' };
  let gate: Promise<void> | undefined;
  let open!: () => void;
  let waiting = false;
  const e = engine(fake.spawn, { finder: fakeFinder(paths), realpath: async (path: string) => { if (gate) { waiting = true; await gate; } return path; } });
  const person = account();
  assert.equal((await e.run(turnInput({ account: person }).input)).stop, 'done', 'a first turn: the server runs on the old program');

  gate = new Promise((resolve) => { open = resolve; }); // the next turn waits on its thread's settings (a slow disk)
  const turn = e.run(turnInput({ account: person }).input);
  await untilSeen(() => waiting, 'the turn reading its settings');
  paths.codex = '/programs/codex/0.180.0/codex';
  await e.cliChanged();
  assert.equal((await e.checkAccount(person)).state, 'ok', 'another caller meanwhile: the server restarts onto the new program');
  open();
  assert.equal((await turn).stop, 'done', 'the turn took its server after that restart: nothing closed under it');
  assert.deepEqual(fake.calls.map((call) => call.command), ['/bin/codex', '/programs/codex/0.180.0/codex', '/programs/codex/0.180.0/codex'], 'the reading\'s own process, then the turn\'s: both on the new program');
  await e.dispose();
});

test('codex: cliChanged renews every account\'s running server and starts none; without it a list reads on the running server', async () => {
  const fake = appServer();
  const e = engine(fake.spawn);
  const one = account({ id: 'acc_1', home: '/data/accounts/codex/acc_1' });
  const two = account({ id: 'acc_2', home: '/data/accounts/codex/acc_2' });
  await e.cliChanged();
  assert.equal(fake.calls.length, 0, 'no server yet: nothing starts');
  await e.prewarm(one);
  await e.prewarm(two);
  await e.listModels(one);
  assert.equal(fake.calls.length, 2, 'not changed: the list reads on the running server');

  await e.cliChanged();
  await e.listModels(one);
  await e.listModels(two);
  assert.equal(fake.calls.length, 4, 'each account\'s server is on the old program: each list from a process of the new one');
  await e.prewarm(one); // a running server is left as it is by prewarm; the next work call restarts it (codex-server-restart.test.ts)
  assert.equal(fake.calls.length, 4);
  await e.dispose();
});

test('codex: CODEX_HOME set for isolated accounts; API keys stripped from env', async () => {
  const fake = appServer();
  const e = engine(fake.spawn, { env: { PATH: '/bin', OPENAI_API_KEY: 'sk-secret' } });
  await e.listModels(account({ id: 'acc_2', home: '/data/accounts/codex/acc_2' }));
  const env = fake.calls[0].options.env!;
  assert.equal(env.CODEX_HOME, '/data/accounts/codex/acc_2');
  assert.equal(env.OPENAI_API_KEY, undefined);
  await e.dispose();
});

test('codex: a web search is journaled with its query on completion (Codex fills it only then); no status counts as done', async () => {
  const fake = appServer({ onTurn: (child, msg) => {
    const params = { threadId: msg.params.threadId, turnId: 'turn_1' };
    child.send({ method: 'item/started', params: { ...params, item: { id: 'w1', type: 'webSearch', query: '' } } });
    child.send({ method: 'item/completed', params: { ...params, item: { id: 'w1', type: 'webSearch', query: '', action: { type: 'search', query: 'Teydra Lab opening hours' } } } });
    child.send({ method: 'item/started', params: { ...params, item: { id: 'w2', type: 'webSearch', query: 'teydra.com' } } });
    child.send({ method: 'item/completed', params: { ...params, item: { id: 'w2', type: 'webSearch', query: 'teydra.com' } } });
    child.send({ method: 'item/completed', params: { ...params, item: { id: 'f1', type: 'agentMessage', phase: 'final_answer', text: 'Done.' } } });
    child.send({ method: 'turn/completed', params: { threadId: params.threadId, turn: { id: 'turn_1', status: 'completed' } } });
  } });
  const e = engine(fake.spawn);
  const { input, events } = turnInput();
  await e.run(input);
  const starts = events.filter((event: any) => event.type === 'tool_start' && event.name === 'web_search');
  assert.deepEqual(starts.map((event: any) => [event.callId, event.args.query]), [['w1', 'Teydra Lab opening hours'], ['w2', 'teydra.com'], ['w2', 'teydra.com']], 'w1 waits for its query; a repeated start is ignored by the journal');
  assert.ok(events.some((event: any) => event.type === 'status' && event.note === 'Searching the web'));
  assert.deepEqual(events.filter((event: any) => event.type === 'tool_end').map((event: any) => [event.callId, event.ok]), [['w1', true], ['w2', true]]);
  await e.dispose();
});

/** B-080: a turn whose notifications `script` sends (params carry the thread and turn). */
async function textOf(script: (send: (method: string, params: Record<string, unknown>) => void) => void) {
  const fake = appServer({ onTurn: (child, msg) => {
    const base = { threadId: msg.params.threadId, turnId: 'turn_1' };
    script((method, params) => child.send({ method, params: { ...base, ...params } }));
    child.send({ method: 'turn/completed', params: { threadId: base.threadId, turn: { id: 'turn_1', status: 'completed' } } });
  } });
  const e = engine(fake.spawn);
  const { input, events } = turnInput();
  const result = await e.run(input);
  await e.dispose();
  return { text: result.text, streamed: events.filter((event: any) => event.type === 'text').map((event: any) => event.delta) };
}

const started = (id: string) => ({ item: { id, type: 'agentMessage', phase: 'final_answer' } });
const completed = (id: string, text: string) => ({ item: { id, type: 'agentMessage', phase: 'final_answer', text } });

test('B-080: an agent message Codex never completes (a sampling dropped for a steered line or a retry) stays out of the final text', async () => {
  const run = await textOf((send) => {
    send('item/started', started('m1'));
    send('item/agentMessage/delta', { itemId: 'm1', delta: 'Stich' });
    send('item/started', started('m2'));
    send('item/agentMessage/delta', { itemId: 'm2', delta: 'Stichprobe ' });
    send('item/agentMessage/delta', { itemId: 'm2', delta: 'dokumentiert.' });
    send('item/completed', completed('m2', 'Stichprobe dokumentiert.'));
  });
  assert.equal(run.text, 'Stichprobe dokumentiert.');
  assert.deepEqual(run.streamed, ['Stich', 'Stichprobe ', 'dokumentiert.'], 'the live row still streams both');
});

test('codex: an error Codex retries shows as the run\'s status note until the model answers', async () => {
  const fake = appServer({ onTurn: (child, msg) => {
    const base = { threadId: msg.params.threadId, turnId: 'turn_1' };
    const send = (method: string, params: Record<string, unknown>) => child.send({ method, params: { ...base, ...params } });
    send('error', { willRetry: true, error: { message: 'Reconnecting... 2/5', codexErrorInfo: 'serverOverloaded' } });
    send('item/started', started('m1'));
    send('item/completed', completed('m1', 'done'));
    child.send({ method: 'turn/completed', params: { threadId: base.threadId, turn: { id: 'turn_1', status: 'completed' } } });
  } });
  const e = engine(fake.spawn);
  const { input, events } = turnInput();
  const result = await e.run(input);
  await e.dispose();
  assert.equal(result.text, 'done');
  assert.deepEqual(events.flatMap((event: any) => event.type === 'status' ? [event.note] : []), ['Model busy - retry 2', 'Working']);
});

test('B-080: two completed answer messages are both kept; deltas alone stay the answer when nothing completed', async () => {
  const two = await textOf((send) => {
    send('item/completed', completed('f1', 'A.'));
    send('item/completed', completed('f2', 'B.'));
  });
  assert.equal(two.text, 'A.\n\nB.');
  const deltas = await textOf((send) => {
    send('item/agentMessage/delta', { itemId: 'd1', delta: 'Only ' });
    send('item/agentMessage/delta', { itemId: 'd1', delta: 'deltas.' });
  });
  assert.equal(deltas.text, 'Only deltas.');
});

test('B-080: Codex\'s "no rollout found" for thread/delete means the thread is gone (deleteSession: missing); a timeout is not', async () => {
  assert.equal(threadGone(new RpcError(-32600, 'no rollout found for thread id 01a1bb05-89e8fa192be2')), true);
  assert.equal(threadGone(new RpcError(-32000, 'codex did not answer thread/delete')), false);
  assert.equal(threadGone(new RpcError(-32601, 'method not found')), false);
  const fake = appServer();
  const e = engine(fake.spawn);
  await e.prewarm(account()); // the server is up (work started it; a reading's process would end right after)
  const child = fake.calls[0].child;
  const answer = child.onLine!;
  child.onLine = (msg, self) => {
    if (msg.method === 'thread/delete') child.send({ id: msg.id, error: { code: -32600, message: 'no rollout found for thread id 01a1bb05' } });
    else answer(msg, self);
  };
  assert.equal(await e.deleteSession(account(), 'thr_gone'), 'missing');
  await e.dispose();
});

test('paid lock at Codex dispatch refuses on a resumed session without another turn/start', async (t) => {
  const app = appServer({ onTurn: (child, request) => child.send({
    method: 'turn/completed', params: { threadId: request.params.threadId, turn: { id: 'turn_1', status: 'completed' } },
  }) });
  const codex = engine(app.spawn);
  t.after(() => codex.dispose());
  const first = await codex.run(turnInput({ model: 'gpt-x' }).input);
  assert.equal(first.stop, 'done');
  assert.ok(first.session);
  const beforeDispatch = () => { throw paidOffError('The test settings changed'); };
  const next = turnInput({ model: 'gpt-x', session: first.session, beforeDispatch }).input;
  await assert.rejects(codex.run(next), /paid_fallback_off/);
  assert.equal(app.state.requests.filter((r: { method: string }) => r.method === 'turn/start').length, 1);
});
