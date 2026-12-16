// Keep enabled local plan CLIs current; check versions before and after to relist only on a change.
// Use each CLI's updater, except global npm Gemini and Codex (a running codex.exe locks itself on Windows).
// Never install a missing CLI here or update a copy managed by another app. Skip active sessions and retry.
// Owns: the periodic plan-CLI update check. Never: installs a missing CLI or touches another app's copy.

import { realpath } from 'node:fs/promises';
import { ACP_PROVIDERS, acpProvider, type AcpPlanProvider } from './acp/providers.ts';
import * as path from 'node:path';
import type { Supervisor } from '../system/supervisor.ts';
import type { Executable, ExecutableFinder } from '../accounts/executables.ts';
import { runCli } from '../accounts/cli.ts';
import { NPM_PACKAGES, npmInstaller, type InstallRoute } from '../accounts/install.ts';
import { childEnv } from './codex/server.ts';
import { verifiedCli } from './managed-path.ts';
import { noteCliUpdate } from './cli-update-note.ts';
import type { Account } from '../../shared/model/providers.ts';

export { codexUpdateOffer } from './codex/release.ts';

export type UpdatedCli = 'claude' | 'codex' | AcpPlanProvider;
const UPDATED_CLIS: readonly UpdatedCli[] = ['claude', 'codex', ...Object.values(ACP_PROVIDERS).map(spec => spec.provider)];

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
  timeoutMs?: number;
}

/** 'app': a copy inside an app, which brings its own updates – nothing runs. */
export type CliUpdateOutcome = 'updated' | 'current' | 'busy' | 'missing' | 'unused' | 'failed' | 'app';

const UPDATE_TIMEOUT_MS = 10 * 60_000;
const VERSION_TIMEOUT_MS = 30_000;
const FIRST_AFTER_MS = 2 * 60_000;
const EVERY_MS = 2 * 60 * 60_000;
const RETRY_MS = 10 * 60_000;
/** A copy inside an app: the Codex desktop app's hashed folder (%LOCALAPPDATA%\OpenAI\Codex\bin\<hash>\), a Store package, an app bundle. */
const IN_APP = /[\\/]OpenAI[\\/]Codex[\\/]bin[\\/][^\\/]+[\\/]|[\\/]WindowsApps[\\/]|\.app[\\/]Contents[\\/]/i;
/** "2.1.321 (Claude Code)", "codex-cli 0.171.0-alpha.13". */
const VERSION = /\d+\.\d+\.\d+[^\s()]*/;

/** True while a process of this CLI of the runtime runs (turns, app-servers, checks, probes): their lease owners start with its id. */
export function cliBusy(supervisor: Pick<Supervisor, 'leases'>, cli: UpdatedCli): boolean {
  // ACP lease owners carry an account id, not a provider. Wait until ACP is idle.
  return supervisor.leases().some(({ owner }) => owner.startsWith(cli) || (acpProvider(cli) && owner.startsWith('acp')));
}

/** True when an account of this CLI is on and runs on this PC, outside a test profile. */
function inUse(deps: Pick<CliUpdateDeps, 'accounts' | 'testProfile'>, cli: UpdatedCli): boolean {
  if (deps.testProfile ?? Boolean(process.env.WORKFORCE_TEST_DATA)) return false;
  return deps.accounts().some((account) => account.provider === cli && account.enabled && !account.deviceId);
}

// Only update a global npm package, never replace a Homebrew or pnpm installation with an npm copy.
async function globalNpm(exe: Executable, pkg: string, platform: NodeJS.Platform): Promise<boolean> {
  const name = pkg.slice(0, pkg.lastIndexOf('@'));
  if (platform !== 'win32') {
    const target = await realpath(exe.path).catch(() => '');
    return target.startsWith(path.resolve(path.dirname(exe.path), '../lib/node_modules', name) + '/');
  }
  const own = path.win32.join(path.win32.dirname(exe.path), 'node_modules', name).toLowerCase() + '\\';
  return [exe.command, ...exe.prefixArgs].some((part) => part.toLowerCase().startsWith(own));
}

/** How this install updates (see the header); undefined for a copy inside an app. */
async function updateRoute(cli: UpdatedCli, exe: Executable, deps: Pick<CliUpdateDeps, 'finder' | 'platform'>, env: NodeJS.ProcessEnv): Promise<(InstallRoute & { check?: InstallRoute }) | undefined> {
  if (IN_APP.test(exe.command) || IN_APP.test(exe.path)) return undefined;
  if (cli === 'gemini-cli' || cli === 'codex') {
    const platform = deps.platform ?? process.platform;
    const pkg = NPM_PACKAGES[cli];
    if (await globalNpm(exe, pkg, platform)) {
      const npm = await deps.finder.find('npm');
      if (npm) return { ...npmInstaller(npm, platform, env, pkg), check: npmInstaller(npm, platform, env, pkg, true) };
    }
    if (cli === 'gemini-cli') return undefined;
  }
  const args = cli === 'kimi-cli' ? ['upgrade', '-y'] : ['update'];
  return { command: exe.command, args: [...exe.prefixArgs, ...args], env };
}

/** The version the CLI names; undefined when it does not answer. */
async function versionOf(cli: UpdatedCli, exe: Executable, deps: CliUpdateDeps, env: NodeJS.ProcessEnv): Promise<string | undefined> {
  const result = await runCli(deps.supervisor, exe, ['--version'], { env, cwd: deps.cwd, timeoutMs: VERSION_TIMEOUT_MS, owner: `${cli}-update` }).catch(() => undefined);
  return result?.code === 0 ? VERSION.exec(result.stdout)?.[0] : undefined;
}

/** One update attempt of one CLI. */
export async function updateCli(cli: UpdatedCli, deps: CliUpdateDeps): Promise<CliUpdateOutcome> {
  if (deps.demo) return 'missing';
  if (!inUse(deps, cli)) return 'unused';
  const spec = acpProvider(cli);
  const name = spec?.name ?? (cli === 'claude' ? 'Claude Code' : 'Codex');
  const exe = await deps.finder.find(cli === 'claude' || cli === 'codex' ? cli : ACP_PROVIDERS[cli].cli);
  if (!exe) return 'missing';
  const env = childEnv(deps.env ?? process.env, {});
  const route = await updateRoute(cli, exe, deps, env);
  if (!route) return 'app';
  if (cliBusy(deps.supervisor, cli)) return 'busy';
  const before = await versionOf(cli, exe, deps, env);
  // npm install would otherwise reinstall a current CLI on every check.
  if (route.check) {
    const { command, args } = route.check;
    const latest = await runCli(deps.supervisor, { command, prefixArgs: [], path: command }, args, {
      env, cwd: deps.cwd, timeoutMs: VERSION_TIMEOUT_MS, owner: `${cli}-update`,
    }).catch(() => undefined);
    if (!latest || latest.code !== 0 || !VERSION.test(latest.stdout)) return 'failed';
    if (latest.stdout.trim() === before) return 'current';
  }
  if (cliBusy(deps.supervisor, cli)) return 'busy';
  const result = await runCli(deps.supervisor, { command: route.command, prefixArgs: [], path: route.command }, route.args, {
    env: route.env ?? env, cwd: deps.cwd, timeoutMs: deps.timeoutMs ?? UPDATE_TIMEOUT_MS, owner: `${cli}-update`, maxBytes: 64 * 1024,
  }).catch(() => undefined);
  if (!result || result.timedOut || result.code !== 0) {
    deps.log.warn(`${name} update failed`, { code: result?.code ?? null, timedOut: result?.timedOut ?? false });
    return 'failed';
  }
  const after = await versionOf(cli, exe, deps, env);
  if (!after || after === before) return 'current';
  deps.finder.clear();
  deps.log.info(`${name} updated`, { from: before ?? null, to: after });
  noteCliUpdate(cli, name, before, after); // a turn that fails afterwards names this change in its error
  // Not yet controlled (the version watch in the CI harness checks each new npm latest within a day): its sessions start anew
  // from the filtered history after each restart until Autark lists it – a cost, not a leak.
  if (!spec && !verifiedCli(cli, after)) deps.log.warn(`${name} ${after} is not on the verified list: sessions start anew after a restart until Autark lists it`, { version: after });
  deps.onUpdated(cli);
  return 'updated';
}

/**
 * Starts one update cycle per CLI (first shortly after start, then every 2 h); a busy runtime, or a profile whose first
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
