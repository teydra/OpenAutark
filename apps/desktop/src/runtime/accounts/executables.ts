// Finds the official CLIs (codex, claude, gemini, copilot, kimi, grok …) on this PC.
// #28: Grok Build and Kimi Code are looked for where their installers put the binary (~/.grok/bin, GROK_BIN_DIR;
// ~/.kimi-code/bin, KIMI_INSTALL_DIR/bin), which only a new shell has on its PATH.
// B-051 L2: a forced lookup (`find(id, { force: true })`, e.g. before and after an install) on Windows
// also searches the PATH as Windows has it now (FinderEnv.freshPath – fresh-path.ts, wired by
// defaultFinderEnv), so Node.js or a CLI installed while the app runs is found without a restart; the
// standalone Codex installer's %LOCALAPPDATA%\Programs\OpenAI\Codex\bin\codex.exe is a fixed candidate.
// Owns: candidate paths (ported from legacy accounts.cjs findExecutable), Windows npm `.cmd` shim
// resolution to the real `.exe`/script, and a cache: what was found stays while its files exist (checked at every find;
// 11.12.2026: a program removed meanwhile is looked for again), "not found" only for NOT_FOUND_MS (07.12.2026: a
// program installed meanwhile stayed "not installed" until a restart).
// 22.12.2026: Autark's own copies of Claude Code and Codex (accounts/programs.ts, FinderEnv.programs) come before every
// other copy, the newest first, none that is retired (also one found before it was: dropped at its next use), a Codex only
// with its code-mode helper; findInstalled looks past them
// (the copy on this PC as the person or another app keeps it), forget drops one CLI's lookup after a change.
// Never: executes anything itself (the fresh PATH comes from the injected reader) or reads files other
// than a `.cmd` shim's few text lines.

import { promises as fsp, constants as fsConstants } from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { freshPath } from './fresh-path.ts';
import { cliFolder, compareVersions, ownPrograms, RELEASE, RETIRED_FILE } from './programs.ts';

export type CliId = 'codex' | 'claude' | 'gemini' | 'agy' | 'copilot' | 'kimi' | 'grok' | 'tailscale' | 'npm' | 'node';

/** How to start a CLI: `command` plus fixed leading args (e.g. node + script for js shims). */
export interface Executable {
  command: string;
  prefixArgs: string[];
  path: string; // the file that was found (shim or binary)
}

export interface FsLike {
  stat(p: string): Promise<{ isFile(): boolean; isDirectory(): boolean; mtimeMs?: number }>;
  access(p: string, mode: number): Promise<void>;
  readdir(p: string): Promise<Array<{ name: string; isFile(): boolean; isDirectory(): boolean }>>;
  readFile(p: string): Promise<string>;
}

export interface FinderEnv {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  home: string;
  fs: FsLike;
  /** Windows: the machine + current user PATH as the registry has it now (forced lookups only); undefined = unknown. */
  freshPath?: () => Promise<string | undefined>;
  /** Tests: the time "not found" ages by (default Date.now). */
  now?: () => number;
  /** This PC's folder of Autark's own CLI copies (root/companies.ts programsFolder); none: only the copies on the PC count. */
  programs?: string;
  /** Tests: the processor the own copies are built for (default process.arch). */
  arch?: string;
}

/** How long a lookup that found nothing is believed. */
export const NOT_FOUND_MS = 60_000;

/** What Codex's code mode runs scripts in (every tool call of an agent), beside its codex.exe. */
const CODEX_HELPER = 'codex-code-mode-host.exe';

export function defaultFinderEnv(): FinderEnv {
  return {
    platform: process.platform,
    env: process.env,
    home: os.homedir(),
    freshPath: freshPath(), // a private supervisor until composition hands its own (fresh-path.ts)
    fs: {
      stat: (p) => fsp.stat(p),
      access: (p, mode) => fsp.access(p, mode),
      readdir: (p) => fsp.readdir(p, { withFileTypes: true }),
      readFile: (p) => fsp.readFile(p, 'utf8'),
    },
  };
}

export class ExecutableFinder {
  /** One lookup per CLI; `missedAt`: when it found nothing. */
  private readonly cache = new Map<CliId, { found: Promise<Executable | null>; missedAt?: number }>();
  private readonly deps: FinderEnv;

  constructor(deps: FinderEnv = defaultFinderEnv()) {
    this.deps = deps;
  }

  find(id: CliId, options: { force?: boolean } = {}): Promise<Executable | null> {
    const now = this.deps.now ?? Date.now;
    const cached = this.cache.get(id);
    if (cached && !options.force && !(cached.missedAt !== undefined && now() - cached.missedAt >= NOT_FOUND_MS)) {
      // 11.12.2026: a program removed while the app runs kept its path cached for good ("did not answer" forever, no reinstall):
      // a found one is checked (an access call or two) at every use; gone → this entry is dropped and the lookup runs again.
      return cached.found.then(async (executable) => {
        if (!executable || await this.present(executable)) return executable;
        if (this.cache.get(id) === cached) this.cache.delete(id);
        return this.find(id);
      });
    }
    const entry: { found: Promise<Executable | null>; missedAt?: number } = { found: this.locate(id, options.force === true).catch(() => null) };
    this.cache.set(id, entry);
    void entry.found.then((executable) => { if (!executable) entry.missedAt = now(); });
    return entry.found;
  }

  /**
   * The files an executable starts from are still there (its shim or binary, its command, a script it runs), and it is no own
   * copy retired meanwhile: no new process starts from one that is about to go (engines/cli-own.ts prunes it).
   */
  private async present(executable: Executable): Promise<boolean> {
    const isAbsolute = (this.deps.platform === 'win32' ? path.win32 : path.posix).isAbsolute;
    const files = new Set([executable.path, executable.command, ...executable.prefixArgs.filter((arg) => isAbsolute(arg))]);
    for (const file of files) {
      try { await this.deps.fs.access(file, fsConstants.F_OK); } catch { return false; }
    }
    return !(await this.retiredOwn(executable));
  }

  /** True when the executable is inside one of Autark's own version folders that holds the retired mark. */
  private async retiredOwn(executable: Executable): Promise<boolean> {
    const { programs, platform, fs } = this.deps;
    if (!programs) return false;
    const paths = platform === 'win32' ? path.win32 : path.posix;
    const parts = paths.relative(programs, executable.path).split(paths.sep);
    if (parts.length < 3 || (parts[0] !== 'claude' && parts[0] !== 'codex') || !RELEASE.test(parts[1] ?? '')) return false;
    const dir = cliFolder(programs, parts[0], platform);
    return fs.stat(paths.join(dir, parts[1]!, RETIRED_FILE)).then((s) => s.isFile(), () => false);
  }

  /** Forget everything (after an install). */
  clear(): void {
    this.cache.clear();
  }

  /** Forget one CLI's lookup (its copy changed): the next find looks anew. */
  forget(id: CliId): void {
    this.cache.delete(id);
  }

  /** The copy on this PC past Autark's own ones (the one the person or another app keeps), looked up anew and not kept. */
  findInstalled(id: CliId): Promise<Executable | null> {
    return this.locate(id, false, false).catch(() => null);
  }

  /** The newest of Autark's own copies of a CLI that is not retired (a Codex only with its helper beside it). */
  private async ownCopy(id: CliId): Promise<Executable | null> {
    const { programs, platform, fs } = this.deps;
    if (!programs || (id !== 'claude' && id !== 'codex')) return null;
    const folder = cliFolder(programs, id, platform);
    const join = platform === 'win32' ? path.win32.join : path.posix.join;
    const versions = (await fs.readdir(folder).catch(() => []))
      .filter((entry) => entry.isDirectory() && RELEASE.test(entry.name)).map((entry) => entry.name)
      .sort((a, b) => compareVersions(b, a));
    const isFile = (file: string) => fs.stat(file).then((s) => s.isFile(), () => false);
    for (const version of versions) {
      const dir = join(folder, version);
      if (await isFile(join(dir, RETIRED_FILE))) continue;
      for (const exe of ownPrograms(dir, id, platform, this.deps.arch ?? process.arch)) {
        if (!(await isFile(exe))) continue;
        if (id === 'codex' && platform === 'win32' && !(await isFile(path.win32.join(path.win32.dirname(exe), CODEX_HELPER)))) continue;
        return { command: exe, prefixArgs: [], path: exe };
      }
    }
    return null;
  }

  private async locate(id: CliId, force: boolean, own = true): Promise<Executable | null> {
    const { platform, env, home, fs } = this.deps;
    if (own) {
      const copy = await this.ownCopy(id);
      if (copy) return copy;
    }
    const win = platform === 'win32';
    const join = win ? path.win32.join : path.posix.join;
    const names = win ? [`${id}.exe`, `${id}.cmd`] : [id];
    const candidates: string[] = [];
    const dirs: string[] = [];
    if (win && id === 'claude' && env.APPDATA) candidates.push(join(env.APPDATA, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'));
    dirs.push(join(home, '.local', 'bin'), join(home, 'bin'));
    const last: string[] = [];
    if (win && id === 'codex' && env.LOCALAPPDATA) {
      // B-051 L1: the official standalone installer's place (install.ts) and the Codex desktop app's CLI in a hashed sub-folder.
      const standalone = join(env.LOCALAPPDATA, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe');
      const app: string[] = [];
      await this.scan(join(env.LOCALAPPDATA, 'OpenAI', 'Codex', 'bin'), 'codex.exe', app, 0);
      const { usable, lone } = await this.byCodexHelper(app);
      candidates.push(...usable, standalone);
      last.push(...lone);
    }
    if (win && id === 'agy' && env.LOCALAPPDATA) candidates.push(join(env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe')); // the Antigravity CLI installer's place
    // #28: the native binaries the official installers place (before the PATH: Grok's npm shim is a Node script that
    // copies the 180 MB binary into every GROK_HOME it is started with).
    if (id === 'grok') {
      const exe = win ? 'grok.exe' : 'grok';
      if (env.GROK_BIN_DIR) candidates.push(join(env.GROK_BIN_DIR, exe));
      candidates.push(join(home, '.grok', 'bin', exe));
    }
    if (id === 'kimi') {
      const exe = win ? 'kimi.exe' : 'kimi';
      if (env.KIMI_INSTALL_DIR) candidates.push(join(env.KIMI_INSTALL_DIR, 'bin', exe));
      candidates.push(join(home, '.kimi-code', 'bin', exe));
    }
    if (win && id === 'tailscale') candidates.push(join(env.ProgramFiles ?? 'C:\\Program Files', 'Tailscale', 'tailscale.exe'));
    if (win && env.APPDATA) dirs.push(join(env.APPDATA, 'npm'));
    const delimiter = win ? ';' : ':';
    for (const dir of (env.PATH ?? env.Path ?? '').split(delimiter).filter(Boolean)) dirs.push(dir);
    if (win && force && this.deps.freshPath) {
      // B-051 L2: what was added to the user or machine PATH since this process started (an install meanwhile).
      const fresh = await this.deps.freshPath().catch(() => undefined);
      const known = new Set(dirs.map((dir) => dir.toLowerCase()));
      for (const dir of (fresh ?? '').split(';').map((part) => part.trim()).filter(Boolean)) if (!known.has(dir.toLowerCase())) { known.add(dir.toLowerCase()); dirs.push(dir); }
    }
    if (!win) dirs.push('/opt/homebrew/bin', '/usr/local/bin', '/usr/bin');
    for (const dir of dirs) for (const name of names) candidates.push(join(dir, name));
    candidates.push(...last);
    for (const candidate of candidates) {
      try {
        if (!(await fs.stat(candidate)).isFile()) continue;
        await fs.access(candidate, win ? fsConstants.F_OK : fsConstants.X_OK);
      } catch { continue; }
      if (win && candidate.toLowerCase().endsWith('.cmd')) {
        const resolved = await this.resolveShim(candidate, force);
        if (resolved) return resolved;
        // npm's own shim is not a simple cmd-shim; callers run it via `cmd /c` with constant args only.
        if (id === 'npm') return { command: candidate, prefixArgs: [], path: candidate };
        continue; // never run other .cmd files through a shell (argument quoting is unsafe)
      }
      return { command: candidate, prefixArgs: [], path: candidate };
    }
    return null;
  }

  /**
   * An update of the Codex desktop app leaves the old hashed folder behind with a codex.exe alone, and every tool call
   * of that one fails ("failed to spawn code-mode host"). The folders with the helper beside it come first, newest first;
   * a codex.exe alone comes after every other install on this PC (still better than none: engines/code-mode.ts says what is wrong).
   */
  private async byCodexHelper(found: string[]): Promise<{ usable: string[]; lone: string[] }> {
    const rated = await Promise.all(found.map(async (exe) => ({
      exe,
      helper: await this.deps.fs.stat(path.win32.join(path.win32.dirname(exe), CODEX_HELPER)).then((s) => s.isFile(), () => false),
      time: await this.deps.fs.stat(exe).then((s) => s.mtimeMs ?? 0, () => 0),
    })));
    rated.sort((a, b) => b.time - a.time);
    return { usable: rated.filter((one) => one.helper).map((one) => one.exe), lone: rated.filter((one) => !one.helper).map((one) => one.exe) };
  }

  private async scan(dir: string, file: string, out: string[], depth: number): Promise<void> {
    const entries = await this.deps.fs.readdir(dir).catch(() => []);
    for (const entry of entries) {
      const full = path.win32.join(dir, entry.name);
      if (entry.isFile() && entry.name.toLowerCase() === file) out.push(full);
      else if (entry.isDirectory() && depth < 4) await this.scan(full, file, out, depth + 1);
    }
  }

  /**
   * npm cmd-shims look like `"%dp0%\node_modules\pkg\bin\tool.exe"   %*` or
   * `"%_prog%"  "%dp0%\node_modules\pkg\cli.js" %*`. Resolve to the target so we can spawn it
   * directly with an argument array (Node refuses to spawn .cmd without a shell).
   */
  private async resolveShim(shim: string, force: boolean): Promise<Executable | null> {
    let text: string;
    try { text = (await this.deps.fs.readFile(shim)).slice(0, 4096); } catch { return null; }
    const dir = path.win32.dirname(shim);
    const targets = [...text.matchAll(/"%~?dp0%?\\([^"]+)"/gi)].map((m) => path.win32.join(dir, m[1]));
    for (const target of targets) {
      try { if (!(await this.deps.fs.stat(target)).isFile()) continue; } catch { continue; }
      const lower = target.toLowerCase();
      if (lower.endsWith('.exe')) return { command: target, prefixArgs: [], path: shim };
      if (lower.endsWith('.js') || lower.endsWith('.cjs') || lower.endsWith('.mjs')) {
        const node = await this.find('node', { force }); // a forced lookup finds a Node.js installed meanwhile too
        if (node) return { command: node.command, prefixArgs: [...node.prefixArgs, target], path: shim };
      }
    }
    return null;
  }
}
