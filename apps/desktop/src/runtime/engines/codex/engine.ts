// Codex engine: persistent threads on one app-server per account home (every account has a home of its own, accounts/cli-homes.ts).
// Each thread opens lean (helper-thread.ts), read-only and with the workspace untrusted (isolation.ts); each turn sets its own
// sandbox and approvals. A helper turn (no tools, no hub, no session) runs on an ephemeral thread without environment,
// unloaded after the turn; an agent turn asks for reasoning summaries, a helper turn for none. Every turn gets the live
// context in front of its input (never in the instructions), a resumed one what changed of its standing text as a developer
// message appended to its history (withStanding); a thread the server refuses to resume, or a loaded one whose turn
// now runs in another folder, is reported as ended (details.rebase / details.folder) so the executor renews the session.
// fork() copies a parent thread into a split's new thread (fork.ts). An agent turn's open
// has no timer – it waits until the turn's signal; a connection that closes meanwhile is our own process (details.local).
// The emergency stop ends every loaded thread's background commands; a thread nobody resumes leaves with its own (dropThread).
// warm()/prewarm() keep a helper call from paying the server start; realtime() lends the server to a dictation.
// Owns: the server pool per account (one setup at a time), thread open/resume/fork, steer and model change, model list, account
// check and limits (reads.ts), the reset redemption, which threads resume natively (0.3.19 ManagedSessions: an own
// turn or fork marks a thread; rollout.ts finds its file). Never: reads token files, migrates a running turn between
// accounts, keeps session state a restart would lose, writes helper turns into the account's Codex history, or decides approvals.

import { ManagedSessions, LEGACY_SESSION, type ManagedPathStore } from '../managed-session.ts';
import { codexRollout } from './rollout.ts';
import { staleThread } from './stale.ts';
import { promises as fsp } from 'node:fs';
import type { Account, AccountLimits, Effort, EngineId } from '../../../shared/model/providers.ts';
import type { AccountCheck, Engine, EngineCaps, EngineForkInput, EngineForkResult, EngineModel, EngineTurnInput, EngineTurnResult, KeepOpenInput, RealtimeLink, StaleSession } from '../types.ts';
import { forkParams, forkThread } from './fork.ts';
import type { Supervisor } from '../../system/supervisor.ts';
import type { ExecutableFinder } from '../../accounts/executables.ts';
import { CodexServer, pickAgain } from './server.ts';
import { RPC_TIMEOUT, RpcError, threadGone, threadHeld, type RpcClient } from './rpc.ts';
import { stoppedTurn, threadFree } from './interrupt.ts';
import { runCodexTurn, retryAfterFrom, setTurnModel, type TurnControl } from './turn.ts';
import { threadIsolation, trustKeys, turnAccess } from './isolation.ts';
import { codexSecure } from './approvals.ts';
import { securityMode, type SecurityLookup } from './native-gate.ts';
import { secureShellEnv } from '../temp-env.ts';
import { imageThread, openAgentThread, startHelperThread, untilStopped } from './helper-thread.ts';
import { ERR, ToolNames, earlierText, nearestEffort, sameFolder, str, isRecord } from '../shared.ts';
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
  onLimits?: (accountId: string, limits: AccountLimits) => void;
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

/**
 * 20.12.2026 (owner: an update of my standing text comes as the system's instruction, never as a person's words, and the system
 * prompt is never swapped): what changed of it (system.standing, agents/stable-delta.ts) joins a resumed thread's history as a
 * developer message – thread/inject_items appends raw Responses API items (app-server schema ThreadInjectItemsParams, codex-cli
 * 0.177.4), the turns before it stay as they were, so their cached prefix holds. `developer`: the item it took, for the turn's
 * record. A server that answers with an error took none: the update comes as the system-marked block in front of this turn's
 * input (turn.ts). Without an answer nobody knows, so the open fails (as withEarlier).
 */
export async function withStanding(open: Pick<RpcClient, 'request'>, threadId: string, input: EngineTurnInput): Promise<{ input: EngineTurnInput; developer?: Record<string, unknown> }> {
  const text = input.system.standing;
  if (!text?.trim()) return { input };
  const developer = { type: 'message', role: 'developer', content: [{ type: 'input_text', text }] };
  try {
    await open.request('thread/inject_items', { threadId, items: [developer] });
  } catch (error) {
    if (!(error instanceof RpcError) || error.rpcCode === RPC_TIMEOUT) throw error;
    return { input };
  }
  const { standing: _sent, ...system } = input.system;
  return { input: { ...input, system }, developer };
}

export class CodexEngine implements Engine {
  readonly id: EngineId = 'codex';
  readonly caps: EngineCaps = { sessions: true, dynamicTools: true, mcp: true, images: true, rebase: true, structured: true, ownTools: true, fork: true, history: true };
  private readonly deps: CodexEngineDeps;
  private readonly now: () => number;
  private readonly servers = new Map<string, CodexServer>();
  private readonly loaded = new Map<string, Map<string, string>>(); // account → thread id → its cwd, for threads loaded in its current process
  private readonly efforts = new Map<string, string[]>(); // model → supported efforts (from model/list)
  private readonly running = new Map<string, TurnControl>(); // runId → control (steer)
  private readonly watchers = new Map<string, Set<(limits: AccountLimits, raw: unknown) => void>>();
  private readonly lastLimits = new Map<string, unknown>();
  private readonly warming = new Map<string, Promise<void>>(); // account → its running prewarm
  private readonly modes = new Map<string, string>(); // thread id → the security mode its last turn ran under (Sicher-Runde)
  private readonly trust: ManagedSessions;
  constructor(deps: CodexEngineDeps) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
    this.trust = new ManagedSessions({ engine: this, store: deps.managed, locate: (account, ref, known) => codexRollout(account.home ?? (deps.env ?? process.env).CODEX_HOME, ref, known) });
  }

  /** The account's server; B-057: made before any await, so concurrent first calls share it and a cold account never gets two app-servers. */
  private server(account: Account): CodexServer {
    let server = this.servers.get(account.id);
    if (!server) {
      server = new CodexServer({
        key: account.id, home: account.home, finder: this.deps.finder, supervisor: this.deps.supervisor, cwd: this.deps.cwd,
        version: this.deps.version, idleMs: this.deps.idleMs, env: this.deps.env,
        onLimits: (params) => this.limitsPushed(account.id, params),
        onExit: () => { this.loaded.delete(account.id); },
        log: this.deps.log,
      });
      this.servers.set(account.id, server);
    }
    return server;
  }

  /** The threads loaded in an account's app-server, with the folder each was opened in. */
  private loadedIn(accountId: string): Map<string, string> {
    let threads = this.loaded.get(accountId);
    if (!threads) this.loaded.set(accountId, threads = new Map());
    return threads;
  }

  private limitsPushed(accountId: string, params: Record<string, unknown>): void {
    this.lastLimits.set(accountId, params.rateLimits);
    const limits = normalizeCodexLimits(params, this.now());
    if (!limits) return;
    this.deps.onLimits?.(accountId, limits);
    for (const watcher of this.watchers.get(accountId) ?? []) watcher(limits, params.rateLimits);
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
    try { return await checkCodexAccount(this.server(account), { details: options.details === true, now: this.now, seen: (raw) => this.lastLimits.set(account.id, raw) }); }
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
  async steer(runId: string, text: string): Promise<boolean> {
    const control = this.running.get(runId);
    if (!control?.turnId) return false;
    await control.rpc.request('turn/steer', { threadId: control.threadId, expectedTurnId: control.turnId, input: [{ type: 'text', text, text_elements: [] }] });
    return true;
  }

  /** B-080 (model.set now): the running turn goes on with another model and effort (turn.ts setTurnModel: true only when Codex applied it). */
  setModel(runId: string, model: string, effort: Effort): Promise<boolean> { return setTurnModel(this.running.get(runId), model, effort, this.efforts.get(model)); }

  async run(input: EngineTurnInput): Promise<EngineTurnResult> {
    if (input.session && !(input.keep && !input.mcp && !input.tools.length) && !(await this.trust.trusted(input.account, input.session.ref))) return { text: '', stop: 'error', error: ERR.rebase(LEGACY_SESSION) };
    const threadSettings = await this.settings(input); // 22.12.2026: before the server is taken – from rpc() to the turn nothing waits unheld (held below)
    let server: CodexServer;
    let rpc;
    try {
      server = this.server(input.account);
      rpc = await server.rpc();
    } catch {
      return { text: '', stop: 'error', error: ERR.unavailable('Codex is not installed or could not start.') };
    }
    const names = new ToolNames(input.tools);
    const supported = this.efforts.get(input.model) ?? [];
    const effort = supported.length ? nearestEffort(input.effort, supported) : input.effort === 'max' ? 'xhigh' : input.effort;
    const loaded = this.loadedIn(input.account.id);
    let threadId: string;
    const generation = input.session?.generation ?? 1;
    const ref = input.session?.ref;
    // A runtime helper turn (decision, verifier, compaction … – no tools, no hub, never resumed) runs on an ephemeral thread: nothing lands in
    // the account's Codex history (like Claude Code's --no-session-persistence), and the thread is unloaded after the turn (thread/unsubscribe).
    // LEAN: that thread has no environment and none of Codex's own tools or context blocks (helper-thread.ts).
    // KI-Runde 17.11.2026: `keep` (a call's voice) stays on its lean helper thread for every line of the call.
    const helper = (!ref || input.keep === true) && !input.mcp && input.tools.length === 0;
    const open = untilStopped(rpc, input.signal, () => server.beginTurn()); // B-075: the turn's signal also ends the open; B-080: the server stays up meanwhile
    const mode = securityMode(this.deps.security);
    let developer: Record<string, unknown> | undefined; // the standing update as it joined the thread (withStanding)
    const held = server.beginTurn(); // 22.12.2026: also between the open's requests – a restart for a changed Codex (renew → rpc) never lands under a starting turn
    try {
      if (ref) {
        threadId = ref;
        if (!(await threadFree(rpc, ref, input.signal))) return { text: '', stop: 'error', error: ERR.rebase('Codex is still ending the stopped turn of this session.') }; // interrupt.ts: nothing is sent on the thread before its stopped turn is over
        // Sicher-Runde: loaded under another security mode – it leaves memory and is resumed (history kept), so no "for the session" approval of that mode carries over.
        if (loaded.has(threadId) && (this.modes.get(threadId) ?? mode) !== mode) { await rpc.request('thread/unsubscribe', { threadId }).catch(() => undefined); loaded.delete(threadId); }
        if (!loaded.has(threadId)) {
          // After a process restart the thread must be resumed (dynamic tools persist with it: live 23.10., codex 0.163 – e2e/runtime-real-restart).
          try {
            await openAgentThread(open, 'thread/resume', { threadId, ...threadSettings }, 0); // until the turn's signal
          } catch (error) {
            // The server answered with an error (not a timeout): this thread cannot continue.
            if (error instanceof RpcError && error.rpcCode !== RPC_TIMEOUT) return { text: '', stop: 'error', error: ERR.rebase('Codex could not resume this session.') };
            throw error;
          }
          loaded.set(threadId, input.cwd);
        } else if (!sameFolder(loaded.get(threadId)!, input.cwd)) {
          // A loaded thread keeps the cwd it was opened with (e.g. a task worktree that is gone now):
          // renew the session – `folder` makes it the executor's quiet folder renewal (agents/turn.ts).
          return { text: '', stop: 'error', error: ERR.folder('Codex') };
        }
        ({ input, developer } = await withStanding(open, threadId, input)); // only a resumed session hears of its standing text's changes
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
        if (!helper && input.earlier?.length) input = await withEarlier(open, threadId, input); // before the session is bound: a bound one holds them
        if (!helper) { try { input.onEvent({ type: 'session', ref: threadId, generation }); } catch { /* isolate */ } } // bound at once
      }
    } catch (error) {
      if (input.signal.aborted) return { text: '', stop: 'interrupted', error: ERR.cancelled() }; // as a turn stopped while it opened (turn.ts)
      if (error instanceof RpcError && error.rpcCode === RPC_TIMEOUT) return { text: '', stop: 'error', error: { ...ERR.timeout(), message: 'Codex did not open the session in time.' } };
      return { text: '', stop: 'error', error: { ...ERR.unavailable('Codex could not open the session.'), ...(error instanceof RpcError ? {} : { details: { local: true } }) } }; // B-080: a closed connection is ours
    } finally { held(); } // from here the turn's own hold (runCodexTurn takes it before its first await)
    if (loaded.has(threadId)) this.modes.set(threadId, mode); // a helper thread leaves after its turn
    if (!helper) this.trust.opened(input.account, threadId); // 0.3.19: pending until the turn's end seals it (finally below)
    const control: TurnControl = { threadId, rpc, signal: input.signal };
    this.running.set(input.runId, control);
    const watcher = (limits: AccountLimits) => { try { input.onEvent({ type: 'limits', limits }); } catch { /* isolate */ } };
    const set = this.watchers.get(input.account.id) ?? new Set();
    set.add(watcher);
    this.watchers.set(input.account.id, set);
    try {
      // The thread's instructions are the stable prompt only: the live context (time, task …) is the first block of every turn's input.
      const access = turnAccess(input, this.deps.cwd);
      let result: EngineTurnResult = await runCodexTurn({
        server, rpc, threadId, input, tempDir: this.deps.tempDir, // 2.1.84: the turn's recordings named for Codex (audio-path.ts)
        effort, names, control, now: this.now, context: input.system.volatile, standing: input.system.standing, ...(developer ? { developer } : {}),
        access, secure: codexSecure(this.deps.security, { agentId: input.agentId, runId: input.runId }, access, input.signal, this.deps.noSandbox), // Sicher-Runde 19.11.2026: Secure mode
        summary: helper ? 'none' : 'auto', // D5: an agent turn shows its reasoning summaries; a helper turn pays for none
        helper, // a silent helper turn is cut (turn.ts HELPER_SILENT_MS)
      });
      if (result.error?.details?.codeHost) await pickAgain(this.deps.finder, this.servers.values());
      if (!helper || input.keep) result.session = { ref: threadId, generation, ...(control.turnId ? { turn: control.turnId } : {}) }; // B-049 F7: the turn id per run
      else delete result.session;
      if (result.stop === 'limit' && result.error && result.error.retryAfterMs === undefined) {
        result.error.retryAfterMs = retryAfterFrom(this.lastLimits.get(input.account.id), this.now());
      }
      return result;
    } finally {
      set.delete(watcher);
      this.running.delete(input.runId);
      if (!helper) void this.trust.sealed(input.account, threadId, server.cliVersion);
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
    const loaded = this.loadedIn(input.account.id);
    const cwd = input.cwd ?? loaded.get(input.parentRef);
    if (!cwd) throw new Error('the folder of the forked session is unknown');
    const params = forkParams(input, await this.settings({ model: input.model, cwd, agentId: input.agentId }));
    const ref = await forkThread(params, (fork) => openAgentThread<{ thread?: { id?: string } }>(rpc, 'thread/fork', fork));
    loaded.set(ref, cwd);
    void this.trust.sealed(input.account, ref, this.servers.get(input.account.id)?.cliVersion);
    return { ref, generation: 1 };
  }

  managedResume(account: Account, ref: string): Promise<boolean> { return this.trust.trusted(account, ref); } // 0.3.19 (managed-session.ts)

  /**
   * Wave 2 (privacy): deletes a thread this app started, with the app-server's own `thread/delete` (official protocol schema of the installed Codex; not marked experimental). Only an answer about the thread itself ("thread … not found", "no such thread", B-080: "no rollout found") counts as gone; a Codex without the method (-32601, "method not found", "unknown variant …"), a timeout or another refusal throws and leaves the mark. The mark goes only with the thread.
   * The session sweep (agents/session-sweep.ts, `stale`) uses the open connection only, starts no server, and asks at the rollout itself (stale.ts), once more after the clean-up.
   */
  async deleteSession(account: Account, ref: string, stale?: StaleSession): Promise<'deleted' | 'missing' | 'kept'> {
    const rpc = stale ? this.servers.get(account.id)?.current : await this.server(account).rpc();
    const may = async () => !stale || staleThread(account, ref, stale, this.deps.managed?.transcript({ engine: 'codex', account: account.id, ref }));
    if (!rpc || !(await may())) return 'kept';
    // C4: a deleted thread still loaded here leaves nothing running in the background (a refusal is ignored).
    if (this.loaded.get(account.id)?.has(ref) && !(await rpc.request('thread/backgroundTerminals/clean', { threadId: ref }, 5_000).then(may, may))) return 'kept';
    try { await rpc.request('thread/delete', { threadId: ref }, 30_000); } catch (error) {
      if (error instanceof RpcError && threadGone(error)) { this.trust.forget(account, ref); return 'missing'; }
      if (stale && error instanceof RpcError && threadHeld(error)) return 'kept'; // still needed: it goes in a later sweep
      throw error;
    }
    this.trust.forget(account, ref);
    this.loaded.get(account.id)?.delete(ref);
    return 'deleted';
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
    this.loadedIn(input.account.id).set(id, input.cwd);
    return { ref: id, generation: 1 };
  }

  /** B-057 (splits/release.ts): a released split thread leaves the running app-server's memory (thread/unsubscribe, like a helper thread). */
  async unload(account: Account, ref: string): Promise<void> {
    if (!this.loaded.get(account.id)?.delete(ref)) return; // not loaded here: nothing in memory
    const rpc = this.servers.get(account.id)?.current; // C4: the open connection only – never a (re)start for this
    if (!rpc) return;
    // Live test L3: its background terminals (code mode's exec_command with a yield) outlive a stopped turn and the
    // unsubscribe – nobody resumes a released split, so what it started ends with it (dropThread).
    await dropThread(rpc, ref);
  }

  /**
   * Live test C4: the person's "Stop all work" (agents/work-stop.ts) – every background command a loaded thread left running
   * ends (`thread/backgroundTerminals/clean` per thread, also those of finished turns: an emergency brake keeps nothing
   * running). Only running servers; never starts or restarts one. Resolves to the threads Codex cleaned; refusals are ignored.
   */
  async stopBackground(): Promise<number> {
    const cleaned = await Promise.all([...this.loaded].flatMap(([accountId, threads]) => {
      const rpc = this.servers.get(accountId)?.current;
      return rpc ? [...threads.keys()].map((ref) => rpc.request('thread/backgroundTerminals/clean', { threadId: ref }, 5_000).then(() => true, () => false)) : [];
    }));
    return cleaned.filter(Boolean).length;
  }

  /** LEAN: this account's app-server is up – a helper thread starts in well under a second instead of after a process start. */
  warm(account: Account): boolean {
    return this.servers.get(account.id)?.running === true;
  }

  /**
   * LEAN: starts this account's app-server ahead of a likely helper call: spawn, initialize and one lean
   * ephemeral thread without a turn (a fresh server's first thread pays Codex's own start work – no
   * model call, nothing in the history), unloaded right away. A running server is left as it is; the
   * started one idles out like any other (10 min without turns). Concurrent calls share one start.
   */
  prewarm(account: Account): Promise<void> {
    const pending = this.warming.get(account.id);
    if (pending) return pending;
    if (this.warm(account)) return Promise.resolve();
    const work = (async () => {
      const rpc = await this.server(account).rpc();
      const started = await startHelperThread(rpc, await this.settings({ cwd: this.deps.cwd }));
      const id = str(started?.thread?.id);
      if (id) await rpc.request('thread/unsubscribe', { threadId: id }).catch(() => undefined);
    })().finally(() => this.warming.delete(account.id));
    this.warming.set(account.id, work);
    return work;
  }

  async realtime(account: Account): Promise<RealtimeLink> { const server = this.server(account); const rpc = await server.rpc(); return { request: (method, params, ms) => rpc.request(method, params, ms), hold: () => server.beginTurn() }; } // owner 07.11.2026: the account's server for a request of the plan's dictation (Engine.realtime)
  async dispose(): Promise<void> {
    await Promise.all([this.trust.settled(), ...[...this.servers.values()].map((server) => server.dispose())]);
    this.servers.clear();
    this.loaded.clear();
  }
}

// Codex keeps a command the model sent to the background (exec_command with a yield) running past its turn, an interrupt and an
// unsubscribe – until the app-server ends (live tests L3, C4). So a thread nobody resumes (a released split, a helper thread) first
// cleans its background terminals (`thread/backgroundTerminals/clean`, experimental API), then leaves; refusals are ignored.
// Owns: dropping a thread with its background commands. Never: ends a command of a thread that is still in use.
const RPC_MS = 5_000;

/** A thread nobody resumes leaves the server: its stopped turn ends first (an unsubscribed one would tell no end), then its commands. */
export async function dropThread(rpc: RpcClient, threadId: string): Promise<void> {
  await stoppedTurn(rpc, threadId);
  await rpc.request('thread/backgroundTerminals/clean', { threadId }, RPC_MS).catch(() => undefined);
  await rpc.request('thread/unsubscribe', { threadId }).catch(() => undefined);
}

// B-044 Codex banked resets on the app server (split from engine.ts): one call of
// `account/rateLimitResetCredit/consume` {idempotencyKey, creditId?} → {outcome} (generated schema of
// codex-cli 0.162; no creditId = the provider picks the next available credit). The key names one
// attempt – accounts/resets.ts keeps and reuses it on a retry. A Codex without the method refuses
// plainly ('unavailable': nothing was redeemed); any other failure (a timeout, an error answer)
// throws as it came, because the effect is then unknown.
// Owns: this request and its refusal. Never: makes up a key, retries, or reads the limits itself.
/** JSON-RPC "method not found". */
const NO_METHOD = -32601;

/** The provider's outcome as sent (accounts/resets.ts checks it). */
export async function consumeResetCredit(rpc: Pick<RpcClient, 'request'>, idempotencyKey: string, creditId?: string): Promise<unknown> {
  try {
    const answer = await rpc.request('account/rateLimitResetCredit/consume', { idempotencyKey, ...(creditId ? { creditId } : {}) }, 60_000);
    return isRecord(answer) ? answer.outcome : undefined;
  } catch (error) {
    if (error instanceof RpcError && (error.rpcCode === NO_METHOD || /method not found|unknown variant/i.test(error.message))) {
      throw new WorkforceError('unavailable', 'This Codex version cannot use resets. Update Codex, then try again.');
    }
    throw error;
  }
}
