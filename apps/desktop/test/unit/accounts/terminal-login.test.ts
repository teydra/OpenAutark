// The sign-in window on Windows: the CLI gets one quoted command line and is started as a .NET process – Windows
// PowerShell 5.1 switches colour codes off for a program started with `&`, and `grok login` showed them as text.
// A window whose last lines are kept (a cloud machine's session id) writes them to its file and closes by itself only then.
// Owns: nothing in production. Never opens a window.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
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
  assert.match(window, /\$run = \[Diagnostics\.Process\]::Start\(\$cli\)\n[\s\S]*\n\$run\.WaitForExit\(\)/);
  assert.doesNotMatch(window, /& \$env:WORKFORCE_TERMINAL_EXE/);
});

const KEPT = { exe: { command: '/opt/claude', prefixArgs: [], path: '/opt/claude' }, args: ['--cloud', "it's one"], extra: { CLAUDE_CONFIG_DIR: '/logins/one' }, title: 'cloud machine', keep: { file: '/tmp/a b/window.txt', done: 'session_[A-Za-z0-9]{16,}' } };

test('windows: what the program showed last goes to the file asked for, and only then', () => {
  const kept = terminalLaunch('win32', { ...KEPT, env: {} });
  assert.deepEqual([kept.env.WORKFORCE_TERMINAL_KEEP, kept.env.WORKFORCE_TERMINAL_DONE], [KEPT.keep.file, KEPT.keep.done]);
  assert.equal('WORKFORCE_TERMINAL_KEEP' in terminalLaunch('win32', { ...KEPT, keep: undefined, env: {} }).env, false);
});

test('windows: a quiet window opens small and without the keyboard, and shows itself when its time is over or it waits for Enter', () => {
  const small = terminalLaunch('win32', { ...KEPT, quiet: 20_000, env: {} });
  assert.equal(small.env.WORKFORCE_TERMINAL_QUIET, '20000');
  assert.equal('WORKFORCE_TERMINAL_QUIET' in terminalLaunch('win32', { ...KEPT, env: {} }).env, false);
  const launcher = script(small.args.at(-1)!);
  assert.match(launcher, /if \(\$env:WORKFORCE_TERMINAL_QUIET\) \{ try \{ Add-Type .*\.Run\(.*, 7, \$true\); exit \} catch \{ \} \}\n/, '7: minimised, not active; only where the window can show itself again');
  assert.match(launcher, /-WindowStyle Normal -PassThru/, 'else it opens in sight');
  const window = script(/'-EncodedCommand','([^']+)'/.exec(launcher)![1]);
  assert.match(window, /WaitForExit\(\[int\]\$env:WORKFORCE_TERMINAL_QUIET\)\) \{ Show-Quiet \}/);
  assert.ok(window.lastIndexOf('\nShow-Quiet') < window.indexOf('Read-Host') && window.lastIndexOf('\nShow-Quiet') > window.indexOf('WORKFORCE_TERMINAL_DONE'), 'before it waits for Enter');
  assert.doesNotMatch(window, /SetForegroundWindow/, 'it never takes the keyboard');
  const line = [small.command, ...small.args].join(' ');
  assert.ok(line.length < 32_767, `Windows takes no longer command line: ${line.length}`);
});

/** Runs the kept command in a real sh: `script` is a stand-in that writes what the program said to its log, like the real ones. `closed`: the window goes away under it. */
function keptRun(t: TestContext, platform: 'darwin' | 'linux', says: string, closed = false): { code: number | null; kept: string; asked: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'autark-window-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'win dow.txt');
  const cli = path.join(root, 'cli.sh'); writeFileSync(cli, `#!/bin/sh\nprintf '%s|' "$CLAUDE_CONFIG_DIR" "$@" > '${root}/args'\necho '${says}'\n`, { mode: 0o755 });
  const fake = platform === 'darwin' ? 'shift; log=$1; shift; "$@" | tee "$log"' : 'shift 2; sh -c "$1" | tee "$2"';
  writeFileSync(path.join(root, 'script'), `#!/bin/sh\n${fake}\n${closed ? 'kill -HUP $PPID\n' : ''}`, { mode: 0o755 });
  const launch = terminalLaunch(platform, { ...KEPT, exe: { command: cli, prefixArgs: [], path: cli }, keep: { ...KEPT.keep, file }, env: {}, cwd: root }, '/usr/bin/xterm');
  const options = { encoding: 'utf8' as const, input: '', env: { ...process.env, PATH: `${root}:${process.env.PATH}` } };
  const run = platform === 'darwin' ? spawnSync('sh', ['-c', launch.args.at(-1)!], options) : spawnSync(launch.args[launch.args.indexOf('sh')], launch.args.slice(launch.args.indexOf('sh') + 1), options);
  assert.equal(readFileSync(path.join(root, 'args'), 'utf8'), "/logins/one|--cloud|it's one|");
  assert.equal(existsSync(`${file}.tmp`), false);
  return { code: run.status, kept: readFileSync(file, 'utf8'), asked: run.stdout };
}

for (const platform of ['darwin', 'linux'] as const) {
  test(`${platform}: the window closes by itself once the program said what was wanted, else it waits for Enter`, { skip: process.platform === 'win32' ? 'needs a POSIX sh' : false }, (t) => {
    const found = keptRun(t, platform, 'View session_01TestTestTestTestTestTest');
    assert.match(found.kept, /session_01TestTestTestTestTestTest/);
    assert.deepEqual([found.code, /Press Enter/.test(found.asked)], [0, false]);
    assert.match(keptRun(t, platform, 'not started').asked, /Press Enter/);
  });
  test(`${platform}: a window closed early leaves an empty file, or what was wanted when it had been said`, { skip: process.platform === 'win32' ? 'needs a POSIX sh' : false }, (t) => {
    const early = keptRun(t, platform, 'May Claude upload this folder?', true);
    assert.deepEqual([early.kept, /Press Enter/.test(early.asked)], ['', false]);
    assert.match(keptRun(t, platform, 'View session_01TestTestTestTestTestTest', true).kept, /session_01TestTestTestTestTestTest/);
  });
}
