// Process supervisor: every child process the runtime starts is a *lease*.
// Owns: spawning (hidden windows), idle kill timers and kill trees
// (Windows `taskkill /T /F`, POSIX process groups).
// 28.11.2026: a lease runs at the app's own priority. Every process here is one an agent waits on (engine CLIs, their
// probes, MCP servers, the computer helper), while the commands agents run start at normal priority through the broker;
// below normal, an emulator one of them started took all eight cores and every turn stalled for 2.5 hours.
// 07.11.2026: no admission any more – the RAM-based heavy slots (headroom.ts, "waiting for capacity") are gone; how many
// turns run is the dispatcher's one rule (agents/dispatcher.ts: every agent's own turn at once, splits share its cap).
// Login guard 03.11.: a lease can end gently (releaseAfter: the process exits by itself, its tree is killed only after a
// grace) and a group runs one lease at a time (spawnAlone; none starts any more once killAll ran) – for CLIs that may be
// saving a sign-in (accounts/cli.ts).
// I02: an optional env decorator (`env`) is applied to every spawned env – composition gives it the
// safe git env (git/safe-env.ts), so no engine, CLI or sign-in process runs repository hooks.
// Einfach-Runde 2 (30.11.2026, point 2): only a lease that carried an agent's turn (SpawnInput.turn, Lease.carriesTurn) warns
// when its grace runs out and has its orphans swept when it ends – a status check or a quota reading that is killed after
// its grace is an info line, and its end lists no processes (152 of 267 kill warnings were the two Claude check processes).
// 08.12.2026: ending a sign-in closed the person's whole browser – none ran, so the sign-in CLI had started it as its own
// child. A lease that may open a browser (Lease.mayOpenBrowser) is ended process by process, browsers left out.
// 23.12.2026, on a phone (SupervisorDeps.phone, system/phone-programs.ts): a kill, any lease's own end and killAll end all it
// started, also what took a group of its own, and wait for it – what stays counts towards Android's limit; an end by signal 9
// nobody here asked for is told there. Only a server a program leaves on purpose stays (SpawnInput.leavesServer).
// Never: decides *what* or *how many* to run (engines/accounts and the dispatcher do) or polls – timers are per lease and reset by activity.

import { spawn as nodeSpawn } from '../../host/child-process.ts';
import type { Readable, Writable } from 'node:stream';
import { PROGRAM_MARK, type PhonePrograms } from './phone-programs.ts';

/** The part of ChildProcess the runtime uses (fakes in tests implement just this). */
export interface ChildLike {
  pid?: number;
  stdin: Writable | null;
  stdout: Readable | null;
  stderr: Readable | null;
  exitCode: number | null;
  kill(signal?: NodeJS.Signals | number): boolean;
  on(event: 'exit' | 'close', listener: (code: number | null, signal: NodeJS.Signals | null) => void): this;
  on(event: 'error', listener: (error: Error) => void): this;
  once(event: 'exit' | 'close', listener: (code: number | null, signal: NodeJS.Signals | null) => void): this;
  once(event: 'error', listener: (error: Error) => void): this;
}

export interface SpawnOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  stdio?: Array<'pipe' | 'ignore'>;
  windowsHide?: boolean;
  detached?: boolean;
}

export type SpawnFn = (command: string, args: string[], options: SpawnOptions) => ChildLike;

export interface OsLike {
  platform: NodeJS.Platform;
}

export interface LeaseInfo {
  id: number;
  owner: string; // e.g. "codex:acc_…", "claude:run_…"
  kind: 'heavy' | 'light';
  pid?: number;
  startedAt: number;
  lastActiveAt: number;
  /** It carries or carried an agent's turn (SpawnInput.turn, Lease.carriesTurn): what runs below it, the turn started. */
  turn?: boolean;
}

export interface Lease extends LeaseInfo {
  child: ChildLike;
  /** spawnAlone: at most one running lease of this group. */
  group?: string;
  /** Marks activity (resets the idle timer). */
  touch(): void;
  /** Kills the process tree and ends the lease. Idempotent. */
  release(): Promise<void>;
  /** Lets the process exit by itself; kills its tree like release() only if it still runs after graceMs. Resolves when it is gone. */
  releaseAfter(graceMs: number): Promise<void>;
  /** This process carries an agent's turn (SpawnInput.turn from its start): a kill after its grace warns, and its end sweeps for orphans. */
  carriesTurn(): void;
  /** This process may open the person's browser (a sign-in): ending it leaves browsers and what they started running. */
  mayOpenBrowser(): void;
  /** Resolves when the process has exited. */
  exited: Promise<number | null>;
}

export interface SpawnInput {
  command: string; args: string[]; owner: string; kind?: 'heavy' | 'light'; cwd?: string; env?: NodeJS.ProcessEnv; stdio?: Array<'pipe' | 'ignore'>;
  idleMs?: number; onIdle?: () => void; group?: string;
  /** Started for an agent's turn (a Claude turn or call process); a long-lived engine server says so per turn (Lease.carriesTurn). */
  turn?: boolean;
  /** It starts a server that is to outlive it (adb's): on a phone that one stays too. */
  leavesServer?: boolean;
}

export function defaultOs(): OsLike {
  return { platform: process.platform };
}

export interface SupervisorDeps {
  spawn?: SpawnFn;
  os?: OsLike;
  now?: () => number;
  /** Kill a process tree; default uses taskkill on Windows and process groups elsewhere. */
  killTree?: (pid: number, spareBrowsers?: boolean) => Promise<void>;
  log?: { warn(message: string, data?: Record<string, unknown>): void; info?(message: string, data?: Record<string, unknown>): void };
  /** I02: decorates every child's env (undefined = the inherited env); e.g. the safe git env. */
  env?: (env: NodeJS.ProcessEnv | undefined) => NodeJS.ProcessEnv;
  /** Set when this runtime runs in a phone. */
  phone?: Pick<PhonePrograms, 'markOf' | 'end' | 'endRest' | 'ended' | 'guardEnds'>;
  /**
   * BEFUND-RUNTIME-JAN §5 (17.11.2026): ends what a lease that carried a turn (an engine CLI) left running after it exited –
   * its orphaned children. Default: the real one with the real spawn (Windows: one process listing; POSIX: its group);
   * none with an injected spawn (tests), unless given.
   */
  reapOrphans?: (root: { pid: number; since: number; until: number; spareBrowsers?: boolean }) => Promise<number>;
}

/** One line per process: pid, parent pid, creation time in ms, name (Windows PowerShell, always present). */
const PROCESS_LIST = "Get-CimInstance Win32_Process | ForEach-Object { '{0} {1} {2} {3}' -f $_.ProcessId, $_.ParentProcessId, ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds(), $_.Name }";
/** Ends each @(pid, start in ms) whose process, held by its handle, started then (2 ms: how the two clocks round); prints how many. */
const END_LISTED = (named: string[]) => `$ended = 0
foreach ($one in @(${named.join(',')},$null)) { if (!$one) { continue }
  try {
    $process = [Diagnostics.Process]::GetProcessById([int]$one[0]); $null = $process.Handle
    if ([Math]::Abs(([DateTimeOffset]$process.StartTime).ToUnixTimeMilliseconds() - [long]$one[1]) -le 2) { $process.Kill(); $ended++ }
  } catch { }
}
$ended`;
/** The browsers a person uses, by process name (Linux cuts a name to 15 characters). */
const BROWSER = /^(chrome|chromium(-browser?)?|msedge|(firefox|librewolf|waterfox|zen)(-bin|-esr)?|brave(-browser)?|opera|vivaldi(-bin)?|arc)(\.exe)?$/i;

/** A listed process: `created` on Windows, `group` (its process group) on Linux. */
export interface ProcessEntry { pid: number; parent: number; name: string; created?: number; group?: number }

/**
 * What ending `root` takes when browsers stay: `root` and its descendants, without any browser among them and what that
 * browser started. A child older than its parent is another's (a reused pid).
 * Linux: while `root` lives, sharing its process group says nothing – a browser opened through a launcher (`gio open`)
 * sits there with no parent link, beside what it started (Mint: firefox-bin and its speech modules), whatever its name.
 * Only once `root` has ended (the reaper) is its group what it left behind.
 */
export function treeWithoutBrowsers(list: readonly ProcessEntry[], root: number): number[] {
  const created = new Map(list.map((entry) => [entry.pid, entry.created ?? 0]));
  const withDescendants = (pids: Set<number>) => {
    for (const pid of pids) { // a Set's loop also visits what it gains on the way
      for (const entry of list) if (entry.parent === pid && (entry.created ?? 0) >= (created.get(pid) ?? 0)) pids.add(entry.pid);
    }
    return pids;
  };
  const left = created.has(root) ? [] : list.filter((entry) => entry.group === root).map((entry) => entry.pid);
  const tree = withDescendants(new Set([root, ...left]));
  const spared = withDescendants(new Set(list.filter((entry) => tree.has(entry.pid) && BROWSER.test(entry.name)).map((entry) => entry.pid)));
  return [...tree].filter((pid) => !spared.has(pid));
}

/**
 * The orphans of `root` in a process list: its children created while it ran (a child keeps its parent's pid after the
 * parent ended; a later process reusing the pid has later children), then theirs. Only the top ones are returned – a
 * tree kill takes their children along.
 */
export function orphansOf(list: ReadonlyArray<{ pid: number; parent: number; created: number }>, root: { pid: number; since: number; until: number }): number[] {
  const slack = 2_000; // clock and listing granularity
  return list.filter((entry) => entry.parent === root.pid && entry.pid !== root.pid && entry.created >= root.since - slack && entry.created <= root.until + slack).map((entry) => entry.pid);
}

export class Supervisor {
  private readonly spawnFn: SpawnFn;
  private readonly os: OsLike;
  private readonly now: () => number;
  private readonly killTreeFn: (pid: number, spareBrowsers?: boolean) => Promise<void>;
  readonly log?: SupervisorDeps['log']; // B-052: also the Codex server's short notes
  private readonly envFn?: SupervisorDeps['env'];
  private readonly phone?: SupervisorDeps['phone'];
  private readonly reapFn?: SupervisorDeps['reapOrphans'];
  private readonly active = new Map<number, Lease>();
  private readonly ends = new Set<(lease: LeaseInfo) => void>();
  private sequence = 0;

  /** Set by killAll (shutdown): a spawnAlone still waiting starts nothing – the runtime's exit would kill it at once. */
  private stopping = false;

  constructor(deps: SupervisorDeps = {}) {
    this.spawnFn = deps.spawn ?? ((command, args, options) => nodeSpawn(command, args, options as Parameters<typeof nodeSpawn>[2]) as unknown as ChildLike);
    this.os = deps.os ?? defaultOs();
    this.now = deps.now ?? Date.now;
    this.log = deps.log;
    this.envFn = deps.env;
    this.phone = deps.phone;
    this.killTreeFn = deps.killTree ?? ((pid, spareBrowsers) => this.defaultKillTree(pid, spareBrowsers));
    this.reapFn = deps.reapOrphans ?? (deps.spawn ? undefined : (root) => this.defaultReap(root));
  }

  /** BEFUND §5: ends the orphans a turn's lease left behind (see SupervisorDeps.reapOrphans); the count it ended. */
  private async defaultReap(root: { pid: number; since: number; until: number; spareBrowsers?: boolean }): Promise<number> {
    if (this.os.platform !== 'win32') {
      if (root.spareBrowsers) { await this.killTreeFn(root.pid, true); return 1; }
      try { process.kill(-root.pid, 'SIGKILL'); return 1; } catch { return 0; } // its own process group (detached)
    }
    const list = (await this.processList()).map((entry) => ({ ...entry, created: entry.created ?? 0 }));
    const orphans = orphansOf(list, root);
    // Sparing browsers: every orphan's tree comes from this one list (another listing takes about 2 s each) and one call ends them.
    if (root.spareBrowsers) await this.taskkill([...new Set(orphans.flatMap((pid) => treeWithoutBrowsers(list, pid)))]).catch(() => undefined);
    else for (const pid of orphans) await this.killTreeFn(pid).catch(() => undefined);
    return orphans.length;
  }

  /** What a short system command printed; empty when it failed or took longer than 20 s. */
  private output(command: string, args: string[]): Promise<string> {
    return new Promise((resolve) => {
      let text = '';
      const child = this.spawnFn(command, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
      const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } resolve(''); }, 20_000);
      timer.unref?.();
      child.stdout?.on('data', (chunk: Buffer) => { text += chunk.toString('utf8'); });
      child.once('close', () => { clearTimeout(timer); resolve(text); }); // 'exit' can come before the last output
      child.once('error', () => { clearTimeout(timer); resolve(''); });
    });
  }

  /** The processes running now (Windows: PowerShell, Linux: `ps`); empty when they cannot be listed. */
  private async processList(): Promise<ProcessEntry[]> {
    const win = this.os.platform === 'win32';
    const command = win ? 'powershell.exe' : 'ps';
    const args = win ? ['-NoProfile', '-NonInteractive', '-Command', PROCESS_LIST] : ['-A', '-o', 'pid=,ppid=,pgid=,comm='];
    return (await this.output(command, args)).split(/\r?\n/).flatMap((line) => {
      const parts = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*\S)/.exec(line);
      if (!parts) return [];
      return [{ pid: Number(parts[1]), parent: Number(parts[2]), name: parts[4]!, ...(win ? { created: Number(parts[3]) } : { group: Number(parts[3]) }) }];
    });
  }

  /**
   * Like spawn, once no lease of `input.group` runs any more (the last check and the spawn are one synchronous step).
   * After killAll it rejects instead: a waiter woken by the shutdown's kill would start a process the exit kills hard.
   */
  async spawnAlone(input: SpawnInput & { group: string }): Promise<Lease> {
    for (let held = this.holder(input.group); held; held = this.holder(input.group)) await held.exited;
    if (this.stopping) throw new Error('The app is stopping: no new process.');
    return this.spawn(input);
  }

  private holder(group: string): Lease | undefined {
    for (const lease of this.active.values()) if (lease.group === group) return lease;
    return undefined;
  }

  /** Starts a child process as a lease. `idleMs` kills it after that long without `touch()`. */
  spawn(input: SpawnInput): Lease {
    const id = ++this.sequence;
    const mark = input.leavesServer ? undefined : this.phone?.markOf(id);
    const given = this.envFn ? this.envFn(input.env) : input.env;
    const env = mark ? { ...(given ?? process.env), [PROGRAM_MARK]: mark } : given;
    const posix = this.os.platform !== 'win32';
    const child = this.spawnFn(input.command, input.args, {
      cwd: input.cwd, env, stdio: input.stdio ?? ['pipe', 'pipe', 'pipe'], windowsHide: true,
      detached: posix, // own process group so the whole tree can be killed
    });
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    let released = false;
    let retiring: Promise<void> | undefined;
    let spareBrowsers = false;
    let resolveExit!: (code: number | null) => void;
    const exited = new Promise<number | null>((resolve) => { resolveExit = resolve; });
    const lease: Lease = {
      id, owner: input.owner, kind: input.kind ?? 'heavy', pid: child.pid, startedAt: this.now(), lastActiveAt: this.now(), turn: input.turn === true, child, exited,
      ...(input.group ? { group: input.group } : {}),
      touch: () => {
        lease.lastActiveAt = this.now();
        if (input.idleMs) {
          if (idleTimer) clearTimeout(idleTimer);
          idleTimer = setTimeout(() => { input.onIdle?.(); void lease.release(); }, input.idleMs);
          idleTimer.unref?.();
        }
      },
      release: async () => {
        if (released) return exited.then(() => undefined);
        released = true;
        if (idleTimer) clearTimeout(idleTimer);
        if (child.exitCode === null && child.pid) {
          try { await (this.phone ? this.phone.end(child.pid, mark) : this.killTreeFn(child.pid, spareBrowsers)); } catch (error) { this.log?.warn('kill tree failed', { owner: input.owner, error: String(error) }); }
        }
        if (child.exitCode === null) { try { child.kill(); } catch { /* already gone */ } }
        // Do not hang shutdown on a process that ignores signals.
        await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 3000).unref?.())]);
      },
      releaseAfter: (graceMs) => retiring ??= new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          // a check or reading that hangs (a cold start on a loaded PC) is no signal: only a turn's process warns
          if (child.exitCode === null) this.log?.[lease.turn ? 'warn' : 'info']?.('process still running after its grace: killing its tree', { owner: input.owner });
          void lease.release();
        }, graceMs);
        timer.unref?.();
        void exited.then(() => { clearTimeout(timer); resolve(); });
      }),
      carriesTurn: () => { lease.turn = true; },
      mayOpenBrowser: () => { spareBrowsers = true; },
    };
    const finish = (code: number | null) => {
      if (idleTimer) clearTimeout(idleTimer);
      const ended = this.active.delete(id); // 'exit' and 'error' can both arrive: listeners hear one end
      resolveExit(code);
      if (ended) for (const listener of [...this.ends]) { try { listener(lease); } catch { /* a listener never breaks the end */ } }
      // BEFUND §5: a tree kill reaches a CLI's children only while the CLI lives; one that ended by itself (the normal
      // end after stdin closes) left its background shells, grep and rg running without a parent (12 found 17.11.).
      // Only a turn starts such shells: a process that only read (a quota reading, a model list) lists nothing. On a phone it
      // does: a Codex that only read had fetched its plugin list with git, and three gits stayed each time (23.12.2026).
      const reap = this.phone ? (root: { pid: number }) => this.phone!.end(root.pid, mark) : this.reapFn;
      if ((lease.turn || this.phone) && child.pid && reap) {
        const root = { pid: child.pid, since: lease.startedAt, until: this.now(), spareBrowsers };
        void reap(root).then((count) => {
          if (count) this.log?.[lease.turn ? 'warn' : 'info']?.('ended processes a CLI left behind', { owner: input.owner, count });
        }, () => undefined);
      }
    };
    child.once('exit', (code, signal) => {
      this.phone?.ended(released ? null : code, signal, input.owner, child.pid); // released: its own code says nothing
      finish(code);
    });
    child.once('error', () => finish(null));
    this.active.set(id, lease);
    lease.touch();
    return lease;
  }

  leases(): LeaseInfo[] {
    return [...this.active.values()].map(({ id, owner, kind, pid, startedAt, lastActiveAt, turn }) => ({ id, owner, kind, pid, startedAt, lastActiveAt, turn }));
  }

  /**
   * Ends exactly these processes, the first one first, and says how many ended (agents/runaway.ts took them from a list read just
   * now). Windows: each is held by its handle and ends only when it started as listed – a pid can be another program's by now.
   */
  async endListed(processes: ReadonlyArray<{ pid: number; created?: number }>): Promise<number> {
    if (this.os.platform !== 'win32') {
      this.phone?.guardEnds();
      return processes.filter(({ pid }) => { try { return process.kill(pid, 'SIGKILL'); } catch { return false; } }).length;
    }
    const named = processes.flatMap(({ pid, created }) => (created === undefined ? [] : [`@(${pid},${created})`]));
    return named.length ? Number((await this.output('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', END_LISTED(named)])).trim()) || 0 : 0;
  }

  /** A lease's process ended (the memory gate wakes on it, agents/dispatch-memory.ts); returns the unsubscribe. */
  onEnd(listener: (lease: LeaseInfo) => void): () => void {
    this.ends.add(listener);
    return () => { this.ends.delete(listener); };
  }

  async killAll(): Promise<void> {
    this.stopping = true;
    await Promise.all([...this.active.values()].map((lease) => lease.release()));
    await this.phone?.endRest();
  }

  private async defaultKillTree(pid: number, spareBrowsers = false): Promise<void> {
    // Sparing browsers, each process is named by itself. Not on macOS: a browser opens outside our process group there.
    const list = spareBrowsers && this.os.platform !== 'darwin' ? await this.processList() : undefined;
    if (list?.length === 0) this.log?.warn('processes not listed: ending only the process itself, so no browser is hit', { pid });
    const named = list && treeWithoutBrowsers(list, pid);
    if (this.os.platform === 'win32') return this.taskkill(named ?? [pid], !named);
    const targets = named ?? [-pid]; // a negative pid is the whole group
    const signal = (name: NodeJS.Signals) => { for (const one of targets) { try { process.kill(one, name); } catch { /* gone */ } } };
    signal('SIGTERM');
    setTimeout(() => signal('SIGKILL'), 3000).unref?.();
  }

  /** One Windows `taskkill` for these processes – each by itself, or (`tree`) with all below it; none named: no call. */
  private taskkill(pids: readonly number[], tree = false): Promise<void> {
    if (pids.length === 0) return Promise.resolve();
    const named = pids.flatMap((pid) => ['/PID', String(pid)]);
    return new Promise((resolve) => {
      const killer = this.spawnFn('taskkill', tree ? [...named, '/T', '/F'] : ['/F', ...named], { stdio: ['ignore', 'ignore', 'ignore'], windowsHide: true });
      killer.once('exit', () => resolve());
      killer.once('error', () => resolve());
    });
  }
}
