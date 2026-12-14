// Owns: the two engine update cycles, local account and idle checks, and notification after a successful switch.
// Claude Code keeps its own updater. Codex requires an explicit managed installation (codex/managed-install.ts).
// Never: installs a missing CLI, updates a discovered Codex in place or logs command output.

import type { Supervisor } from '../system/supervisor.ts';
import type { Executable, ExecutableFinder } from '../accounts/executables.ts';
import { runCli } from '../accounts/cli.ts';
import { childEnv } from './codex/server.ts';
import { verifiedCli } from './managed-path.ts';
import type { Account } from '../../shared/model/providers.ts';

export { codexUpdateOffer } from './codex/release.ts';

/** The CLIs that are kept current (each one's CLI id is its provider id). */
export type UpdatedCli = 'claude' | 'codex';
const UPDATED_CLIS: readonly UpdatedCli[] = ['claude', 'codex'];
const NAME: Record<UpdatedCli, string> = { claude: 'Claude Code', codex: 'Codex' };

export interface CliUpdateDeps {
  supervisor: Supervisor;
  finder: ExecutableFinder;
  log: { info(msg: string, data?: Record<string, unknown>): void; warn(msg: string, data?: Record<string, unknown>): void };
  /** After a new version was installed (the catalog lists the accounts again). */
  onUpdated(cli: UpdatedCli): void;
  /** This profile's accounts, read at each attempt. */
  accounts(): readonly Pick<Account, 'provider' | 'enabled' | 'deviceId'>[];
  /** Default: the runtime's own WORKFORCE_TEST_DATA (`env` is only the update process's). */
  testProfile?: boolean;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  demo?: boolean;
  platform?: NodeJS.Platform;
  fetcher?: typeof fetch;
  timeoutMs?: number;
}

/** 'app': a copy inside an app, which brings its own updates – nothing runs. */
export type CliUpdateOutcome = 'updated' | 'current' | 'busy' | 'missing' | 'unused' | 'failed' | 'app' | 'unmanaged';

const UPDATE_TIMEOUT_MS = 10 * 60_000;
const VERSION_TIMEOUT_MS = 30_000;
const FIRST_AFTER_MS = 2 * 60_000;
const EVERY_MS = 6 * 60 * 60_000;
const RETRY_MS = 10 * 60_000;
/** A copy inside an app: the Codex desktop app's hashed folder (%LOCALAPPDATA%\OpenAI\Codex\bin\<hash>\), a Store package, an app bundle. */
const IN_APP = /[\\/]OpenAI[\\/]Codex[\\/]bin[\\/][^\\/]+[\\/]|[\\/]WindowsApps[\\/]|\.app[\\/]Contents[\\/]/i;
/** "2.1.321 (Claude Code)", "codex-cli 0.171.0-alpha.13". */
const VERSION = /\d+\.\d+\.\d+[^\s()]*/;

// Sign-in leases carry the account id alone. Treat one as busy until it exits.
function usesCli(owner: string, cli: UpdatedCli): boolean {
  return owner.startsWith(cli) || owner.startsWith(`detect:${cli}`) || owner === `install:${cli}` || /^(login|logout):/.test(owner);
}

export function cliBusy(supervisor: Pick<Supervisor, 'leases'>, cli: UpdatedCli): boolean {
  return supervisor.leases().some((lease) => usesCli(lease.owner, cli));
}

/** True when an account of this CLI is on and runs on this PC, outside a test profile. */
function inUse(deps: Pick<CliUpdateDeps, 'accounts' | 'testProfile'>, cli: UpdatedCli): boolean {
  if (deps.testProfile ?? Boolean(process.env.WORKFORCE_TEST_DATA)) return false;
  return deps.accounts().some((account) => account.provider === cli && account.enabled && !account.deviceId);
}

/** The version the CLI names; undefined when it does not answer. */
async function versionOf(cli: UpdatedCli, exe: Executable, deps: CliUpdateDeps, env: NodeJS.ProcessEnv): Promise<string | undefined> {
  const result = await runCli(deps.supervisor, exe, ['--version'], { env, cwd: deps.cwd, timeoutMs: VERSION_TIMEOUT_MS, owner: `${cli}-update` }).catch(() => undefined);
  return result?.code === 0 ? VERSION.exec(result.stdout)?.[0] : undefined;
}

const updating = new Set<UpdatedCli>();

/** Reserve before any callback or await, including a lookup that re-enters the updater. */
export async function updateCli(cli: UpdatedCli, deps: CliUpdateDeps): Promise<CliUpdateOutcome> {
  if (deps.demo) return 'missing';
  if (updating.has(cli)) return 'busy';
  updating.add(cli);
  let interrupted = false;
  const off = deps.supervisor.onEnd(({ owner }) => {
    if (owner !== `${cli}-update` && usesCli(owner, cli)) interrupted = true;
  });
  const idle = () => inUse(deps, cli) && !interrupted && !cliBusy(deps.supervisor, cli);
  try {
    if (!inUse(deps, cli)) return 'unused';
    if (cliBusy(deps.supervisor, cli)) return 'busy';
    const exe = await deps.finder.find(cli);
    if (!exe) return 'missing';
    if (IN_APP.test(exe.command) || IN_APP.test(exe.path)) return 'app';
    if (!idle()) return 'busy';
    if (cli === 'codex') {
      const managed = deps.finder.managedCodex;
      if (!managed || (deps.platform ?? process.platform) !== 'win32') return 'unmanaged';
      const result = await managed.update(exe, deps, idle).catch(() => 'failed' as const);
      if (result === 'failed') deps.log.warn('Codex update failed');
      if (typeof result === 'string') return result;
      deps.finder.clear();
      deps.log.info('Codex updated', result);
      deps.onUpdated(cli);
      return 'updated';
    }
    const env = childEnv(deps.env ?? process.env, {});
    const before = await versionOf(cli, exe, deps, env);
    if (!idle()) return 'busy';
    const result = await runCli(deps.supervisor, exe, ['update'], {
      env, cwd: deps.cwd, timeoutMs: deps.timeoutMs ?? UPDATE_TIMEOUT_MS, owner: `${cli}-update`, maxBytes: 64 * 1024,
    }).catch(() => undefined);
    if (!result || result.timedOut || result.code !== 0) {
      deps.log.warn(`${NAME[cli]} update failed`, { code: result?.code ?? null, timedOut: result?.timedOut ?? false });
      return 'failed';
    }
    const after = await versionOf(cli, exe, deps, env);
    if (!after || after === before) return 'current';
    deps.finder.clear();
    deps.log.info(`${NAME[cli]} updated`, { from: before ?? null, to: after });
    if (!verifiedCli(cli, after)) deps.log.warn(`${NAME[cli]} ${after} is not on the verified list: sessions start anew after a restart until Autark lists it`, { version: after });
    deps.onUpdated(cli);
    return 'updated';
  } finally {
    off();
    updating.delete(cli);
  }
}

/**
 * Starts one update cycle per CLI (first shortly after start, then every 6 h); a busy runtime, or a profile whose first
 * account of that CLI is not there yet, tries again in 10 min (that retry only reads the account list). Returns stop.
 */
export function keepClisCurrent(deps: CliUpdateDeps & { firstAfterMs?: number; everyMs?: number; retryMs?: number }): () => void {
  const timers = new Map<UpdatedCli, ReturnType<typeof setTimeout>>();
  let stopped = false;
  const plan = (cli: UpdatedCli, ms: number) => {
    if (stopped) return;
    const timer = setTimeout(() => {
      void updateCli(cli, deps)
        .catch(() => 'failed' as const)
        .then((outcome) => plan(cli, outcome === 'busy' || outcome === 'unused' ? deps.retryMs ?? RETRY_MS : deps.everyMs ?? EVERY_MS));
    }, ms);
    timer.unref?.();
    timers.set(cli, timer);
  };
  for (const cli of UPDATED_CLIS) plan(cli, deps.firstAfterMs ?? FIRST_AFTER_MS);
  return () => { stopped = true; for (const timer of timers.values()) clearTimeout(timer); };
}
