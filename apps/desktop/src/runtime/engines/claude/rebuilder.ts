// The Claude Code engine's native rebuild state (B-048 E2): rebuilt sessions before their first turn, the
// CLI version (a turn's system/init, else `claude --version` once per process), the session ref after a
// turn on a rebuilt session, the engine's rebuild, probe and delete calls (rebuild.ts, transcript.ts).
// Owns: that state.
// Never: spawns a turn, reads any file of an account home but the transcript of a session the app created, or writes anything
// else into a home that is not the app's own.

import { homedir } from 'node:os';
import * as path from 'node:path';
import type { Account } from '../../../shared/model/providers.ts';
import type { EngineRebuildInput, EngineRebuildResult, RebuildProbe } from '../types.ts';
import type { Supervisor } from '../../system/supervisor.ts';
import type { ExecutableFinder } from '../../accounts/executables.ts';
import { runCli } from '../../accounts/cli.ts';
import { claudeTranscript } from './transcript.ts';
import { cliModel } from './models.ts';
import { PROJECT_DIR_NAME, PROJECT_REF, deleteTranscripts, inside, lastRecord, probeClaudeRebuild, resumeTarget, sessionIdOf, writeTranscript, type FileOps } from './rebuild.ts';

/** 2.1.303 is the first version known to take `--thinking-display` (read from its CLI). */
export function takesThinkingDisplay(version: string | undefined): boolean {
  const parts = /^(\d+)\.(\d+)\.(\d+)/.exec(version ?? '')?.slice(1).map(Number);
  if (!parts) return false;
  const [major, minor, patch] = parts;
  return major > 2 || (major === 2 && (minor > 1 || (minor === 1 && patch >= 303)));
}

export interface ClaudeRebuilderDeps {
  supervisor: Supervisor;
  finder: ExecutableFinder;
  tempDir: string;
  files: FileOps;
  env?: NodeJS.ProcessEnv;
  envFor: (account: Account) => NodeJS.ProcessEnv;
  uuid: () => string;
  now: () => number;
  transcriptsDir?: string;
  /** The app's own isolated homes lie below these (system/paths.ts homeRoots). */
  accountsRoots?: readonly string[];
}

export class ClaudeRebuilder {
  readonly files: FileOps;
  readonly transcriptsDir: string;
  /** Rebuilt session refs before their first turn. */
  readonly fresh = new Set<string>();
  private readonly deps: ClaudeRebuilderDeps;
  private version: string | undefined;
  private versionRead: Promise<string | undefined> | undefined;

  constructor(deps: ClaudeRebuilderDeps) {
    this.deps = deps;
    this.files = deps.files;
    this.transcriptsDir = deps.transcriptsDir ?? path.join(deps.tempDir, 'engine-transcripts', 'claude');
  }

  /** A version a turn reported (system/init claude_code_version). */
  remember(version: string | undefined): void {
    if (version) this.version = version;
  }

  /** Agent turns ask for summarized thinking once the CLI is known to take the flag. */
  thinkingDisplay(): boolean {
    return takesThinkingDisplay(this.version);
  }

  /** Before a turn on `ref`: whether it is a rebuilt session's first turn, and our transcript's size (path tier). */
  async before(ref: string | undefined): Promise<{ rebuilt: boolean; grownFrom?: number }> {
    if (!ref) return { rebuilt: false };
    const target = resumeTarget(ref);
    return { rebuilt: this.fresh.delete(ref), grownFrom: target.path ? await this.files.size(target.path) : undefined };
  }

  /**
   * The session ref after a turn: a rebuilt session in the app's project folder keeps its tier prefix; one
   * resumed from our transcript path keeps the path while Claude Code appends to that file (2.1.303 adopts the
   * file's session id – whether it appends there or writes its own transcript was read from the CLI, not tested
   * live); only a completed turn that left the file as it was moves the ref to the reported session id, which a
   * later `--resume <id>` finds in the CLI's project folder (a failed turn keeps the path).
   */
  async nextRef(ref: string | undefined, grownFrom: number | undefined, reported: string, completed: boolean): Promise<string> {
    if (!ref) return reported;
    if (ref.startsWith(PROJECT_REF)) return `${PROJECT_REF}${reported.startsWith(PROJECT_REF) ? reported.slice(PROJECT_REF.length) : reported}`;
    const target = resumeTarget(ref);
    if (!target.path) return reported;
    const size = await this.files.size(target.path);
    const grew = size !== undefined && grownFrom !== undefined && size > grownFrom;
    return grew || !completed || reported === ref ? ref : reported;
  }

  /** Writes the ledger history as a fresh transcript for the probed tier; the next turn resumes it. */
  async rebuild(input: EngineRebuildInput): Promise<EngineRebuildResult> {
    const tier = input.probe?.tier ?? 'path';
    if (tier === 'project' && !this.ownHome(input.account)) throw new Error('the project tier needs an app-owned Claude home');
    const sessionId = this.deps.uuid();
    const { lines, records } = claudeTranscript(input.items, {
      sessionId, cwd: input.cwd, version: (await this.cliVersion()) ?? 'unknown', model: cliModel(input.model), accountId: input.account.id,
      offered: new Set(input.toolNames), uuid: this.deps.uuid, now: this.deps.now(),
    });
    if (!records) throw new Error('nothing to rebuild');
    const ref = await writeTranscript(this.files, { tier, transcriptsDir: this.transcriptsDir, home: input.account.home }, sessionId, lines);
    this.fresh.add(ref);
    return { ref, generation: input.generation, items: records };
  }

  /** Where the transcript of a session ref lives: our path, the app's project folder, or the CLI's folders of the account's home (also the managed-shell mark's file, engine.ts). */
  async transcriptOf(account: Account, ref: string): Promise<string | undefined> {
    const target = resumeTarget(ref);
    if (target.path) return (await this.files.size(target.path)) === undefined ? undefined : target.path;
    const home = account.home ?? this.deps.env?.CLAUDE_CONFIG_DIR ?? process.env.CLAUDE_CONFIG_DIR ?? path.join(homedir(), '.claude');
    const projects = path.join(home, 'projects');
    const folders = ref.startsWith(PROJECT_REF) ? [PROJECT_DIR_NAME] : await this.files.folders(projects);
    for (const folder of folders) {
      const file = path.join(projects, folder, `${sessionIdOf(ref)}.jsonl`);
      if ((await this.files.size(file)) !== undefined) return file;
    }
    return undefined;
  }

  /** The CLI version – from a turn's system/init, else `claude --version` (once per process; again after a failed read). */
  cliVersion(): Promise<string | undefined> {
    if (this.version) return Promise.resolve(this.version);
    this.versionRead ??= (async () => {
      const exe = await this.deps.finder.find('claude');
      if (!exe) { this.versionRead = undefined; return undefined; } // installed later: read again
      const result = await runCli(this.deps.supervisor, exe, ['--version'], { env: this.deps.env, cwd: this.deps.tempDir, timeoutMs: 30_000, owner: 'claude-version' });
      const version = /(\d+\.\d+\.\d+)/.exec(result.stdout)?.[1];
      if (version) this.version ??= version;
      else this.versionRead = undefined;
      return version;
    })();
    return this.versionRead;
  }

  /** The model-free probe of the rebuild tiers in `cwd` (rebuild.ts probeClaudeRebuild). */
  async probe(account: Account, cwd: string): Promise<RebuildProbe> {
    const exe = await this.deps.finder.find('claude');
    const version = (await this.cliVersion().catch(() => undefined)) ?? 'unknown';
    if (!exe) return { version, ok: false, reason: 'Claude Code is not installed.', at: this.deps.now() };
    return probeClaudeRebuild({
      supervisor: this.deps.supervisor, files: this.files, exe, env: this.deps.envFor(account), transcriptsDir: this.transcriptsDir,
      uuid: this.deps.uuid, now: this.deps.now, ownHome: this.ownHome(account),
    }, account, cwd, version);
  }

  /** A superseded session the app created: our transcript (path ref) or the CLI's transcript of its id (id ref; rebuild.ts). */
  delete(account: Account, ref: string): Promise<'deleted' | 'missing'> {
    this.fresh.delete(ref);
    return deleteTranscripts(this.files, ref, { transcriptsDir: this.transcriptsDir, home: account.home });
  }

  /** One of the app's own isolated homes (this PC's logins folder, or <data>/accounts where one stays), never a detected login or ~/.claude. */
  ownHome(account: Account): boolean {
    return Boolean(account.home && !account.detected && this.deps.accountsRoots?.some((root) => inside(account.home!, root)));
  }
}
