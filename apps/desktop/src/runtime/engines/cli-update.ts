// Keep enabled local plan CLIs current; relist when the copy Autark starts names another version (also one another
// company's runtime, the person or the CLI's own updater put there).
// 22.12.2026 (Claude Opus 5.6 came out and Autark listed it nowhere: the Codex desktop app's copy stayed old for good, and an
// update waited for a moment without agents, which a busy PC never has): Claude Code updates in place without waiting (its
// own `claude update`; a running claude.exe keeps running, npm moves its folder aside); Codex updates in place only while no
// process runs it, else Autark puts its own current copy beside it (engines/cli-own.ts, accounts/programs.ts) and the next
// sessions start from that one. A copy another app manages is never touched; when it is older than npm's latest, Autark's
// own copy of that latest is used instead. ACP CLIs keep their own updaters, only while none of their processes runs.
// 24.12.2026 (no Opus 5.6 on a PC whose Claude Code follows its "stable" channel): `claude update` ends well there and leaves
// 2.1.352 while npm's latest is 2.1.358. An updater that ended well twice and is still behind gets an own copy beside it too;
// the person's copy and its channel stay as they are.
// 28.12.2026: on a phone nothing here fetches: a program is up to 180 MB of the person's data plan, so only their tap brings a
// newer one (remote/phone-programs.ts). There this only sees that a copy changed and removes the ones before it (onPhone).
// Owns: the periodic plan-CLI update check and when the engines relist. Never: installs a missing CLI, touches another app's
// copy or a CLI's sign-in.

import { realpath } from 'node:fs/promises';
import * as path from 'node:path';
import { ACP_PROVIDERS, acpProvider, type AcpPlanProvider } from './acp/providers.ts';
import type { Supervisor } from '../system/supervisor.ts';
import type { Executable, ExecutableFinder } from '../accounts/executables.ts';
import { runCli, type CliResult } from '../accounts/cli.ts';
import { NPM_PACKAGES, npmCommand, npmInstaller, type InstallRoute } from '../accounts/install.ts';
import { compareVersions, isOwnCli, OWN_PACKAGES, ownPrograms, RELEASE, type OwnCli } from '../accounts/programs.ts';
import { childEnv } from './codex/server.ts';
import { verifiedCli } from './managed-path.ts';
import { noteCliUpdate } from './cli-update-note.ts';
import { installOwn, ownVersions, pruneLeftovers, pruneOwn, retireOwn, versionOf as askVersion, withLock, type LeftoversSeen, type OwnDeps } from './cli-own.ts';
import { processes, programRuns, runningTest, type Processes, type RunningTest } from './cli-running.ts';
import type { Account } from '../../shared/model/providers.ts';

/** Those of which this updater keeps Autark's own copy on a PC; the other own copies are a phone's (accounts/phone-install.ts). */
export type PcOwnCli = Extract<OwnCli, 'claude' | 'codex'>;
export type UpdatedCli = 'claude' | 'codex' | AcpPlanProvider;
const UPDATED_CLIS: readonly UpdatedCli[] = ['claude', 'codex', ...Object.values(ACP_PROVIDERS).map(spec => spec.provider)];

export interface CliUpdateDeps {
  supervisor: Supervisor;
  finder: ExecutableFinder;
  log: { info(msg: string, data?: Record<string, unknown>): void; warn(msg: string, data?: Record<string, unknown>): void };
  /** The copy Autark starts names another version: the engines drop what the old one said, the catalog lists again. */
  onUpdated(cli: UpdatedCli): void;
  /** This profile's accounts, read at each attempt. */
  accounts(): readonly Pick<Account, 'provider' | 'enabled' | 'deviceId'>[];
  /** This PC's folder of Autark's own CLI copies (root/companies.ts programsFolder); without it, none are made. */
  programs?: string;
  /** This runtime is Autark's Linux on a phone (HostApi.noScreen): it looks and tidies, and fetches nothing. */
  phone?: boolean;
  /** Default: the runtime's own WORKFORCE_TEST_DATA (`env` is only the update process's). */
  testProfile?: boolean;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  demo?: boolean;
  platform?: NodeJS.Platform;
  arch?: string;
  timeoutMs?: number;
  now?: () => number;
  /** Whether a program of these folders runs on this PC (default cli-own.ts runningTest). */
  running?: RunningTest;
  /** This PC's processes (default cli-own.ts processes): whether npm installs right now, and the running test's list. */
  processes?: Processes;
}

/**
 * 'app': a copy inside an app, which brings its own updates (with no npm here for an own copy); 'busy': a process runs it,
 * or another runtime holds the lock – the next try comes sooner.
 */
export type CliUpdateOutcome = 'updated' | 'current' | 'busy' | 'missing' | 'unused' | 'failed' | 'app';

/**
 * What one CLI's checks remember between them: the copy last started, what was last logged, the own install that failed
 * last, npm's leftovers beside the PC's copy as first seen (cli-own.ts pruneLeftovers: their own time says nothing), and the
 * CLIs whose own updater ended well at the last look and still left them behind npm's latest.
 */
export interface CliWatch {
  seen: Map<UpdatedCli, { path: string; version?: string }>;
  logged: Map<UpdatedCli, { key: string; at: number }>;
  ownFailed: Map<PcOwnCli, { version: string; at: number }>;
  leftovers: LeftoversSeen;
  behind: Set<PcOwnCli>;
}
export const cliWatch = (): CliWatch => ({ seen: new Map(), logged: new Map(), ownFailed: new Map(), leftovers: new Map(), behind: new Set() });

const UPDATE_TIMEOUT_MS = 10 * 60_000;
const VERSION_TIMEOUT_MS = 30_000;
const FIRST_AFTER_MS = 2 * 60_000;
/** Claude Code, Codex and Gemini CLI: a check costs a `--version` and an `npm view` – a new release reaches new sessions within about half an hour. */
const OFTEN_MS = 30 * 60_000;
const EVERY_MS = 2 * 60 * 60_000;
const RETRY_MS = 10 * 60_000;
/** The same outcome is logged again after a day. */
const RELOG_MS = 24 * 60 * 60_000;
/**
 * An own install that failed is tried again for the same version only after this (each try unpacks a few hundred MB, and one
 * that fails for a setting of this PC – npm's ignore-scripts, omit=optional – fails again); a newer version tries at once.
 */
const OWN_RETRY_MS = 12 * 60 * 60_000;
const OFTEN: ReadonlySet<UpdatedCli> = new Set(['claude', 'codex', 'gemini-cli']);
/** A copy inside an app: the Codex desktop app's hashed folder (%LOCALAPPDATA%\OpenAI\Codex\bin\<hash>\), a Store package, an app bundle. */
const IN_APP = /[\\/]OpenAI[\\/]Codex[\\/]bin[\\/][^\\/]+[\\/]|[\\/]WindowsApps[\\/]|\.app[\\/]Contents[\\/]/i;
/** "2.1.321 (Claude Code)", "codex-cli 0.171.0-alpha.13". */
const VERSION = /\d+\.\d+\.\d+[^\s()]*/;

const inApp = (exe: Executable) => IN_APP.test(exe.command) || IN_APP.test(exe.path);
const older = (version: string | undefined, than: string | undefined) => Boolean(than && (!version || compareVersions(version, than) < 0));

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

/** The package folder of a copy in npm's global folder; undefined for any other (Homebrew, pnpm, a standalone install). */
async function globalNpm(exe: Executable, pkg: string, platform: NodeJS.Platform): Promise<string | undefined> {
  const name = pkg.slice(0, pkg.lastIndexOf('@') > 0 ? pkg.lastIndexOf('@') : pkg.length);
  if (platform !== 'win32') {
    const dir = path.resolve(path.dirname(exe.path), '../lib/node_modules', name);
    const target = await realpath(exe.path).catch(() => '');
    return target.startsWith(dir + '/') ? dir : undefined;
  }
  const dir = path.win32.join(path.win32.dirname(exe.path), 'node_modules', name);
  const own = dir.toLowerCase() + '\\';
  return [exe.command, ...exe.prefixArgs].some((part) => part.toLowerCase().startsWith(own)) ? dir : undefined;
}

/**
 * The package folder (…/node_modules/@anthropic-ai/claude-code) the PC's copy runs from, where npm leaves the folders it moved
 * aside; undefined for any other copy (a native install, inside an app, Autark's own). Off Windows by the real path of what
 * the finder named (a link in npm's bin folder).
 */
async function npmPackage(exe: Executable, pkg: string, platform: NodeJS.Platform, programs: string): Promise<string | undefined> {
  if (inApp(exe)) return undefined;
  const win = platform === 'win32';
  const sep = win ? '\\' : '/';
  const fold = (text: string) => (win ? text.toLowerCase() : text);
  const marker = fold(`${sep}node_modules${sep}${pkg.split('/').join(sep)}${sep}`);
  const parts = win ? [exe.command, ...exe.prefixArgs, exe.path] : [await realpath(exe.path).catch(() => exe.path), ...exe.prefixArgs];
  const own = fold(programs.endsWith(sep) ? programs : programs + sep);
  for (const part of parts) {
    const at = fold(part).indexOf(marker);
    if (at >= 0 && !fold(part).startsWith(own)) return part.slice(0, at + marker.length - 1);
  }
  return undefined;
}

/** How this install updates in place (see the header); undefined for a copy inside an app or one without a known updater. */
async function updateRoute(cli: UpdatedCli, exe: Executable, deps: Pick<CliUpdateDeps, 'finder' | 'platform'>, env: NodeJS.ProcessEnv): Promise<(InstallRoute & { check?: InstallRoute }) | undefined> {
  if (inApp(exe)) return undefined;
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

const versionOf = (cli: UpdatedCli, exe: Executable, deps: CliUpdateDeps, env: NodeJS.ProcessEnv) => askVersion(deps.supervisor, exe, `${cli}-update`, env, deps.cwd);

function run(cli: UpdatedCli, route: InstallRoute, deps: CliUpdateDeps, env: NodeJS.ProcessEnv, timeoutMs: number, maxBytes?: number): Promise<CliResult | undefined> {
  return runCli(deps.supervisor, { command: route.command, prefixArgs: [], path: route.command }, route.args, {
    env: route.env ?? env, cwd: deps.cwd, timeoutMs, owner: `${cli}-update`, ...(maxBytes ? { maxBytes } : {}),
  }).catch(() => undefined);
}

const failedRun = (result: CliResult | undefined) => !result || result.timedOut || result.code !== 0;

function nameOf(cli: UpdatedCli): string {
  return acpProvider(cli)?.name ?? (cli === 'claude' ? 'Claude Code' : 'Codex');
}

/**
 * Logs an outcome with its versions once, and again only when it or a version changes, or after a day – a failure too (npm
 * that cannot be reached all day is one warning, not one every half hour). `quiet`: only remembered – the change line just
 * said it ("Codex updated").
 */
function report(cli: UpdatedCli, outcome: CliUpdateOutcome, data: Record<string, unknown>, deps: CliUpdateDeps, watch: CliWatch, quiet = false): void {
  if (outcome === 'unused' || outcome === 'missing' || outcome === 'updated') return; // 'updated' is the change line itself (noticed)
  const now = (deps.now ?? Date.now)();
  const key = JSON.stringify([outcome, data]);
  const last = watch.logged.get(cli);
  if (last && last.key === key && now - last.at < RELOG_MS) return;
  watch.logged.set(cli, { key, at: now });
  if (quiet) return;
  if (outcome === 'failed') deps.log.warn(`${nameOf(cli)} update failed`, data);
  else deps.log.info(`${nameOf(cli)} update check: ${outcome}`, data);
}

type Look = { exe: Executable; version?: string };
const programOf = (cli: UpdatedCli) => (cli === 'claude' || cli === 'codex' ? cli : ACP_PROVIDERS[cli].cli);

/** The copy Autark starts now, looked up anew, with the version it names (`known`: just read from that same copy). */
async function look(cli: UpdatedCli, deps: CliUpdateDeps, env: NodeJS.ProcessEnv, known?: Look): Promise<Look | undefined> {
  const id = programOf(cli);
  deps.finder.forget(id);
  const exe = await deps.finder.find(id);
  if (!exe) return undefined;
  return { exe, version: known?.version && known.exe.path === exe.path ? known.version : await versionOf(cli, exe, deps, env) };
}

/**
 * When the copy Autark starts is another one or names another version than at the last look, the change is logged and named
 * in later turn errors, and the engines relist (onUpdated) – whoever made it: this runtime, another company's, the person or
 * the CLI's own updater. The first look only remembers.
 */
function noticed(cli: UpdatedCli, look: Look | undefined, deps: CliUpdateDeps, watch: CliWatch, own?: boolean): boolean {
  if (!look?.version) return false; // it does not answer now: no relist on a guess
  const now = { path: look.exe.path, version: look.version };
  const before = watch.seen.get(cli);
  watch.seen.set(cli, now);
  if (!before || (before.path === now.path && before.version === now.version)) return false;
  const name = nameOf(cli);
  deps.finder.clear();
  deps.log.info(`${name} updated`, { from: before.version ?? null, to: now.version, ...(own !== undefined ? { own } : {}) });
  if (before.version !== now.version) noteCliUpdate(cli, name, before.version, now.version); // a turn that fails afterwards names this change in its error
  // Not yet controlled (the version watch in the CI harness checks each new npm latest within a day): its sessions start anew
  // from the filtered history after each restart until Autark lists it – a cost, not a leak.
  if (!acpProvider(cli) && !verifiedCli(cli, now.version)) deps.log.warn(`${name} ${now.version} is not on the verified list: sessions start anew after a restart until Autark lists it`, { version: now.version });
  deps.onUpdated(cli);
  return true;
}

/** npm's latest release of an own-copy CLI; undefined without npm or an answer that is no plain release. */
async function latestOf(cli: PcOwnCli, npm: Executable | null, deps: CliUpdateDeps, env: NodeJS.ProcessEnv): Promise<string | undefined> {
  if (!npm) return undefined;
  const route = npmCommand(npm, deps.platform ?? process.platform, env, ['view', `${OWN_PACKAGES[cli]}@latest`, 'version']);
  const result = await run(cli, route, deps, env, VERSION_TIMEOUT_MS);
  const version = result?.code === 0 ? result.stdout.trim() : '';
  return RELEASE.test(version) ? version : undefined;
}

/** Claude Code and Codex: in place where that is safe, else Autark's own copy beside it (see the header). */
async function updateOwnable(cli: PcOwnCli, deps: CliUpdateDeps, watch: CliWatch, env: NodeJS.ProcessEnv): Promise<CliUpdateOutcome> {
  const platform = deps.platform ?? process.platform;
  const list = deps.processes ?? processes(deps.supervisor, platform);
  const running = deps.running ?? runningTest(deps.supervisor, platform, list);
  const arch = deps.arch ?? process.arch;
  // No own copy where npm's package brings no program for this PC (Codex has no build for every platform): as without the folder.
  const own: OwnDeps | undefined = deps.programs && ownPrograms(deps.programs, cli, platform, arch).length ? {
    supervisor: deps.supervisor, programs: deps.programs, platform, arch, env, now: deps.now ?? Date.now, running, timeoutMs: deps.timeoutMs,
  } : undefined;
  const ownNow = own ? (await ownVersions(own, cli)).filter((one) => !one.retired) : [];
  const start = await look(cli, deps, env);
  const other = await deps.finder.findInstalled(cli);
  if (!start && !other) return 'missing'; // never installed here
  let changed = noticed(cli, start, deps, watch); // another runtime, the person or the CLI's own updater was here since
  const otherVersion = other ? (other.path === start?.exe.path ? start.version : await versionOf(cli, other, deps, env)) : undefined;
  const npm = await deps.finder.find('npm');
  const latest = await latestOf(cli, npm, deps, env);
  const data: Record<string, unknown> = { version: otherVersion ?? null, latest: latest ?? null };
  let outcome: CliUpdateOutcome = 'current';
  /**
   * Why the PC's copy does not do: inside an app, running (Codex), no updater or a failed one, one that ends well and stays
   * behind (Claude Code's stable channel), or Autark's own copy is in use.
   */
  let why: 'app' | 'busy' | 'failed' | 'behind' | 'own' | undefined = ownNow.length ? 'own' : undefined;
  let installed = otherVersion;
  const lock = <T>(work: () => Promise<T>) => (own ? withLock(own, cli, work) : work());

  if (other && inApp(other)) why = 'app';
  else if (other && (latest ? older(otherVersion, latest) : true)) {
    const route = await updateRoute(cli, other, deps, env);
    // A running claude keeps running from its old files (npm moves the folder aside; the native installer keeps versions side by
    // side). A running Codex starts its helper beside it by path: replaced under it, the two would not match – never while it
    // runs, here (this runtime's processes, while they start the PC's copy) or anywhere on this PC (its program file is in use).
    const busy = cli === 'codex' && ((start?.exe.path === other.path && cliBusy(deps.supervisor, cli)) || await programRuns(other, platform, running));
    let due = true;
    if (!route) why = 'failed';
    else if (busy) { why ??= 'busy'; if (!own || !npm || !latest) outcome = 'busy'; due = false; }
    else if (route.check && !latest) {
      // npm install would otherwise reinstall a current CLI on every check.
      const view = await run(cli, route.check, deps, env, VERSION_TIMEOUT_MS);
      if (!view || view.code !== 0 || !VERSION.test(view.stdout)) { report(cli, 'failed', { ...data, why: 'npm view' }, deps, watch); return 'failed'; }
      due = view.stdout.trim() !== otherVersion;
    }
    if (route && due) {
      const ran = await lock(async () => ({ result: await run(cli, route, deps, env, deps.timeoutMs ?? UPDATE_TIMEOUT_MS, 64 * 1024) }));
      if (!ran) outcome = 'busy'; // another runtime updates it right now: the next look sees its result
      else if (failedRun(ran.result)) {
        report(cli, 'failed', { code: ran.result?.code ?? null, timedOut: ran.result?.timedOut ?? false, version: otherVersion ?? null }, deps, watch);
        outcome = 'failed';
        why = 'failed';
      } else {
        installed = await versionOf(cli, other, deps, env);
        // Not at the first look: right after a release the download behind the updater can come minutes later than npm's, and
        // an own copy is a few hundred MB. A copy that names no version now says nothing about its channel.
        if (latest && installed && older(installed, latest)) {
          if (watch.behind.has(cli)) why ??= 'behind';
          watch.behind.add(cli);
        } else if (installed) watch.behind.delete(cli);
      }
    }
  } else if (other) watch.behind.delete(cli); // current: the next release gets its first look again

  // Autark's own copy, when the PC's does not do and is behind npm's latest; the finder takes the newest usable one.
  const best = [installed, ...ownNow.map((one) => one.version)].filter((one): one is string => Boolean(one)).sort((a, b) => compareVersions(b, a))[0];
  if (own && npm && latest && why && older(best, latest)) {
    const failed = watch.ownFailed.get(cli);
    if (failed?.version === latest && own.now() - failed.at < OWN_RETRY_MS) outcome = 'failed'; // warned when it failed
    else {
      const done = await lock(() => installOwn(cli, latest, npm, own));
      if (done === undefined) outcome = 'busy';
      else if (!done.ok) {
        watch.ownFailed.set(cli, { version: latest, at: own.now() });
        report(cli, 'failed', { ...data, own: latest, why: done.why, code: done.result?.code ?? null, timedOut: done.result?.timedOut ?? false }, deps, watch);
        outcome = 'failed';
      } else {
        watch.ownFailed.delete(cli);
        if (outcome !== 'failed') outcome = 'current';
      }
    }
  } else if (why === 'app' && !ownNow.length) outcome = 'app'; // no npm here, no answer from it, or no own copy for this PC: the app's copy stays in use
  let ownInUse = false;
  if (own) {
    await retireOwn(cli, installed, own); // an own copy the PC's caught up with, or an older own one, is no longer chosen
    ownInUse = (await ownVersions(own, cli)).some((one) => !one.retired);
    // Under the lock: no install of this runtime or another company's runs meanwhile (npm's own leftovers have more guards).
    const pkg = other ? await npmPackage(other, OWN_PACKAGES[cli], platform, own.programs) : undefined;
    const works = async () => Boolean(other && await versionOf(cli, other, deps, env));
    const gone = await lock(async () => [
      ...await pruneOwn(cli, own).catch(() => []),
      ...(pkg ? await pruneLeftovers(pkg, OWN_PACKAGES[cli], watch.leftovers, works, { ...own, processes: list }).catch(() => []) : []),
    ]);
    if (gone?.length) deps.log.info(`${nameOf(cli)} old copies removed`, { count: gone.length });
  }
  const end = await look(cli, deps, env, other ? { exe: other, version: installed } : undefined);
  changed = noticed(cli, end, deps, watch, own ? ownInUse : undefined) || changed;
  // `version`: the PC's copy now; `was`: before it updated in place (while Autark's own copy stays chosen, no change line says it).
  const final = {
    ...data, version: installed ?? null, ...(installed !== otherVersion ? { was: otherVersion ?? null } : {}),
    starts: end?.version ?? null, ...(own ? { own: ownInUse } : {}), ...(why && why !== 'own' ? { why } : {}),
  };
  if (outcome !== 'failed') report(cli, outcome, final, deps, watch, changed && outcome === 'current');
  return changed ? 'updated' : outcome;
}

/** An ACP CLI: its own updater (npm for Gemini CLI in npm's global folder), only while none of its processes runs. */
async function updateAcp(cli: AcpPlanProvider, deps: CliUpdateDeps, watch: CliWatch, env: NodeJS.ProcessEnv): Promise<CliUpdateOutcome> {
  const platform = deps.platform ?? process.platform;
  const start = await look(cli, deps, env);
  if (!start) return 'missing';
  if (noticed(cli, start, deps, watch)) return 'updated'; // another runtime or its own updater was quicker
  const { exe, version: before } = start;
  const data = { version: before ?? null };
  const route = await updateRoute(cli, exe, deps, env);
  if (!route) { report(cli, 'app', data, deps, watch); return 'app'; }
  const running = deps.running ?? runningTest(deps.supervisor, platform);
  // Only a program file shows another runtime's process (Windows: a running .exe is locked); a Node.js CLI's script does not.
  const busy = async () => cliBusy(deps.supervisor, cli) || (platform === 'win32' && /\.exe$/i.test(exe.command) && await programRuns(exe, platform, running));
  if (await busy()) { report(cli, 'busy', data, deps, watch); return 'busy'; }
  // npm install would otherwise reinstall a current CLI on every check.
  if (route.check) {
    const latest = await run(cli, route.check, deps, env, VERSION_TIMEOUT_MS);
    if (!latest || latest.code !== 0 || !VERSION.test(latest.stdout)) { report(cli, 'failed', { ...data, why: 'npm view' }, deps, watch); return 'failed'; }
    if (latest.stdout.trim() === before) { report(cli, 'current', data, deps, watch); return 'current'; }
  }
  if (await busy()) { report(cli, 'busy', data, deps, watch); return 'busy'; }
  const update = async () => ({ result: await run(cli, route, deps, env, deps.timeoutMs ?? UPDATE_TIMEOUT_MS, 64 * 1024) });
  // Two runtimes never update one copy at once (the lock lives beside Autark's own copies, one per CLI).
  const ran = deps.programs ? await withLock({ programs: deps.programs, platform, now: deps.now ?? Date.now }, cli, update) : await update();
  if (!ran) { report(cli, 'busy', data, deps, watch); return 'busy'; }
  const { result } = ran;
  if (failedRun(result)) {
    report(cli, 'failed', { code: result?.code ?? null, timedOut: result?.timedOut ?? false }, deps, watch);
    return 'failed';
  }
  const end = await look(cli, deps, env);
  if (noticed(cli, end, deps, watch)) { report(cli, 'current', { version: end?.version ?? null }, deps, watch, true); return 'updated'; }
  report(cli, 'current', data, deps, watch);
  return 'current';
}

/** On a phone: the copies an update left behind go once nothing runs from them, plan or no plan, and a changed copy is noticed. Fetches nothing. */
async function onPhone(cli: UpdatedCli, deps: CliUpdateDeps, watch: CliWatch, env: NodeJS.ProcessEnv): Promise<CliUpdateOutcome> {
  const platform = deps.platform ?? process.platform;
  const id = programOf(cli);
  if (deps.programs && isOwnCli(id)) {
    const own = { programs: deps.programs, platform, now: deps.now ?? Date.now, running: deps.running ?? runningTest(deps.supervisor, platform, deps.processes) };
    if ((await ownVersions(own, id)).some((one) => one.retired)) {
      const gone = await withLock({ ...own, alone: true }, id, () => pruneOwn(id, own));
      if (gone?.length) deps.log.info(`${nameOf(cli)} old copies removed`, { count: gone.length });
    }
  }
  if (!inUse(deps, cli)) return 'unused';
  const now = await look(cli, deps, env);
  if (!now) return 'missing';
  return noticed(cli, now, deps, watch) ? 'updated' : 'current';
}

/** One update attempt of one CLI; `watch` carries what earlier attempts saw (keepClisCurrent keeps one). */
export async function updateCli(cli: UpdatedCli, deps: CliUpdateDeps, watch: CliWatch = cliWatch()): Promise<CliUpdateOutcome> {
  if (deps.demo) return 'missing';
  const env = childEnv(deps.env ?? process.env, {});
  if (deps.phone) return onPhone(cli, deps, watch, env);
  if (!inUse(deps, cli)) return 'unused';
  return cli === 'claude' || cli === 'codex' ? updateOwnable(cli, deps, watch, env) : updateAcp(cli, deps, watch, env);
}

/**
 * Starts one update cycle per CLI (first shortly after start, then every 30 min for Claude Code, Codex and Gemini CLI and
 * every 2 h for the others); a busy CLI, or a profile whose first account of that CLI is not there yet, tries again in
 * 10 min (that retry only reads the account list). Returns stop.
 */
export function keepClisCurrent(deps: CliUpdateDeps & { firstAfterMs?: number; everyMs?: number; retryMs?: number }): () => void {
  const timers = new Map<UpdatedCli, ReturnType<typeof setTimeout>>();
  const watch = cliWatch();
  let stopped = false;
  const plan = (cli: UpdatedCli, ms: number) => {
    if (stopped) return;
    const timer = setTimeout(() => {
      void updateCli(cli, deps, watch)
        .catch((error: unknown) => { report(cli, 'failed', { why: error instanceof Error ? error.message.slice(0, 200) : 'error' }, deps, watch); return 'failed' as const; })
        .then((outcome) => plan(cli, outcome === 'busy' || outcome === 'unused' ? deps.retryMs ?? RETRY_MS : deps.everyMs ?? (OFTEN.has(cli) ? OFTEN_MS : EVERY_MS)));
    }, ms);
    timer.unref?.();
    timers.set(cli, timer);
  };
  for (const cli of UPDATED_CLIS) plan(cli, deps.firstAfterMs ?? FIRST_AFTER_MS);
  return () => { stopped = true; for (const timer of timers.values()) clearTimeout(timer); };
}
