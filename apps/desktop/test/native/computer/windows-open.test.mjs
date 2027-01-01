// The names of this PC's programs, read by the real script (resources/computer/windows-open.ps1) in Windows' own PowerShell.
// Owns: that the list arrives whole and starts nothing, and that an unknown name is said to be one. Never: starts a program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { programNames, startProgram } from '../../../src/runtime/computer/moon-open.ts';

const deps = {
  platform: process.platform,
  script: fileURLToPath(new URL('../../../resources/computer/windows-open.ps1', import.meta.url)),
  supervisor: { spawn: ({ command, args, stdio }) => { const child = spawn(command, args, { stdio, windowsHide: true }); return { child, exited: once(child, 'close'), release: async () => { child.kill(); } }; } },
};

test('the programs of this PC are listed by name, and one it does not have is not started', { skip: process.platform !== 'win32' }, async () => {
  // Windows now and then gives no answer at all; what is checked here is the answer.
  const answered = (ask) => ask().catch((error) => { if (error.code !== 'timeout') throw error; return ask(); });
  const names = await answered(() => programNames(deps));
  assert.ok(names.includes('notepad') && names.includes('calculator'), names.join(', '));
  assert.ok(names.every((name) => name.trim()));
  assert.equal(await answered(() => startProgram(deps, 'No program is called this')), false);
});
