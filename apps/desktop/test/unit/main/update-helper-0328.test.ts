// 02.12.2026 (task_gvdwtm49): the 0.3.26 install on 01.12.2026 – the setup ended with exit code 2 twice (files from the
// install folder held by restarted processes) while the helper wrote "new version started". These cases: a launcher start
// holds off while the install lock is fresh (main/launcher.ts installHoldOff); the installer runs under a *setup* name
// (the broker's waker holds off then); what still runs from the install folder is chosen by its full image path and named;
// an exit code other than 0 is INSTALL FAILED, never "new version started" (main/updates/install-helper.ts, really run).
// The stop pass reads a fake process list (CSV) and writes the ids it would end to a kill file: no real process is listed
// or ended here.
// Owns: these assertions only. Never: runs a real installer, starts Autark, lists or ends a real process.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installHoldOff, installLockTime } from '../../../src/main/launcher.ts';
import { INSTALL_LOCK, INSTALL_LOCK_STALE_MS } from '../../../src/shared/model/launch.ts';
import { LOCK_NAME, SETUP_LINK_NAME, WINDOWS_HELPER_SCRIPT, setupName, spawnHelper, windowsHelper } from '../../../src/main/updates/install-helper.ts';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'wf-helper-0328-'));
after(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

test('a launcher start holds off while the install lock is younger than 10 minutes; none, a stale or a far-future one holds nothing', () => {
  const now = 1_800_000_000_000;
  assert.equal(installHoldOff(undefined, now), false);
  assert.equal(installHoldOff(now - 1000, now), true, 'the helper installs right now');
  assert.equal(installHoldOff(now - INSTALL_LOCK_STALE_MS + 1, now), true);
  assert.equal(installHoldOff(now - INSTALL_LOCK_STALE_MS, now), false, 'left by a helper that never ended');
  assert.equal(installHoldOff(now + 30_000, now), true, 'a clock a little off');
  assert.equal(installHoldOff(now + 120_000, now), false);
  assert.equal(installHoldOff(Number.NaN, now), false);
  assert.equal(LOCK_NAME, INSTALL_LOCK, 'the helper takes the very folder the launcher reads');
});

test('the install lock\'s time is read from the temp folder; no folder, no time', () => {
  const dir = path.join(tmp, 'lock time');
  mkdirSync(dir);
  assert.equal(installLockTime(dir), undefined);
  mkdirSync(path.join(dir, INSTALL_LOCK));
  const at = new Date(Date.now() - 5000);
  utimesSync(path.join(dir, INSTALL_LOCK), at, at);
  assert.ok(Math.abs(installLockTime(dir)! - at.getTime()) < 1000);
  assert.equal(installHoldOff(installLockTime(dir), Date.now()), true);
});

test('the installer runs under a setup name: a hard link beside it, unless its own name already says setup', () => {
  assert.equal(setupName('C:\\Users\\me\\AppData\\Local\\autark-updater\\pending\\autark-windows-x64.exe'), `C:\\Users\\me\\AppData\\Local\\autark-updater\\pending\\${SETUP_LINK_NAME}`);
  assert.equal(setupName('D:\\out\\Autark-Setup-0.3.28.exe'), 'D:\\out\\Autark-Setup-0.3.28.exe');
  assert.match(SETUP_LINK_NAME, /setup/i, 'Waker.cs LooksLikeInstaller: a process name holding "setup"');
  assert.match(WINDOWS_HELPER_SCRIPT, /mklink \/H "%AUTARK_UPDATE_SETUP%" "%AUTARK_UPDATE_INSTALLER%"/);
  assert.match(WINDOWS_HELPER_SCRIPT, /start "" \/wait "%AUTARK_UPDATE_SETUP%" --updated \/S\n/);
});

test('an exit code other than 0 never reaches "new version started": INSTALL FAILED, the installed version starts, exit 2', () => {
  const script = WINDOWS_HELPER_SCRIPT;
  const at = (label: string) => script.indexOf(`\n${label}\n`);
  assert.match(script, /:installed\nset "code=%errorlevel%"\n/, 'the code is kept before anything else runs');
  assert.match(script, /if "%code%"=="0" goto launch\nset "failed=%code%"\ncall :note "INSTALL FAILED: the setup ended with exit code %code%; the installed version starts again"\n/);
  const run = script.slice(at(':run'));
  assert.match(run, /^\n:run\nstart "" \/D "%AUTARK_UPDATE_DIR%" "%AUTARK_UPDATE_EXE%" --updated %AUTARK_UPDATE_ARGS%\nif defined failed goto notlanded\ncall :note "new version started"\n/);
  assert.match(script.slice(at(':notlanded')), /^\n:notlanded\ncall :note "the installed version started again; the update did not land"\nexit \/b 2\n/);
});

test('the product reads the PC\'s processes only when no fake list is handed in; the launch carries a fake list only when given', () => {
  const plain = windowsHelper({ pid: 1, installer: 'C:\\p\\autark-windows-x64.exe', exe: 'C:\\a\\Autark.exe', logFile: 'C:\\l\\update-helper.log' });
  assert.equal('AUTARK_UPDATE_PROCESS_LIST' in plain.env, false);
  assert.equal('AUTARK_UPDATE_KILLS' in plain.env, false);
  const faked = windowsHelper({ pid: 1, installer: 'C:\\p\\autark-windows-x64.exe', exe: 'C:\\a\\Autark.exe', logFile: 'C:\\l\\update-helper.log', processes: { list: 'C:\\t\\p.csv', kills: 'C:\\t\\k.txt' } });
  assert.equal(faked.env.AUTARK_UPDATE_PROCESS_LIST, 'C:\\t\\p.csv');
  assert.equal(faked.env.AUTARK_UPDATE_KILLS, 'C:\\t\\k.txt');
  assert.match(WINDOWS_HELPER_SCRIPT, /if \(\$env:AUTARK_UPDATE_PROCESS_LIST\) \{ @\(Import-Csv -LiteralPath \$env:AUTARK_UPDATE_PROCESS_LIST\) \} else \{ @\(Get-CimInstance Win32_Process\) \}/);
  assert.match(WINDOWS_HELPER_SCRIPT, /if \(\$env:AUTARK_UPDATE_KILLS\) \{ Add-Content [^}]*\} else \{ Stop-Process /);
  assert.doesNotMatch(WINDOWS_HELPER_SCRIPT, /\$p\.Name -eq/, 'a process is chosen by its full image path, never by its name');
});

/** A fake process list for the stop pass: one CSV row per process. */
function processList(dir: string, rows: Array<{ pid: number; name: string; image: string; command?: string }>) {
  const list = path.join(dir, 'processes.csv');
  const cell = (value: string) => '"' + value.replace(/"/g, '""') + '"';
  writeFileSync(list, '﻿' + ['ProcessId,Name,ExecutablePath,CommandLine', ...rows.map((row) =>
    [String(row.pid), cell(row.name), cell(row.image), cell(row.command ?? '')].join(','))].join('\r\n') + '\r\n', 'utf8');
  return { list, kills: path.join(dir, 'kills.txt') };
}

/** Runs the helper (pid 999999999 is gone at once) until its last line, and returns its log lines and the ids it would end. */
async function runHelper(dir: string, exe: string, processes: { list: string; kills: string }) {
  const installer = path.join(dir, 'autark-windows-x64.exe');
  copyFileSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'whoami.exe'), installer); // rejects --updated /S: exit code 1
  const logFile = path.join(dir, 'update-helper.log');
  const launch = windowsHelper({ pid: 999_999_999, installer, exe, logFile, lock: path.join(dir, LOCK_NAME), processes });
  await new Promise<void>((resolve, reject) => spawnHelper(launch, dir, { started: resolve, failed: reject, ended: () => undefined }));
  const read = () => (existsSync(logFile) ? readFileSync(logFile, 'utf8').trim().split(/\r?\n/) : []);
  for (let i = 0; i < 240 && !read().some((line) => /nothing to start|did not land|new version started/.test(line)); i++) await new Promise((resolve) => setTimeout(resolve, 250));
  const kills = existsSync(processes.kills) ? readFileSync(processes.kills, 'ascii').split(/\r?\n/).filter(Boolean).map(Number) : [];
  return { lines: read(), kills, installer };
}

test('Windows, really run: what runs from the install folder is chosen by its full path and named, the app itself only as a sleeper; the installer runs as the setup link, its exit code 1 is INSTALL FAILED', { skip: process.platform !== 'win32' && 'Windows only', timeout: 90_000 }, async () => {
  const dir = path.join(tmp, 'run Ä');
  mkdirSync(dir);
  const app = path.join(dir, 'app'); // the install folder; its Autark.exe is missing, so nothing is started afterwards
  mkdirSync(path.join(app, 'resources'), { recursive: true });
  writeFileSync(path.join(app, 'resources', 'app.asar'), ''); // an installed Electron app's folder: only there anything is stopped
  const exe = path.join(app, 'Autark.exe');
  const fake = processList(dir, [
    { pid: 101, name: 'AutarkWakeHelper.exe', image: path.join(app, 'resources', 'broker', 'AutarkWakeHelper.exe') },
    { pid: 102, name: 'AutarkDesktopBroker.exe', image: path.join(app, 'resources', 'broker', 'AutarkDesktopBroker.exe') },
    { pid: 103, name: 'Autark.exe', image: exe, command: `"${exe}" "${path.join(app, 'resources', 'sleeper.mjs')}"` },
    { pid: 104, name: 'Autark.exe', image: exe, command: `"${exe}" --background --launcher` }, // the app itself: never by the stop pass
    { pid: 105, name: 'AutarkWakeHelper.exe', image: path.join(dir, 'elsewhere', 'AutarkWakeHelper.exe') }, // same name, other folder
    { pid: 106, name: 'Autark.exe', image: path.join(dir, 'app-old', 'Autark.exe') }, // a folder whose name starts like the install folder
    { pid: 107, name: 'System', image: '' },
  ]);
  const { lines, kills, installer } = await runHelper(dir, exe, fake);
  const text = lines.join('\n');
  assert.deepEqual(kills.sort(), [101, 102, 103], text);
  for (const [name, pid] of [['AutarkWakeHelper.exe', 101], ['AutarkDesktopBroker.exe', 102], ['Autark.exe', 103]] as const) {
    assert.ok(lines.some((line) => line.endsWith(`stopped ${name} (pid ${pid}) from the install folder`)), text);
  }
  assert.equal(lines.some((line) => /\(pid 10[4-7]\)/.test(line)), false, text);
  const order = ['app ended; installer starts', 'stopped AutarkWakeHelper.exe', 'the installer runs as autark-update-setup.exe', 'installer ended (exit code 1)',
    'INSTALL FAILED: the setup ended with exit code 1; the installed version starts again', 'the app file is missing after the install; nothing to start'];
  const positions = order.map((part) => lines.findIndex((line) => line.includes(part)));
  assert.ok(positions.every((at, i) => at >= 0 && (i === 0 || at > positions[i - 1]!)), `${positions.join(',')}\n${text}`);
  assert.equal(text.includes('new version started'), false);
  assert.equal(existsSync(path.join(dir, SETUP_LINK_NAME)), false, 'the link goes after the install');
  assert.equal(existsSync(installer), true, 'the downloaded installer stays');
  assert.equal(existsSync(path.join(dir, LOCK_NAME)), false, 'the lock is freed');
});

test('Windows, really run: a folder that is no installed app (a development run on node.exe or electron.exe) stops nothing', { skip: process.platform !== 'win32' && 'Windows only', timeout: 60_000 }, async () => {
  const dir = path.join(tmp, 'dev run');
  mkdirSync(dir);
  const shared = path.join(dir, 'nodejs'); // like C:\Program Files\nodejs: no resources\app.asar
  const fake = processList(dir, [
    { pid: 201, name: 'node.exe', image: path.join(shared, 'node.exe'), command: 'node sleeper.mjs' },
    { pid: 202, name: 'node-tool.exe', image: path.join(shared, 'node-tool.exe') },
  ]);
  const { lines, kills } = await runHelper(dir, path.join(shared, 'node.exe'), fake);
  const text = lines.join('\n');
  assert.match(text, /installer ended \(exit code 1\)/);
  assert.doesNotMatch(text, /stopped|could not stop/);
  assert.deepEqual(kills, []);
});
