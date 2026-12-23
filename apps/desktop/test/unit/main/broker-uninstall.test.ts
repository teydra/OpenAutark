// The uninstaller's broker decision (resources/broker/uninstall-plan.ps1 and assets/installer.nsh customUnInstall;
// 02.12.2026, task_yr9qwymd). Mika's customer test: a second Windows user's uninstall got error 5 from `sc query` and quit
// without a word. Now: present but not readable is "not mine" – the app goes, the broker and its firewall rule stay, one
// line says why; the broker is removed only when it serves this user and surely no other profile has Autark.
// Owns: these assertions only. Never: a real service, the real registry or real profiles – the script's reads
// (Get-ItemProperty, Get-ChildItem, Test-Path) are replaced by fakes in the PowerShell that runs it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const ME = 'S-1-5-21-1-2-3-1001';
const OTHER = 'S-1-5-21-1-2-3-1007';
const IMAGE = (sid: string) => `"C:\\Program Files\\AutarkDesktopBroker\\${'A'.repeat(64)}\\AutarkDesktopBroker.exe" service ${sid}`;

interface Profile { sid: string; folder: string; readable?: boolean; traces?: string[] }
interface Case { query?: number; image?: string | 'throw'; profiles?: Profile[]; machine?: boolean; installDir?: string }

const ps = (value: string) => `'${value.replace(/'/g, "''")}'`;

/** Runs the script under Windows PowerShell 5.1 with faked reads; its exit code and printed line. */
function plan(c: Case): { status: number | null; line: string } {
  const profiles = c.profiles ?? [];
  const existing = [
    ...profiles.map((p) => p.folder),
    ...profiles.flatMap((p) => (p.traces ?? []).map((trace) => `${p.folder}\\${trace}`)),
    ...(c.machine ? ['C:\\Program Files\\Autark\\Autark.exe'] : []),
  ];
  const fakes = [
    `$fakeImage = ${c.image === undefined ? ps(IMAGE(ME)) : ps(c.image)}`,
    `$fakeProfiles = @{ ${profiles.map((p) => `${ps(p.sid)} = ${ps(p.folder)}`).join('; ')} }`,
    `$fakeClosed = @(${profiles.filter((p) => p.readable === false).map((p) => ps(p.folder)).join(', ')})`,
    `$fakeExisting = @(${existing.map(ps).join(', ')})`,
    'function Get-ItemProperty { [CmdletBinding()] param([string]$LiteralPath)',
    '  if ($LiteralPath -like "*\\Services\\AutarkDesktopBroker") { if ($fakeImage -eq "throw") { throw "denied" }; return [pscustomobject]@{ ImagePath = $fakeImage } }',
    '  $sid = Split-Path $LiteralPath -Leaf; return [pscustomobject]@{ ProfileImagePath = $fakeProfiles[$sid] } }',
    'function Get-ChildItem { [CmdletBinding()] param([string]$LiteralPath, [switch]$Force)',
    '  if ($LiteralPath -like "*\\ProfileList") { return @(@("S-1-5-18") + @($fakeProfiles.Keys) | ForEach-Object { [pscustomobject]@{ PSChildName = $_ } }) }',
    '  if ($fakeClosed -contains $LiteralPath) { throw [UnauthorizedAccessException]"Access to the path is denied." }',
    '  return @("NTUSER.DAT") }',
    'function Test-Path { [CmdletBinding()] param([string]$LiteralPath) return $fakeExisting -contains $LiteralPath }',
  ];
  const args = `-Query ${c.query ?? 0} -UserSid ${ME} -InstallDir ${ps(c.installDir ?? 'C:\\Users\\me\\AppData\\Local\\Programs\\Autark')} -ProgramFiles 'C:\\Program Files'`;
  const command = [...fakes, `& ./resources/broker/uninstall-plan.ps1 ${args}; exit $LASTEXITCODE`].join('\n');
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(command, 'utf16le').toString('base64')], { encoding: 'utf8', windowsHide: true });
  return { status: result.status, line: `${result.stdout}`.trim() + (result.stderr.trim() ? ` [stderr: ${result.stderr.trim()}]` : '') };
}

const windows = { skip: process.platform !== 'win32' ? 'powershell.exe' : undefined };
const KEEP = /^Autark is removed for you only; the desktop broker and its firewall rule stay, because /;

test('a broker this user cannot query (sc query error 5) is another user\'s: it stays, and one line says so', windows, () => {
  for (const query of [5, 1]) {
    const result = plan({ query });
    assert.equal(result.status, 11, `query ${query}: ${result.line}`);
    assert.match(result.line, KEEP);
    assert.match(result.line, /they belong to another Windows user of this PC\.$/);
    assert.equal(result.line.split('\n').length, 1, 'one line');
  }
});

test('a readable broker for another user\'s SID, or one whose configuration cannot be read, stays', windows, () => {
  assert.equal(plan({ image: IMAGE(OTHER) }).status, 11);
  assert.equal(plan({ image: 'malformed' }).status, 11);
  const unreadable = plan({ image: 'throw' });
  assert.equal(unreadable.status, 11);
  assert.match(unreadable.line, /could not be checked whether another Windows user of this PC uses them\.$/);
});

test('this user\'s broker is removed only when no other profile has Autark', windows, () => {
  assert.equal(plan({}).status, 10, 'no other profile');
  assert.equal(plan({ profiles: [{ sid: OTHER, folder: 'C:\\Users\\B' }] }).status, 10, 'another profile without Autark');
  assert.equal(plan({ profiles: [{ sid: OTHER, folder: '' }] }).status, 10, 'a profile entry without a folder');
  for (const trace of ['AppData\\Local\\Programs\\Autark', 'AppData\\Roaming\\Autark', 'AppData\\Roaming\\Autark Companies']) {
    const shared = plan({ profiles: [{ sid: OTHER, folder: 'C:\\Users\\B', traces: [trace] }] });
    assert.equal(shared.status, 11, trace);
    assert.match(shared.line, /another Windows user of this PC has Autark\.$/);
  }
});

test('a profile this uninstall cannot read is unclear: the broker stays', windows, () => {
  const closed = plan({ profiles: [{ sid: OTHER, folder: 'C:\\Users\\B', readable: false }] });
  assert.equal(closed.status, 11);
  assert.match(closed.line, /another Windows user of this PC may still use them\.$/);
});

test('an install for all users beside this one keeps the broker; the all-users uninstall itself does not count', windows, () => {
  const beside = plan({ machine: true });
  assert.equal(beside.status, 11);
  assert.match(beside.line, /Autark is also installed for all users of this PC\.$/);
  assert.equal(plan({ machine: true, installDir: 'C:\\Program Files\\Autark' }).status, 10);
});

test('the uninstaller asks the plan for every broker that is not absent, and only its 10 removes the broker', () => {
  const text = readFileSync('assets/installer.nsh', 'utf8');
  const macro = text.slice(text.indexOf('!macro customUnInstall\n'), text.indexOf('!macroend', text.indexOf('!macro customUnInstall\n')));
  const query = macro.indexOf('sc.exe" query AutarkDesktopBroker');
  const planned = macro.indexOf('uninstall-plan.ps1" -Query $0 -InstallDir "$INSTDIR"');
  const removal = macro.indexOf('install.ps1" -Uninstall');
  assert.ok(query > 0 && planned > query && removal > planned, 'query, then the plan, then the removal');
  assert.match(macro.slice(query, planned), /\$\{If\} \$0 != 1060\s/, 'everything but "absent" goes to the plan, error 5 included');
  assert.match(macro.slice(planned, removal), /\$\{If\} \$1 == 10\s/, 'only the plan\'s 10 leads to the removal');
  assert.doesNotMatch(macro, /\$\{ElseIf\} \$0 != 1060\s+;[^\n]*\n\s+SetErrorLevel 2/, 'no silent quit for an unknown state any more');
  const kept = macro.slice(macro.indexOf('${Else}', removal), macro.indexOf('${EndIf}\n    ${EndIf}', removal));
  assert.match(kept, /MessageBox MB_OK\|MB_ICONINFORMATION "\$2" \/SD IDOK/, 'the kept broker is said in one line, silently skipped');
  assert.doesNotMatch(kept, /Quit|SetErrorLevel/, 'a kept broker never stops the app\'s removal');
});
