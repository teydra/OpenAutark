// Plan CLIs stay current (engines/cli-update.ts, Fest 22.11.2026; 22.12.2026: also while agents never pause). Claude Code by
// `claude update`, also while a turn runs; Codex by `codex update` (standalone, brew, bun, pnpm) or, in npm's global folder, by
// `npm install -g @openai/codex@latest`, only while nothing runs it – else, and for a copy inside an app (the Codex desktop
// app), Autark's own copy of npm's latest (engines/cli-own.ts), which the finder then takes. ACP CLIs by their own updater
// while idle. Only for a profile with an account of that CLI in use on this PC, never in a test profile or the demo;
// "updated" means the copy Autark starts names another version, and only then the engines relist. Each outcome is logged
// once with its versions.
// Owns: these assertions only. Never runs a real CLI or installer (scripted supervisor; own copies in a temp folder).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { cliBusy, cliWatch, keepClisCurrent, updateCli, type CliUpdateDeps, type PcOwnCli, type UpdatedCli } from '../../../src/runtime/engines/cli-update.ts';
import { ExecutableFinder, type Executable, type FinderEnv } from '../../../src/runtime/accounts/executables.ts';
import { ownPrograms, RETIRED_FILE } from '../../../src/runtime/accounts/programs.ts';
import { LOCK_STALE_MS, PRUNE_AFTER_MS } from '../../../src/runtime/engines/cli-own.ts';
import { runningTest, type ProcessInfo } from '../../../src/runtime/engines/cli-running.ts';
import { fakeSpawn, testSupervisor, type SpawnCall } from './fakes.ts';

const LOCAL = 'C:\\Users\\p\\AppData\\Local';
const STANDALONE = `${LOCAL}\\Programs\\OpenAI\\Codex\\bin\\codex.exe`;
const DESKTOP_COPY = `${LOCAL}\\OpenAI\\Codex\\bin\\f71a721e0e6193a9\\codex.exe`; // measured on the owner's PC 22.11.2026
const NODE = 'C:\\Program Files\\nodejs\\node.exe';
const NPM = 'C:\\Program Files\\nodejs\\npm.cmd';
const NPM_CODEX: Executable = { command: NODE, prefixArgs: ['C:\\Users\\p\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\bin\\codex.js'], path: 'C:\\Users\\p\\AppData\\Roaming\\npm\\codex.cmd' };
const CLAUDE = 'C:\\Users\\p\\.local\\bin\\claude.exe';

type Acc = { provider: string; enabled: boolean; deviceId?: string };
const exe = (file: string): Executable => ({ command: file, prefixArgs: [], path: file });

/** A process the test starts as the runtime's own work: a Codex app-server or a Claude turn (print mode). */
const work = (call: SpawnCall) => call.args.includes('app-server') || call.args.includes('-p');

/**
 * updateCli over a scripted PC: `--version` names the installed version, the runtime's own work runs until it is stopped,
 * any other command "installs" `next` and exits with `code` (or hangs). No own copies (no programs folder).
 */
function rig(found: Record<string, Executable | null>, options: { version?: string; next?: string; code?: number | 'hang'; accounts?: Acc[]; env?: NodeJS.ProcessEnv } = {}) {
  let version = options.version ?? '0.167.0';
  const { spawn, calls } = fakeSpawn((call: SpawnCall) => {
    if (work(call)) return;
    setImmediate(() => {
      if (call.args.at(-1) === '--version') { call.child.stdout.write(`codex-cli ${version}\n`); call.child.exit(0); return; }
      if (call.args.includes('view')) { call.child.stdout.write(options.next ?? version); call.child.exit(0); return; }
      if (options.code === 'hang') return;
      if ((options.code ?? 0) === 0) version = options.next ?? version;
      call.child.exit(options.code ?? 0);
    });
  });
  const supervisor = testSupervisor(spawn);
  const log = { infos: [] as Array<[string, unknown]>, warns: [] as string[], info(msg: string, data?: unknown) { this.infos.push([msg, data]); }, warn(msg: string) { this.warns.push(msg); } };
  const updated: UpdatedCli[] = [];
  let clears = 0;
  const finder = {
    find: async (id: string) => found[id] ?? null, findInstalled: async (id: string) => found[id] ?? null, forget: () => {}, clear: () => { clears++; },
  } as unknown as ExecutableFinder;
  const accounts = options.accounts ?? [{ provider: 'codex', enabled: true }, { provider: 'claude', enabled: true }];
  const deps: CliUpdateDeps = {
    supervisor, finder, log, onUpdated: (cli) => { updated.push(cli); }, accounts: () => accounts as ReturnType<CliUpdateDeps['accounts']>,
    env: options.env ?? { PATH: 'C:\\Windows' }, testProfile: false, platform: 'win32', cwd: 'C:\\temp', running: async () => false, processes: async () => [],
  };
  const lines = () => calls.filter((call) => !work(call)).map((call) => [call.command, ...call.args].join(' '));
  return { deps, calls, lines, log, supervisor, updated, accounts, clears: () => clears, setVersion: (next: string) => { version = next; } };
}

test('an update to a Codex not on the verified list warns in the runtime log; a listed one does not (task_76a7vybn)', async () => {
  const listed = rig({ codex: exe(STANDALONE) }, { next: '0.172.0' });
  assert.equal(await updateCli('codex', listed.deps), 'updated');
  assert.deepEqual(listed.log.warns, []);
  const unchecked = rig({ codex: exe(STANDALONE) }, { next: '0.173.0' });
  assert.equal(await updateCli('codex', unchecked.deps), 'updated', 'the update itself stands');
  assert.deepEqual(unchecked.log.warns, ['Codex 0.173.0 is not on the verified list: sessions start anew after a restart until Autark lists it']);
  assert.deepEqual(unchecked.updated, ['codex'], 'the catalog lists again as for any update');
});

test('a standalone Codex updates with its own `codex update`; a new version lists the Codex accounts again', async () => {
  const r = rig({ codex: exe(STANDALONE) }, { next: '0.171.0' });
  assert.equal(await updateCli('codex', r.deps), 'updated');
  assert.deepEqual(r.lines(), [`${STANDALONE} --version`, `${STANDALONE} update`, `${STANDALONE} --version`]);
  assert.deepEqual(r.updated, ['codex']);
  assert.deepEqual(r.log.infos, [['Codex updated', { from: '0.167.0', to: '0.171.0' }]], 'the change line only: "current" afterwards says nothing new');
  assert.equal(r.clears(), 1, 'the finder looks again');
  assert.equal(r.calls[1].options.cwd, 'C:\\temp');
});

test('a Codex in npm\'s global folder updates by npm itself – its own updater would run npm from inside the locked codex.exe', async () => {
  const r = rig({ codex: NPM_CODEX, npm: exe(NPM) }, { next: '0.171.0' });
  assert.equal(await updateCli('codex', r.deps), 'updated');
  assert.deepEqual(r.lines(), [
    `${NODE} ${NPM_CODEX.prefixArgs[0]} --version`, 'cmd.exe /d /s /c npm view @openai/codex@latest version',
    'cmd.exe /d /s /c npm install -g @openai/codex@latest', `${NODE} ${NPM_CODEX.prefixArgs[0]} --version`,
  ]);
  assert.deepEqual(r.updated, ['codex']);

  const pnpm: Executable = { command: NODE, prefixArgs: [`${LOCAL}\\pnpm\\global\\5\\node_modules\\@openai\\codex\\bin\\codex.js`], path: `${LOCAL}\\pnpm\\codex.cmd` };
  const other = rig({ codex: pnpm, npm: exe(NPM) }, { next: '0.171.0' });
  assert.equal(await updateCli('codex', other.deps), 'updated');
  assert.equal(other.lines()[2], `${NODE} ${pnpm.prefixArgs[0]} update`, 'pnpm keeps its own place: Codex\'s own updater knows it');
});

test('a copy inside an app is never updated; without npm for an own copy it stays in use, logged once as "app"', async () => {
  for (const file of [DESKTOP_COPY, 'C:\\Program Files\\WindowsApps\\OpenAI.Codex_26.1117.4957.0_x64__2p2nqsd0c76g0\\app\\resources\\codex.exe', '/Applications/Codex.app/Contents/Resources/codex']) {
    const r = rig({ codex: exe(file) }, { next: '0.171.0' });
    assert.equal(await updateCli('codex', r.deps), 'app', file);
    assert.deepEqual(r.lines(), [`${file} --version`], file);
    assert.deepEqual(r.log.infos, [['Codex update check: app', { version: '0.167.0', latest: null, starts: '0.167.0', why: 'app' }]], file);
    assert.deepEqual([r.updated.length, r.log.warns.length], [0, 0]);
  }
});

test('the same version afterwards is current: no relist, one log line with the versions', async () => {
  const r = rig({ codex: exe(STANDALONE) }, { next: '0.167.0' });
  assert.equal(await updateCli('codex', r.deps), 'current');
  assert.equal(r.lines().length, 3);
  assert.deepEqual(r.log.infos, [['Codex update check: current', { version: '0.167.0', latest: null, starts: '0.167.0' }]]);
  assert.deepEqual([r.updated.length, r.log.warns.length, r.clears()], [0, 0, 0]);
});

test('a failed or stopped update is failed – one warning without output, the same failure again only after a day, nothing relisted', async () => {
  const options: { code: number; next: string } = { code: 1, next: '0.171.0' };
  const r = rig({ codex: exe(STANDALONE) }, options);
  const watch = cliWatch();
  let now = Date.now();
  r.deps.now = () => now;
  assert.equal(await updateCli('codex', r.deps, watch), 'failed');
  assert.deepEqual(r.log.warns, ['Codex update failed']);
  assert.equal(r.lines().length, 2, 'no version read after a failure');
  now += 30 * 60_000;
  assert.equal(await updateCli('codex', r.deps, watch), 'failed');
  assert.deepEqual(r.log.warns, ['Codex update failed'], 'the same failure half an hour later is held back (npm out of reach all day: one warning)');
  options.code = 2;
  assert.equal(await updateCli('codex', r.deps, watch), 'failed');
  assert.deepEqual(r.log.warns, ['Codex update failed', 'Codex update failed'], 'another failure is warned at once');
  now += 24 * 60 * 60_000;
  assert.equal(await updateCli('codex', r.deps, watch), 'failed');
  assert.equal(r.log.warns.length, 3, 'the same one again after a day');
  const hung = rig({ claude: exe(CLAUDE) }, { code: 'hang' });
  assert.equal(await updateCli('claude', { ...hung.deps, timeoutMs: 20 }), 'failed');
  assert.deepEqual(hung.log.warns, ['Claude Code update failed']);
  assert.equal(hung.updated.length + r.updated.length, 0);
});

test('without npm for an own copy, no in-place update while a Codex app-server of the runtime runs; once it ended, the update runs', async () => {
  const r = rig({ codex: exe(STANDALONE) }, { next: '0.171.0' });
  const server = r.supervisor.spawn({ command: STANDALONE, args: ['app-server', '--listen', 'stdio://'], owner: 'codex:acc_1', kind: 'heavy' });
  assert.ok(cliBusy(r.supervisor, 'codex'));
  assert.equal(cliBusy(r.supervisor, 'claude'), false, 'a Codex process does not hold Claude Code');
  assert.equal(await updateCli('codex', r.deps), 'busy');
  assert.deepEqual(r.lines(), [`${STANDALONE} --version`]);
  await server.release();
  assert.equal(await updateCli('codex', r.deps), 'updated');
  assert.deepEqual(r.updated, ['codex']);
});

test('the same outcome is logged once with its versions and again after a day; a busy CLI does not flood the log', async () => {
  const r = rig({ codex: exe(STANDALONE) });
  let now = Date.UTC(2026, 11, 22, 9, 0);
  const deps = { ...r.deps, now: () => now };
  const watch = cliWatch();
  const server = r.supervisor.spawn({ command: STANDALONE, args: ['app-server'], owner: 'codex:acc_1', kind: 'heavy' });
  for (let i = 0; i < 6; i++) { assert.equal(await updateCli('codex', deps, watch), 'busy'); now += 10 * 60_000; }
  const busy: [string, unknown] = ['Codex update check: busy', { version: '0.167.0', latest: null, starts: '0.167.0', why: 'busy' }];
  assert.deepEqual(r.log.infos, [busy]);
  now += 24 * 60 * 60_000;
  assert.equal(await updateCli('codex', deps, watch), 'busy');
  assert.deepEqual(r.log.infos, [busy, busy]);
  await server.release();
});

test('a version another runtime, the person or the app put there is noticed at the next look: relisted and logged once', async () => {
  const r = rig({ codex: exe(DESKTOP_COPY) });
  const watch = cliWatch();
  assert.equal(await updateCli('codex', r.deps, watch), 'app');
  r.setVersion('0.178.0'); // the desktop app updated itself
  assert.equal(await updateCli('codex', r.deps, watch), 'updated');
  assert.deepEqual(r.updated, ['codex']);
  assert.deepEqual(r.log.infos.map(([msg]) => msg), ['Codex update check: app', 'Codex updated', 'Codex update check: app']);
});

test('Claude Code keeps its own `claude update`, also while turns run – a running claude keeps its old files (live 2.1.303 → 2.1.321)', async () => {
  const r = rig({ claude: exe(CLAUDE) }, { version: '2.1.303', next: '2.1.321' });
  assert.equal(await updateCli('claude', r.deps), 'updated');
  assert.deepEqual(r.lines(), [`${CLAUDE} --version`, `${CLAUDE} update`, `${CLAUDE} --version`]);
  assert.deepEqual(r.log.infos, [['Claude Code updated', { from: '2.1.303', to: '2.1.321' }]]);
  assert.deepEqual(r.updated, ['claude']);
  const busy = rig({ claude: exe(CLAUDE) }, { version: '2.1.303', next: '2.1.354' });
  const turn = busy.supervisor.spawn({ command: CLAUDE, args: ['-p'], owner: 'claude:run_1', kind: 'heavy' });
  assert.equal(await updateCli('claude', busy.deps), 'updated', 'agents that never pause do not hold Claude Code back');
  assert.ok(busy.lines().includes(`${CLAUDE} update`));
  await turn.release();
});

test('an updater never gets a provider key; the rest of the env stays', async () => {
  const r = rig({ codex: exe(STANDALONE) }, { next: '0.171.0', env: { PATH: 'C:\\Windows', OPENAI_API_KEY: 'sk-secret', ANTHROPIC_API_KEY: 'sk-ant' } });
  await updateCli('codex', r.deps);
  for (const call of r.calls) {
    assert.equal(call.options.env?.OPENAI_API_KEY, undefined);
    assert.equal(call.options.env?.ANTHROPIC_API_KEY, undefined);
    assert.equal(call.options.env?.PATH, 'C:\\Windows');
  }
});

test('a PC\'s CLI is updated only for a profile with an account of it in use here – never a test profile, the demo or a missing CLI (FIXES-4 G3)', async () => {
  const runs = async (cli: UpdatedCli, accounts: Acc[], patch: Partial<CliUpdateDeps> = {}, found: Record<string, Executable | null> = { codex: exe(STANDALONE), claude: exe(CLAUDE) }) => {
    const r = rig(found, { accounts, next: '9.9.9' });
    return { outcome: await updateCli(cli, { ...r.deps, ...patch }), calls: r.calls.length };
  };
  assert.deepEqual(await runs('codex', [{ provider: 'codex', enabled: true }]), { outcome: 'updated', calls: 3 });
  assert.deepEqual(await runs('codex', [{ provider: 'claude', enabled: true }]), { outcome: 'unused', calls: 0 }, 'no Codex account');
  assert.deepEqual(await runs('codex', [{ provider: 'codex', enabled: false }]), { outcome: 'unused', calls: 0 }, 'every Codex account off');
  assert.deepEqual(await runs('codex', [{ provider: 'codex', enabled: true, deviceId: 'dev_other' }]), { outcome: 'unused', calls: 0 }, 'a Codex account of another PC');
  assert.deepEqual(await runs('codex', [{ provider: 'codex', enabled: true }], { testProfile: true }), { outcome: 'unused', calls: 0 }, 'a test profile');
  assert.deepEqual(await runs('codex', [{ provider: 'codex', enabled: true }], { demo: true }), { outcome: 'missing', calls: 0 }, 'the demo');
  assert.deepEqual(await runs('codex', [{ provider: 'codex', enabled: true }], {}, { codex: null }), { outcome: 'missing', calls: 0 }, 'no Codex on this PC: nothing is installed');
  assert.deepEqual(await runs('claude', [{ provider: 'codex', enabled: true }]), { outcome: 'unused', calls: 0 }, 'a Codex account does not update Claude Code');
});

test('the test profile is read from the runtime\'s own env, not from the env the update process gets (review R2)', async () => {
  const before = process.env.WORKFORCE_TEST_DATA;
  process.env.WORKFORCE_TEST_DATA = 'C:\\profile';
  try {
    const r = rig({ codex: exe(STANDALONE) }, { next: '0.171.0' });
    const { testProfile: _, ...deps } = r.deps;
    assert.equal(await updateCli('codex', { ...deps, env: { PATH: '/bin' } }), 'unused');
    assert.equal(r.calls.length, 0);
  } finally {
    if (before === undefined) delete process.env.WORKFORCE_TEST_DATA; else process.env.WORKFORCE_TEST_DATA = before;
  }
});

test('one cycle per CLI: an account that arrives after the first attempt gets its update at the next short retry (review R1)', async () => {
  const r = rig({ codex: exe(STANDALONE), claude: exe(CLAUDE) }, { accounts: [], next: '0.171.0' });
  const stop = keepClisCurrent({ ...r.deps, firstAfterMs: 1, retryMs: 30, everyMs: 60 * 60_000 });
  try {
    await new Promise((resolve) => setTimeout(resolve, 15));
    assert.equal(r.calls.length, 0, 'no account at the first attempt');
    r.accounts.push({ provider: 'codex', enabled: true });
    for (let waited = 0; r.updated.length === 0 && waited < 3_000; waited += 10) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(r.lines(), [`${STANDALONE} --version`, `${STANDALONE} update`, `${STANDALONE} --version`], 'Codex only: Claude Code has no account');
    assert.deepEqual(r.updated, ['codex']);
  } finally { stop(); }
  const calls = r.calls.length;
  r.accounts.push({ provider: 'claude', enabled: true });
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(r.calls.length, calls, 'stopped: no further attempt');
});

test('ACP plans update with their own CLI only while none of their processes runs, and relist only after a version change', async () => {
  for (const [provider, id, args] of [
    ['antigravity', 'agy', 'update'], ['copilot', 'copilot', 'update'],
    ['grok-cli', 'grok', 'update'], ['kimi-cli', 'kimi', 'upgrade -y'],
  ] as const) {
    const r = rig({ [id]: exe(id) }, { accounts: [{ provider, enabled: true }], next: '1.2.3' });
    const running = r.supervisor.spawn({ command: id, args: ['-p'], owner: 'acp:acc_1', kind: 'heavy' });
    assert.equal(await updateCli(provider, r.deps), 'busy');
    await running.release();
    assert.equal(await updateCli(provider, r.deps), 'updated');
    assert.deepEqual(r.lines(), [id + ' --version', id + ' --version', id + ' ' + args, id + ' --version']);
    assert.equal(await updateCli(provider, r.deps), 'current');
    assert.deepEqual(r.updated, [provider]);
  }
});

test('Gemini updates only in global npm, never over a different install', async () => {
  const options = { accounts: [{ provider: 'gemini-cli', enabled: true }], next: '1.0.0' };
  const shim = { ...NPM_CODEX, prefixArgs: [NPM_CODEX.prefixArgs[0].replace('@openai\\codex', '@google\\gemini-cli')] };
  const r = rig({ gemini: shim, npm: exe(NPM) }, options);
  assert.equal(await updateCli('gemini-cli', r.deps), 'updated');
  assert.equal(r.lines()[2], 'cmd.exe /d /s /c npm install -g @google/gemini-cli@latest');
  assert.equal(await updateCli('gemini-cli', r.deps), 'current');
  assert.equal(r.lines().filter(line => line.includes('npm install')).length, 1);
  const other = rig({ gemini: exe('gemini'), npm: exe(NPM) }, options);
  assert.equal(await updateCli('gemini-cli', other.deps), 'app');
  assert.deepEqual(other.lines(), ['gemini --version'], 'only its version is read');
});

test('a failed turn names its CLI version change for a day afterwards (round 10)', async () => {
  const { noteCliUpdate, cliUpdateNote } = await import('../../../src/runtime/engines/cli-update-note.ts');
  const at = Date.UTC(2026, 11, 16, 8, 0);
  assert.equal(cliUpdateNote('kimi-cli', at), undefined);
  noteCliUpdate('kimi-cli', 'Kimi CLI', '1.0.0', '1.1.0', at);
  assert.equal(cliUpdateNote('kimi-cli', at + 60_000), '(Kimi CLI updated itself from 1.0.0 to 1.1.0 at 2026-12-16 08:00 UTC – the new version may cause this.)');
  assert.equal(cliUpdateNote('kimi-cli', at + 25 * 60 * 60_000), undefined);
  assert.equal(cliUpdateNote('claude', at + 60_000), undefined);
});

// ---- Autark's own copies: real folders in a temp dir on this OS, the real finder over them, scripted programs and npm. ----

const PLATFORM = process.platform;
const ARCH = process.arch;
const EXE = (name: string) => (PLATFORM === 'win32' ? `${name}.exe` : name);

/** A PC with one copy of the CLI at `version`, npm whose latest is `latest`, and Autark's programs folder (empty). */
async function scriptedPc(cli: PcOwnCli, options: { pc: (tmp: string) => string; version: string; latest: string; pcCode?: number; stable?: string }) {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'autark-own-'));
  const programs = path.join(tmp, 'programs');
  const pcFile = options.pc(tmp);
  await fsp.mkdir(path.dirname(pcFile), { recursive: true });
  await fsp.writeFile(pcFile, '');
  return {
    cli, tmp, programs, pc: exe(pcFile), npm: exe(path.join(tmp, EXE('npm'))),
    state: { version: options.version, latest: options.latest, pcCode: options.pcCode ?? 0, stable: options.stable, installs: [] as string[], staged: new Map<string, string>(), runs: new Set<string>(), later: 0, broken: false, procs: [] as ProcessInfo[] },
    cleanup: () => fsp.rm(tmp, { recursive: true, force: true }),
  };
}
type ScriptedPc = Awaited<ReturnType<typeof scriptedPc>>;

/** One company's runtime on that PC: its own supervisor, finder and watch. */
function runtime(pc: ScriptedPc) {
  const { cli, state } = pc;
  const versionAt = (file: string) => {
    const own = /[\\/](\d+\.\d+\.\d+)[\\/]node_modules[\\/]/.exec(file)?.[1];
    if (own) return own;
    for (const [dir, version] of state.staged) if (file.startsWith(dir)) return version;
    return file === pc.pc.command ? state.version : undefined;
  };
  const { spawn, calls } = fakeSpawn((call: SpawnCall) => {
    if (work(call)) return;
    setImmediate(async () => { // after runCli listens
      if (call.args.at(-1) === '--version') {
        const version = versionAt(call.command);
        if (version) call.child.stdout.write(cli === 'claude' ? `${version} (Claude Code)\n` : `codex-cli ${version}\n`);
        call.child.exit(version ? 0 : 1);
        return;
      }
      if (call.args.includes('view')) { call.child.stdout.write(`${state.latest}\n`); call.child.exit(0); return; }
      const pkg = call.args.find((arg) => /^@[^@]+@\d/.test(arg));
      if (call.args.includes('install') && !call.args.includes('-g') && pkg) { // an own copy into its staging folder
        const cwd = String(call.options.cwd);
        const file = ownPrograms(cwd, cli, PLATFORM, ARCH)[0];
        await fsp.mkdir(path.dirname(file), { recursive: true });
        await fsp.writeFile(file, '');
        if (cli === 'codex' && PLATFORM === 'win32') await fsp.writeFile(path.join(path.dirname(file), 'codex-code-mode-host.exe'), '');
        if (!state.broken) state.staged.set(cwd, pkg.split('@').at(-1)!); // broken: the program in it names no version
        state.installs.push(pkg.split('@').at(-1)!);
        call.child.exit(0);
        return;
      }
      if (state.pcCode === 0) state.version = state.stable ?? state.latest; // the PC copy's own updater; on a stable channel it stays there and exits 0 too
      call.child.exit(state.pcCode);
    });
  });
  const supervisor = testSupervisor(spawn);
  const fs: FinderEnv['fs'] = { stat: (p) => fsp.stat(p), access: (p, mode) => fsp.access(p, mode), readdir: (p) => fsp.readdir(p, { withFileTypes: true }), readFile: (p) => fsp.readFile(p, 'utf8') };
  const real = new ExecutableFinder({ platform: PLATFORM, env: { PATH: '' }, home: path.join(pc.tmp, 'home'), fs, programs: pc.programs, arch: ARCH });
  const finder = {
    // The real finder over the programs folder; past it, the scripted PC copy (not this test machine's).
    find: async (id: string) => (id === 'npm' ? pc.npm : await real.find(id as never).then((found) => (found?.path.startsWith(pc.programs) ? found : pc.pc))),
    findInstalled: async () => pc.pc,
    forget: (id: string) => real.forget(id as never),
    clear: () => real.clear(),
  } as unknown as ExecutableFinder;
  const log = { infos: [] as Array<[string, unknown]>, warns: [] as string[], info(msg: string, data?: unknown) { this.infos.push([msg, data]); }, warn(msg: string) { this.warns.push(msg); } };
  const updated: UpdatedCli[] = [];
  const watch = cliWatch();
  const inside = (root: string, file: string) => file === root || file.startsWith(root + path.sep);
  const deps: CliUpdateDeps = {
    supervisor, finder, log, onUpdated: (one) => { updated.push(one); }, accounts: () => [{ provider: cli, enabled: true }],
    env: { PATH: '' }, testProfile: false, platform: PLATFORM, arch: ARCH, cwd: pc.tmp, programs: pc.programs,
    now: () => Date.now() + state.later, running: async (roots) => roots.some((root) => [...state.runs].some((file) => inside(root, file))),
    processes: async () => state.procs,
  };
  const lines = () => calls.filter((call) => !work(call)).map((call) => [call.command, ...call.args].join(' '));
  return { deps, supervisor, finder, log, updated, lines, check: () => updateCli(cli, deps, watch) };
}

const ownExe = (pc: ScriptedPc, version: string) => ownPrograms(path.join(pc.programs, pc.cli, version), pc.cli, PLATFORM, ARCH)[0];
const exists = (file: string) => fsp.stat(file).then(() => true, () => false);

test('a copy inside an app that is behind npm\'s latest gets Autark its own copy of that latest, which the finder takes (22.12.2026: Codex desktop app 0.177.4)', async () => {
  const pc = await scriptedPc('codex', { pc: (tmp) => path.join(tmp, 'OpenAI', 'Codex', 'bin', 'f71a721e0e6193a9', 'codex.exe'), version: '0.177.4', latest: '0.179.0' });
  try {
    const r = runtime(pc);
    assert.equal(await r.check(), 'updated');
    assert.equal((await r.finder.find('codex'))?.path, ownExe(pc, '0.179.0'));
    assert.deepEqual(pc.state.installs, ['0.179.0']);
    assert.equal(pc.state.version, '0.177.4', 'the app\'s copy is left as it is');
    assert.ok(!r.lines().some((line) => line.startsWith(pc.pc.command) && !line.endsWith('--version')));
    assert.deepEqual(r.log.infos.filter(([msg]) => msg === 'Codex updated'), [['Codex updated', { from: '0.177.4', to: '0.179.0', own: true }]]);
    assert.deepEqual(r.updated, ['codex']);
    assert.deepEqual(await fsp.readdir(path.join(pc.programs, 'codex')), ['0.179.0'], 'no staging folder, no lock left');
    const logged = r.log.infos.length;
    assert.equal(await r.check(), 'current');
    assert.deepEqual([pc.state.installs, r.log.infos.length], [['0.179.0'], logged], 'the next check installs and logs nothing new');
  } finally { await pc.cleanup(); }
});

test('a Codex that runs for hours is never replaced under it: an own copy takes the next sessions, and the PC\'s copy is chosen again only once it is newer; the old copy goes once nothing runs from it', async () => {
  const pc = await scriptedPc('codex', { pc: (tmp) => path.join(tmp, 'pc', EXE('codex')), version: '0.178.2', latest: '0.179.0' });
  try {
    const r = runtime(pc);
    const server = r.supervisor.spawn({ command: pc.pc.command, args: ['app-server', '--listen', 'stdio://'], owner: 'codex:acc_1', kind: 'heavy' });
    assert.equal(await r.check(), 'updated', 'busy, and still current');
    assert.ok(!r.lines().includes(`${pc.pc.command} update`), 'not in place while it runs');
    const own = ownExe(pc, '0.179.0');
    assert.equal((await r.finder.find('codex'))?.path, own);

    pc.state.runs.add(pc.pc.command); // the person's terminal (or another runtime) still runs the PC's copy
    assert.equal(await r.check(), 'current');
    assert.ok(!r.lines().includes(`${pc.pc.command} update`));

    await server.release();
    pc.state.runs.clear();
    assert.equal(await r.check(), 'current', 'the PC\'s copy catches up in place; the same version keeps the own copy (no restart for nothing)');
    assert.equal(pc.state.version, '0.179.0');
    assert.equal((await r.finder.find('codex'))?.path, own);
    assert.deepEqual(r.log.infos.at(-1), ['Codex update check: current', { version: '0.179.0', was: '0.178.2', latest: '0.179.0', starts: '0.179.0', own: true }], 'the in-place catch-up is logged with both versions');

    pc.state.latest = '0.180.0';
    pc.state.runs.add(own); // a turn in flight on the own copy
    assert.equal(await r.check(), 'updated');
    assert.equal((await r.finder.find('codex'))?.path, pc.pc.command, 'newer than the own copy: the PC\'s is chosen again');
    assert.ok(await exists(path.join(pc.programs, 'codex', '0.179.0', RETIRED_FILE)));
    assert.deepEqual(r.log.infos.filter(([msg]) => msg === 'Codex updated').at(-1), ['Codex updated', { from: '0.179.0', to: '0.180.0', own: false }]);

    pc.state.later = PRUNE_AFTER_MS + 60_000;
    await r.check();
    assert.ok(await exists(own), 'kept while a turn runs from it');
    pc.state.runs.clear();
    await r.check();
    assert.equal(await exists(path.join(pc.programs, 'codex', '0.179.0')), false, 'gone once nothing runs from it');
    assert.deepEqual(r.log.infos.filter(([msg]) => msg === 'Codex old copies removed'), [['Codex old copies removed', { count: 1 }]]);
  } finally { await pc.cleanup(); }
});

test('a Claude Code whose own updater ends well but stays behind npm\'s latest gets an own copy at the second look; the PC\'s copy keeps its channel (24.12.2026: autoUpdatesChannel stable, 2.1.352)', async () => {
  const pc = await scriptedPc('claude', { pc: (tmp) => path.join(tmp, 'pc', EXE('claude')), version: '2.1.352', latest: '2.1.358', stable: '2.1.352' });
  try {
    const r = runtime(pc);
    assert.equal(await r.check(), 'current');
    assert.ok(r.lines().includes(`${pc.pc.command} update`), 'its own updater ran');
    assert.deepEqual(pc.state.installs, [], 'right after a release the native download may only lag: nothing at the first look');

    assert.equal(await r.check(), 'updated');
    assert.deepEqual(pc.state.installs, ['2.1.358']);
    assert.equal((await r.finder.find('claude'))?.path, ownExe(pc, '2.1.358'));
    assert.equal(pc.state.version, '2.1.352', 'the copy of the person stays on its channel');
    assert.deepEqual(r.log.infos.filter(([msg]) => msg === 'Claude Code updated'), [['Claude Code updated', { from: '2.1.352', to: '2.1.358', own: true }]]);

    assert.equal(await r.check(), 'current');
    assert.deepEqual(pc.state.installs, ['2.1.358'], 'installed once');
  } finally { await pc.cleanup(); }
});

test('a Claude Code whose updater catches up by the next look gets no own copy, and a later release starts the count again', async () => {
  const pc = await scriptedPc('claude', { pc: (tmp) => path.join(tmp, 'pc', EXE('claude')), version: '2.1.352', latest: '2.1.358', stable: '2.1.352' });
  try {
    const r = runtime(pc);
    assert.equal(await r.check(), 'current');
    pc.state.stable = undefined; // the download is there now
    assert.equal(await r.check(), 'updated');
    assert.equal(pc.state.version, '2.1.358');
    pc.state.stable = '2.1.358';
    pc.state.latest = '2.1.359';
    assert.equal(await r.check(), 'current');
    assert.deepEqual(pc.state.installs, []);
    assert.equal((await r.finder.find('claude'))?.path, pc.pc.command);
  } finally { await pc.cleanup(); }
});

test('two runtimes that check at once install one copy, and both start it', async () => {
  const pc = await scriptedPc('codex', { pc: (tmp) => path.join(tmp, 'OpenAI', 'Codex', 'bin', 'f71a721e0e6193a9', 'codex.exe'), version: '0.177.4', latest: '0.179.0' });
  try {
    const [a, b] = [runtime(pc), runtime(pc)];
    const outcomes = await Promise.all([a.check(), b.check()]);
    for (const outcome of outcomes) assert.ok(outcome === 'updated' || outcome === 'busy', outcome);
    assert.deepEqual(pc.state.installs, ['0.179.0']);
    assert.deepEqual(await fsp.readdir(path.join(pc.programs, 'codex')), ['0.179.0']);
    for (const one of [a, b]) {
      await one.check();
      assert.equal((await one.finder.find('codex'))?.path, ownExe(pc, '0.179.0'));
    }
    assert.deepEqual(pc.state.installs, ['0.179.0']);
  } finally { await pc.cleanup(); }
});

test('while another runtime holds the lock nothing is installed (busy, the next try comes sooner); a lock left by an ended runtime is taken over', async () => {
  const pc = await scriptedPc('codex', { pc: (tmp) => path.join(tmp, 'OpenAI', 'Codex', 'bin', 'f71a721e0e6193a9', 'codex.exe'), version: '0.177.4', latest: '0.179.0' });
  try {
    const r = runtime(pc);
    await fsp.mkdir(path.join(pc.programs, 'codex'), { recursive: true });
    await fsp.writeFile(path.join(pc.programs, 'codex', '.lock'), '{}');
    assert.equal(await r.check(), 'busy');
    assert.deepEqual(pc.state.installs, []);
    pc.state.later = LOCK_STALE_MS + 60_000;
    assert.equal(await r.check(), 'updated');
    assert.deepEqual(pc.state.installs, ['0.179.0']);
  } finally { await pc.cleanup(); }
});

test('a Claude Code whose own updater fails gets an own copy; the folders npm left beside its package go only an hour after this runtime first saw them unchanged (their own time says nothing: npm\'s rollback renames one back with it), never while npm installs', async () => {
  const pc = await scriptedPc('claude', { pc: (tmp) => path.join(tmp, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'), version: '2.1.353', latest: '2.1.354', pcCode: 1 });
  try {
    const scope = path.join(pc.tmp, 'npm', 'node_modules', '@anthropic-ai');
    const leftovers = ['.claude-code-ab12cd34', '.claude-code-x3kbzff3'];
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60_000);
    const leave = async (left: string) => {
      await fsp.mkdir(path.join(scope, left, 'bin'), { recursive: true });
      await fsp.writeFile(path.join(scope, left, 'bin', 'claude.exe'), '');
      await fsp.utimes(path.join(scope, left), weekAgo, weekAgo); // as a rename back keeps it
    };
    for (const left of leftovers) await leave(left);
    const names = () => fsp.readdir(scope).then((all) => all.sort());
    const removed = (r: ReturnType<typeof runtime>) => r.log.infos.filter(([msg]) => msg === 'Claude Code old copies removed');
    const r = runtime(pc);
    assert.equal(await r.check(), 'updated');
    assert.deepEqual(r.log.warns.filter((msg) => msg === 'Claude Code update failed'), ['Claude Code update failed']);
    assert.equal((await r.finder.find('claude'))?.path, ownExe(pc, '2.1.354'));
    assert.deepEqual(await names(), [...leftovers, 'claude-code'], 'a week old by their time, but first seen now');

    pc.state.later = 30 * 60_000;
    await r.check();
    assert.deepEqual(await names(), [...leftovers, 'claude-code'], 'half an hour after first seen');

    pc.state.later = PRUNE_AFTER_MS + 60_000;
    pc.state.procs = [{ name: 'node.exe', exe: 'C:\\Program Files\\nodejs\\node.exe', line: '"C:\\Program Files\\nodejs\\node.exe" "C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js" install -g @anthropic-ai/claude-code@latest' }];
    await r.check();
    assert.deepEqual(await names(), [...leftovers, 'claude-code'], 'kept while an npm install runs on this PC');

    pc.state.procs = [];
    await fsp.rm(path.join(scope, leftovers[0]), { recursive: true });
    await leave(leftovers[0]); // npm moved one aside anew (same name: npm's is one per package path)
    await r.check();
    assert.deepEqual(await names(), [leftovers[0], 'claude-code'], 'the one seen unchanged for an hour went; the new one waits its hour');
    assert.deepEqual(removed(r), [['Claude Code old copies removed', { count: 1 }]]);

    pc.state.later += PRUNE_AFTER_MS + 60_000;
    await r.check();
    assert.deepEqual(await names(), ['claude-code'], 'nothing else in npm\'s folder is touched');
    assert.ok(await exists(pc.pc.command), 'the package itself stays');
    assert.equal(removed(r).length, 2);
    assert.deepEqual(r.log.warns.filter((msg) => msg === 'Claude Code update failed'), ['Claude Code update failed'], 'the same failure is not warned again within a day');
  } finally { await pc.cleanup(); }
});

test('an own install that failed is not tried again for the same version for 12 h (each try unpacks a few hundred MB); a newer version tries at once', async () => {
  const pc = await scriptedPc('codex', { pc: (tmp) => path.join(tmp, 'OpenAI', 'Codex', 'bin', 'f71a721e0e6193a9', 'codex.exe'), version: '0.177.4', latest: '0.179.0' });
  try {
    pc.state.broken = true; // npm's ignore-scripts or omit=optional on this PC: the program never answers
    const r = runtime(pc);
    assert.equal(await r.check(), 'failed');
    assert.deepEqual([pc.state.installs, r.log.warns], [['0.179.0'], ['Codex update failed']]);
    for (const later of [30 * 60_000, 11 * 60 * 60_000]) {
      pc.state.later = later;
      assert.equal(await r.check(), 'failed', 'still behind');
    }
    assert.deepEqual([pc.state.installs, r.log.warns], [['0.179.0'], ['Codex update failed']], 'not installed again, not warned again');
    pc.state.latest = '0.180.0';
    assert.equal(await r.check(), 'failed');
    assert.deepEqual([pc.state.installs, r.log.warns.length], [['0.179.0', '0.180.0'], 2], 'a newer version tries at once');
    pc.state.broken = false;
    pc.state.later += 12 * 60 * 60_000 + 60_000;
    assert.equal(await r.check(), 'updated', 'after 12 h the same version once more');
    assert.deepEqual(pc.state.installs, ['0.179.0', '0.180.0', '0.180.0']);
    assert.equal((await r.finder.find('codex'))?.path, ownExe(pc, '0.180.0'));
    assert.deepEqual(await fsp.readdir(path.join(pc.programs, 'codex')), ['0.180.0'], 'the failed tries left no staging folder');
  } finally { await pc.cleanup(); }
});

test('where npm\'s Codex brings no program for this PC (no build for its platform), no own copy is tried', async () => {
  const pc = await scriptedPc('codex', { pc: (tmp) => path.join(tmp, 'OpenAI', 'Codex', 'bin', 'f71a721e0e6193a9', 'codex.exe'), version: '0.177.4', latest: '0.179.0' });
  try {
    const r = runtime(pc);
    r.deps.arch = 'ia32';
    assert.equal(await r.check(), 'app', 'the app\'s copy stays in use');
    assert.deepEqual(pc.state.installs, []);
    assert.equal(await exists(path.join(pc.programs, 'codex')), false, 'no folder, no lock');
  } finally { await pc.cleanup(); }
});

test('on a phone nothing updates by itself: no updater and no npm runs, a copy the person\'s tap brought is noticed (28.12.2026)', async () => {
  const found = { codex: exe('/root/codex'), claude: exe('/root/claude'), copilot: exe('/root/copilot'), grok: exe('/root/grok'), kimi: exe('/root/kimi'), npm: exe('/usr/bin/npm') };
  const accounts = ['codex', 'claude', 'copilot', 'grok-cli', 'kimi-cli'].map((provider) => ({ provider, enabled: true }));
  const r = rig(found, { version: '1.0.1', next: '1.0.2', accounts });
  const deps: CliUpdateDeps = { ...r.deps, platform: 'linux', phone: true };
  const watch = cliWatch();
  for (const { provider } of accounts) assert.equal(await updateCli(provider as UpdatedCli, deps, watch), 'current');
  assert.deepEqual(r.lines(), ['codex', 'claude', 'copilot', 'grok', 'kimi'].map((one) => `/root/${one} --version`));
  r.setVersion('1.0.2');
  assert.equal(await updateCli('kimi-cli', deps, watch), 'updated');
  assert.deepEqual(r.updated, ['kimi-cli']);
});

test('on a phone the copy an update left behind goes once nothing runs from it, also with its plan gone', async (t) => {
  const programs = await fsp.mkdtemp(path.join(os.tmpdir(), 'phone-old-'));
  t.after(() => fsp.rm(programs, { recursive: true, force: true }));
  for (const version of ['2.11.0', '2.11.1']) await fsp.mkdir(path.join(programs, 'kimi', version), { recursive: true });
  await fsp.writeFile(path.join(programs, 'kimi', '2.11.0', RETIRED_FILE), '');
  const r = rig({}, { accounts: [] });
  let runs = true;
  const deps: CliUpdateDeps = { ...r.deps, platform: 'linux', phone: true, programs, running: async () => runs, now: () => Date.now() + PRUNE_AFTER_MS + 1000 };
  assert.equal(await updateCli('kimi-cli', deps), 'unused');
  assert.deepEqual((await fsp.readdir(path.join(programs, 'kimi'))).sort(), ['2.11.0', '2.11.1'], 'a session still runs from it');
  runs = false;
  await updateCli('kimi-cli', deps);
  assert.deepEqual(await fsp.readdir(path.join(programs, 'kimi')), ['2.11.1']);
});

test('Linux: a script that node runs from a copy keeps it from being removed; it does not hold up an update', async () => {
  const list = async (): Promise<ProcessInfo[]> => [{ name: 'node', exe: '/usr/bin/node', line: 'node /root/kimi/2.11.0/dist/main.mjs --acp' }];
  const test = runningTest(undefined as never, 'linux', list);
  assert.deepEqual([await test(['/root/kimi/2.11.0']), await test(['/root/kimi/2.11.1']), await test(['/root/kimi/2.11.0'], true)], [true, false, false]);
});
