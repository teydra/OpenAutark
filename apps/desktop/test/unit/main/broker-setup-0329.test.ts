// 0.3.29 (03.12.2026, Mika's sandbox on installed 0.3.28: broker-consent-beleg-0328\BELEG.md and update-lauf\BELEG-UPDATE.md;
// task_rkdnmbaz, task_nhtx477z). (1) A second Windows user of a PC whose broker another user set up got "Broker not set up"
// and the setup dialog again; now install.ps1 says exit 5 and the app shows "Broker belongs to another Windows user of
// this PC" without a dialog or a button. (2) "Setup failed" left no reason in the log; now one fixed word, never a path.
// (3) After Later with an older broker running the log said "not set up"; and the update left the previous version's
// folder in Program Files.
// Owns: these assertions only. Never: UAC, a real service, the real store, a real dialog – install.ps1 runs only with
// -Check against fakes of every query it makes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { CHECK_OLDER_EXIT, OTHER_USER_EXIT, BrokerSetupControl, type BrokerAnswer, type BrokerSetup, type BrokerSetupDeps } from '../../../src/main/broker-setup.ts';
import type { BrokerStatus } from '../../../src/shared/api/desktop.ts';
import { brokerRowView } from '../../../src/ui/settings/broker-view.ts';
import { brokerState, secureDesktopLine } from '../../../src/runtime/computer/broker.ts';

const ROOT = 'C:\\Autark\\resources\\app.asar';
const SCRIPT = 'C:\\Autark\\resources\\app.asar.unpacked\\resources\\broker\\install.ps1';
const OTHER_SID = 'S-1-5-21-1-2-3-1002'; // invented
const idle = async () => { for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve)); };

function control({ checks = [2], setups = [0], setUp = false, errors = [] as (string | undefined)[], ...patch }: Partial<BrokerSetupDeps> & { checks?: number[]; setups?: number[]; setUp?: boolean; errors?: (string | undefined)[] } = {}) {
  let answer: BrokerAnswer | undefined;
  const asked: boolean[] = [];
  const runs: string[][] = [];
  const shown: BrokerStatus[] = [];
  const lines: string[] = [];
  const reports: BrokerSetup[] = [];
  const next = (list: number[]) => (list.length > 1 ? list.shift()! : list[0]!);
  const broker = new BrokerSetupControl({
    platform: 'win32', packaged: true, testMode: false, background: false, root: ROOT, exe: 'C:\\Autark\\Autark.exe',
    env: { SystemRoot: 'C:\\Windows' }, exists: (file) => file === SCRIPT, build: () => 'b'.repeat(64),
    lock: { take: () => true, release: () => {} }, memory: { read: () => answer, write: (next) => { answer = next; } },
    consent: async (older) => { asked.push(older); return setUp ? { setUp: true, owner: '1' } : { setUp: false }; },
    start: (_command, args) => {
      runs.push(args);
      const child = new EventEmitter();
      const error = args.includes('-Check') ? undefined : errors.shift();
      const code = next(args.includes('-Check') ? checks : setups);
      setImmediate(() => (error !== undefined ? child.emit('error', new Error(error)) : child.emit('exit', code, null)));
      return child;
    },
    log: (line) => lines.push(line), report: (setup) => reports.push(setup), changed: (status) => shown.push(status), ...patch,
  });
  return { broker, asked, runs, shown, lines, reports, setUps: () => runs.filter((args) => !args.includes('-Check')) };
}

/** install.ps1 -Check with every query it makes faked: the service (CIM and HKLM) and the stored image's hash/path. */
function check(owner: 'me' | 'other', { hash = 'A', reparse = false, wmiDenied = false, status = 'Running' } = {}): number | null {
  const command = Buffer.from([
    "$ProgressPreference = 'SilentlyContinue'",
    `$owner = ${owner === 'me' ? '[Security.Principal.WindowsIdentity]::GetCurrent().User.Value' : `'${OTHER_SID}'`}`,
    "$image = [Environment]::GetFolderPath('ProgramFiles') + '\\AutarkDesktopBroker\\' + ('B' * 64) + '\\AutarkDesktopBroker.exe'",
    '$service = "`"$image`" service $owner"',
    "function Get-ItemProperty { [pscustomobject]@{ ImagePath = $service; ObjectName = 'LocalSystem' } }",
    wmiDenied ? "function Get-CimInstance { throw 'Access denied' }" : "function Get-CimInstance { [pscustomobject]@{ PathName = $service; StartName = 'LocalSystem'; State = 'Running' } }",
    `function Get-Service { [pscustomobject]@{ Status = '${status}' } }`,
    `function Get-FileHash { [pscustomobject]@{ Hash = ('${hash}' * 64) } }`,
    reparse ? "function Get-Item { [pscustomobject]@{ Attributes = [IO.FileAttributes]::ReparsePoint; FullName = 'invented' } }" : '',
    "& ./resources/broker/install.ps1 -Check; exit $LASTEXITCODE",
  ].join('\n'), 'utf16le').toString('base64');
  return spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', command], { encoding: 'utf8', windowsHide: true }).status;
}

// ---------------------------------------------------------------- (1) a second Windows user

test('install.ps1 -Check on a second Windows user: exit 5, not "older" or "missing"; its own user still gets exit 3', { skip: process.platform !== 'win32' }, () => {
  assert.equal(check('other'), OTHER_USER_EXIT, 'another user\'s broker');
  assert.equal(check('me'), CHECK_OLDER_EXIT, 'this user\'s older broker is unchanged');
});

test('install.ps1: the other-user stop runs first and only on the app\'s own routes, the installer keeps the old SID', () => {
  const script = readFileSync('resources/broker/install.ps1', 'utf8');
  const stop = script.indexOf('if (($Check -or $PromptApp) -and -not $Uninstall)');
  assert.ok(stop > 0 && stop < script.indexOf('$old = Service-Info') && stop < script.indexOf('$admin = '), 'before any query, check or prompt');
  assert.match(script, /if \(\$owner -and \$owner -ne \[Security\.Principal\.WindowsIdentity\]::GetCurrent\(\)\.User\.Value\) \{ exit 5 \}/);
  assert.match(script, /if \(\$oldParts\) \{ \$UserSid = \$oldParts\[1\]/, 'never re-pointed');
});

test('a second Windows user sees "Broker belongs to another Windows user", gets no dialog, and Set up starts nothing', async () => {
  const c = control({ checks: [OTHER_USER_EXIT] });
  await c.broker.start();
  assert.deepEqual(c.asked, [], 'no dialog');
  assert.deepEqual(c.setUps(), [], 'no setup run');
  assert.deepEqual(c.broker.status(), { state: 'other-user' });
  assert.deepEqual(c.reports, [{ state: 'other-user', script: SCRIPT }]);
  assert.equal(c.lines.at(-1), 'desktop broker: set up by another Windows user of this PC and serves only that user – nothing to set up here; Windows is not asked');
  assert.deepEqual(c.broker.setUp(), { state: 'other-user' });
  await idle();
  assert.deepEqual(c.asked, [], 'Settings cannot start it either');
  assert.equal(c.runs.length, 1, 'only the one read-only check');
  const row = brokerRowView({ state: 'other-user' })!;
  assert.equal(row.label, 'Broker belongs to another Windows user of this PC');
  assert.equal(row.button, undefined, 'no Set up button');
  brokerState.via = 'powershell';
  brokerState.setup = { state: 'other-user', script: SCRIPT };
  try { assert.match(secureDesktopLine('win32')!, /serves another Windows user/); } finally { brokerState.setup = undefined; }
});

// ---------------------------------------------------------------- (2) a failed setup's reason

test('install.ps1 -Check: a refused protected path exits 6 (acl_denied), not a bare 1', { skip: process.platform !== 'win32' }, () => {
  assert.equal(check('me', { hash: 'B', reparse: true }), 6);
});

test('a failed setup logs one fixed reason – never a path, user name or the script\'s words', async () => {
  const cases: Array<[number, string]> = [[6, 'acl_denied'], [7, 'service_start_failed'], [8, 'service_config_failed'], [1, 'script_failed']];
  for (const [code, reason] of cases) {
    const c = control({ setups: [code], setUp: true });
    await c.broker.start();
    assert.equal(c.lines.at(-1), `desktop broker setup failed (exit ${code}, reason: ${reason})`, String(code));
  }
  const path = 'C:\\Users\\Jane Doe\\AppData\\Local\\Programs\\Autark\\powershell.exe'; // invented
  const spawnError = control({ setUp: true, errors: [`spawn ${path} EPERM`] });
  await spawnError.broker.start();
  assert.equal(spawnError.lines.at(-1), 'desktop broker setup failed (reason: powershell_not_started)');
  const unconfirmed = control({ checks: [2, 2], setups: [0], setUp: true });
  await unconfirmed.broker.start();
  assert.match(unconfirmed.lines.at(-1)!, /^desktop broker setup failed \(exit 2, reason: not_confirmed\): /);
  const all = [spawnError, unconfirmed].flatMap((c) => c.lines).join('\n');
  assert.ok(!all.includes('Jane') && !all.includes('C:\\'), all);
});

// ---------------------------------------------------------------- (3) the update case

test('Later on an older broker that still runs logs "update available", not "not set up"', async () => {
  const c = control({ checks: [CHECK_OLDER_EXIT] });
  await c.broker.start();
  assert.deepEqual(c.broker.status(), { state: 'missing', why: 'later', older: true });
  assert.match(c.lines.at(-1)!, /^desktop broker update available: the older broker keeps running, the person chose Later/);
  assert.ok(!c.lines.some((line) => line.includes('not set up')), c.lines.join('\n'));
  const missing = control();
  await missing.broker.start();
  assert.match(missing.lines.at(-1)!, /not set up, the person chose Later/, 'a missing broker still says not set up');
});

test('after a confirmed update a previous version folder left in the store is logged (old_version_kept), none when it is gone', async () => {
  const left = control({ checks: [CHECK_OLDER_EXIT, 0], setUp: true, versions: () => ['B'.repeat(64), 'A'.repeat(64)] });
  await left.broker.start();
  assert.equal(left.lines.at(-1), 'desktop broker: 1 previous version folder(s) left in the broker\'s store (old_version_kept)');
  const clean = control({ checks: [CHECK_OLDER_EXIT, 0], setUp: true, versions: () => ['B'.repeat(64)] });
  await clean.broker.start();
  assert.equal(clean.lines.at(-1), 'desktop broker setup: installed and running');
});

test('install.ps1 removes the previous version folder after the switch – only that one, never the new one or anything unexpected', { skip: process.platform !== 'win32' }, () => {
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', 'test/unit/main/broker-old-version.ps1'], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  for (const pass of ['the previous version folder goes after the update', 'the new folder and anything unexpected stay']) assert.match(result.stdout, new RegExp(`PASS: ${pass}`));
  const script = readFileSync('resources/broker/install.ps1', 'utf8');
  const running = script.indexOf("(Get-Service $name).WaitForStatus('Running'");
  const removal = script.indexOf('if ($rollback -and $oldParts[0] -ne $exe) { $null = Remove-OldVersion $oldParts[0] $versionDir }');
  assert.ok(running > 0 && removal > running, 'only once the service runs the new image, and only an old image checked before the stop');
});

// ---------------------------------------------------------------- (4) 0.3.31: a check that cannot read the service (hosted run 4)

test('install.ps1 -Check where WMI says "Access denied": the same answer from HKLM and the service itself, not exit 1', { skip: process.platform !== 'win32' }, () => {
  assert.equal(check('me', { wmiDenied: true }), CHECK_OLDER_EXIT, 'an older broker that runs is still "older"');
  assert.equal(check('me', { wmiDenied: true, status: 'Stopped' }), 2, 'a stopped one is "not current"');
  assert.equal(check('other', { wmiDenied: true }), OTHER_USER_EXIT, 'another user\'s broker stays exit 5');
});

test('Later after a check that could not read the broker (exit 1) does not claim "not set up"; Update later says the same as before', async () => {
  const c = control({ checks: [1] });
  await c.broker.start();
  assert.ok(c.lines.includes('desktop broker check ended with exit 1; a new setup may repair it'));
  assert.match(c.lines.at(-1)!, /^desktop broker setup: the check could not read the broker's state, the person chose Later/);
  assert.ok(!c.lines.some((line) => line.includes('not set up')), c.lines.join('\n'));
  assert.deepEqual(c.broker.status(), { state: 'missing', why: 'later' }, 'Settings still offers the setup');
  const older = control({ checks: [CHECK_OLDER_EXIT] });
  await older.broker.start();
  assert.match(older.lines.at(-1)!, /^desktop broker update available: /);
  const missing = control({ checks: [2] });
  await missing.broker.start();
  assert.match(missing.lines.at(-1)!, /not set up, the person chose Later/);
});

// ---------------------------------------------------------------- (5) whose broker an elevated setup updates

test('install.ps1: an elevated setup keeps the broker\'s own user whatever user it was started for – no way to take a broker over', () => {
  const script = readFileSync('resources/broker/install.ps1', 'utf8');
  const repoint = script.indexOf('if ($oldParts) { $UserSid = $oldParts[1] }');
  assert.ok(repoint > 0, 'the old broker\'s user wins');
  for (const use of ['$command = ', 'foreach ($sid in @(\'S-1-5-18\', \'S-1-5-32-544\', $UserSid))', 'New-ElevationStart $PSCommandPath $UserSid']) {
    assert.ok(script.indexOf(use) > repoint, `${use} reads the user only after the old broker's one is taken`);
  }
});