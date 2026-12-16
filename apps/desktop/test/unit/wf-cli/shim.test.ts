// B-072: the agents' `wf` (engines/wf-shim.ts) – the shim texts for sh and cmd, the wf.mjs path of a packaged
// build, PATH order and AUTARK_DATA of the agents' env, writing only what changed, nothing without wf.mjs, the
// registry handing the env to its CLI engines, and the shim really running a script with this node (sh; on Windows
// cmd, and Git Bash in a non-UTF-8 locale when one is installed). B-080: Codex's rg last on PATH and PYTHONUTF8
// (withTools, codexRgDir), also in the Codex app-server's env; wave 3: PYTHONUNBUFFERED and PowerShell 7 last on PATH
// (pwshDir); review: POWERSHELL_TELEMETRY_OPTOUT, and a Store app's execution alias counts as a program (isProgram).
// task_ss5jx8n6: a Git Bash that Smart App Control blocks (exit 0xC0E90002) is left out of the shim run, not a failure.
// Owns: these assertions only. Never: writes outside its temp folder or starts the app.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { agentEnv, codexRgDir, isProgram, pwshDir, pwshUserDir, shimDir, shimFiles, wfEntry, withShim, withTools, UNATTENDED } from '../../../src/runtime/engines/wf-shim.ts';
import { createEngineRegistry } from '../../../src/runtime/engines/registry.ts';
import { isCodeIntegrityBlock } from '../../../src/runtime/engines/posix-shell.ts';
import { CodexServer } from '../../../src/runtime/engines/codex/server.ts';
import { account, acpAgent, fakeFinder, fakeSpawn, testSupervisor } from '../engines/fakes.ts';

const text = (files: Array<{ name: string; text: string }>, name: string) => files.find((file) => file.name === name)?.text;

function temp(): string {
  return mkdtempSync(path.join(os.tmpdir(), 'wf-shim-'));
}

test('wf.mjs lies beside the runtime bundle; a packaged build reads it from app.asar.unpacked', () => {
  assert.equal(wfEntry(path.join('/dev', 'desktop', 'app', 'runtime.mjs')), path.join('/dev', 'desktop', 'app', 'wf.mjs'));
  assert.equal(
    wfEntry(path.join('/opt', 'Autark', 'resources', 'app.asar', 'app', 'runtime.mjs')),
    path.join('/opt', 'Autark', 'resources', 'app.asar.unpacked', 'app', 'wf.mjs'),
  );
});

test('macOS and Linux get one sh shim that runs wf.mjs with the app binary as Node', () => {
  const files = shimFiles({ executable: "/Applications/Autark.app/Contents/MacOS/Autark", entry: "/opt/it's/app/wf.mjs" }, 'darwin', '/data/bin');
  assert.deepEqual(files.map((file) => file.name), ['wf']);
  const lines = text(files, 'wf')!.split('\n');
  assert.equal(lines[0], '#!/bin/sh');
  assert.equal(lines[2], 'export ELECTRON_RUN_AS_NODE=1');
  assert.equal(lines[3], `exec '/Applications/Autark.app/Contents/MacOS/Autark' '/opt/it'\\''s/app/wf.mjs' "$@"`);
  assert.ok(!text(files, 'wf')!.includes('\r'));
});

test('Windows gets wf for Git Bash and wf.cmd, both with paths relative to the shim on its own drive', () => {
  const dir = 'C:\\Users\\Jürgen\\AppData\\Roaming\\Autark\\bin';
  const files = shimFiles({
    executable: 'C:\\Users\\Jürgen\\AppData\\Local\\Programs\\Autark\\Autark.exe',
    entry: 'D:\\100%\\resources\\app.asar.unpacked\\app\\wf.mjs',
  }, 'win32', dir);
  assert.deepEqual(files.map((file) => file.name), ['wf', 'wf.cmd']);
  // The same drive: relative to the shim's folder (Git Bash: pwd -W, builtins only; cmd: %~dp0), so the user name
  // stays out of both files; another drive: absolute (sh: forward slashes; cmd: % doubled).
  assert.deepEqual(text(files, 'wf')!.split('\n').slice(2), [
    'case $0 in */*) d=${0%/*} ;; *) d=. ;; esac',
    'd=$(CDPATH= cd -- "$d" && pwd -W)',
    'export ELECTRON_RUN_AS_NODE=1',
    `exec "$d"'/../../../Local/Programs/Autark/Autark.exe' 'D:/100%/resources/app.asar.unpacked/app/wf.mjs' "$@"`,
    '',
  ]);
  const cmd = text(files, 'wf.cmd')!.split('\n');
  assert.deepEqual([cmd[0], cmd[2], cmd[3]], ['@echo off', 'setlocal', 'set ELECTRON_RUN_AS_NODE=1']);
  assert.equal(cmd[4], '"%~dp0..\\..\\..\\Local\\Programs\\Autark\\Autark.exe" "D:\\100%%\\resources\\app.asar.unpacked\\app\\wf.mjs" %*');
  for (const file of files) {
    assert.ok(!file.text.includes('Jürgen'), file.name);
    assert.ok(!file.text.includes('\r'), file.name);
  }
  const quoted = shimFiles({ executable: "C:\\it's\\Autark.exe", entry: 'C:\\app\\wf.mjs' }, 'win32', 'C:\\data\\bin');
  assert.match(text(quoted, 'wf')!, /\nexec "\$d"'\/\.\.\/\.\.\/it'\\''s\/Autark\.exe' "\$d"'\/\.\.\/\.\.\/app\/wf\.mjs' "\$@"\n$/);
});

test('the agents env: the shim folder first on PATH, once, and AUTARK_DATA; the base stays as it was', () => {
  const base = { PATH: '/data/bin:/usr/bin:/bin', HOME: '/home/a' };
  const env = withShim(base, '/data', '/data/bin', 'linux');
  assert.equal(env.PATH, '/data/bin:/usr/bin:/bin');
  assert.equal(env.AUTARK_DATA, '/data');
  assert.equal(env.HOME, '/home/a');
  assert.equal(withShim({ PATH: '/usr/bin' }, '/data', '/data/bin', 'linux').PATH, '/data/bin:/usr/bin');
  assert.equal(withShim({}, '/data', '/data/bin', 'linux').PATH, '/data/bin');
  assert.deepEqual(base, { PATH: '/data/bin:/usr/bin:/bin', HOME: '/home/a' });
  // Windows: the variable keeps its own spelling (one key, never Path and PATH), ';' between entries – before system32.
  const win = withShim({ Path: 'C:\\WINDOWS\\system32;C:\\Tools', SystemRoot: 'C:\\WINDOWS' }, 'C:\\D', 'C:\\D\\bin', 'win32');
  assert.equal(win.Path, 'C:\\D\\bin;C:\\WINDOWS\\system32;C:\\Tools');
  assert.equal(win.PATH, undefined);
  // No shim (no wf.mjs): PATH as it was, AUTARK_DATA still set.
  assert.deepEqual(withShim({ PATH: '/usr/bin' }, '/data', undefined, 'linux'), { PATH: '/usr/bin', AUTARK_DATA: '/data' });
});

test('agentEnv writes the shim once, rewrites it when the app moved, and writes nothing without wf.mjs', (t) => {
  const root = temp();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const data = path.join(root, 'data');
  const entry = path.join(root, 'app', 'wf.mjs');
  const none = agentEnv(data, { entry, env: { PATH: '/usr/bin' }, platform: 'linux', executable: '/opt/a/autark' });
  assert.equal(existsSync(shimDir(data)), false, 'no wf.mjs: no bin folder');
  assert.deepEqual(none, { PATH: '/usr/bin', AUTARK_DATA: data, PYTHONUTF8: '1', PYTHONUNBUFFERED: '1', POWERSHELL_TELEMETRY_OPTOUT: '1', ...UNATTENDED });

  mkdirSync(path.dirname(entry), { recursive: true });
  writeFileSync(entry, '');
  const env = agentEnv(data, { entry, env: { Path: 'C:\\WINDOWS\\system32' }, platform: 'win32', executable: 'C:\\A\\Autark.exe' });
  const dir = shimDir(data);
  assert.equal(env.Path, `${dir};C:\\WINDOWS\\system32`);
  const wf = path.join(dir, 'wf');
  const cmd = path.join(dir, 'wf.cmd');
  assert.equal(readFileSync(cmd, 'utf8'), text(shimFiles({ executable: 'C:\\A\\Autark.exe', entry }, 'win32', dir), 'wf.cmd'));
  assert.ok(!readFileSync(wf, 'utf8').includes('\r'));

  const old = new Date('2026-01-01T00:00:00Z');
  utimesSync(cmd, old, old);
  agentEnv(data, { entry, env: {}, platform: 'win32', executable: 'C:\\A\\Autark.exe' });
  assert.equal(statSync(cmd).mtimeMs, old.getTime(), 'same text: not written again');
  agentEnv(data, { entry, env: {}, platform: 'win32', executable: 'C:\\B\\Autark.exe' });
  assert.match(readFileSync(cmd, 'utf8'), /B\\Autark\.exe/);
});

const WINDOWS = { skip: process.platform !== 'win32' ? 'Windows paths' : undefined };

test('B-080: Codex\'s rg goes last on PATH where no PATH entry holds an rg.exe; PYTHONUTF8=1 unless the person set it', WINDOWS, (t) => {
  const root = temp();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const data = path.join(root, 'data');
  const entry = path.join(root, 'app', 'wf.mjs');
  mkdirSync(path.dirname(entry), { recursive: true });
  writeFileSync(entry, '');
  const local = path.join(root, 'local');
  const bin = path.join(local, 'OpenAI', 'Codex', 'bin');
  const h1 = path.join(bin, 'h1');
  const h0 = path.join(bin, 'h0');
  for (const dir of [h0, h1]) { mkdirSync(dir, { recursive: true }); writeFileSync(path.join(dir, 'rg.exe'), ''); }
  const old = new Date('2026-01-01T00:00:00Z');
  utimesSync(path.join(h0, 'rg.exe'), old, old);
  const options = { entry, platform: 'win32' as const, executable: 'C:\\A\\Autark.exe' };
  const env = agentEnv(data, { ...options, env: { PATH: 'C:\\x', LOCALAPPDATA: local } });
  assert.equal(env.PATH, `${shimDir(data)};C:\\x;${h1}`, 'the shim folder first, the newest Codex rg last');
  assert.equal(env.PYTHONUTF8, '1');
  const tools = path.join(root, 'tools');
  mkdirSync(tools, { recursive: true });
  writeFileSync(path.join(tools, 'rg.exe'), '');
  assert.equal(agentEnv(data, { ...options, env: { Path: tools, LOCALAPPDATA: local } }).Path, `${shimDir(data)};${tools}`, 'the person\'s own rg: no extra folder');
  assert.equal(agentEnv(data, { ...options, env: { PATH: 'C:\\x', PYTHONUTF8: '0' } }).PYTHONUTF8, '0', 'the person\'s value stays');
  assert.equal(agentEnv(data, { ...options, env: { PATH: 'C:\\x', LOCALAPPDATA: path.join(root, 'nowhere') } }).PATH, `${shimDir(data)};C:\\x`, 'no rg found: PATH as it was');
  assert.deepEqual(agentEnv(data, { entry: path.join(root, 'none.mjs'), platform: 'darwin', env: { PATH: '/usr/bin', LOCALAPPDATA: local } }),
    { PATH: '/usr/bin', LOCALAPPDATA: local, AUTARK_DATA: data, PYTHONUTF8: '1', PYTHONUNBUFFERED: '1', POWERSHELL_TELEMETRY_OPTOUT: '1', ...UNATTENDED }, 'macOS: nothing but the Python, PowerShell and unattended-shell variables');
});

test('B-080: the rg beside the codex.exe the app runs, else in a sibling folder under the same bin root, else the newest under LOCALAPPDATA', WINDOWS, (t) => {
  const root = temp();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = path.join(root, 'Codex', 'bin');
  const [h1, h2] = [path.join(bin, 'h1'), path.join(bin, 'h2')];
  for (const dir of [h1, h2]) mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(h1, 'codex.exe'), '');
  writeFileSync(path.join(h2, 'rg.exe'), '');
  const codex = path.join(h1, 'codex.exe');
  assert.equal(codexRgDir({ PATH: 'C:\\x' }, codex), h2, 'a sibling folder under the same bin root');
  writeFileSync(path.join(h1, 'rg.exe'), '');
  assert.equal(codexRgDir({ PATH: 'C:\\x' }, codex), h2, 'the same env: the folder found before (memoized, its rg.exe still there)');
  assert.equal(codexRgDir({ PATH: 'C:\\y' }, codex), h1, 'beside codex.exe');
  rmSync(path.join(h2, 'rg.exe'));
  assert.equal(codexRgDir({ PATH: 'C:\\x' }, codex), h1, 'the remembered rg.exe is gone: looked for anew');
  assert.equal(codexRgDir({ PATH: `C:\\x;"${h1}"` }, codex), undefined, 'PATH holds one (quoted entries too)');
  assert.equal(codexRgDir({ PATH: 'C:\\x' }), undefined, 'no codex.exe and no LOCALAPPDATA: none');
  assert.deepEqual(withTools({ PATH: 'C:\\x' }, 'win32', codex), { PATH: `C:\\x;${h1}`, PYTHONUTF8: '1', PYTHONUNBUFFERED: '1', POWERSHELL_TELEMETRY_OPTOUT: '1', ...UNATTENDED });
});

// B-080 wave 3 (live 08.–09.11.2026: Python jobs printed nothing until they ended and were taken for hung): Python's
// output reaches the pipe as it happens.
test('B-080 wave 3: PYTHONUNBUFFERED=1 is added when absent and kept when the env sets its own; the input stays as it was', () => {
  const base = { PATH: '/usr/bin' };
  assert.deepEqual(withTools(base, 'linux'), { PATH: '/usr/bin', PYTHONUTF8: '1', PYTHONUNBUFFERED: '1', POWERSHELL_TELEMETRY_OPTOUT: '1', ...UNATTENDED });
  assert.deepEqual(base, { PATH: '/usr/bin' }, 'the input env is not changed');
  assert.equal(withTools({ PATH: '/usr/bin', PYTHONUNBUFFERED: '' }, 'darwin').PYTHONUNBUFFERED, '', 'the person\'s own value stays');
  const win = withTools({ Path: 'C:\\x', pythonunbuffered: '0' }, 'win32');
  assert.equal(win.pythonunbuffered, '0', 'Windows: any spelling of it counts');
  assert.equal(win.PYTHONUNBUFFERED, undefined);
});

// B-080 wave 3 review: pwsh 7 reports each start to Microsoft unless opted out, and the engines start one per command.
test('B-080 wave 3 review: POWERSHELL_TELEMETRY_OPTOUT=1 is added when absent and kept when the env sets its own', () => {
  assert.equal(withTools({ PATH: '/usr/bin' }, 'linux').POWERSHELL_TELEMETRY_OPTOUT, '1');
  assert.equal(withTools({ Path: 'C:\\x' }, 'win32').POWERSHELL_TELEMETRY_OPTOUT, '1');
  const own = withTools({ Path: 'C:\\x', powershell_telemetry_optout: '0' }, 'win32');
  assert.equal(own.powershell_telemetry_optout, '0', 'the person\'s own value stays (any spelling on Windows)');
  assert.equal(own.POWERSHELL_TELEMETRY_OPTOUT, undefined);
});

// B-080 wave 3 review (measured: stat of WindowsApps\SnippingTool.exe throws EACCES, lstat names a link): a Store pwsh on
// PATH is such an alias – Windows starts it, so it counts.
test('B-080 wave 3 review: an app execution alias counts as a program; a missing file does not', WINDOWS, (t) => {
  const apps = path.join(process.env.LOCALAPPDATA ?? '', 'Microsoft', 'WindowsApps');
  assert.equal(isProgram(path.join(apps, 'wf-no-such-program.exe')), false);
  let names: string[] = [];
  try { names = readdirSync(apps).filter((name) => name.toLowerCase().endsWith('.exe')); } catch { names = []; }
  const alias = names.map((name) => path.join(apps, name)).find((file) => { try { statSync(file); return false; } catch { return true; } });
  if (!alias) { t.skip('no app execution alias on this PC'); return; }
  assert.equal(isProgram(alias), true, alias);
});

// B-080 wave 3 (live 08.–09.11.2026: Codex's Windows PowerShell 5.1 piped "Nächste" into python as "N?chste"): PowerShell 7
// goes last on the engines' PATH where no PATH entry holds a pwsh.exe – %ProgramFiles%\PowerShell\7 first, else the
// per-user install of accounts/install.ts.
test('B-080 wave 3: withTools appends the PowerShell 7 folder – per-user, then ProgramFiles – once, and a pwsh on PATH wins', WINDOWS, (t) => {
  const root = temp();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const local = path.join(root, 'local');
  const programs = path.join(root, 'programs');
  const user = pwshUserDir(local);
  const system = path.join(programs, 'PowerShell', '7');
  const own = path.join(root, 'own-tools');
  const env = { PATH: 'C:\\x', LOCALAPPDATA: local, ProgramFiles: programs };
  assert.equal(withTools(env, 'win32').PATH, 'C:\\x', 'no pwsh anywhere: PATH as it was');
  assert.equal(pwshDir(env), undefined);
  mkdirSync(user, { recursive: true });
  writeFileSync(path.join(user, 'pwsh.exe'), '');
  assert.equal(user, path.join(local, 'Microsoft', 'powershell'));
  assert.equal(withTools(env, 'win32').PATH, `C:\\x;${user}`, 'the per-user install last on PATH');
  mkdirSync(system, { recursive: true });
  writeFileSync(path.join(system, 'pwsh.exe'), '');
  assert.equal(withTools(env, 'win32').PATH, `C:\\x;${system}`, '%ProgramFiles%\\PowerShell\\7 before the per-user one');
  assert.equal(withTools({ ...env, PATH: `C:\\x;${system}` }, 'win32').PATH, `C:\\x;${system}`, 'already on PATH: no duplicate');
  mkdirSync(own, { recursive: true });
  writeFileSync(path.join(own, 'pwsh.exe'), '');
  assert.equal(pwshDir({ ...env, PATH: `C:\\x;"${own}"` }), own, 'a PATH entry first (quoted entries too)');
  assert.equal(withTools({ ...env, PATH: `${own};C:\\x` }, 'win32').PATH, `${own};C:\\x`, 'a pwsh on PATH wins: nothing added');
  assert.deepEqual(env, { PATH: 'C:\\x', LOCALAPPDATA: local, ProgramFiles: programs }, 'the input env is not changed');
  assert.deepEqual(withTools({ PATH: '/usr/bin', LOCALAPPDATA: local, ProgramFiles: programs }, 'linux'),
    { PATH: '/usr/bin', LOCALAPPDATA: local, ProgramFiles: programs, PYTHONUTF8: '1', PYTHONUNBUFFERED: '1', POWERSHELL_TELEMETRY_OPTOUT: '1', ...UNATTENDED }, 'other platforms: PATH unchanged');
});

test('B-080: the Codex app-server starts with the rg of its codex.exe\'s bin root last on PATH', WINDOWS, async (t) => {
  const root = temp();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = path.join(root, 'Codex', 'bin');
  const [h1, h2] = [path.join(bin, 'h1'), path.join(bin, 'h2')];
  for (const dir of [h1, h2]) mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(h1, 'codex.exe'), '');
  writeFileSync(path.join(h2, 'rg.exe'), '');
  const fake = fakeSpawn(({ child }) => {
    child.onLine = (msg) => { if (msg.method === 'initialize') child.send({ id: msg.id, result: { userAgent: 'codex_cli_rs/0.164.0' } }); };
  });
  const command = path.join(h1, 'codex.exe');
  const server = new CodexServer({
    key: 'acc_test', finder: { find: async () => ({ command, prefixArgs: [], path: command }) },
    supervisor: testSupervisor(fake.spawn), cwd: root, version: '0.2.0', env: { PATH: 'C:\\D\\bin;C:\\x' },
  });
  try {
    await server.rpc();
    assert.equal(fake.calls[0].options.env?.PATH, `C:\\D\\bin;C:\\x;${h2}`);
  } finally {
    await server.dispose();
  }
});

test('the registry hands the agents env to its CLI engines (an ACP agent sees AUTARK_DATA)', async (t) => {
  const data = temp();
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const agent = acpAgent();
  const registry = createEngineRegistry({
    supervisor: testSupervisor(agent.spawn), finder: fakeFinder({}), paths: { temp: path.join(data, 'tmp'), data }, version: '1',
    apiKey: async () => undefined, acp: async () => ({ name: 'Fake Agent', command: '/bin/fake-agent', args: ['--acp'], env: {} }),
  });
  const engine = registry.get('acp');
  assert.equal((await engine.checkAccount(account({ id: 'acc_acp', provider: 'gemini' }))).state, 'ok');
  assert.equal(agent.calls[0].options.env?.AUTARK_DATA, data);
  await registry.dispose();
});

/** A Git Bash beside a git on PATH (Git\usr\bin, or Git\bin next to Git\cmd) – never WSL's bash in system32. */
function gitBash(): string | undefined {
  const system = (process.env.SystemRoot ?? 'C:\\Windows').toLowerCase();
  return (process.env.Path ?? process.env.PATH ?? '').split(';').filter((dir) => dir && !dir.toLowerCase().startsWith(system))
    .flatMap((dir) => [path.join(dir, 'bash.exe'), path.join(dir, '..', 'bin', 'bash.exe')]).find((file) => existsSync(file));
}

test('the written shim runs wf.mjs with this node, its arguments and ELECTRON_RUN_AS_NODE, found by name on PATH', (t) => {
  const root = path.join(temp(), 'Jürgen');
  t.after(() => rmSync(path.dirname(root), { recursive: true, force: true }));
  const data = path.join(root, 'data');
  const entry = path.join(root, 'app', 'wf.mjs');
  mkdirSync(path.dirname(entry), { recursive: true });
  writeFileSync(entry, 'console.log(JSON.stringify({ args: process.argv.slice(2), node: process.env.ELECTRON_RUN_AS_NODE, data: process.env.AUTARK_DATA }));\n');
  const win = process.platform === 'win32';
  // PATH holds the shim folder only: a name that did not resolve there could never reach another `wf` (system32\WF.msc).
  const env = agentEnv(data, { entry, env: win ? { SystemRoot: process.env.SystemRoot, PATHEXT: process.env.PATHEXT } : {} });
  const runs = win
    ? [spawnSync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/c', 'wf call "two words"'], { env, encoding: 'utf8', windowsVerbatimArguments: true })]
    : [spawnSync('/bin/sh', ['-c', 'wf call "two words"'], { env, encoding: 'utf8' })];
  // Git Bash (Claude Code's shell on Windows), from a folder under its /tmp mount.
  const bash = win ? gitBash() : undefined;
  const first = bash ? spawnSync(bash, ['-c', "wf call 'two words'"], { env, encoding: 'utf8' }) : undefined;
  // task_ss5jx8n6 (teydra-server 02.12.2026): Smart App Control blocks PortableGit's bash.exe – exit 0xC0E90002, no output.
  // Such a PC has no Git Bash to run the shim in (agents use PowerShell there, engines/posix-shell.ts); cmd above still runs.
  if (bash && first && isCodeIntegrityBlock(first.status)) t.diagnostic(`Git Bash blocked by Smart App Control: ${bash}`);
  else if (bash && first) {
    runs.push(first);
    // A locale that is not UTF-8: the paths still reach node, since they come from the shim's folder, not the file
    // (MSYS itself hands on such a shell's non-ASCII env values mangled – AUTARK_DATA here, APPDATA alike).
    const latin = spawnSync(bash, ['-c', "wf call 'two words'"], { env: { ...env, LANG: 'de_DE' }, encoding: 'utf8' });
    assert.equal(latin.status, 0, latin.stderr);
    assert.deepEqual(JSON.parse(latin.stdout.trim()).args, ['call', 'two words']);
  }
  for (const run of runs) {
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout.trim()), { args: ['call', 'two words'], node: '1', data });
  }
});
