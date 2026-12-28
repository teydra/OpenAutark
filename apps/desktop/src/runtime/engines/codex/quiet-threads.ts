// Quiet Codex conversations leave the app-server's memory. Codex keeps every thread it opened until somebody unsubscribes, and
// with the recording the context view needs (recording.ts) one holds about 12 MiB. Measured 27.12.2026 with codex 0.180.0: 83
// loaded conversations, 80 of them quiet for over 30 minutes, made one app-server 1,259 MiB; waiting frees nothing, an
// unsubscribed thread closes after 60 s and gives its memory back. Its next message opens it again (thread/resume, about 40 ms)
// with the same history, so the provider's cache holds and no session is renewed.
// A conversation is quiet once no turn has used it for QUIET_MS, under memory pressure RELIEF_QUIET_MS (Engine.releaseIdle).
// A thread whose stopped turn still runs stays: unsubscribed it would tell no end (interrupt.ts). While it leaves, it is held
// from its next message. Only conversations that had a turn go: a helper or a call's thread cannot be opened again, and a fork
// nobody ran belongs to its split (splits/release.ts). No background command is lost: an agent thread has no shell of its own.
// Owns: which threads are in use or quiet, their timers, and opening one again while Codex is still closing it.
// Never: starts an app-server, touches a running turn, or deletes a thread or its file.

import { PACE, againIn } from '../../../shared/flow/again.ts';
import { realTimers } from '../../flow/timers.ts';
import { openAgentThread, orStopped } from './helper-thread.ts';
import type { CodexServer } from './server.ts';
import { holdThread, STOP_END_MS, stoppedTurn } from './interrupt.ts';
import { RpcError, threadClosing, type RpcClient } from './rpc.ts';

/** Long enough for somebody who reads the answer and writes the next line. */
export const QUIET_MS = 5 * 60_000;
/** While turns wait for memory (agents/memory-relief.ts). */
export const RELIEF_QUIET_MS = 60_000;
/** Codex answers an unsubscribe at once; without an answer the next message no longer waits for it. */
const LEAVE_MS = 10_000;
/** About half a minute at PACE.stop: closing takes Codex a few milliseconds, longer only on a starved PC. */
const REOPENS_MAX = 65;

export class LoadedThreads extends Map<string, string> {
  readonly modes = new Map<string, string>(); // last security mode of the thread in this process
  override delete(id: string): boolean {
    this.modes.delete(id);
    return super.delete(id);
  }
}

interface Thread { account: string; id: string }
type Loaded = Map<string, string>;
interface Away { cwd: string | undefined; retry: boolean } // no folder once the split is released
interface Quiet extends Thread { since: number; timer: unknown; loaded: Loaded }

export interface QuietThreadsDeps {
  /** The threads loaded in an account's app-server now. */
  loaded(account: string): Loaded | undefined;
  /** An account's open connection; none is started for this. */
  current(account: string): Pick<RpcClient, 'request'> | undefined;
  now(): number;
}

const keyOf = ({ account, id }: Thread) => `${account}\n${id}`; // each app-server names its own threads

export class QuietThreads {
  private readonly deps: QuietThreadsDeps;
  private readonly inUse = new Map<string, number>(); // turns on the thread now
  private readonly quiet = new Map<string, Quiet>();
  private readonly away = new WeakMap<Loaded, Map<string, Away>>(); // lasts for the same app-server only
  private disposed = false;
  constructor(deps: QuietThreadsDeps) { this.deps = deps; }

  /** A conversation keeps its original folder even while out of memory (also when a split inherits it). */
  folder(loaded: Loaded, id: string): string | undefined { return loaded.get(id) ?? this.away.get(loaded)?.get(id)?.cwd; }

  /** A released split already leaving still needs its retry until Codex confirms it has left. */
  forget(account: string, id: string, why: 'deleted' | 'released'): void {
    const loaded = this.deps.loaded(account);
    const away = loaded && this.away.get(loaded), leaving = away?.get(id);
    if (why === 'released' && leaving?.retry && !loaded?.has(id)) { leaving.cwd = undefined; return; }
    this.wake(keyOf({ account, id }));
    away?.delete(id);
  }

  /** Runs a turn: the threads it names with `use` stay until it is over, and are quiet from then on. */
  async during<T>(account: string, turn: (use: (threadId: string) => void) => Promise<T>): Promise<T> {
    const used = new Map<string, Thread>();
    try {
      return await turn((id) => {
        const thread = { account, id }, key = keyOf(thread);
        if (used.has(key)) return;
        used.set(key, thread);
        this.inUse.set(key, (this.inUse.get(key) ?? 0) + 1);
        this.wake(key);
      });
    } finally {
      for (const [key, thread] of used) {
        const others = this.inUse.get(key)! - 1;
        if (others) this.inUse.set(key, others);
        else { this.inUse.delete(key); this.rest(thread); }
      }
    }
  }

  /** The thread is quiet from now on, unless a turn uses it or it is not loaded. */
  rest(thread: Thread): void {
    const { account, id } = thread, key = keyOf(thread);
    this.wake(key);
    const loaded = this.deps.loaded(account);
    if (!loaded || this.disposed || this.inUse.has(key)) return;
    if (loaded.has(id)) this.away.get(loaded)?.delete(id);
    else if (!this.away.get(loaded)?.get(id)?.retry) return;
    this.quiet.set(key, { account, id, loaded, since: this.deps.now(), timer: realTimers.set(() => { void this.leave(key); }, QUIET_MS) });
  }

  /** Memory is short: ask in parallel; count only confirmed unsubscribes, not sends or already absent threads. */
  async letGo(quietMs = RELIEF_QUIET_MS): Promise<number> {
    const due = [...this.quiet].filter(([, { since }]) => this.deps.now() - since >= quietMs);
    return (await Promise.all(due.map(([key]) => this.leave(key)))).filter(Boolean).length;
  }

  dispose(): void { this.disposed = true; for (const key of [...this.quiet.keys()]) this.wake(key); }

  private wake(key: string): void {
    realTimers.clear(this.quiet.get(key)?.timer);
    this.quiet.delete(key);
  }

  /** Takes a quiet thread out of the app-server; false when it is no longer there or has to stay. */
  private async leave(key: string): Promise<boolean> {
    const thread = this.quiet.get(key);
    if (!thread) return false;
    this.wake(key);
    const { account, id, loaded } = thread, rpc = this.deps.current(account);
    if (!rpc || loaded !== this.deps.loaded(account)) return false;
    const away = this.away.get(loaded) ?? new Map<string, Away>();
    if (!loaded.has(id) && !away.get(id)?.retry) return false;
    if (stoppedTurn(rpc, id)) { this.rest(thread); return false; }
    // Even a lost answer may have taken it out. Its next use always resumes; until then retry on the same connection only.
    const leaving = { cwd: this.folder(loaded, id), retry: true };
    this.away.set(loaded, away);
    away.set(id, leaving);
    loaded.delete(id);
    const sent = rpc.request<{ status?: string }>('thread/unsubscribe', { threadId: id }, LEAVE_MS);
    const result = sent.then((answer) => answer?.status, () => undefined);
    await holdThread(rpc, id, result);
    const status = await result;
    leaving.retry = status !== 'unsubscribed' && status !== 'notSubscribed' && status !== 'notLoaded';
    if (away.get(id) === leaving && rpc === this.deps.current(account) && loaded === this.deps.loaded(account)) {
      if (leaving.retry) this.rest(thread);
      else if (leaving.cwd === undefined) away.delete(id);
    }
    return status === 'unsubscribed';
  }
}

/** A Stop ends the caller's wait, not Codex's write. As for an interrupted turn, a lost answer restarts that server. */
export function holdResume(server: CodexServer, rpc: RpcClient, id: string, answer: Promise<unknown>, opened: () => void): void {
  const deadline = realTimers.set(() => {
    if (server.current === rpc) server.recycle('a stopped resume did not end');
  }, STOP_END_MS);
  void holdThread(rpc, id, answer.then(opened, () => {}).finally(() => realTimers.clear(deadline)));
}

/** Opens a stored thread again (`open`: until the turn's signal, helper-thread.ts); one Codex is just closing is asked for again. */
export async function reopenThread(open: Pick<RpcClient, 'request'>, settings: { threadId: string } & Record<string, unknown>, signal: AbortSignal): Promise<void> {
  for (let tries = 1; ; tries++) {
    try { await openAgentThread(open, 'thread/resume', { ...settings, excludeTurns: true }, 0); return; } catch (error) {
      if (!(error instanceof RpcError) || !threadClosing(error) || tries >= REOPENS_MAX) throw error;
      await orStopped(new Promise<void>((resolve) => { realTimers.set(resolve, againIn(tries, PACE.stop)); }), signal);
    }
  }
}
