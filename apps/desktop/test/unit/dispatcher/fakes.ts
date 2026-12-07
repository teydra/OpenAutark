// Test setup for the dispatcher: the chat harness (real chats, delivery, wakes, scheduler on
// fake timers) plus a controllable fake turn executor and fake runs/settings/host. Owns: nothing in production. Never
// imported by src/.
// 04.12.2026 (idle mark, DESIGN B1): a fake turn ends with <idle/> (outcome idle) unless the test says otherwise – a turn
// without it is not done and arms its check-in (runtime/idle/turn-end.ts, test/unit/idle/turn-end.test.ts).

import type { RestartLimit } from '../../../src/runtime/agents/restart-guard.ts';
import { harness, tick } from '../chat/harness.ts';
import { DispatcherImpl } from '../../../src/runtime/agents/dispatcher.ts';
import type { TurnOutcome, TurnRequest } from '../../../src/runtime/agents/turn-types.ts';
import type { RunJournal, SettingsService } from '../../../src/runtime/contracts.ts';

export interface FakeCall {
  request: TurnRequest;
  /** Ends the turn (default status 'done', with <idle/>: `idle: false` ends it without the mark). Idempotent. */
  finish(outcome?: Partial<TurnOutcome>): void;
  done: boolean;
}

export class FakeExecutor {
  readonly calls: FakeCall[] = [];
  running = 0;
  maxRunning = 0;
  throwNext = false;

  execute(request: TurnRequest): Promise<TurnOutcome> {
    if (this.throwNext) { this.throwNext = false; return Promise.reject(new Error('boom')); }
    // Like turn.ts bindTurn: a running turn is bound to its engine – by default one that never steers (a test that steers sets its own).
    request.control.engine ??= {} as TurnRequest['control']['engine'];
    this.running++;
    this.maxRunning = Math.max(this.maxRunning, this.running);
    return new Promise<TurnOutcome>((resolve) => {
      const call: FakeCall = {
        request, done: false,
        finish: (outcome = {}) => {
          if (call.done) return;
          call.done = true;
          this.running--;
          resolve({ runId: request.runId, status: 'done', idle: true, ...outcome });
        },
      };
      this.calls.push(call);
      // Like the engines: an aborted turn ends as 'interrupted'.
      request.signal.addEventListener('abort', () => call.finish({ status: 'interrupted' }), { once: true });
    });
  }

  last(): FakeCall {
    const call = this.calls[this.calls.length - 1];
    if (!call) throw new Error('no turn started');
    return call;
  }
}

export function setup(options: { restartLimit?: Partial<RestartLimit> } = {}) {
  const h = harness();
  const org = Object.assign(h.org, {
    /** The person sets the agent's status (a pause, or none) – what agents.update does. */
    setPaused(id: string, paused: boolean) {
      const agent = h.org.require(id);
      agent.status = paused ? 'paused' : 'idle';
      h.bus.emit('agent.upserted', agent);
    },
  });
  /** True while the agent has a running run (any lane) – the one source of "working". */
  const working = (agentId: string) => dispatcher.activity().some((run) => run.agentId === agentId);
  const runItems: Array<{ runId: string; kind: string; data: Record<string, unknown> }> = [];
  const finishedRuns: Array<{ runId: string; status?: string }> = [];
  const runStatus = new Map<string, string>();
  h.services.runs = {
    item: (runId: string, item: { kind: string; data: Record<string, unknown> }) => { runItems.push({ runId, ...item }); return { id: 'ri_1', runId, seq: runItems.length, createdAt: 0, ...item }; },
    get: (runId: string) => (runStatus.has(runId) ? { id: runId, status: runStatus.get(runId) } : undefined),
    finish: (runId: string, patch: { status?: string }) => { finishedRuns.push({ runId, status: patch.status }); runStatus.set(runId, patch.status ?? 'done'); return { id: runId }; },
  } as unknown as RunJournal;
  h.services.settings = { get: () => ({ profile: { name: 'Lena', timezone: 'UTC' } }) } as unknown as SettingsService;
  const awake = { acquired: 0, released: 0 };
  Object.assign(h.services.host, { keepAwake: () => { awake.acquired++; return () => { awake.released++; }; } });
  const executor = new FakeExecutor();
  const dispatcher = new DispatcherImpl({ services: () => h.services, executor, restartLimit: options.restartLimit }); // AF-001: restartLimit
  h.services.dispatcher = dispatcher;
  h.scheduler.start();
  return { ...h, org, working, runItems, finishedRuns, runStatus, awake, executor, dispatcher };
}

/** Lets microtasks, immediates and the fake executor's promise chains settle. */
export async function flush(rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i++) await tick();
}

export function openWakes(db: ReturnType<typeof harness>['db']): Array<{ agent_id: string; reason: string; conversation_id: string | null; due_at: number; claimed_at: number | null }> {
  return db.all('SELECT agent_id, reason, conversation_id, due_at, claimed_at FROM wakes ORDER BY due_at');
}
