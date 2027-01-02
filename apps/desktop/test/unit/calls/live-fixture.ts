// Test setup for the live parts of calls (runtime/calls/live/, DESIGN calls §5): the dispatcher harness (real chats,
// wakes and dispatcher with a fake turn executor whose engine steers and records what it got) plus a fake call log, timers
// that run on the harness's manual clock, a fake voice session and an MCP stand-in that records cutWaits.
// Owns: nothing in production. Never imported by src/.

import { agent } from '../chat/harness.ts';
import { FakeExecutor, flush, setup } from '../dispatcher/fakes.ts';
import type { Timers } from '../../../src/runtime/flow/timers.ts';
import type { CallSource } from '../../../src/runtime/calls/live/hub.ts';
import { createLive, setLive, type Live } from '../../../src/runtime/calls/live/live-wiring.ts';
import type { TurnOutcome, TurnRequest } from '../../../src/runtime/agents/turn-types.ts';
import type { LiveVoiceSession, CallVoiceState } from '../../../src/shared/model/call-live.ts';
import type { CallRecord } from '../../../src/shared/model/call.ts';
import type { CallShare } from '../../../src/shared/model/call-share.ts';
import type { McpHub } from '../../../src/runtime/contracts.ts';
import type { ChatOpener } from '../../../src/runtime/decision/engine-runner.ts';
import type { Run, RunItem } from '../../../src/shared/model/runs.ts';
import { DispatcherImpl } from '../../../src/runtime/agents/dispatcher.ts';

/** Timers on a manual clock: advance() runs every timer that falls due, in time order, moving the clock to each. */
export class ClockTimers implements Timers {
  private pending: Array<{ fn: () => void; at: number; id: number }> = [];
  private seq = 0;
  private readonly clock: { now(): number; set(ms: number): void };
  constructor(clock: { now(): number; set(ms: number): void }) { this.clock = clock; }
  set(fn: () => void, ms: number): unknown { const id = ++this.seq; this.pending.push({ fn, at: this.clock.now() + Math.max(0, ms), id }); return id; }
  clear(handle: unknown): void { this.pending = this.pending.filter((timer) => timer.id !== handle); }
  count(): number { return this.pending.length; }
  /** Moves the clock by `ms`, running what falls due on the way. */
  advance(ms: number): void {
    const end = this.clock.now() + ms;
    for (;;) {
      const next = this.pending.filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!next) break;
      this.pending = this.pending.filter((timer) => timer !== next);
      this.clock.set(Math.max(this.clock.now(), next.at));
      next.fn();
    }
    this.clock.set(end);
  }
}

/** A call log the test drives: start() and end() call the listeners as call-log.ts does. */
export class FakeCallLog implements CallSource {
  private readonly starts: Array<(conversationId: string, callId: string) => void> = [];
  private readonly ends: Array<(conversationId: string, callId: string, handOver: boolean) => void> = [];
  readonly records = new Map<string, CallRecord>();
  onStart(listener: (conversationId: string, callId: string) => void): () => void { this.starts.push(listener); return () => {}; }
  onEnd(listener: (conversationId: string, callId: string, handOver: boolean) => void): () => void { this.ends.push(listener); return () => {}; }
  record(_conversationId: string, callId: string): CallRecord | undefined { return this.records.get(callId); }
  running(): Array<{ callId: string; conversationId: string }> { return []; }
  shares(): CallShare[] { return []; }
  start(conversationId: string, callId: string): void { for (const listener of this.starts) listener(conversationId, callId); }
  end(conversationId: string, callId: string, handOver = true): void { for (const listener of this.ends) listener(conversationId, callId, handOver); }
}

/** A voice session that records what it was told. */
export function fakeSession(): LiveVoiceSession & { said: string[] } {
  const said: string[] = [];
  return {
    said, transport: 'webrtc',
    interrupt: () => { said.push('interrupt'); },
    inform: (text, key) => { said.push(`inform${key ? `[${key}]` : ''}: ${text}`); },
    tell: (text) => { said.push(`tell: ${text}`); },
    redirect: (text) => { said.push(`redirect: ${text}`); },
    setQuiet: (on) => { said.push(`quiet: ${on}`); },
    close: () => { said.push('close'); },
  };
}

export const VOICE: CallVoiceState = { engine: 'gpt-realtime', model: 'gpt-realtime', transport: 'webrtc', paid: 'api', mode: 'live', wordsSpoken: 0 };

/** One relayed text (the engine's steer) with the clock when it arrived. */
export interface Steered { runId: string; agentId: string; text: string; at: number }

/** An executor whose turns run on a steering engine ('claude': a relay lands at the next model request). */
class SteeringExecutor extends FakeExecutor {
  readonly steered: Steered[] = [];
  steers = true;
  private readonly now: () => number;
  constructor(now: () => number) { super(); this.now = now; }
  override execute(request: TurnRequest): Promise<TurnOutcome> {
    request.control.engine = { id: 'claude', steer: async (runId: string, text: string) => {
      if (!this.steers) return false;
      this.steered.push({ runId, agentId: request.agentId, text, at: this.now() });
      return true;
    } } as unknown as TurnRequest['control']['engine'];
    return super.execute(request);
  }
}

/**
 * The live parts on the dispatcher harness. Ava and Ben are agents; `call` is the chat the call runs in (the person, Ava
 * and Ben), `work` another chat where Ava's task work runs (the person and Ava).
 */
export function liveSetup(opener?: ChatOpener) {
  const base = setup();
  const executor = new SteeringExecutor(() => base.clock.now());
  // The harness's dispatcher (never started) gives way to one whose turns run on the steering engine.
  const dispatcher = new DispatcherImpl({ services: () => base.services, executor });
  base.services.dispatcher = dispatcher;
  const h = { ...base, dispatcher };
  h.org.add(agent('ag_ava', 'Ava'));
  h.org.add(agent('ag_ben', 'Ben'));
  const call = h.chats.create({ agentIds: ['ag_ava', 'ag_ben'], createdBy: 'human', title: 'Release' }).id;
  const work = h.chats.create({ agentIds: ['ag_ava'], createdBy: 'human', title: 'Build' }).id;
  const cut: string[] = [];
  h.services.mcp = { cutWaits: (runId: string) => { cut.push(runId); return 1; }, letGo: (runId: string) => { cut.push(runId); } } as unknown as McpHub;
  const timers = new ClockTimers(h.clock);
  const log = new FakeCallLog();
  // Without an opener of the test's own, the end's closing model answers nothing.
  const chats: ChatOpener = opener ?? (() => ({ open: () => {}, say: async () => ({ text: '' }), close: () => {} }) as unknown as ReturnType<ChatOpener>);
  const live: Live = createLive(h.services, log, timers, chats);
  setLive(h.services, live);
  h.dispatcher.start();
  /** Starts a call in `call` with this id; Ava is its lead unless `lead` says otherwise. */
  const startCall = (callId = 'call_1', lead = 'ag_ava') => {
    const now = h.clock.now();
    log.records.set(callId, { id: callId, startedAt: now, participant: 'device:pc', name: 'Laptop', pc: 'pc', ring: { by: lead, answeredAt: now, until: now + 45_000 } } as unknown as CallRecord);
    log.start(call, callId);
    return live.hub.entry(callId)!;
  };
  /** A turn of `agentId` in `conversationId` (a person line there wakes it); resolves with its run id once it runs. */
  const turn = async (conversationId: string, body = 'please build it') => {
    h.chats.send({ conversationId, body, authorId: 'human' });
    await flush();
    return executor.last();
  };
  /** The turn's first step (the model read its prompt), and its end, as the run journal announces them. */
  const step = (runId: string) => h.services.bus.emit('run.item', { runId, kind: 'reasoning', data: {} } as unknown as RunItem);
  const runEnded = (runId: string, status: Run['status']) => h.services.bus.emit('run.upserted', { id: runId, status } as unknown as Run);
  return { ...h, executor, live, hub: live.hub, bridge: live.bridge, digest: live.digest, log, timers, call, work, cut, startCall, turn, flush, step, runEnded };
}

export { flush };
