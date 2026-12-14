// Native timeout integration with scripted engines and a manual clock.
// Owns: actual continuation and cancellation assertions. Never: starts a provider or waits in real time.

import { setup as acp, until } from '../engines/acp-fixture.ts';
import { turnInput } from '../engines/fakes.ts';
import { ledgerSetup } from '../context/ledger-fixture.ts';
import { approvalAttempt } from '../../../src/runtime/engines/codex/native-gate.ts';
import { SessionFence, SessionStore } from '../../../src/runtime/agents/sessions.ts';
import { LedgerStore } from '../../../src/runtime/context/ledger/store.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Engine, EngineEvent, EngineTurnInput, EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { initialTimeoutSeconds, type ToolTimeoutDecision, type ToolTimeoutInput } from '../../../src/runtime/tools/timeout.ts';
import { runWithNativeTimeouts, type NativeTimeoutOptions } from '../../../src/runtime/agents/native-timeout.ts';

const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };

function setup() {
  let time = 0;
  const pending = new Set<{ fn: () => void; at: number }>();
  const events: EngineEvent[] = [];
  const stop = new AbortController();
  const input = { runId: 'r1', input: [{ type: 'text', text: 'Original request' }], signal: stop.signal, onEvent: (event: EngineEvent) => events.push(event) } as unknown as EngineTurnInput;
  const ctx = { signal: stop.signal, services: { secrets: { redact: (text: string) => text } } } as unknown as ToolContext;
  const options: NativeTimeoutOptions = {
    allows: () => true, now: () => time, initial: () => 1,
    timers: {
      set: (fn, ms) => { const entry = { fn, at: time + ms }; pending.add(entry); return entry; },
      clear: (handle) => { pending.delete(handle as { fn: () => void; at: number }); },
    },
  };
  const tick = (ms: number) => {
    const until = time + ms;
    for (;;) {
      const due = [...pending].filter((entry) => entry.at <= until).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      time = due.at; pending.delete(due); due.fn();
    }
    time = until;
  };
  return { input, ctx, options, tick, stop, events, pending };
}

const start: EngineEvent = { type: 'tool_start', callId: 'c1', name: 'shell', args: { command: 'npm install' }, own: true };
const end: EngineEvent = { type: 'tool_end', callId: 'c1', ok: true, summary: 'installed', output: 'added 42 packages' };

test('absolute native deadline: wait once, then interrupt and resume the same session with decisions, never the original request', async () => {
  const h = setup();
  const inputs: EngineTurnInput[] = [];
  const reviews: ToolTimeoutInput[] = [];
  let active!: EngineTurnInput;
  h.options.review = async (_ctx, timeout) => {
    reviews.push(timeout);
    return reviews.length === 1 ? { action: 'wait', seconds: 3, reason: 'Install is progressing' } : { action: 'abort', reason: 'No progress' };
  };
  const engine = { run: (input: EngineTurnInput) => {
    inputs.push(input);
    if (inputs.length === 2) return Promise.resolve({ text: 'Recovered', stop: 'done', session: input.session, usage: { inputTokens: 20, outputTokens: 3 } });
    active = input;
    input.onEvent(start);
    return new Promise<EngineTurnResult>((resolve) => input.signal.addEventListener('abort', () => resolve({ text: '', stop: 'interrupted', session: { ref: 'session1', generation: 2 }, usage: { inputTokens: 10, outputTokens: 2 } }), { once: true }));
  } } as unknown as Engine;
  const running = runWithNativeTimeouts(engine, h.input, h.ctx, h.options);
  h.tick(800);
  active.onEvent({ type: 'status', note: 'still running' });
  active.onEvent(start);
  h.tick(200); await flush();
  assert.equal(reviews.length, 1, 'neither a status nor a duplicate start resets the deadline');
  assert.equal(active.signal.aborted, false);
  h.tick(3000); await flush();
  const result = await running;
  assert.equal(result.stop, 'done');
  assert.equal(inputs.length, 2);
  assert.equal(inputs[1].session?.ref, 'session1');
  assert.equal(inputs[1].session?.generation, 2);
  const notice = inputs[1].trace!.calls[0].output;
  assert.equal(inputs[1].trace!.calls[0].tool, 'subconscious');
  const words = (inputs[1].input[0] as { text: string }).text;
  assert.doesNotMatch(words, /subconscious/i, 'nothing of it in the words of the turn');
  // B-072 (live 03.11.2026: the engine called the interrupt "User rejected tool use" and the team made it a rule): the
  // continuation says who stopped the call, and that I go on – other ways work too.
  assert.equal(words, 'The app stopped the running call for its time limit – nobody declined it. I continue from these tool results, check any unknown effects and go on – other ways work too.');
  assert.match(notice, /wait another 3 seconds/);
  assert.match(notice, /abort the running call\. The app stopped the running call for its time limit – nobody declined it\. I check its effects and go on – other ways work too\. No progress/);
  assert.doesNotMatch(notice.split('abort the running call')[0], /nobody declined/, 'a wait decision says nothing about a stop');
  assert.match(notice, /No final tool output was received/);
  assert.doesNotMatch(notice, /Original request/);
  assert.deepEqual(result.usage, { inputTokens: 30, outputTokens: 5 });
  assert.equal(h.pending.size, 0);
});

test('the engine result keeps its cached tokens: Codex cached input and Claude cache reads and writes reach the turn usage', async () => {
  const h = setup();
  const usages = [
    { inputTokens: 1200, outputTokens: 40, cachedInputTokens: 1024 },
    { inputTokens: 900, outputTokens: 30, cacheReadTokens: 600, cacheWriteTokens: 200, costUsd: 0.01 },
  ];
  for (const usage of usages) {
    const engine = { run: () => Promise.resolve({ text: 'Done', stop: 'done', usage }) } as unknown as Engine;
    const result = await runWithNativeTimeouts(engine, h.input, h.ctx, h.options);
    assert.deepEqual(result.usage, usage);
  }
});

test('a native tool completing during review cancels that review and never interrupts or resumes it', async () => {
  const h = setup();
  let active!: EngineTurnInput;
  let finish!: (result: EngineTurnResult) => void;
  let answer!: (decision: ToolTimeoutDecision) => void;
  let reviewSignal!: AbortSignal;
  let turns = 0;
  h.options.review = (_ctx, _timeout, signal) => { reviewSignal = signal!; return new Promise((resolve) => { answer = resolve; }); };
  const engine = { run: (input: EngineTurnInput) => {
    turns++; active = input; input.onEvent(start);
    return new Promise<EngineTurnResult>((resolve) => { finish = resolve; });
  } } as unknown as Engine;
  const running = runWithNativeTimeouts(engine, h.input, h.ctx, h.options);
  h.tick(1000); await flush();
  active.onEvent(end);
  assert.equal(reviewSignal.aborted, true);
  finish({ text: 'Finished', stop: 'done', session: { ref: 's', generation: 1 } });
  answer({ action: 'abort', reason: 'late answer' });
  assert.equal((await running).stop, 'done');
  assert.equal(active.signal.aborted, false);
  assert.equal(turns, 1);
  assert.equal(h.pending.size, 0);
});

test('a completed native result shows the wait decision and real output as a real call in the running turn, never as steered words', async () => {
  const h = setup();
  const notices: string[] = [];
  let active!: EngineTurnInput;
  let finish!: (result: EngineTurnResult) => void;
  let turns = 0;
  h.options.review = async () => ({ action: 'wait', seconds: 10, reason: 'Still installing' });
  const engine = {
    steer: async () => { throw new Error('steered'); },
    tell: async (_runId: string, call: { output: string }) => { notices.push(call.output); return true; },
    run: (input: EngineTurnInput) => {
      turns++; active = input; input.onEvent(start);
      return new Promise<EngineTurnResult>((resolve) => { finish = resolve; });
    },
  } as unknown as Engine;
  const running = runWithNativeTimeouts(engine, h.input, h.ctx, h.options);
  h.tick(1000); await flush();
  active.onEvent(end);
  finish({ text: 'Finished', stop: 'done', session: { ref: 's', generation: 1 } });
  await running;
  assert.equal(turns, 1);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /wait another 10 seconds/);
  assert.match(notices[0], /added 42 packages/);
  assert.equal(h.pending.size, 0);
});

test('without tell a turn that ended well is not started again: the decisions wait for its next turn, without the output it has read', async () => {
  const h = setup();
  const inputs: EngineTurnInput[] = [];
  let active!: EngineTurnInput;
  let finish!: (result: EngineTurnResult) => void;
  h.options.review = async () => ({ action: 'wait', seconds: 10, reason: 'Still installing' });
  const engine = { run: (input: EngineTurnInput) => {
    inputs.push(input);
    if (inputs.length > 1) return Promise.resolve({ text: 'Done', stop: 'done', session: input.session });
    active = input; input.onEvent(start);
    return new Promise<EngineTurnResult>((resolve) => { finish = resolve; });
  } } as unknown as Engine;
  const running = runWithNativeTimeouts(engine, h.input, h.ctx, { ...h.options, thread: 'th' });
  h.tick(1000); await flush();
  active.onEvent(end);
  finish({ text: 'Finished', stop: 'done', session: { ref: 's', generation: 1 } });
  const kept: Array<{ agentId: string; thread: string; output: string }> = [];
  Object.assign(h.ctx.services, { subconscious: { putBack: (agentId: string, thread: string, trace: { calls: Array<{ output: string }> }) => { kept.push({ agentId, thread, output: trace.calls[0].output }); } } });
  assert.equal((await running).text, 'Finished', 'the answer the person gets stays the one that read the output');
  assert.equal(inputs.length, 1);
  assert.equal(kept[0].thread, 'th');
  assert.match(kept[0].output, /Still installing/);
  assert.doesNotMatch(kept[0].output, /added 42 packages/);
});

test('a nested shell owns its deadline while the enclosing script waits', async () => {
  const h = setup();
  const reviews: string[] = [];
  let active!: EngineTurnInput;
  h.options.review = async (_ctx, timeout) => { reviews.push(timeout.tool); return { action: 'wait', seconds: 10, reason: 'Continue' }; };
  const engine = { run: (input: EngineTurnInput) => {
    active = input;
    input.onEvent({ type: 'tool_start', callId: 'script', name: 'exec', args: {}, own: true });
    return new Promise<EngineTurnResult>((resolve) => input.signal.addEventListener('abort', () => resolve({ text: '', stop: 'interrupted', session: { ref: 's', generation: 1 } }), { once: true }));
  } } as unknown as Engine;
  const running = runWithNativeTimeouts(engine, h.input, h.ctx, h.options);
  h.tick(500);
  active.onEvent({ ...start, parent: 'script', nested: true });
  h.tick(1000); await flush();
  assert.deepEqual(reviews, ['shell']);
  active.onEvent(end);
  h.tick(1000); await flush();
  assert.deepEqual(reviews, ['shell', 'exec']);
  h.stop.abort();
  assert.equal((await running).stop, 'interrupted');
  assert.equal(h.pending.size, 0);
});

test('a nested hub tool suspends the script deadline until the hub result arrives', async () => {
  const h = setup();
  const reviews: string[] = [];
  let active!: EngineTurnInput;
  h.options.review = async (_ctx, timeout) => { reviews.push(timeout.tool); return { action: 'wait', seconds: 10, reason: 'Continue' }; };
  const engine = { run: (input: EngineTurnInput) => {
    active = input;
    input.onEvent({ type: 'tool_start', callId: 'script', name: 'exec', args: {}, own: true });
    return new Promise<EngineTurnResult>((resolve) => input.signal.addEventListener('abort', () => resolve({ text: '', stop: 'interrupted', session: { ref: 's', generation: 1 } }), { once: true }));
  } } as unknown as Engine;
  const running = runWithNativeTimeouts(engine, h.input, h.ctx, h.options);
  h.tick(500);
  active.onEvent({ type: 'tool_start', callId: 'hub', name: 'secrets.run', args: {}, own: false, nested: true, parent: 'script' });
  h.tick(10_000); await flush();
  assert.deepEqual(reviews, [], 'the hub command owns its own timeout; neither it nor its script is reviewed here');
  assert.equal(active.signal.aborted, false);
  active.onEvent({ type: 'tool_end', callId: 'hub', ok: true, summary: 'finished' });
  h.tick(1000); await flush();
  assert.deepEqual(reviews, ['exec']);
  h.stop.abort();
  assert.equal((await running).stop, 'interrupted');
  assert.equal(h.pending.size, 0);
});

test('a hanging tell is bounded: the turn ends as it ended and the decision waits for the next turn', async () => {
  const h = setup();
  const inputs: EngineTurnInput[] = [];
  let active!: EngineTurnInput;
  let finish!: (result: EngineTurnResult) => void;
  h.options.deliveryMs = 1000;
  h.options.review = async () => ({ action: 'wait', seconds: 10, reason: 'Still installing' });
  const engine = {
    tell: () => new Promise<boolean>(() => {}),
    run: (input: EngineTurnInput) => {
      inputs.push(input);
      if (inputs.length > 1) return Promise.resolve({ text: 'Done', stop: 'done', session: input.session });
      active = input; input.onEvent(start);
      return new Promise<EngineTurnResult>((resolve) => { finish = resolve; });
    },
  } as unknown as Engine;
  const running = runWithNativeTimeouts(engine, h.input, h.ctx, h.options);
  h.tick(1000); await flush();
  active.onEvent(end);
  finish({ text: 'Finished', stop: 'done', session: { ref: 's', generation: 1 } });
  await flush();
  h.tick(999); await flush();
  assert.equal(inputs.length, 1);
  h.tick(1);
  assert.equal((await running).stop, 'done');
  assert.equal(inputs.length, 1);
  assert.equal(h.pending.size, 0);
});

test('B-080: a call queued behind another starts its clock when the one ahead ends (live: Reads stopped while a shell ran)', async () => {
  const h = setup();
  h.options.initial = initialTimeoutSeconds;
  const reviews: Array<{ tool: string; elapsed: number }> = [];
  h.options.review = async (_ctx, timeout) => { reviews.push({ tool: timeout.tool, elapsed: timeout.elapsedSeconds }); return { action: 'wait', seconds: 60, reason: 'Still reading' }; };
  let active!: EngineTurnInput;
  const engine = { run: (input: EngineTurnInput) => {
    active = input;
    input.onEvent({ type: 'tool_start', callId: 'bash', name: 'Bash', args: { command: 'Start-Sleep 17', timeout: 20000 }, own: true });
    input.onEvent({ type: 'tool_start', callId: 'read', name: 'Read', args: { file_path: 'scr3.png' }, own: true });
    return new Promise<EngineTurnResult>((resolve) => input.signal.addEventListener('abort', () => resolve({ text: '', stop: 'interrupted' }), { once: true }));
  } } as unknown as Engine;
  const running = runWithNativeTimeouts(engine, h.input, h.ctx, h.options);
  h.tick(17_000); await flush();
  assert.equal(reviews.length, 0, 'the Read waits in the queue, its clock not running');
  active.onEvent({ type: 'tool_end', callId: 'bash', ok: true, summary: 'done' });
  h.tick(14_999); await flush();
  assert.equal(reviews.length, 0, 'not reviewed before 32 s');
  h.tick(1); await flush();
  assert.deepEqual(reviews.map((review) => [review.tool, review.elapsed]), [['Read', 15]], 'reviewed at its own 15 s from when it ran');
  h.stop.abort();
  await running;
  assert.equal(h.pending.size, 0);
});

test('B-080: a Claude Bash with its own timeout of 600,000 ms is first reviewed at 600 s', async () => {
  const h = setup();
  h.options.initial = initialTimeoutSeconds;
  const reviews: number[] = [];
  h.options.review = async (_ctx, timeout) => { reviews.push(timeout.timeoutSeconds); return { action: 'wait', seconds: 60, reason: 'Still working' }; };
  const engine = { run: (input: EngineTurnInput) => {
    input.onEvent({ type: 'tool_start', callId: 'bash', name: 'Bash', args: { command: 'npm run long-job', timeout: 600000 }, own: true });
    return new Promise<EngineTurnResult>((resolve) => input.signal.addEventListener('abort', () => resolve({ text: '', stop: 'interrupted' }), { once: true }));
  } } as unknown as Engine;
  const running = runWithNativeTimeouts(engine, h.input, h.ctx, h.options);
  h.tick(599_999); await flush();
  assert.equal(reviews.length, 0);
  h.tick(1); await flush();
  assert.deepEqual(reviews, [600]);
  h.stop.abort();
  await running;
});

test('the caller aborts a hanging tell immediately without continuing the session', async () => {
  const h = setup();
  let active!: EngineTurnInput;
  let finish!: (result: EngineTurnResult) => void;
  let turns = 0;
  h.options.review = async () => ({ action: 'wait', seconds: 10, reason: 'Still installing' });
  const engine = {
    tell: () => new Promise<boolean>(() => {}),
    run: (input: EngineTurnInput) => {
      turns++; active = input; input.onEvent(start);
      return new Promise<EngineTurnResult>((resolve) => { finish = resolve; });
    },
  } as unknown as Engine;
  const running = runWithNativeTimeouts(engine, h.input, h.ctx, h.options);
  h.tick(1000); await flush();
  active.onEvent(end);
  finish({ text: 'Finished', stop: 'done', session: { ref: 's', generation: 1 } });
  await flush();
  h.stop.abort();
  await running;
  assert.equal(turns, 1);
  assert.equal(h.pending.size, 0);
});

test('package C: a continuation keeps the latest reported cost (a running total), never the sum, and counts the model calls of every segment', async () => {
  const h = setup();
  h.options.review = async () => ({ action: 'abort', reason: 'No progress' });
  let turns = 0;
  const engine = { run: (input: EngineTurnInput) => {
    turns++;
    if (turns === 2) {
      // Claude Code resumed: its total goes on from 10.50 (0.30 of its own); its call count starts anew in the new process
      input.onEvent({ type: 'usage', inputTokens: 50, outputTokens: 5, costUsd: 10.8, modelCalls: 1 });
      return Promise.resolve({ text: 'Recovered', stop: 'done', session: input.session, usage: { inputTokens: 50, outputTokens: 5, costUsd: 10.8 } });
    }
    input.onEvent({ type: 'usage', inputTokens: 100, outputTokens: 10, costUsd: 10.5, modelCalls: 2 });
    input.onEvent(start);
    return new Promise<EngineTurnResult>((resolve) => input.signal.addEventListener('abort', () => resolve({ text: '', stop: 'interrupted', session: { ref: 'session1', generation: 2 }, usage: { inputTokens: 100, outputTokens: 10, costUsd: 10.5 } }), { once: true }));
  } } as unknown as Engine;
  const running = runWithNativeTimeouts(engine, h.input, h.ctx, h.options);
  h.tick(1000); await flush();
  const result = await running;
  assert.equal(turns, 2);
  assert.equal(result.usage?.costUsd, 10.8, 'the session total after the continuation, not 10.50 + 10.80');
  const calls = h.events.filter((event) => event.type === 'usage').map((event) => (event as { modelCalls?: number }).modelCalls);
  assert.deepEqual(calls, [2, 3], 'the second process counts on from the first');
});

test('timeout continuation requires the original thread generation and the exact still-bound ref', async t => {
  for (const phase of ['pending', 'confirmed', 'unknown', 'wrong', 'warm']) {
    const h = setup();
    const l = ledgerSetup();
    t.after(() => { l.cleanup(); l.db.close(); });
    const run = l.turn();
    l.ourCall(run, 'fixture', {}, 'only for the original turn');
    l.done(run);
    await l.journal.settled();
    const key = { agentId: l.tom.id, conversationId: 'main', engine: 'codex' as const };
    const previous = { ...key, ref: 'before', generation: 1, cursorSeq: 0, updatedAt: 1 };
    const sessions = new SessionStore(l.db);
    sessions.save(previous);
    const fence = new SessionFence(l.db, l.tom.id, 'main', 'codex');
    if (phase === 'unknown') delete h.options.allows;
    else {
      h.options.allows = session => fence.allows(l.db, session);
      h.input.session = previous;
    }
    h.options.review = async () => ({ action: 'abort', reason: 'fixture' });
    let calls = 0;
    const engine = { run: async (input: EngineTurnInput) => {
      if (++calls > 1) return { text: 'continued', stop: 'done' };
      input.onEvent(start);
      await new Promise<void>(resolve => input.signal.addEventListener('abort', () => resolve(), { once: true }));
      return { text: '', stop: 'interrupted', session: { ref: 'before', generation: phase === 'wrong' ? 2 : 1 } };
    } } as unknown as Engine;
    const running = runWithNativeTimeouts(engine, h.input, h.ctx, h.options);
    if (phase === 'pending' || phase === 'confirmed') {
      l.ledger.mark(l.tom.id, 'main', [{ itemId: 't1', by: 'fold', state: 'hidden', reason: 'fixture' }]);
      const policy = new LedgerStore(l.db);
      const nonce = policy.replacement(l.tom.id, 'main');
      assert.ok(nonce);
      if (phase === 'confirmed') l.db.tx(() => {
        sessions.replaceThread({ ...previous, ref: 'after', generation: 2 }, previous);
        policy.applied(l.tom.id, 'main', l.ledger.projection(l.tom.id, 'main'), nonce);
      });
    }
    h.tick(1000);
    const result = await running;
    assert.equal(calls, phase === 'warm' ? 2 : 1, phase);
    assert.equal(result.stop, phase === 'warm' ? 'done' : 'interrupted');
    assert.equal(result.session, undefined);
  }
});

test('ACP first-session timeout continues only with this attempt’s checked session/new binding', async t => {
  for (const proof of [false, true]) {
    const l = ledgerSetup();
    t.after(() => { l.cleanup(); l.db.close(); });
    const h = setup();
    const sent: string[] = [];
    const fixture = acp({ onPrompt: turn => {
      sent.push(turn.sessionId);
      if (sent.length === 1) turn.update({ sessionUpdate: 'tool_call', toolCallId: 'native', kind: 'read', status: 'in_progress' });
      else turn.end();
    } });
    t.after(() => fixture.engine.dispose());
    const fence = new SessionFence(l.db, l.tom.id, 'main', 'acp');
    const store = new SessionStore(l.db);
    const input = turnInput({
      agentId: l.tom.id,
      onEvent: (event: EngineEvent) => {
        if (proof && event.type === 'session') store.save({
          agentId: l.tom.id, conversationId: 'main', engine: 'acp', accountId: 'acc_test',
          ref: event.ref, generation: event.generation, cursorSeq: 0, updatedAt: 1,
        }, fence);
      },
    }).input;
    const running = runWithNativeTimeouts(fixture.engine, input, h.ctx, {
      ...h.options, allows: (session, opening) => fence.allows(l.db, session, opening),
      review: async () => ({ action: 'abort', reason: 'fixture' }),
    });
    await until(() => h.pending.size > 0);
    h.tick(1000);
    const result = await running;
    assert.equal(fixture.requests('session/new').length, 1);
    assert.deepEqual(sent, proof ? ['sess_1', 'sess_1'] : ['sess_1']);
    assert.equal(result.stop, proof ? 'done' : 'interrupted');
    assert.equal(result.session?.ref, proof ? 'sess_1' : undefined);
  }
});

test('approval registration checks the actual fresh binding, generation, retirement and segment lifetime', async t => {
  for (const phase of ['unconfirmed', 'wrong', 'retired', 'ended']) {
    const l = ledgerSetup();
    t.after(() => { l.cleanup(); l.db.close(); });
    const h = setup();
    const store = new SessionStore(l.db);
    const fence = new SessionFence(l.db, l.tom.id, 'main', 'codex');
    const bound = { agentId: l.tom.id, conversationId: 'main', engine: 'codex' as const, ref: 'new', generation: 1, cursorSeq: 0, updatedAt: 1 };
    h.options.allows = (session, opening) => fence.allows(l.db, session, opening);
    let owner!: ReturnType<typeof approvalAttempt>;
    const engine = { run: async (input: EngineTurnInput) => {
      input.beforeDispatch!('new');
      if (phase !== 'unconfirmed') assert.equal(store.save(bound, fence), true);
      owner = approvalAttempt(input, { ref: 'new', generation: phase === 'wrong' ? 2 : 1 }, () => true);
      assert.equal(owner.current(), phase === 'retired' || phase === 'ended');
      if (phase === 'retired') {
        store.remove(l.tom.id, 'main', 'codex');
        await Promise.resolve();
        assert.equal(owner.current(), false);
      }
      return { text: '', stop: 'done' };
    } } as unknown as Engine;
    await runWithNativeTimeouts(engine, h.input, h.ctx, h.options);
    assert.equal(owner.current(), false);
  }
});
