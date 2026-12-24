// Claude Code engine: one `claude -p` stream-json process per active turn.
// Owns: command line (session id/resume, model, effort, system prompt, MCP hub config,
// bypassPermissions), limits, the reported context window and the answer (every main-thread text block, parser.answer()).
// turns.ts runs a turn's process: the stream → events mapping, interrupt/steer through stdin (a turn with
// steered lines ends its input at the first result and waits for their answers or the CLI's end). B-080: while the CLI's own
// background work runs (stream.ts state.background) a successful result ends nothing and the input stays open – the turn
// ends at the first result after it, as in Claude Code, or at an error result (a limit, an outage); setModel (control_request set_model; no effort inside a turn –
// FIXES-3 C1: the turn's 'model' event comes when a request runs on the new model, so a run names the model of its requests); a fresh
// --session-id is announced at its system/init ('session'). A session Claude Code cannot find any more is reported as ended
// (details.rebase): the executor renews it (compaction + new session with the full projection).
// Claude Code keeps a session per working folder: one this process ran in another folder (e.g. before a task worktree) is renewed before the CLI starts, quietly (details.folder, like Codex).
// Models: the CLI's own list from the status probe (`initialize`, cached 5 min per account, see
// models.ts) with the context windows `result.modelUsage` reported in this account's turns; the
// last good list when a probe does not answer (and an error, so the catalog keeps its listing,
// when there is none yet); CLAUDE_MODELS when the CLI is missing or cannot list models. A newer model Autark knows and the CLI
// does not name is listed once the account answered on it (tries.ts, 24.12.2026). A 1M
// variant's catalog id `<id>-1m` runs as `--model <id>[1m]` (cliModel).
//
// Agent turns run with `--permission-mode bypassPermissions`: Claude Code never asks before its own tools. B-085: an agent turn's env names its agent (AUTARK_AGENT, wf-shim.ts asAgent).
// Sicher-Runde 19.11.2026: in Secure mode (services.security) an agent turn runs `default` with its prompts sent to us and answered by the gate (permissions.ts).
// B-083 (owner 09.11.): Claude Code always thinks, and thinking is never turned off for a temperature – its turns send none (older Claude models take one only without thinking, the newer ones none).
// Login guard 03.11.: a turn's CLI is never hard-killed when the turn ends or is stopped (it may be saving a refreshed
// sign-in): its stdin closes and it ends by itself; its tree is killed only after the grace (CLAUDE_EXIT_GRACE_MS). A
// stopped turn still returns after 3 s at the latest; what the CLI prints after the turn returned is dropped.
//
// Project config: a turn runs with cwd = the workspace (file tools work there as usual) but loads
// only the account's user settings (`--setting-sources user`, USER_SETTINGS_ONLY in status.ts) and
// only our MCP config (`--strict-mcp-config` in both branches); the prompt and MCP files live in temp.
// The CLI's own cron scheduler is off (NO_CLI_CRON: no prompts from `.claude/scheduled_tasks.json`).
// A turn without the hub and without tools (the runtime's helper turns) passes `--no-session-persistence` like the status
// probe (no transcript on disk); promptArgs gives it no built-in tool (`--tools ''`), so Claude Code's own tools – also those that never prompt – are off.
//
// Agent turns ask for summarized thinking (`--thinking-display summarized`, 2.1.303 on) so reasoning can be shown.
// B-049 F2 (lean.ts): every turn runs with our stable system prompt only (`--system-prompt-file`), no skills/slash commands,
// no hooks, no CLAUDE.md/auto memory/git workflow text; an agent turn keeps the built-in execution core and the hub's tools
// upfront, a helper turn no built-in tool (`--json-schema` keeps its answer tool). The live context is the first block of
// every turn's user message (shared.ts contextText), on a new session as on a resumed one.
// B-057: fork() reserves a split's forked session; its first turn adds `--resume <parent> --fork-session
// --session-id <new>` (a pending fork is the one piece of session state a restart loses: that turn then renews).
// KI-Runde 17.11.2026 (kept.ts): a helper turn with `keep` – a call's voice – runs in one process kept for the call: the
// call's start (keepOpen) or its first line starts it (no transcript on disk), each later line with its ref is one more
// user message there, a ref whose process is gone answers 'conflict', and unload() at the call's end lets it end by itself.
// 18.12.2026 (bodies.ts): a turn that is recorded for the context view has the CLI write its request bodies into a temp folder of
// its own; they are read while it runs and go with it.
// 19.12.2026 (history.ts): a fresh session's earlier chat turns come in as a transcript of our own in the temp folder, forked into the
// new session (`--resume <file> --fork-session`); a CLI that cannot read it gets the same turns as text in the first message.
// 0.3.19 (managed-session.ts): a session resumes natively only while ManagedSessions trusts it – an own turn marks it pending at
// its start and seals its transcript at its end (so does a fork's first turn); else it is renewed (details.rebase).
// Never: reads CLAUDE_CONFIG_DIR files or tokens but the transcript of a session the app created (its size and tail hash, for the
// mark), writes there, or deletes there anything but a session of ours nothing resumes (stale.ts) and what the person purges
// (purge.ts); passes API keys in the env (they would silently override the user's subscription login); keeps session state a restart would lose;
// never lets project-level config in the workspace (.claude/settings*.json, .mcp.json, project
// skills/agents/commands) add permissions, hooks, plugins or MCP servers to a turn.

import { ManagedSessions, LEGACY_SESSION, type ManagedPathStore } from '../managed-session.ts';
import { homedir } from 'node:os';
import * as path from 'node:path';
import type { Account, Effort, EngineId } from '../../../shared/model/providers.ts';
import type { AccountCheck, Engine, EngineCaps, EngineEvent, EngineForkInput, EngineForkResult, EngineModel, EngineTurnInput, EngineTurnResult, KeepOpenInput, StaleSession } from '../types.ts';
import type { Supervisor } from '../../system/supervisor.ts';
import type { Executable, ExecutableFinder } from '../../accounts/executables.ts';
import { CLAUDE_EXIT_GRACE_MS, runCli } from '../../accounts/cli.ts';
import { ClaudeStatus } from './status.ts';
import type { ClaudeStreamParser } from './stream.ts';
import { claudeModels, cliModel, rememberWindows } from './models.ts';
import { ClaudeTries, type TriesHost } from './tries.ts';
import { ERR, HUB_SERVER, contextText, earlierText, fileLine, sameFolder, declinedError, standingText, unheardLine } from '../shared.ts';
import { ClaudeForks } from './forks.ts';
import { claudeHistory } from './history.ts';
import { purgeHistories } from './purge.ts';
import { claudeDown, providerDownMessage } from '../provider-outage.ts';
import { billingError } from '../billing.ts';
import { findTranscript, nodeFiles, type FileOps } from './files.ts';
import { deleteStale } from './stale.ts';
import { AGENT_ARGS, AGENT_ENV, CORE_TOOLS, CliFlags, FIRST_HELP_MS, LEAN_ENV, NO_HUB, baseArgs, bodiesEnv, hubConfig, promptArgs } from './lean.ts';
import { RequestBodies } from './bodies.ts';
import { asAgent } from '../wf-shim.ts';
import { withOwnTemp } from '../temp-env.ts';
import { ClaudeKept, KEPT_GONE } from './kept.ts';
import { ClaudeTurns, type Attempt } from './turns.ts';
import { openTurn, secureTurn } from './permissions.ts';
import { gateNote, secureService, type SecurityLookup } from '../codex/native-gate.ts';
import { addAppNote } from '../../agents/app-notes.ts';

export { CLAUDE_MODELS } from './models.ts';

/** Claude Code's answer to --resume with an id it no longer has (2.1.303: `errors: ["No conversation found with session ID: …"]`, verified live 23.10.),
 *  and since 2.1.341 to a session begun under another sign-in – nothing sent, a new session goes on (texts read from claude.exe 2.1.348, 16.12.). */
const MISSING_SESSION = /no conversation found|session .*not found|session belongs to another account|session can.t continue on your current sign-in|different organization, workspace, or account from the one this session began on/i;
// 16.12.2026 (claudeissues 34120): one item in the transcript the API refuses on every resume – an image too large, a thinking
// block it no longer accepts – poisons the session; it is renewed like a lost one (turn.ts: once, before any tool, no loop).
const POISONED = /image exceeds|image dimensions exceed|could not process image|signature`? in `?thinking`? block|redacted_thinking`? blocks? .{0,80}cannot be modified/i;
/** Session folders remembered per process (the oldest is dropped beyond this). */
const MAX_FOLDERS = 500;

export interface ClaudeEngineDeps {
  supervisor: Supervisor;
  finder: ExecutableFinder;
  tempDir: string;
  now?: () => number;
  files?: FileOps;
  env?: NodeJS.ProcessEnv;
  uuid?: () => string;
  /** Login guard 03.11.: how long an ended or stopped CLI may take to exit by itself before its tree is killed (CLAUDE_EXIT_GRACE_MS). */
  graceMs?: number;
  lateLineMs?: number; // turns.ts LATE_LINE_MS (tests)
  lifecycle?: (message: string, data: Record<string, unknown>) => void;
  /** Sicher-Runde 19.11.2026: services.security – in Secure mode an agent turn's permission prompts go through its gate (permissions.ts). */
  security?: SecurityLookup;
  /** 0.3.19: the persistent managed-shell marks (managed-path.ts); none: process memory only. */
  managed?: ManagedPathStore;
  /** 2.1.101: this runtime runs in a phone, where Claude Code refuses `bypassPermissions` (permissions.ts openTurn). */
  onPhone?: boolean;
  /** 24.12.2026: models newer than the CLI names are asked for on the account (tries.ts); without it (test profile, demo) never. */
  tries?: TriesHost;
}

/** A result the CLI marked as an error. B-059 #184: the API overloaded or unreachable is an outage of the account (provider-outage.ts). */
const failure = (s: ClaudeStreamParser['state']) => claudeDown(s.assistantError, s.errorText) ? ERR.unavailable(providerDownMessage('Anthropic')) : ERR.failed();

export class ClaudeEngine implements Engine {
  readonly id: EngineId = 'claude';
  readonly caps: EngineCaps = { sessions: true, dynamicTools: false, mcp: true, images: true, rebase: true, structured: true, ownTools: true, fork: true, history: true };
  private readonly deps: ClaudeEngineDeps;
  private readonly files: FileOps;
  private readonly now: () => number;
  private readonly uuid: () => string;
  private readonly status: ClaudeStatus;
  private readonly tries?: ClaudeTries; // newer models than the CLI names (tries.ts)
  private readonly windows = new Map<string, Map<string, number>>(); // account id → model → window from modelUsage
  private readonly noEffort = new Set<string>(); // models the CLI lists without effort support (no --effort)
  private readonly folders = new Map<string, string>(); // session id → the folder its turns ran in (this process)
  /** Wave 2: account id → its running `claude purge`; a turn of that account starts only after it. */
  private readonly purging = new Map<string, Promise<unknown>>();
  private readonly forks: ClaudeForks; // B-057: pending forks (forks.ts)
  private readonly kept: ClaudeKept; // KI-Runde 17.11.2026: the processes kept for calls' voices (kept.ts)
  private readonly turns: ClaudeTurns; // the running turns' processes (turns.ts)
  private cli?: CliFlags; // the flags the Claude Code last started takes (lean.ts); none after it changed
  private readonly trust: ManagedSessions; // 0.3.19: which sessions resume natively

  constructor(deps: ClaudeEngineDeps) {
    this.deps = deps;
    this.files = deps.files ?? nodeFiles;
    this.now = deps.now ?? Date.now;
    this.uuid = deps.uuid ?? (() => crypto.randomUUID());
    this.forks = new ClaudeForks({ files: this.files, uuid: this.uuid });
    this.status = new ClaudeStatus({ supervisor: deps.supervisor, tempDir: deps.tempDir, now: this.now, env: deps.env, graceMs: deps.graceMs });
    if (deps.tries) this.tries = new ClaudeTries({ ...deps.tries, supervisor: deps.supervisor, tempDir: deps.tempDir, now: this.now, graceMs: deps.graceMs ?? CLAUDE_EXIT_GRACE_MS, envFor: (account) => this.status.envFor(account) });
    this.kept = new ClaudeKept({ supervisor: deps.supervisor, graceMs: deps.graceMs ?? CLAUDE_EXIT_GRACE_MS, now: this.now });
    this.trust = new ManagedSessions({ engine: this, store: deps.managed, locate: (account, ref) => this.transcriptOf(account, ref) });
    this.turns = new ClaudeTurns({ supervisor: deps.supervisor, graceMs: deps.graceMs, lateLineMs: deps.lateLineMs, now: this.now, uuid: this.uuid, noEffort: this.noEffort, purging: this.purging, lifecycle: deps.lifecycle });
  }

  async listModels(account: Account): Promise<EngineModel[]> {
    const exe = account.state === 'needs_login' ? null : await this.deps.finder.find('claude');
    const probe = exe ? await this.status.probe(exe, account) : undefined;
    // No answer and no earlier list: the static list would drop the CLI's own models (1M variants,
    // legacy ids) and add ones the plan may lack – the catalog keeps its previous listing instead.
    if (probe?.failed && !probe.init) throw new Error('Claude Code did not answer the model list.');
    const windows = this.windows.get(account.id);
    const named = claudeModels(probe?.init, windows);
    const models = exe && probe && !probe.failed && this.tries ? this.tries.extend(exe, account, probe.usage.limits, named, windows) : named;
    for (const m of models) {
      if (m.efforts.length) this.noEffort.delete(m.model);
      else this.noEffort.add(m.model);
    }
    return models;
  }

  async checkAccount(account: Account, options: { background?: boolean } = {}): Promise<AccountCheck> {
    const exe = await this.deps.finder.find('claude');
    if (!exe) return { state: 'error', message: 'Claude Code is not installed.', missing: true };
    try { return await this.status.check(exe, account, { background: options.background === true }); }
    catch { return { state: 'error', message: 'Claude Code did not answer the account check.' }; }
  }

  /** The CLI's `--help` (lean.ts CliFlags); one that did not come whole is no answer. */
  private async help(exe: Executable, account: Account, timeoutMs: number): Promise<string> {
    const help = await runCli(this.deps.supervisor, exe, ['--help'], { env: this.status.envFor(account), cwd: this.deps.tempDir, timeoutMs, owner: 'claude-help' });
    if (help.timedOut || help.code !== 0) throw new Error('claude --help did not answer');
    return help.stdout;
  }

  /** A line steered into the running turn (turns.ts). */
  readonly steerConfirms = true;
  steer(runId: string, text: string, taken?: () => void): Promise<boolean> { return this.turns.steer(runId, text, taken); }

  /** B-080 (model.set now): the running turn takes `model` from its next request (turns.ts). */
  setModel(runId: string, model: string, effort: Effort): Promise<boolean> { return this.turns.setModel(runId, model, effort); }

  async run(input: EngineTurnInput): Promise<EngineTurnResult> {
    if (input.keep && !input.mcp && input.tools.length === 0) return this.runTurn(input, true);
    return this.turns.preparing(input, () => this.runTurn(input, false));
  }

  private async runTurn(input: EngineTurnInput, kept: boolean, plain = false): Promise<EngineTurnResult> {
    if (!kept && input.session && !(await this.trust.trusted(input.account, input.session.ref))) return { text: '', stop: 'error', error: ERR.rebase(LEGACY_SESSION) };
    if (!kept) await this.files.mkdir(this.deps.tempDir);
    const exe = await this.deps.finder.find('claude');
    if (!exe) return { text: '', stop: 'error', error: ERR.unavailable('Claude Code is not installed.') };
    if (kept) return this.keptTurn(exe, input);
    const resume = input.session?.ref;
    const ranIn = resume ? this.folders.get(resume) : undefined;
    if (ranIn !== undefined && !sameFolder(ranIn, input.cwd)) return { text: '', stop: 'error', error: ERR.folder('Claude Code') };
    const generation = input.session?.generation ?? 1;
    const sessionId = resume ?? this.uuid();
    // B-057: a fork's first turn resumes its parent.
    const target = resume ? this.forks.target(resume) : undefined;
    const agentTurn = Boolean(input.mcp || input.tools.length);
    const cli = this.cli = CliFlags.of(exe, this.cli); // no await since the lookup; this turn's own to its end, whatever changes meanwhile
    if (agentTurn && (plain ? input.signal.aborted : !(await cli.first(() => this.help(exe, input.account, FIRST_HELP_MS), input.signal)))) return { text: '', stop: 'interrupted', error: ERR.cancelled() }; // nothing written, no session marked
    const flags = agentTurn && !plain ? cli.args() : []; // summarized thinking, and compaction near the run ceiling where the CLI can (lean.ts)
    const base = path.join(this.deps.tempDir, `claude-${input.runId}-${this.uuid().slice(0, 8)}`);
    const promptFile = input.system.stable ? `${base}.prompt.md` : undefined; // none: a helper turn on Claude Code's own prompt
    const mcpFile = `${base}.mcp.json`;
    const { transcript, rest } = claudeHistory(resume ? [] : input.earlier ?? [], { cwd: input.cwd, uuid: this.uuid, now: this.now });
    const historyFile = transcript ? `${base}.history.jsonl` : undefined;
    const temp = [promptFile, historyFile, input.mcp ? mcpFile : undefined].filter((file): file is string => Boolean(file));
    const bodies = input.onRequest ? new RequestBodies(this.files, `${base}.bodies`, agentTurn, input.onRequest) : undefined;
    // Sicher-Runde 19.11.2026: an agent turn in Secure mode asks the gate (permissions.ts); Trust mode keeps bypassPermissions.
    const security = input.mcp ? secureService(this.deps.security) : undefined;
    const secure = security ? secureTurn(security, { agentId: input.agentId, runId: input.runId }, undefined, (note, summary) => { addAppNote(input.runId, gateNote(note, summary)); }) : input.mcp && this.deps.onPhone ? openTurn() : undefined; // 11.12.2026: a step that waited too, told as an app note (CEO 19.12.2026)
    let ran: Attempt;
    try {
      // The stable prompt only: Claude Code replays a session's first system prompt on resume, and all sessions of an agent share it in the cache.
      if (promptFile) await this.files.writeFile(promptFile, input.system.stable);
      const args = [...exe.prefixArgs, ...baseArgs(input.model, input.effort, this.noEffort), '--replay-user-messages', ...promptArgs(promptFile, agentTurn ? CORE_TOOLS : [], secure?.settings), ...flags];
      if (input.mcp) {
        // File (0600, deleted after the turn) instead of argv: argv is visible to other processes.
        await this.files.writeFile(mcpFile, hubConfig(input.mcp));
        args.push('--mcp-config', mcpFile, '--strict-mcp-config', ...(secure?.args ?? ['--permission-mode', 'bypassPermissions']));
      } else {
        args.push(...NO_HUB);
        // A runtime helper turn (decision, verifier, compaction) never resumes, so Claude Code keeps no transcript of it (the prompt may hold outside content).
        if (input.tools.length === 0 && !resume) args.push('--no-session-persistence');
      }
      if (input.outputSchema) args.push('--json-schema', JSON.stringify(input.outputSchema));
      if (historyFile) await this.files.writeFile(historyFile, transcript!);
      args.push(...(target ? ['--resume', target.resume, ...(target.fork ? ['--fork-session', '--session-id', target.fork] : [])]
        : [...(historyFile ? ['--resume', historyFile, '--fork-session'] : []), '--session-id', sessionId]));
      const content = [...rest.map(({ text }) => ({ type: 'text', text })), ...await this.content(input)];
      if (bodies) await this.files.mkdir(bodies.dir).catch(() => {});
      const plain = asAgent({ ...this.status.envFor(input.account), ...LEAN_ENV, ...(agentTurn ? AGENT_ENV : {}), ...(bodies ? bodiesEnv(bodies.dir) : {}) }, agentTurn ? input.agentId : undefined); // B-085: its wf writes as the agent; AGENT_ENV: a one-hour cache for an agent's session
      const env = security ? withOwnTemp(plain, this.deps.tempDir) : plain; // 25.11.2026: Secure mode's own temp folder (temp-env.ts)
      const fresh = !resume && agentTurn ? { ref: sessionId, generation } : undefined; // B-080: announced at the CLI's system/init
      if (fresh || resume) this.trust.opened(input.account, fresh?.ref ?? resume!); // pending until the turn's end seals it
      const before = input.earlier?.slice(0, input.earlier.length - rest.length); // the rest stands in the first message: the record has it there only
      // The CLI has read the transcript once it names its session (without a readable file it sends no init): it goes then, so a crash leaves none.
      const onEvent = historyFile ? (event: EngineEvent) => { if (event.type === 'session') void this.files.rm(historyFile).catch(() => {}); input.onEvent(event); } : input.onEvent;
      ran = await this.turns.attempt(exe.command, args, env, { ...input, earlier: before, onEvent }, content, fresh, secure, bodies);
    } finally {
      await bodies?.remove();
      for (const file of temp) await this.files.rm(file).catch(() => {});
    }
    const { parser, broken, interrupted } = ran;
    const s = parser.state;
    // It ended without a line under flags not every Claude Code takes (replaced a moment ago, not noticed yet): once more without them.
    if (flags.length && !ran.started && !broken && !interrupted && !input.signal.aborted) { if (this.cli === cli) this.cli = undefined; return this.runTurn(input, false, true); }
    // No model call ran and the CLI could not take the transcript: the same turns as text, once, in a session of its own.
    if (historyFile && !interrupted && !input.signal.aborted && s.modelCalls === 0 && !this.refused(parser) && (!ran.started || MISSING_SESSION.test(s.errorText ?? ''))) {
      return this.runTurn({ ...input, earlier: [{ role: 'user', text: earlierText(input.earlier!) }] }, false, plain);
    }
    this.forks.settle(resume, s.sessionId, s.done && !broken); // B-057: a fork the CLI took is no longer pending
    cli.seen(s.version, flags.includes(AGENT_ARGS[0]!), () => this.help(exe, input.account, 30_000));
    this.rememberWindows(input.account.id, s.contextWindows);
    const result: EngineTurnResult = {
      text: parser.answer(), stop: 'done', usage: s.usage, contextTokens: s.contextTokens,
      contextWindow: parser.contextWindow(cliModel(ran.model)), session: { ref: s.sessionId ?? sessionId, generation },
    };
    if (ran.started && (agentTurn || resume) && result.session) void this.trust.sealed(input.account, result.session.ref, s.version);
    if (input.outputSchema && s.structured !== undefined) result.structured = s.structured;
    if (s.compacted) result.compacted = true; // B-049 F6: the next turn sends every volatile section again
    if (input.mcp || input.tools.length || resume) this.ranIn(result.session!.ref, input.cwd); // helper turns keep no session
    if (interrupted || input.signal.aborted) return { ...result, stop: 'interrupted', error: ERR.cancelled() };
    const refused = this.refused(parser);
    if (refused) return { ...result, ...refused };
    if (!ran.started && !broken) return { ...result, stop: 'error', error: ERR.unavailable('Claude Code ended before it began the turn – this Claude Code may be older than Autark needs; updating it fixes that.') };
    if (!s.done || broken) return { ...result, stop: 'error', error: ERR.unavailable('Claude Code stopped unexpectedly.') };
    if (s.isError) {
      if (resume && (MISSING_SESSION.test(s.errorText ?? '') || POISONED.test(s.errorText ?? ''))) {
        this.folders.delete(resume);
        return { ...result, session: undefined, stop: 'error', error: ERR.rebase('Claude Code could not resume this session.') };
      }
      // 19.11.2026 (Vera, company-2: Sonnet declined her history six turns in a row, each renewal on the same model): the model's
      // safeguards declined – a model outage, never the account's (details.local: no cooling); turn.ts leaves this model out of the turn.
      if (parser.declined()) return { ...result, session: undefined, stop: 'error', error: declinedError(parser.declinedCategory()) };
      return { ...result, stop: 'error', error: failure(s) };
    }
    return result;
  }

  /** The account itself refused: its limit, a payment problem of the plan (06.12.2026) or no sign-in. */
  private refused(parser: ClaudeStreamParser): Pick<EngineTurnResult, 'stop' | 'error'> | undefined {
    const s = parser.state;
    if (parser.limited()) return { stop: 'limit', error: ERR.limit(s.resetsAt ? Math.max(0, s.resetsAt - this.now()) : undefined) };
    if (parser.billing()) return { stop: 'error', error: billingError('Anthropic', s.errorText || s.text) };
    if (parser.signedOut()) return { stop: 'error', error: ERR.unavailable('Claude Code is not signed in for this account.') };
    return undefined;
  }

  /**
   * KI-Runde 17.11.2026 (kept.ts): one line of a call's voice. A ref whose process still runs takes the line as one more
   * user message; a ref whose process is gone (it idled out, ended or was let go after a stop) answers 'conflict' and starts
   * nothing, so the caller says the line again with the call so far in front. Without a ref a new process starts as a
   * helper turn does (our prompt only, no tools, nothing on disk), and its session id is the ref the next line brings.
   */
  private async keptTurn(exe: Executable, input: EngineTurnInput): Promise<EngineTurnResult> {
    let ref = input.session?.ref;
    if (ref && !this.kept.has(ref)) return { text: '', stop: 'error', error: KEPT_GONE };
    ref ??= await this.startKept(exe, input);
    const emit = (event: EngineEvent) => { try { input.onEvent(event); } catch { /* isolate */ } };
    const line = await this.kept.say(ref, await this.content(input), emit, input.signal, input.beforeDispatch);
    const s = line.parser.state;
    this.rememberWindows(input.account.id, s.contextWindows);
    const result: EngineTurnResult = { text: line.parser.answer(), stop: 'done', usage: s.usage, contextTokens: s.contextTokens, session: { ref, generation: input.session?.generation ?? 1 } };
    if (input.outputSchema && s.structured !== undefined) result.structured = s.structured; // 03.12.2026: the call gate's lines have an answer form
    if (line.interrupted || input.signal.aborted) return { ...result, stop: 'interrupted', error: ERR.cancelled() };
    const refused = this.refused(line.parser);
    if (refused) { this.kept.close(ref); return { ...result, ...refused }; }
    // A process that ended under a line it had from an earlier one is gone like an idled one; one that never answered could not start.
    if (line.broken) { this.kept.close(ref); return { ...result, stop: 'error', error: input.session ? KEPT_GONE : ERR.unavailable('Claude Code stopped unexpectedly.') }; }
    if (s.isError) return { ...result, stop: 'error', error: failure(s) };
    return result;
  }

  /** KI-Runde 17.11.2026 (decision 7.1): a call started – its voice's process starts before the first line and waits for it. */
  async keepOpen(input: KeepOpenInput): Promise<{ ref: string; generation: number }> {
    const exe = await this.deps.finder.find('claude');
    if (!exe) throw Object.assign(new Error('Claude Code is not installed.'), { code: 'unavailable' });
    return { ref: await this.startKept(exe, input), generation: 1 };
  }

  /**
   * A new kept process (kept.ts) as a helper turn starts (our prompt only, no tools, nothing on disk); its ref is its session id.
   * 03.12.2026: a kept conversation's answer form goes in at the start (Claude Code takes --json-schema once, for every result of
   * the process), and its prompt cache is asked for an hour like an agent session's – a kept conversation is read again on every
   * line.
   */
  private async startKept(exe: Executable, input: KeepOpenInput): Promise<string> {
    for (let purge = this.purging.get(input.account.id); purge; purge = this.purging.get(input.account.id)) await purge.catch(() => undefined);
    const ref = this.uuid();
    await this.files.mkdir(this.deps.tempDir);
    const promptFile = input.system.stable ? path.join(this.deps.tempDir, `claude-kept-${ref.slice(0, 8)}.prompt.md`) : undefined;
    if (promptFile) await this.files.writeFile(promptFile, input.system.stable);
    const args = [...exe.prefixArgs, ...baseArgs(input.model, input.effort, this.noEffort), ...promptArgs(promptFile, []), ...NO_HUB, '--no-session-persistence', '--session-id', ref,
      ...(input.outputSchema ? ['--json-schema', JSON.stringify(input.outputSchema)] : [])];
    // the CLI has read the prompt file once its first line ended (or it ended)
    const read = promptFile ? () => { void this.files.rm(promptFile).catch(() => {}); } : undefined;
    this.kept.start(ref, input.account.id, { command: exe.command, args, cwd: input.cwd, env: asAgent({ ...this.status.envFor(input.account), ...LEAN_ENV, ...AGENT_ENV }, undefined) }, read);
    return ref;
  }

  /** KI-Runde 17.11.2026: the call ended – its voice's kept process ends by itself (kept.ts). */
  async unload(_account: Account, ref: string): Promise<void> { this.kept.close(ref); }

  /** 08.12.2026 memory relief: kept processes that run nothing end (kept.ts closeIdle); a running turn is never touched. */
  async releaseIdle(): Promise<number> { return this.kept.closeIdle(); }

  /**
   * 22.12.2026 (engines/cli-update.ts): Claude Code changed – no probe of the old program answers the next listing, and kept
   * processes without a running line end (their call's next line starts on the new one: KEPT_GONE); every turn is a process of
   * its own and starts from the finder's new pick anyway.
   */
  async cliChanged(): Promise<void> {
    this.status.forget();
    this.tries?.forget();
    this.cli = undefined;
    this.kept.closeIdle(0);
  }

  /** B-057: reserves a forked session of the parent; its first turn resumes the parent with --fork-session. */
  async fork(input: EngineForkInput): Promise<EngineForkResult> {
    if (!(await this.trust.trusted(input.account, input.parentRef))) throw new Error(LEGACY_SESSION);
    const result = await this.forks.fork(input, this.folders.get(input.parentRef));
    this.trust.opened(input.account, result.ref); // no transcript before its first turn: pending (a restart renews it, as the pending fork)
    return result;
  }

  /** 0.3.19 (managed-session.ts): whether `ref` may resume natively. */
  managedResume(account: Account, ref: string): Promise<boolean> { return this.trust.trusted(account, ref); }

  /** Deletes a session nothing resumes any more (agents/session-sweep.ts, stale.ts); without `stale`, or in a home that is not the app's own, never. */
  async deleteSession(account: Account, ref: string, stale?: StaleSession): Promise<'deleted' | 'missing' | 'kept'> {
    if (!stale || !account.home || account.detected) return 'kept';
    const outcome = await deleteStale(this.files, account.home, ref, stale, () => this.forks.reads(ref));
    if (outcome !== 'kept') { this.trust.forget(account, ref); this.folders.delete(ref); }
    return outcome;
  }

  /** The transcript a session resumes from, in the account's home (the managed-shell mark, managed-session.ts). */
  private transcriptOf(account: Account, ref: string): Promise<string | undefined> {
    const home = account.home ?? this.deps.env?.CLAUDE_CONFIG_DIR ?? process.env.CLAUDE_CONFIG_DIR ?? path.join(homedir(), '.claude');
    return findTranscript(this.files, home, ref);
  }

  /** Remembers the folder of a session's turn (at most MAX_FOLDERS sessions, the oldest go first). */
  private ranIn(sessionId: string, cwd: string): void {
    this.folders.delete(sessionId);
    this.folders.set(sessionId, cwd);
    if (this.folders.size > MAX_FOLDERS) this.folders.delete(this.folders.keys().next().value!);
  }

  private rememberWindows(accountId: string, reported: Record<string, number>): void {
    if (!Object.keys(reported).length) return;
    let windows = this.windows.get(accountId);
    if (!windows) this.windows.set(accountId, windows = new Map());
    rememberWindows(windows, reported);
  }

  /**
   * The user message: a standing update first, marked as the system's (shared.ts standingText – Claude Code's stream-json input
   * takes only user lines: 2.1.352 answers a role "system" with "Expected message role 'user', got 'system'" and drops a line of
   * type "system", tried 20.12.2026), then the live context block, then the turn's input (text, images, files).
   */
  private async content(input: EngineTurnInput): Promise<Array<Record<string, unknown>>> {
    const out: Array<Record<string, unknown>> = [];
    const standing = standingText(input.system.standing);
    if (standing) out.push({ type: 'text', text: standing });
    const context = contextText(input.system.volatile);
    if (context) out.push({ type: 'text', text: context });
    for (const item of input.input) {
      if (item.type === 'text') out.push({ type: 'text', text: item.text });
      else if (item.type === 'image') {
        try {
          const data = Buffer.from(await this.files.readFile(item.path)).toString('base64');
          out.push({ type: 'image', source: { type: 'base64', media_type: item.mime, data } });
        } catch { out.push({ type: 'text', text: `[image unavailable: ${path.basename(item.path)}]` }); }
      } else out.push({ type: 'text', text: item.type === 'audio' ? unheardLine(item) : fileLine(item) }); // 2.1.84: a recording with its words
    }
    if (!out.length) out.push({ type: 'text', text: '(continue)' });
    return out;
  }

  /**
   * Wave 2 (privacy): every session history of this account's home, through `claude purge --all --yes`
   * (purge.ts). The account is held from this call on (set before the first await): a turn of it waits
   * until the purge ended, so it never resumes or writes a transcript the purge is deleting.
   */
  purgeHistories(account: Account): Promise<{ purged: boolean; message?: string }> {
    if (this.purging.has(account.id)) return Promise.reject(Object.assign(new Error("Claude Code is already deleting this account's histories."), { code: 'conflict' }));
    this.kept.closeAll(account.id); // a call voice of this account ends with its histories; its next line opens a new one after the purge
    const job = (async () => {
      const exe = await this.deps.finder.find('claude');
      if (!exe) throw Object.assign(new Error('Claude Code is not installed.'), { code: 'unavailable' });
      return purgeHistories(this.deps.supervisor, exe, account, this.status.envFor(account), this.deps.tempDir);
    })().finally(() => {
      this.purging.delete(account.id);
      this.folders.clear();
    });
    this.purging.set(account.id, job);
    return job;
  }

  async dispose(): Promise<void> {
    this.kept.closeAll();
    await Promise.all([this.turns.dispose(), this.trust.settled()]);
  }
}
