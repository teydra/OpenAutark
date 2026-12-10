// The elevated call for the desktop broker (01.12.2026): install.ps1 makes Autark.exe the program Windows' prompt names
// (New-ElevationStart), and that elevated start (main/broker-elevated.ts, main/index.ts) runs the shipped script once
// and ends – no window, no single-instance lock, no company – with whole paths, spaces and all.
// Owns: these assertions only. Never: elevation, a UAC prompt, a real service or electron; on Windows, powershell.exe
// runs unelevated against stub scripts in a temp folder or reads functions out of install.ps1.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncOptions } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ELEVATED_FLAG, SID_FLAG, elevatedBrokerRequest, runElevatedBrokerSetup, type ElevatedBrokerDeps } from '../../../src/main/broker-elevated.ts';

const ROOT = 'C:\\Users\\Jane Doe\\AppData\\Local\\Programs\\Autark\\resources\\app.asar';
const SCRIPT = 'C:\\Users\\Jane Doe\\AppData\\Local\\Programs\\Autark\\resources\\app.asar.unpacked\\resources\\broker\\install.ps1';
const EXE = 'C:\\Users\\Jane Doe\\AppData\\Local\\Programs\\Autark\\Autark.exe';
const SID = 'S-1-5-21-1-2-3-1001';
const WINDOWS_ONLY = process.platform !== 'win32' ? 'powershell.exe' : undefined;

test('only the two arguments install.ps1 writes are read; a missing or crooked SID is refused', () => {
  assert.equal(elevatedBrokerRequest(['Autark.exe']), null);
  assert.equal(elevatedBrokerRequest(['Autark.exe', '--background', `${SID_FLAG}${SID}`]), null);
  assert.deepEqual(elevatedBrokerRequest(['Autark.exe', ELEVATED_FLAG, `${SID_FLAG}${SID}`]), { userSid: SID });
  assert.deepEqual([ELEVATED_FLAG, SID_FLAG], ['--broker-elevated', '--user-sid=']);
  for (const sid of ['', 'S-1-5', 'S-1-5-18; calc', 'S-1-5-18 -AppExe x', 'C:\\evil.ps1']) {
    assert.deepEqual(elevatedBrokerRequest(['Autark.exe', ELEVATED_FLAG, `${SID_FLAG}${sid}`]), { userSid: null }, sid);
  }
  assert.deepEqual(elevatedBrokerRequest(['Autark.exe', ELEVATED_FLAG]), { userSid: null });
});

function calls(status: number | null = 0, patch: Partial<ElevatedBrokerDeps> = {}) {
  const runs: Array<{ command: string; args: string[]; options: SpawnSyncOptions }> = [];
  const deps: ElevatedBrokerDeps = {
    platform: 'win32', packaged: true, root: ROOT, exe: EXE, env: { SystemRoot: 'C:\\Windows', PSModulePath: 'C:\\pwsh7', TEMP: 't' },
    run: (command, args, options) => { runs.push({ command, args, options }); return { status }; }, ...patch,
  };
  return { deps, runs };
}

test('the elevated start runs the shipped script with System32\'s PowerShell, once, hidden, and ends with its code', () => {
  const r = calls(0);
  const request = elevatedBrokerRequest([EXE, ELEVATED_FLAG, `${SID_FLAG}${SID}`, '--script=C:\\evil.ps1', '-File', 'C:\\evil.ps1'])!;
  assert.equal(runElevatedBrokerSetup(request, r.deps), 0);
  assert.equal(r.runs.length, 1);
  const { command, args, options } = r.runs[0]!;
  assert.equal(command, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  assert.deepEqual(args, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', SCRIPT, '-Elevated', '-UserSid', SID, '-AppExe', EXE]);
  assert.equal(options.windowsHide, true);
  assert.equal('detached' in options, false, 'never detached (0.3.19: PowerShell 5.1 would run nothing)');
  assert.deepEqual(options.env, { SystemRoot: 'C:\\Windows', TEMP: 't' });
  assert.ok(options.timeout! > 0, 'the caller waits for this process: it ends');
  assert.equal(runElevatedBrokerSetup({ userSid: SID }, calls(1).deps), 1);
  assert.equal(runElevatedBrokerSetup({ userSid: SID }, calls(null).deps), 1, 'ended without a code');
  assert.equal(runElevatedBrokerSetup({ userSid: SID }, calls(0, { run: () => { throw new Error('no handles'); } }).deps), 1);
});

test('without a SID, unpackaged or off Windows nothing runs', () => {
  for (const [userSid, patch] of [[null, {}], [SID, { packaged: false }], [SID, { platform: 'linux' }]] as const) {
    const r = calls(0, patch);
    assert.equal(runElevatedBrokerSetup({ userSid }, r.deps), 1);
    assert.deepEqual(r.runs, []);
  }
});

test('on Windows, the real run hands the script each value whole from an app folder with spaces', { skip: WINDOWS_ONLY, timeout: 90_000 }, () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'autark broker elevated '));
  try {
    const broker = path.join(dir, 'resources', 'app.asar.unpacked', 'resources', 'broker');
    mkdirSync(broker, { recursive: true });
    writeFileSync(path.join(broker, 'install.ps1'), [
      'param([switch]$Elevated, [string]$UserSid, [string]$AppExe)',
      'Set-Content -LiteralPath (Join-Path $PSScriptRoot "ran.txt") -Value "$Elevated|$UserSid|$AppExe"',
      'exit 7',
    ].join('\r\n'));
    const code = runElevatedBrokerSetup({ userSid: SID }, { platform: 'win32', packaged: true, root: path.join(dir, 'resources', 'app.asar'), exe: EXE, env: process.env });
    assert.equal(code, 7);
    assert.equal(readFileSync(path.join(broker, 'ran.txt'), 'utf8').trim(), `True|${SID}|${EXE}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('install.ps1 builds the start Windows asks about: Autark.exe with the SID, over the clicked window; PowerShell only without it', { skip: WINDOWS_ONLY, timeout: 90_000 }, () => {
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', 'test/unit/main/broker-elevation.ps1'], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /PASS: Autark prompt/);
  assert.match(result.stdout, /PASS: PowerShell route/);
});

/** Runs main/index.ts in a child Node process against a stand-in for electron; resolves with the app calls it made. */
function entry(argv: string[]): Array<[string, unknown?]> {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'autark broker entry '));
  try {
    const harness = path.join(dir, 'entry.mjs');
    writeFileSync(harness, `
import { registerHooks } from 'node:module';
const calls = [];
const note = (name, value) => calls.push(value === undefined ? [name] : [name, value]);
globalThis.stand = {
  app: {
    isPackaged: false, getAppPath: () => ${JSON.stringify(dir)}, getPath: () => ${JSON.stringify(dir)}, getName: () => 'Autark', getVersion: () => '0.0.0',
    setPath: () => note('setPath'), setName: () => {}, exit: (code) => note('exit', code), quit: () => note('quit'),
    requestSingleInstanceLock: () => { note('requestSingleInstanceLock'); return false; }, releaseSingleInstanceLock: () => {},
    whenReady: () => { note('whenReady'); return new Promise(() => {}); }, on: (event) => note('on', event),
  },
  BrowserWindow: class {}, Menu: { setApplicationMenu: () => {} }, Notification: class {}, dialog: {}, protocol: { registerSchemesAsPrivileged: () => {} }, screen: {},
};
registerHooks({
  resolve: (specifier, context, next) => specifier === 'electron' ? { url: 'stand:electron', shortCircuit: true } : next(specifier, context),
  load: (url, context, next) => url === 'stand:electron'
    ? { format: 'module', shortCircuit: true, source: 'export const { app, BrowserWindow, Menu, Notification, dialog, protocol, screen } = globalThis.stand;' }
    : next(url, context),
});
process.argv.push(...${JSON.stringify(argv)});
await import(${JSON.stringify(pathToFileURL(path.resolve('src', 'main', 'index.ts')).href)});
process.stdout.write(JSON.stringify(calls));
`);
    const env = { ...process.env };
    delete env.WORKFORCE_TEST_DATA;
    const result = spawnSync(process.execPath, [harness], { encoding: 'utf8', windowsHide: true, env, timeout: 60_000 });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout) as Array<[string, unknown?]>;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('main\'s entry ends the elevated start with the setup\'s code before any lock, window or company', { timeout: 120_000 }, () => {
  // Unpackaged here, so the run answers 1 without starting anything: what counts is what the entry does around it.
  assert.deepEqual(entry([ELEVATED_FLAG, `${SID_FLAG}${SID}`]), [['exit', 1]]);
  // The stand-in sees an ordinary start take the lock (and, here, find the app running).
  assert.deepEqual(entry([]), [['requestSingleInstanceLock'], ['quit']]);
});
