// One long-lived `codex app-server --listen stdio://` per account home (CODEX_HOME – an Autark-owned folder per account,
// accounts/cli-homes.ts, so nothing of the person's own Codex set-up reaches an agent). It starts with the computer/browser
// features off (our guarded tools replace them) and isolation.ts's server-wide config, in `cwd`, an empty folder no turn
// works in. Its env is the agents' env (engines/wf-shim.ts) with Codex's own rg and, on Windows, PowerShell 7 for its shells.
// It restarts between turns – never during one – when another codex.exe is to run, when PowerShell 7 arrived after it
// started, or when its home's login file changed (a sign-in, a login from a linked PC or one taken again from the default
// home), so it always runs on the login that is there.
// R63 (03.12.2026: "too many active cells" for hours – the code-mode host's cells are per process, and under steady load
// no moment without a turn came): recycle() restarts it between turns, or after RECYCLE_GRACE_MS anyway – its turns then
// end as a closed connection ('unavailable') and run again on the new process; a full host fails every script of them too.
// Einfach-Runde 2 (30.11.2026, point 2): a reading (quota, model list – reading()) never makes a start/stop cycle. It uses the
// running process; without one, a process starts for that reading alone and ends right after it – its input closes and Codex
// exits by itself (killed only READING_GRACE_MS later, an info line) – unless work took it over meanwhile. Only work
// (rpc('work'): turns, forks, a reset, a dictation, a warm-up) arms the idle shutdown. Before, the monitor's read every
// 10 min started the server and the 10-min idle stop ended it 3 s before the next read: 603 of 615 cold starts in 4 days.
// Each process records its model requests for the context view (recording.ts); the recording goes with it.
// Owns: the process lease, the initialize handshake (and the Codex version its userAgent names), routing notifications and
// server requests to the thread that owns them, the account-level limits push, the end of a reading's own process and the
// idle shutdown after 10 min without turns. Never: reads CODEX_HOME files (only the login file's stamp) – the official CLI
// owns authentication.

import type { Supervisor, Lease } from '../../system/supervisor.ts';
import type { Executable, ExecutableFinder } from '../../accounts/executables.ts';
import { RpcClient, RpcError } from './rpc.ts';
import type { RpcNote } from '../line-rpc.ts';
import { SERVER_CONFIG, WORKSPACE_FEATURES } from './isolation.ts';
import { CodexRecording } from './recording.ts';
import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { loginFiles } from '../../accounts/cli-homes.ts';
import { folderKey, idleShutdown, letGo, str } from '../shared.ts';
import type { IdleStop } from '../../../shared/flow/lazy.ts';
import { pwshDir, withTools } from '../wf-shim.ts';
import { ENV_KEY_PROVIDERS, type Account } from '../../../shared/model/providers.ts';

// A plan may change login folder without changing id (accounts/address-home.ts). Let work in the old
// home finish and idle out normally, but never borrow its process, loaded threads or trust for the new home.
// Only an in-memory key: leases, marks and reports keep the real account id.
export function serverKey(account: Account): string { return account.home ? `${account.id}\0${folderKey(account.home)}` : account.id; }

export interface ThreadHandler {
  onNotification(note: RpcNote): void;
  onServerRequest(method: string, params: Record<string, unknown>): Promise<unknown>;
}

/** Features turned off because they bypass our own guarded tools (human-priority computer/browser control). */
const UNSAFE_FEATURES = ['computer_use', 'browser_use'];

/**
 * Env vars never handed to engine processes (keys stay in-process for HTTP engines only): every
 * provider key variable of the one env → provider table (PR5 ENV_KEY_PROVIDERS), OLLAMA_API_KEY included.
 * #28 (Autark-Plus), Grok Build: its older name of the xAI key, and the two variables that would put another
 * login in place of the one in the account's GROK_HOME (GROK_AUTH inline, GROK_AUTH_PATH another file).
 */
export const STRIPPED_ENV: readonly string[] = [...Object.keys(ENV_KEY_PROVIDERS), 'GROK_CODE_XAI_API_KEY', 'GROK_AUTH', 'GROK_AUTH_PATH'];

export function childEnv(base: NodeJS.ProcessEnv, extra: Record<string, string | undefined>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base };
  for (const key of STRIPPED_ENV) delete env[key];
  for (const [key, value] of Object.entries(extra)) if (value !== undefined) env[key] = value;
  return env;
}

export interface CodexServerOptions {
  key: string; // account id (lease owner)
  tempDir?: string; // the company's own temp folder, for the recording of a process (recording.ts); undefined: none
  home?: string; // CODEX_HOME (the account's own; undefined: the env's CODEX_HOME – tests only)
  /** Where the program is: asked at every start (11.12.2026: a program removed while the app runs is "not installed", not an old path that fails). */
  finder: Pick<ExecutableFinder, 'find'>;
  supervisor: Supervisor;
  cwd: string;
  version: string;
  env?: NodeJS.ProcessEnv;
  idleMs?: number;
  onLimits?: (params: Record<string, unknown>) => void;
  onExit?: () => void;
  /** A warning for the runtime log (the reason a connection closed). */
  log?: (message: string, data: Record<string, unknown>) => void;
  /** R63: how long recycle() waits for a moment without turns (tests). */
  recycleGraceMs?: number;
}

/** R63: how long a process to recycle waits for a moment without turns before it restarts during them. */
export const RECYCLE_GRACE_MS = 60_000;

/** How long a process started for a reading alone may take to exit after its input closed before its tree is killed. */
export const READING_GRACE_MS = 10_000;

/** A file's stamp ("<mtime>:<size>"), '' when it is missing or unreadable. */
export async function fileStamp(file: string): Promise<string> {
  try {
    const stat = await fsp.stat(file);
    return `${stat.mtimeMs}:${stat.size}`;
  } catch {
    return '';
  }
}

/** This codex.exe lost its helper (an update while it ran): the next process of every account starts from what this PC has now. */
export async function pickAgain(finder: Pick<ExecutableFinder, 'find'>, servers: Iterable<CodexServer>): Promise<void> {
  const executable = await finder.find('codex', { force: true }).catch(() => null);
  if (executable) for (const server of servers) server.picked(executable);
}

export class CodexServer {
  readonly key: string;
  private options: CodexServerOptions;
  private restartDue = false;
  private recycling: ReturnType<typeof setTimeout> | undefined; // R63: recycle()'s restart during turns
  private startedFrom: string | undefined; // the command of the running process (only to see whether another one is to run)
  private launchedWithoutPwsh = false; // started on Windows before PowerShell 7 was there
  private lease: Lease | undefined;
  private recording?: CodexRecording; // of the newest process
  private client: RpcClient | undefined;
  private starting: Promise<RpcClient> | undefined;
  private readonly threads = new Map<string, ThreadHandler>();
  private readonly idle: IdleStop;
  private loginStamp: string | undefined; // the home's login file when the process started
  /** A reading can outlive its connection. Each connection owns its count and stays quiet until work takes it over. */
  private readonly usage = new WeakMap<RpcClient, { readers: number; quiet: boolean }>();
  /** The Codex version from initialize's userAgent (undefined until a start, or when it names none). */
  cliVersion: string | undefined;

  constructor(options: CodexServerOptions) {
    this.options = options;
    this.key = options.key;
    this.idle = idleShutdown(options.idleMs, () => {
      // A read can outlast the idle deadline of a worker previously used for a turn.
      if (this.readers) this.idle.touch();
      else void this.dispose();
    });
  }

  get running(): boolean { return Boolean(this.client && !this.client.isClosed); }

  private get readers(): number { return this.client ? this.usage.get(this.client)!.readers : 0; }

  /** The open connection, if any – never starts or restarts the process (C4: "Stop all work" reaches only what runs). */
  get current(): RpcClient | undefined { return this.running ? this.client : undefined; }

  /** The connection; `work` (default) keeps the process for 10 min after its last turn, a `reading` never arms that (see reading()). */
  async rpc(use: 'work' | 'reading' = 'work'): Promise<RpcClient> {
    const running = this.current;
    // Restart between turns (a running turn or reading is never cut): another codex.exe, PowerShell 7 arrived, or the login file changed.
    if (running && !this.idle.busy && !this.readers && !this.starting && (this.restartDue || this.pwshArrived() || await this.loginChanged()) && this.client === running && !this.idle.busy && !this.readers) {
      this.restartDue = false;
      await this.dispose();
    }
    const client = this.current ?? await (this.starting ??= this.start(use).finally(() => { this.starting = undefined; }));
    const usage = this.usage.get(client)!;
    if (use === 'work' && usage.quiet) {
      usage.quiet = false;
      this.idle.touch();
    }
    return client;
  }

  /**
   * A reading (limits, models): on the running process, or on one started for it alone that ends right after – its input
   * closes and Codex exits by itself, unless work took the process over meanwhile. No idle timer, so no start/stop cycle.
   */
  async reading<T>(use: (rpc: RpcClient) => Promise<T>): Promise<T> {
    const rpc = await this.rpc('reading');
    const usage = this.usage.get(rpc)!;
    usage.readers++;
    try {
      return await use(rpc);
    } finally {
      usage.readers--;
      if (!usage.readers && this.client === rpc && usage.quiet) this.endReading();
    }
  }

  /** The finder now names this executable (pickAgain): a running process started from another one ends between turns; the next start asks the finder anyway. */
  picked(executable: Executable): void {
    if (executable.command !== this.startedFrom) this.restartDue = true;
  }

  /**
   * 22.12.2026 (engines/cli-update.ts): Codex changed on this PC, also in place at the same path: the running process ends at
   * its next moment without a turn or reading (rpc), and the next start asks the finder. A turn in flight is never cut.
   */
  renew(): void {
    if (this.running) this.restartDue = true;
  }

  /** The running process still waits for its restart onto the program the finder names now (renew, picked). */
  get stale(): boolean { return this.running && this.restartDue; }

  /**
   * R63: the running process is broken for scripts (`reason`): it restarts at the next moment without a turn, and after
   * RECYCLE_GRACE_MS during turns anyway (each of them would fail at its next script too).
   */
  recycle(reason: string): void {
    const client = this.current;
    if (!client || this.recycling) return;
    this.restartDue = true;
    this.options.log?.('codex app-server restarts', { account: this.key, reason });
    this.recycling = setTimeout(() => {
      this.recycling = undefined;
      if (this.client !== client || client.isClosed) return; // restarted between turns meanwhile, or gone
      this.restartDue = false;
      this.options.log?.('codex app-server restarts during turns', { account: this.key, reason });
      void this.dispose();
    }, this.options.recycleGraceMs ?? RECYCLE_GRACE_MS);
    this.recycling.unref?.();
  }

  register(threadId: string, handler: ThreadHandler): () => void {
    this.threads.set(threadId, handler);
    return () => { if (this.threads.get(threadId) === handler) this.threads.delete(threadId); };
  }

  /** Marks a turn as running (prevents idle shutdown; its process now counts as one that carried a turn). Returns the end function. */
  beginTurn(): () => void {
    this.lease?.carriesTurn();
    return this.idle.hold();
  }

  async dispose(): Promise<void> {
    this.idle.clear();
    clearTimeout(this.recycling);
    this.recycling = undefined;
    const lease = this.lease;
    this.client?.close(new Error('codex server disposed'));
    this.client = undefined;
    this.lease = undefined;
    this.threads.clear();
    const recording = this.recording;
    await lease?.release();
    await recording?.remove(); // before the app itself ends
  }

  /** The process of a reading alone ends: its input closes, Codex exits by itself; the next call starts afresh meanwhile. */
  private endReading(): void {
    const { client, lease } = this;
    if (!client || !lease) return;
    this.client = undefined;
    this.lease = undefined;
    void letGo(lease, READING_GRACE_MS);
  }

  /** This server's shells are 5.1 while a PowerShell 7 is there now. */
  private pwshArrived(): boolean {
    return this.launchedWithoutPwsh && Boolean(pwshDir(this.options.env ?? process.env));
  }

  /** The home's login file (none without a home of its own: the env's CODEX_HOME, tests). */
  private loginFile(): string | undefined {
    return this.options.home ? path.join(this.options.home, loginFiles('codex')[0]) : undefined;
  }

  /** The login file changed since the process started. */
  private async loginChanged(): Promise<boolean> {
    const file = this.loginFile();
    return file !== undefined && this.loginStamp !== undefined && await fileStamp(file) !== this.loginStamp;
  }

  private async start(use: 'work' | 'reading'): Promise<RpcClient> {
    const file = this.loginFile();
    this.loginStamp = file ? await fileStamp(file) : undefined;
    const { supervisor, home } = this.options;
    const executable = await this.options.finder.find('codex').catch(() => null);
    // The same answer the account check reads as "not installed" (engine.ts checkAccount): the self-install runs (accounts/cli-installs.ts).
    if (!executable) throw Object.assign(new Error('Codex is not installed.'), { code: 'unavailable', missing: true });
    this.startedFrom = executable.command;
    this.restartDue = false; // this start is from the finder's pick of now
    const off = [...UNSAFE_FEATURES, ...WORKSPACE_FEATURES];
    const args = [
      ...executable.prefixArgs, 'app-server', '--listen', 'stdio://',
      ...off.flatMap((name) => ['-c', `features.${name}=false`]), ...SERVER_CONFIG.flatMap((pair) => ['-c', pair]),
    ];
    // An npm-installed Codex runs as node.exe with codex.js – no Codex rg beside that, so only a codex.exe is named.
    const codexExe = /(^|[\\/])codex\.exe$/i.test(executable.command) ? executable.command : undefined;
    const recording = this.recording = CodexRecording.open(this.options.tempDir, this.key); // also for a reading's process: work may take it over
    const env = withTools(childEnv(this.options.env ?? process.env, { CODEX_HOME: home, CODEX_ROLLOUT_TRACE_ROOT: recording?.dir }), process.platform, codexExe);
    this.launchedWithoutPwsh = process.platform === 'win32' && !pwshDir(env);
    const lease = supervisor.spawn({
      command: executable.command, args, owner: `codex:${this.key}`, kind: 'heavy', cwd: this.options.cwd, env, stdio: ['pipe', 'pipe', 'ignore'],
    });
    this.lease = lease;
    if (recording) void lease.exited.then(() => recording.remove());
    const client = new RpcClient(lease.child);
    recording?.attach(client);
    const usage = { readers: 0, quiet: use === 'reading' };
    this.usage.set(client, usage);
    client.handler = (method, params) => this.route(method, params);
    client.onNotification((note) => this.dispatch(note));
    client.onClose((closed) => {
      if (this.client === client) { this.idle.clear(); this.client = undefined; this.lease = undefined; }
      // 18.11.2026: the process of a closed connection ends with it. Before, the lease was only forgotten: every closed connection
      // left its app-server running (four at once on the server), the next call started another, and a thread delete found
      // its thread "already has an active writer" in the one left behind. (A reading's process has exited by now: nothing to kill.)
      void lease.release().catch(() => undefined);
      if (usage.quiet) return; // a reading's process (ended after it, or failed to start): no threads, no warning
      if (!/disposed/.test(closed.message)) this.options.log?.('codex connection closed', { account: this.key, reason: closed.message });
      for (const handler of this.threads.values()) handler.onNotification({ method: 'workforce/closed', params: {} });
      this.threads.clear();
      this.options.onExit?.();
    });
    try {
      const init = await client.request<{ userAgent?: unknown }>('initialize', {
        clientInfo: { name: 'workforce', title: 'Autark', version: this.options.version },
        capabilities: { experimentalApi: true }, // dynamicTools are experimental
      }, 30_000);
      // "<client>/0.165.0-alpha.1.2 (…)" – the Codex version the managed-shell mark keeps.
      this.cliVersion = /\/(\d+\.\d+\.\d+[^\s()]*)/.exec(typeof init?.userAgent === 'string' ? init.userAgent : '')?.[1] ?? this.cliVersion;
      client.notify('initialized', {});
    } catch (error) {
      client.close(error as Error);
      await lease.release();
      if (this.lease === lease) this.lease = undefined;
      throw error;
    }
    this.client = client;
    if (use === 'work') this.idle.touch();
    return client;
  }

  private threadOf(params: Record<string, unknown>): ThreadHandler | undefined {
    const id = str(params.threadId) ?? str(params.conversationId);
    return id ? this.threads.get(id) : undefined;
  }

  private dispatch(note: RpcNote): void {
    if (note.method === 'account/rateLimits/updated') { this.options.onLimits?.(note.params); }
    this.threadOf(note.params)?.onNotification(note);
  }

  private route(method: string, params: Record<string, unknown>): Promise<unknown> {
    const thread = this.threadOf(params);
    if (!thread) return Promise.reject(new RpcError(-32601, 'No active Autark turn for this request.'));
    return thread.onServerRequest(method, params);
  }
}
