// The sign-in window on Windows: the CLI gets one quoted command line and is started as a .NET process – Windows
// PowerShell 5.1 switches colour codes off for a program started with `&`, and `grok login` showed them as text.
// Owns: nothing in production. Never opens a window.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { terminalLaunch } from '../../../src/runtime/accounts/terminal-login.ts';

const script = (encoded: string) => Buffer.from(encoded, 'base64').toString('utf16le');

test('windows: the window starts the CLI with its console mode, its arguments as one command line', () => {
  const launch = terminalLaunch('win32', {
    exe: { command: 'C:\\node\\node.exe', prefixArgs: ['C:\\Program Files\\cli\\main.js'], path: 'C:\\node\\cli.cmd' },
    args: ['login'], env: {}, extra: {}, title: 'sign-in',
  });
  assert.equal(launch.env.WORKFORCE_TERMINAL_ARGS, '"C:\\Program Files\\cli\\main.js" login');
  const window = script(/'-EncodedCommand','([^']+)'/.exec(script(launch.args.at(-1)!))![1]);
  assert.match(window, /UseShellExecute = \$false/);
  assert.match(window, /Diagnostics\.Process\]::Start\(\$cli\)\.WaitForExit\(\)/);
  assert.doesNotMatch(window, /& \$env:WORKFORCE_TERMINAL_EXE/);
});
