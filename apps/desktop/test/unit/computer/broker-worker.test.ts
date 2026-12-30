// The desktop broker's worker serves every company of this PC at once (30.12.2026: with four connected, its fifth waiting place
// was refused and the worker ended for all of them; the screen could stay unlocked after an automatic sign-in).
// The real Listen of resources/broker/Worker.cs on a pipe of its own (worker-cs/WorkerTests.cs); the installed broker is not touched.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const csc = path.join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');

test('the broker\'s worker stays up with many companies connected (C#, Worker.cs)', { skip: process.platform !== 'win32' || !existsSync(csc) }, () => {
  const run = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join('test', 'unit', 'computer', 'worker-cs', 'run.ps1')], { encoding: 'utf8', windowsHide: true, timeout: 120_000 });
  assert.equal(run.status, 0, `${run.error?.message ?? ''}${run.stdout}${run.stderr}`);
  assert.match(run.stdout, /ALL PASS/);
});
