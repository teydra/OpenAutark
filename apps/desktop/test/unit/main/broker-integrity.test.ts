// Owns: non-elevated broker script regression checks. Never: starts the actual install script or a service.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

test('broker path/ACL functions reject unsafe owners, writes and reparse ancestors', { skip: process.platform !== 'win32' }, () => {
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', 'test/unit/main/broker-integrity.ps1'], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /PASS:/);
});

// D3CB074E: a broker stuck in STOP_PENDING hung the setup. Stop-Broker under fakes only (broker-stop.ps1).
test('broker stop is bounded: a stuck broker\'s own process is ended, a foreign PID never, else exit 4', { skip: process.platform !== 'win32' }, () => {
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', 'test/unit/main/broker-stop.ps1'], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  for (const pass of ['STOP_PENDING ends the broker process and its worker', 'normal stop without kill', 'a worker left behind is ended', 'foreign or missing PID is never ended', 'only broker images and the service process itself count', '-Check state without WMI']) assert.match(result.stdout, new RegExp(`PASS: ${pass}`));
  const script = readFileSync('resources/broker/install.ps1', 'utf8');
  assert.doesNotMatch(script, /^\s*Stop-Service /m, 'no unbounded stop');
  assert.doesNotMatch(script, /^\s*Stop-Process -Id \$procId/m, 'the service\'s PID alone is not the broker: Stop-BrokerProcesses ends it with the worker');
  assert.match(script, /if \(\$stopStuck\) \{ exit 4 \}\s+if \(\$failure -is \[Security\.SecurityException\]\) \{ exit 6 \}\s+if \(\$stage\) \{ exit \$stage \}\s+exit 1/);
  assert.match(readFileSync('src/main/broker-setup.ts', 'utf8'), /export const STOP_STUCK_EXIT = 4;/);
});

test('broker lifecycle keeps key/SID, stages before stop, and only rolls back to a validated protected image', () => {
  const script = readFileSync('resources/broker/install.ps1', 'utf8');
  const stage = script.indexOf('New-ProtectedDirectory $store');
  assert.ok(script.indexOf('Assert-ProtectedImage $exe', stage) < script.indexOf('      Stop-Broker', stage));
  assert.match(script, /if \(\$oldParts\) \{ \$UserSid = \$oldParts\[1\]/);
  assert.match(script, /if \(Test-Path -LiteralPath \$keyPath\) \{ Assert-TrustedPath \$keyPath \}/);
  assert.match(script, /Assert-ProtectedImage \$oldParts\[0\]; \$rollback = \$true/);
  assert.match(script, /else \{ Set-Service \$name -StartupType Disabled \}/);
  assert.doesNotMatch(script, /ResultFile|Remove-Item -Recurse|RPWP/);
});

test('embedded preflight accepts absent/protected services and refuses legacy, malformed and query failure', { skip: process.platform !== 'win32' }, () => {
  const protectedPath = `'"' + [Environment]::GetFolderPath('ProgramFiles') + '\\AutarkDesktopBroker\\' + ('A' * 64) + '\\AutarkDesktopBroker.exe" service S-1-5-21-1-2-3-1001'`;
  const cases: Array<[string, number, string?]> = [
    ['return $null', 0],
    [`return [pscustomobject]@{ StartName='LocalSystem'; PathName='"' + [Environment]::GetFolderPath('ProgramFiles') + '\\AutarkDesktopBroker\\' + ('A' * 64) + '\\AutarkDesktopBroker.exe" service S-1-5-21-1-2-3-1001' }`, 0],
    [`return [pscustomobject]@{ StartName='LocalSystem'; PathName='"C:\\Users\\me\\broker.exe" service S-1-5-18' }`, 2],
    [`return [pscustomobject]@{ StartName='LocalSystem'; PathName='malformed' }`, 2],
    [`throw 'query failed'`, 3],
    [`return [pscustomobject]@{ PathName=$null; StartName=$null }`, 0, `return [pscustomobject]@{ ImagePath=${protectedPath}; ObjectName='LocalSystem' }`],
    [`return [pscustomobject]@{ PathName=$null; StartName=$null }`, 2, `return [pscustomobject]@{ ImagePath='legacy.exe'; ObjectName='LocalSystem' }`],
    [`return [pscustomobject]@{ PathName=$null; StartName=$null }`, 3, `throw 'registry unreadable'`],
    [`return [pscustomobject]@{ PathName=$null; StartName=$null }`, 3, `return [pscustomobject]@{}`],
  ];
  for (const [body, status, registry = "throw 'unexpected registry read'"] of cases) {
    const command = Buffer.from(`$ProgressPreference='SilentlyContinue'; function Get-CimInstance { ${body} }; function Get-ItemProperty { ${registry} }; & ./resources/broker/preflight.ps1; exit $LASTEXITCODE`, 'utf16le').toString('base64');
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', command], { encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, status, result.stdout + result.stderr);
  }
});
