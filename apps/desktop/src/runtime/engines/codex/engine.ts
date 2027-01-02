// One Codex app-server per account home (accounts/cli-homes.ts), persistent agent threads; ephemeral, unloaded helpers.
// Threads open read-only, workspace untrusted (isolation.ts); each turn sets sandbox and approvals. Live and standing
// updates join history beside the input (withDeveloper), never in the cached prefix. A refused resume or changed cwd
// renews the session. ManagedSessions marks native resumes and forks (fork.ts); rollout.ts locates the file. A quiet conversation
// leaves the server's memory until its next message (quiet-threads.ts).
// Owns: server pool, opening threads until stopped, steer/model changes, reads and limits, prewarm,
// lending the server to dictation, emergency stop (background.ts). Never: reads tokens, moves live turns across accounts,
// writes helpers to history, or decides approvals.

import { ManagedSessions, LEGACY_SESSION, type ManagedPathStore } from '../managed-session.ts';
import { codexRollout } from './rollout.ts';
import { dropRollouts, readRollouts } from './stale.ts';
import { promises as fsp } from 'node:fs';
import type { Account, AccountLimits, Effort, EngineId } from '../../../shared/model/providers.ts';
import type { AccountCheck, Engine, EngineCaps, EngineForkInput, EngineForkResult, EngineModel, EngineTurnInput, EngineTurnResult, KeepOpenInput, RealtimeLink, StaleSession } from '../types.ts';
import { forkParams, forkThread } from './fork.ts';
import type { Supervisor } from '../../system/supervisor.ts';
import type { ExecutableFinder } from '../../accounts/executables.ts';
import { CodexServer, pickAgain, serverKey } from './server.ts';
import { RPC_NO_METHOD, RPC_TIMEOUT, RpcError, threadGone, threadHeld, type RpcClient } from './rpc.ts';
import { threadFree } from './interrupt.ts';
import { cleanThreads, dropThread } from './background.ts';
import { holdResume, LoadedThreads, QuietThreads, reopenThread } from './quiet-threads.ts';
import { consumeResetCredit } from './reset-credit.ts';
import { steerTurn } from './steered.ts';
import { runCodexTurn, retryAfterFrom, setTurnModel, type TurnControl } from './turn.ts';
import { threadIsolation, trustKeys, turnAccess } from './isolation.ts';
import { codexSecure } from './approvals.ts';
import { securityMode, type SecurityLookup } from './native-gate.ts';
import { secureShellEnv } from '../temp-env.ts';
import { imageThread, openAgentThread, startHelperThread, untilStopped } from './helper-thread.ts';
import { ERR, ToolNames, contextText, earlierText, nearestEffort, sameFolder, str } from '../shared.ts';
import { normalizeCodexLimits } from '../../accounts/limits.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { checkCodexAccount, listCodexModels } from './reads.ts';

export { threadGone } from './rpc.ts'; // Wave 2 (it lives with RpcError's codes)

/** Our tools as Codex dynamic tools (wire names, as at thread/start). */
function dynamicTools(tools: EngineTurnInput['tools'], names: ToolNames): Array<Record<string, unknown>> {
  return tools.map((tool) => ({ type: 'function', name: names.wire(tool.name), description: tool.description, inputSchema: tool.inputSchema }));
}

export interface CodexEngineDeps {
  supervisor: Supervisor;
  finder: ExecutableFinder;
  cwd: string; // the server process's own empty folder (system/paths.ts engineCwd); threads get their own cwd, never this one
  version: string;
  now?: () => number;
  idleMs?: number;
  /** Account-level limit pushes (also outside turns) → AccountService.updateLimits. */
  onLimits?: (accountId: string, limits: AccountLimits, source: Pick<Account, 'provider' | 'home'>) => void;
  env?: NodeJS.ProcessEnv;
  log?: (message: string, data: Record<string, unknown>) => void; // a warning for the runtime log (CodexServer: why a connection closed)
  /** The real path of a thread's cwd (one more spelling to mark untrusted); default fs.realpath. */
  realpath?: (dir: string) => Promise<string>;
  /** Variables every agent shell gets (I02: gitSafeEnv; applied after Codex's KEY/SECRET/TOKEN excludes). */
  shellEnv?: Record<string, string>;
  /** Sicher-Runde 19.11.2026: services.security – Secure mode's sandbox and approval gate for agent turns (approvals.ts codexSecure). */
  security?: SecurityLookup;
  tempDir?: string; // 25.11.2026: <data>/tmp – TMP/TEMP/TMPDIR of a Secure-mode thread's shells (temp-env.ts secureShellEnv)
  managed?: ManagedPathStore; // 0.3.19: the persistent managed-shell marks (managed-path.ts); none: process memory only
  noSandbox?: boolean; // 2.1.101: Codex's own sandbox cannot run here (a phone); approvals.ts codexSecure
}

/**
 * 19.12.2026: a fresh thread's earlier chat turns go into its history with their roles (thread/inject_items). A server that answers with an
 * error took none of them: they come as text in front of this turn's input. Without an answer nobody knows, so the open fails.
 */
async function withEarlier(open: Pick<RpcClient, 'request'>, threadId: string, input: EngineTurnInput): Promise<EngineTurnInput> {
  const items = input.earlier!.map(({ role, text }) => ({ type: 'message', role, content: [{ type: role === 'assistant' ? 'output_text' : 'input_text', text }] }));
  try {
    await open.request('thread/inject_items', { threadId, items });
    return input;
  } catch (error) {
    if (!(error instanceof RpcError) || error.rpcCode === RPC_TIMEOUT) throw error;
    return { ...input, earlier: undefined, input: [{ type: 'text', text: earlierText(input.earlier!) }, ...input.input] };
  }
}

/** Append standing updates then live facts as one developer item (thread/inject_items); the rest stays in the input.
 *  An explicit refusal falls back to the full input. A lost reply makes this ref unsafe to resume. */
export async function withDeveloper(open: Pick<RpcClient, 'request'>, threadId: string, input: EngineTurnInput): Promise<{ input: EngineTurnInput; developer?: Record<string, unknown>; refused?: number }> {
  const { standing, live, ...system } = input.system;
  const content = [standing, contextText(live?.own)].filter((text): text is string => !!text?.trim()).map((text) => ({ type: 'input_text', text }));
  if (!content.length || input.signal.aborted) return { input };
  const developer = { type: 'message', role: 'developer', content };
  try {
    await open.request('thread/inject_items', { threadId, items: [developer] });
  } catch (error) {
    if (!(error instanceof RpcError) || error.rpcCode === RPC_TIMEOUT) throw error;
    return { input, refused: error.rpcCode };
  }
  return { input: { ...input, system: live ? { ...system, volatile: live.quoted } : system }, developer };
}

export class CodexEngine implements Engine {
  readonly id: EngineId = 'codex';
  readonly caps: EngineCaps = { sessions: true, dynamicTools: true, mcp: true, images: true, rebase: true, structured: true, ownTools: true, fork: true, history: true, clock: true };
  private readonly deps: CodexEngineDeps;
  private readonly now: () => number;
  private readonly servers = new Map<string, CodexServer>();
  private readonly noInjection = new WeakSet<RpcClient>(); // method not found on this process only
  private readonly loaded = new Map<string, LoadedThreads>(); // server → thread id → its cwd
  private readonly efforts = new Map<string, string[]>(); // model → supported efforts (from model/list)
  private readonly running = new Map<string, TurnControl>(); // runId → control (steer)
  private readonly watchers = new Map<string, Set<(limits: AccountLimits, raw: unknown) => void>>();
  private readonly lastLimits = new Map<string, unknown>();
  private readonly warming = new Map<string, Promise<void>>(); // server → its running prewarm
  private readonly trust: ManagedSessions;
  private readonly quiet: QuietThreads;
  constructor(deps: CodexEngineDeps) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
    this.trust = new ManagedSessions({ engine: this, scope: serverKey, store: deps.managed, locate: (account, ref, known) => codexRollout(account.home ?? (deps.env ?? process.env).CODEX_HOME, ref, known) });
    this.quiet = new QuietThreads({ loaded: (id) => this.loaded.get(id), current: (id) => this.servers.get(id)?.current, now: this.now });
  }

  canPromoteLive(account: Account): boolean {
    const rpc = this.servers.get(serverKey(account))?.current;
    return !rpc || !this.noInjection.has(rpc);
  }
  /** The account's server; B-057: made before any await, so concurrent first calls share it and a cold account never gets two app-servers. */
  private server(account: Account): CodexServer {
    const key = serverKey(account);
    let server = this.servers.get(key);
    if (!server) {
      const source = { id: account.id, provider: account.provider, home: account.home };
      server = new CodexServer({
        key: account.id, home: account.home, finder: this.deps.finder, supervisor: this.deps.supervisor, cwd: this.deps.cwd,
        version: this.deps.version, idleMs: this.deps.idleMs, env: this.deps.env,
        onLimits: (params) => this.limitsPushed(source, key, params),
        onExit: () => { this.loaded.delete(key); },
        log: this.deps.log, tempDir: this.deps.tempDir,
      });
      this.servers.set(key, server);
    }
    return server;
  }

  /** The threads loaded in an account's app-server, with the folder each was opened in. */
  private loadedIn(key: string): LoadedThreads {
    let threads = this.loaded.get(key);
    if (!threads) this.loaded.set(key, threads = new LoadedThreads());
    return threads;
  }

  private limitsPushed(account: Pick<Account, 'id' | 'provider' | 'home'>, key: string, params: Record<string, unknown>): void {
    this.lastLimits.set(key, params.rateLimits);
    const limits = normalizeCodexLimits(params, this.now());
    if (!limits) return;
    this.deps.onLimits?.(account.id, limits, account);
    for (const watcher of this.watchers.get(key) ?? []) watcher(limits, params.rateLimits);
  }

  /** A reading (the catalog lists every 30 min): the running server, else a process of its own that ends right after. */
  async listModels(account: Account): Promise<EngineModel[]> {
    const server = this.server(account);
    if (!server.stale) return server.reading((rpc) => listCodexModels(rpc, this.efforts));
    // 22.12.2026: a server still on the old Codex (busy with turns) would list the old models: a process of the new one reads them
    const { finder, supervisor, cwd, version, idleMs, env, log } = this.deps;
    const fresh = new CodexServer({ key: account.id, home: account.home, finder, supervisor, cwd, version, idleMs, env, log });
    try { return await fresh.reading((rpc) => listCodexModels(rpc, this.efforts)); } finally { await fresh.dispose(); }
  }

  /** 22.12.2026 (engines/cli-update.ts): Codex changed on this PC – each app-server moves to it between turns (CodexServer.renew). */
  async cliChanged(): Promise<void> { for (const server of this.servers.values()) server.renew(); }

  /** The account and its limits – a reading that costs no process cycle (reads.ts checkCodexAccount, Einfach-Runde 2). */
  async checkAccount(account: Account, options: { details?: boolean } = {}): Promise<AccountCheck> {
    try { return await checkCodexAccount(this.server(account), { details: options.details === true, now: this.now, seen: (raw) => this.lastLimits.set(serverKey(account), raw) }); }
    catch (error) {
      if ((error as { missing?: boolean } | undefined)?.missing) return { state: 'error', message: 'Codex is not installed.', missing: true };
      return { state: 'error', message: 'Codex is not installed or could not start.' };
    }
  }

  /** B-044: redeems one banked reset (key per attempt, outcome as sent); a Codex that cannot start refuses with 'unavailable'. */
  async consumeReset(account: Account, idempotencyKey: string, creditId?: string): Promise<unknown> {
    let rpc;
    try { rpc = await this.server(account).rpc(); }
    catch { throw new WorkforceError('unavailable', 'Codex is not installed or could not start.'); } // nothing was sent
    return consumeResetCredit(rpc, idempotencyKey, creditId);
  }

  /** False before the turn started (no turn id yet: the dispatcher tries again); B-080: a refusal of Codex throws, so the caller logs why (it was silent). */
  steer(runId: string, text: string, taken?: () => void): Promise<boolean> { return steerTurn(this.running.get(runId), text, taken); }

  /** B-080 (model.set now): the running turn goes on with another model and effort (turn.ts setTurnModel: true only when Codex applied it, a refusal throws). */
  setModel(runId: string, model: string, effort: Effort): Promise<boolean> { return setTurnModel(this.running.get(runId), model, effort, this.efforts.get(model)); }

  run(input: EngineTurnInput): Promise<EngineTurnResult> { return this.quiet.during(serverKey(input.account), (use) => this.turn(input, use)); }

  private async turn(input: EngineTurnInput, use: (threadId: string) => void): Promise<EngineTurnResult> {
    const ref = input.session?.ref;
    // A runtime helper turn (decision, verifier, compaction … – no tools, no hub, never resumed) runs on an ephemeral thread: nothing lands in
    // the account's Codex history (like Claude Code's --no-session-persistence), and the thread is unloaded after the turn (thread/unsubscribe).
    // LEAN: that thread has no environment and none of Codex's own tools or context blocks (helper-thread.ts).
    // KI-Runde 17.11.2026: `keep` (a call's voice) stays on its lean helper thread for every line of the call.
    const helper = (!ref || input.keep === true) && !input.mcp && input.tools.length === 0;
    if (ref && !helper) {
      use(ref); // before the first wait: a quiet conversation does not leave under its next message
      if (!(await this.trust.trusted(input.account, ref))) return { text: '', stop: 'error', error: ERR.rebase(LEGACY_SESSION) };
    }
    const threadSettings = await this.settings(input); // 22.12.2026: before the server is taken – from rpc() to the turn nothing waits unheld (held below)
    let server: CodexServer;
    let rpc: RpcClient;
    try {
      server = this.server(input.account);
      rpc = await server.rpc();
    } catch {
      return { text: '', stop: 'error', error: ERR.unavailable('Codex is not installed or could not start.') };
    }
    const names = new ToolNames(input.tools);
    const supported = this.efforts.get(input.model) ?? [];
    const effort = supported.length ? nearestEffort(input.effort, supported) : input.effort === 'max' ? 'xhigh' : input.effort;
    const key = serverKey(input.account);
    const loaded = this.loadedIn(key);
    let threadId: string;
    const generation = input.session?.generation ?? 1;
    const mode = securityMode(this.deps.security);
    // A Stop ends the wait, not the resume. Hold the session until it answers: a late seal must not undo the next turn's forget.
    const open = untilStopped(rpc, input.signal, () => server.beginTurn(), (answer) => {
      holdResume(server, rpc, ref!, answer, () => {
        if (this.loaded.get(key) !== loaded) return;
        loaded.set(ref!, input.cwd); loaded.modes.set(ref!, mode);
        this.quiet.rest({ account: key, id: ref! });
        void this.trust.sealed(input.account, ref!, server.cliVersion); // opening wrote to its file
      });
    });
    let refused: number | undefined;
    let developer: Record<string, unknown> | undefined; // Autark's own words for this turn as they joined the thread (withDeveloper)
    const held = server.beginTurn(); // 22.12.2026: also between the open's requests – a restart for a changed Codex (renew → rpc) never lands under a starting turn
    try {
      if (ref) {
        threadId = ref;
        if (!(await threadFree(rpc, ref, input.signal))) return { text: '', stop: 'error', error: ERR.rebase('Codex is still ending the stopped turn of this session.') }; // interrupt.ts: nothing is sent on the thread before its stopped turn is over
        const cwd = this.quiet.folder(loaded, ref);
        if (cwd !== undefined && !sameFolder(cwd, input.cwd)) return { text: '', stop: 'error', error: ERR.folder('Codex') }; // quiet renewal (agents/turn.ts)
        // Sicher-Runde: loaded under another security mode – it leaves memory and is resumed (history kept), so no "for the session" approval of that mode carries over. So does one whose recording is nearly full (recording.ts).
        if (loaded.has(threadId) && ((loaded.modes.get(threadId) ?? mode) !== mode || rpc.recording.full(threadId))) { await rpc.request('thread/unsubscribe', { threadId }).catch(() => undefined); loaded.delete(threadId); }
        if (!loaded.has(threadId)) {
          // After a process restart the thread must be resumed (dynamic tools persist with it: live 23.10., codex 0.163 – e2e/runtime-real-restart).
          try {
            await reopenThread(open, { threadId, ...threadSettings }, input.signal);
          } catch (error) {
            // The server answered with an error (not a timeout): this thread cannot continue.
            if (error instanceof RpcError && error.rpcCode !== RPC_TIMEOUT) return { text: '', stop: 'error', error: ERR.rebase('Codex could not resume this session.') };
            throw error;
          }
          loaded.set(threadId, input.cwd);
        }
      } else {
        const opened = { ...threadSettings, dynamicTools: dynamicTools(input.tools, names) };
        const start = input.nativeTools === 'image' ? imageThread(opened) : opened; // B-058 i1: the plan-image thread (helper-thread.ts)
        const started = helper
          ? await startHelperThread(open, start)
          : await openAgentThread<{ thread?: { id?: string } }>(open, 'thread/start', start, 0); // until the turn's signal
        const id = str(started?.thread?.id);
        if (!id) return { text: '', stop: 'error', error: ERR.failed('Codex did not start a session.') };
        threadId = id;
        if (!helper || input.keep) loaded.set(threadId, input.cwd); // a kept helper thread is live in this server: the next line needs no resume
        if (!helper) use(threadId);
        if (!helper && input.earlier?.length) input = await withEarlier(open, threadId, input); // before the session is bound: a bound one holds them
        if (!helper) { try { input.onEvent({ type: 'session', ref: threadId, generation }); } catch { /* isolate */ } } // bound at once
      }
      // The injection itself writes history. Mark it pending before sending, so even a crash or a late seal of the
      // previous turn cannot make this ref warm. On a lost answer the write may still land: never resume or fork it.
      if (!helper) this.trust.opened(input.account, threadId);
      try {
        ({ input, developer, refused } = await withDeveloper(open, threadId, input));
        if (refused === RPC_NO_METHOD) this.noInjection.add(rpc);
        else if (developer) this.noInjection.delete(rpc);
      } catch (error) {
        if (!helper) this.trust.forget(input.account, threadId);
        throw error;
      }
    } catch (error) {
      if (input.signal.aborted) return { text: '', stop: 'interrupted', error: ERR.cancelled() }; // as a turn stopped while it opened (turn.ts)
      if (error instanceof RpcError && error.rpcCode === RPC_TIMEOUT) return { text: '', stop: 'error', error: { ...ERR.timeout(), message: 'Codex did not open the session in time.' } };
      return { text: '', stop: 'error', error: { ...ERR.unavailable('Codex could not open the session.'), ...(error instanceof RpcError ? {} : { details: { local: true } }) } }; // B-080: a closed connection is ours
    } finally { held(); } // from here the turn's own hold (runCodexTurn takes it before its first await)
    if (loaded.has(threadId)) loaded.modes.set(threadId, mode); // a helper thread leaves after its turn
    const control: TurnControl = { threadId, rpc, signal: input.signal };
    this.running.set(input.runId, control);
    const watcher = (limits: AccountLimits) => { try { input.onEvent({ type: 'limits', limits }); } catch { /* isolate */ } };
    const set = this.watchers.get(key) ?? new Set();
    set.add(watcher);
    this.watchers.set(key, set);
    try {
      const access = turnAccess(input, this.deps.cwd);
      let result: EngineTurnResult = await runCodexTurn({
        server, rpc, threadId, input, tempDir: this.deps.tempDir, // 2.1.84: the turn's recordings named for Codex (audio-path.ts)
        effort, names, control, now: this.now, context: input.system.volatile, standing: input.system.standing, ...(developer ? { developer } : {}),
        access, secure: codexSecure(this.deps.security, { agentId: input.agentId, runId: input.runId }, access, input.signal, this.deps.noSandbox), // Sicher-Runde 19.11.2026: Secure mode
        summary: helper ? 'none' : 'auto', // D5: an agent turn shows its reasoning summaries; a helper turn pays for none
        helper, // a silent helper turn is cut (turn.ts HELPER_SILENT_MS)
      });
      if (refused !== undefined) result.liveFallback = true;
      if (result.error?.details?.codeHost) await pickAgain(this.deps.finder, this.servers.values());
      if (!helper || input.keep) result.session = { ref: threadId, generation, ...(control.turnId ? { turn: control.turnId } : {}) }; // B-049 F7: the turn id per run
      else delete result.session;
      if (result.stop === 'limit' && result.error && result.error.retryAfterMs === undefined) {
        result.error.retryAfterMs = retryAfterFrom(this.lastLimits.get(key), this.now());
      }
      return result;
    } finally {
      set.delete(watcher);
      this.running.delete(input.runId);
      // An accepted developer item without a confirmed turn/start would stand alone (even if its changes revert).
      // Drop only the resume mark, not the transcript. A stopped turn with an id keeps its history as usual.
      if (!helper && developer && !control.turnId) this.trust.forget(input.account, threadId);
      else if (!helper) void this.trust.sealed(input.account, threadId, server.cliVersion);
      if (helper && !input.keep) void dropThread(rpc, threadId); // nobody resumes a helper thread – nothing of it keeps running (a call's voice says the next line on it)
    }
  }

  /** A thread's settings: model, cwd, the stable prompt as its base instructions; read-only and untrusted on open (runCodexTurn gives each turn its own sandbox); B-085: its agent's id in its shells. */
  private async settings(input: { model?: string; cwd: string; system?: { stable: string; volatile: string }; agentId?: string }): Promise<{ config?: Record<string, unknown>; developerInstructions?: string } & Record<string, unknown>> {
    const real = await (this.deps.realpath ?? fsp.realpath)(input.cwd).catch(() => undefined);
    return {
      ...(input.model ? { model: input.model } : {}), cwd: input.cwd,
      ...(input.system ? { baseInstructions: input.system.stable } : {}),
      approvalPolicy: 'never', ...threadIsolation(trustKeys(input.cwd, real), secureShellEnv(this.deps.shellEnv, this.deps.tempDir, securityMode(this.deps.security) === 'secure'), input.agentId),
    };
  }

  /** B-057 (fork.ts): the parent thread copied into a new one (thread/fork, lean), loaded with the split's folder. */
  async fork(input: EngineForkInput): Promise<EngineForkResult> {
    if (!(await this.trust.trusted(input.account, input.parentRef))) throw new Error(LEGACY_SESSION);
    const rpc = await this.server(input.account).rpc();
    const key = serverKey(input.account);
    const loaded = this.loadedIn(key);
    const cwd = input.cwd ?? this.quiet.folder(loaded, input.parentRef);
    if (!cwd) throw new Error('the folder of the forked session is unknown');
    const params = forkParams(input, await this.settings({ model: input.model, cwd, agentId: input.agentId }));
    const ref = await forkThread(params, (fork) => openAgentThread<{ thread?: { id?: string } }>(rpc, 'thread/fork', fork));
    loaded.set(ref, cwd);
    void this.trust.sealed(input.account, ref, this.servers.get(key)?.cliVersion);
    return { ref, generation: 1 };
  }

  managedResume(account: Account, ref: string): Promise<boolean> { return this.trust.trusted(account, ref); } // 0.3.19 (managed-session.ts)

  /**
   * Wave 2 (privacy): deletes a thread this app started, with the app-server's own `thread/delete` (official protocol schema of the installed Codex; not marked experimental). Only an answer about the thread itself ("thread … not found", "no such thread", B-080: "no rollout found") counts as gone; a Codex without the method (-32601, "method not found", "unknown variant …"), a timeout or another refusal throws and leaves the mark. The mark goes only with the thread.
   * The session sweep (agents/session-sweep.ts, `stale`) comes when the thread's files are gone (staleFiles): what Codex still holds of it goes over the open connection only; without one the mark stays until a server runs.
   */
  async deleteSession(account: Account, ref: string, stale?: StaleSession): Promise<'deleted' | 'missing' | 'kept'> {
    const key = serverKey(account);
    const rpc = stale ? this.servers.get(key)?.current : await this.server(account).rpc();
    const loaded = this.loaded.get(key)?.has(ref);
    if (!rpc || (stale && (loaded || !stale.free()))) return 'kept';
    // C4: a deleted thread still loaded here leaves nothing running in the background (a refusal is ignored).
    if (loaded) await rpc.request('thread/backgroundTerminals/clean', { threadId: ref }, 5_000).catch(() => undefined);
    try { await rpc.request('thread/delete', { threadId: ref }, 30_000); } catch (error) {
      if (error instanceof RpcError && threadGone(error)) {
        if (!stale || stale.free()) this.trust.forget(account, ref);
        return 'missing';
      }
      if (stale && error instanceof RpcError && threadHeld(error)) return 'kept'; // still needed: it goes in a later sweep
      throw error;
    }
    if (stale && !stale.free()) return 'deleted'; // bound or renewed while the request was in flight
    this.trust.forget(account, ref);
    this.quiet.forget(key, ref, 'deleted');
    this.loaded.get(key)?.delete(ref);
    return 'deleted';
  }

  /** The files of threads nothing resumes (stale.ts); one a server here has open stays until it leaves (quiet-threads.ts). */
  async staleFiles(stores: readonly string[]): Promise<(ref: string, stale: StaleSession) => Promise<number | undefined>> {
    const rollouts = await readRollouts(stores);
    return async (ref, stale) => [...this.loaded.values()].some((threads) => threads.has(ref)) ? undefined : dropRollouts(rollouts, ref, stale);
  }

  /**
   * KI-Runde 17.11.2026 (decision 7.1, fix B9; real run 18.11.: without it the first line paid the thread's start, 2.9 s to its
   * first words against about 1 s on the later lines): a call started – its voice's lean helper thread opens now with the
   * stable part as its instructions and no turn, and stays loaded; each line runs on it (run with `keep` and this ref).
   */
  async keepOpen(input: KeepOpenInput): Promise<{ ref: string; generation: number }> {
    const rpc = await this.server(input.account).rpc();
    const started = await startHelperThread(rpc, { ...await this.settings(input), dynamicTools: [] });
    const id = str(started?.thread?.id);
    if (!id) throw new WorkforceError('unavailable', 'Codex did not start a session.');
    this.loadedIn(serverKey(input.account)).set(id, input.cwd);
    return { ref: id, generation: 1 };
  }

  /** B-057 (splits/release.ts): a released split thread leaves the running app-server's memory (thread/unsubscribe, like a helper thread). */
  async unload(account: Account, ref: string): Promise<void> {
    const key = serverKey(account);
    this.quiet.forget(key, ref, 'released');
    if (!this.loaded.get(key)?.delete(ref)) return; // not loaded here: nothing in memory
    const rpc = this.servers.get(key)?.current; // C4: the open connection only – never a (re)start for this
    if (!rpc) return;
    // Live test L3: its background terminals (code mode's exec_command with a yield) outlive a stopped turn and the
    // unsubscribe – nobody resumes a released split, so what it started ends with it (dropThread).
    await dropThread(rpc, ref);
  }

  /**
   * Live test C4: the person's "Stop all work" (agents/work-stop.ts) – every background command a loaded thread left running
   * ends (`thread/backgroundTerminals/clean` per thread, also those of finished turns: an emergency brake keeps nothing
   * running). Only running servers; never starts or restarts one. Resolves to the threads Codex cleaned (background.ts).
   */
  async stopBackground(): Promise<number> {
    const cleaned = await Promise.all([...this.servers].map(([accountId, { current }]) => current ? cleanThreads(current, this.loaded.get(accountId)?.keys() ?? []) : 0));
    return cleaned.reduce((sum, n) => sum + n, 0);
  }

  async releaseIdle(): Promise<number> { return this.quiet.letGo(); } // memory is short (agents/memory-relief.ts)

  /** LEAN: this account's app-server is up – a helper thread starts in well under a second instead of after a process start. */
  warm(account: Account): boolean {
    return this.servers.get(serverKey(account))?.running === true;
  }

  /**
   * LEAN: starts this account's app-server ahead of a likely helper call: spawn, initialize and one lean
   * ephemeral thread without a turn (a fresh server's first thread pays Codex's own start work – no
   * model call, nothing in the history), unloaded right away. A running server is left as it is; the
   * started one idles out like any other (10 min without turns). Concurrent calls share one start.
   */
  prewarm(account: Account): Promise<void> {
    const key = serverKey(account);
    const pending = this.warming.get(key);
    if (pending) return pending;
    if (this.warm(account)) return Promise.resolve();
    const work = (async () => {
      const rpc = await this.server(account).rpc();
      const started = await startHelperThread(rpc, await this.settings({ cwd: this.deps.cwd }));
      const id = str(started?.thread?.id);
      if (id) await rpc.request('thread/unsubscribe', { threadId: id }).catch(() => undefined);
    })().finally(() => this.warming.delete(key));
    this.warming.set(key, work);
    return work;
  }

  async realtime(account: Account): Promise<RealtimeLink> { const server = this.server(account); const rpc = await server.rpc(); return { request: (method, params, ms) => rpc.request(method, params, ms), hold: () => server.beginTurn() }; } // owner 07.11.2026: the account's server for a request of the plan's dictation (Engine.realtime)
  async dispose(): Promise<void> {
    this.quiet.dispose();
    await Promise.all([this.trust.settled(), ...[...this.servers.values()].map((server) => server.dispose())]);
    this.servers.clear();
    this.loaded.clear();
  }
}
