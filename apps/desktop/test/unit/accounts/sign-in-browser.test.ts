// Ending a sign-in spares the browser (08.12.2026): with no browser running, the sign-in CLI starts one as its own
// child, and removing the account or quitting ended the whole tree (`taskkill /T /F`) – the browser with every tab.
// Now the supervisor names each process of a sign-in's tree and leaves browsers and what they started out. On Windows
// and Linux the real path also runs once with real processes (a copy of a system program under the name `chrome`).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Supervisor, treeWithoutBrowsers, type ChildLike, type SpawnFn } from '../../../src/runtime/system/supervisor.ts';
import { LOGIN_MS, SignIns } from '../../../src/runtime/accounts/sign-in.ts';
import type { Account } from '../../../src/shared/model/providers.ts';

test('a sign-in\'s tree without browsers: the launcher, the window and the CLI – not the browser or what it started', () => {
  const entry = (pid: number, parent: number, name: string, created = pid) => ({ pid, parent, name, created });
  const list = [
    entry(10, 1, 'powershell.exe'), // the hidden launcher
    entry(11, 10, 'powershell.exe'), // the visible window
    entry(12, 11, 'conhost.exe'),
    entry(13, 11, 'grok.exe'),
    entry(14, 13, 'cmd.exe'), // the CLI's own helper
    entry(20, 13, 'Chrome.exe'), // started by the CLI: no browser ran
    entry(21, 20, 'chrome.exe'), // its renderer
    entry(22, 20, 'cmd.exe'), // an extension's native host: the browser's own
    entry(30, 14, 'msedge.exe'),
    entry(40, 13, 'explorer.exe', 2), // older than the CLI: its parent's pid was another process before
    entry(50, 1, 'chrome.exe'),
  ];
  assert.deepEqual(treeWithoutBrowsers(list, 10).sort((a, b) => a - b), [10, 11, 12, 13, 14]);
  assert.deepEqual(treeWithoutBrowsers(list, 20), [], 'a browser left behind is no target');
  assert.deepEqual(treeWithoutBrowsers([], 10), [10], 'no listing: only the process itself');
});

test('Linux: a live sign-in ends what it started, not what only shares its process group', () => {
  const entry = (pid: number, parent: number, name: string, group = 10) => ({ pid, parent, name, group });
  const list = [entry(10, 1, 'codex'), entry(16, 10, 'xdg-open'), entry(12, 16, 'chromium-browse'), entry(13, 12, 'cat'), entry(14, 1, 'zen-bin'), entry(15, 14, 'Web Content'), entry(17, 1, 'epiphany'), entry(90, 1, 'bash', 90)];
  assert.deepEqual(treeWithoutBrowsers(list, 10).sort((a, b) => a - b), [10, 16], 'a browser opened through a launcher stays, listed by name or not');
});

test('Linux: once the CLI has ended, what it left in its group goes – its browser stays', () => {
  const entry = (pid: number, parent: number, name: string, group = 10) => ({ pid, parent, name, group });
  const list = [entry(11, 1, 'sh'), entry(12, 1, 'chromium-browse'), entry(13, 12, 'cat'), entry(14, 1, 'firefox'), entry(15, 14, 'Web Content'), entry(90, 1, 'bash', 90)];
  assert.deepEqual(treeWithoutBrowsers(list, 10).sort((a, b) => a - b), [10, 11]);
});

/** `ps -A -o pid=,ppid=,pgid=,comm=` on Linux Mint 22.2 after `claude auth login` opened Firefox (teydra-linux, 08.12.2026). */
const MINT = [
  ' 171159  171145  171159 2.1.332', // the sign-in CLI, named after its version
  ' 171218    1413  171159 firefox-bin', // opened through `gio open`: in the CLI's group, not its child
  ' 171232    1413  171231 crashhelper',
  ' 171406  171218  171159 forkserver',
  ' 171425  171406  171159 WebExtensions',
  ' 171537  171406  171159 Isolated Web Co',
  ' 171852  171406  171159 Web Content',
  ' 172211    1413  171159 sd_espeak-ng', // speech modules Firefox started
  ' 172219    1413  171159 sd_openjtalk',
];

test('Linux Mint: the 5-minute stop ends the sign-in CLI alone – Firefox and what it started stay', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const child = (pid: number) => Object.assign(new EventEmitter(), { pid, stdin: null, stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null as number | null, kill: () => true });
  const end = (one: ReturnType<typeof child>) => { one.exitCode = 0; one.emit('exit', 0, null); one.emit('close', 0, null); };
  const cli = child(171159);
  const killed = new Set<number>();
  let ended!: () => void;
  const stopped = new Promise<void>((resolve) => { ended = resolve; });
  t.mock.method(process, 'kill', (pid: number) => { killed.add(pid); if (pid === cli.pid || pid === -cli.pid!) setImmediate(() => { end(cli); ended(); }); return true; });
  const spawn: SpawnFn = (command) => {
    if (command !== 'ps') return cli;
    const lister = child(3);
    lister.stdout.once('end', () => end(lister));
    setImmediate(() => lister.stdout.end(MINT.map((row) => `${row}\n`).join('')));
    return lister;
  };
  const signIns = new SignIns({
    supervisor: new Supervisor({ spawn, os: { platform: 'linux' } }),
    finder: { find: async () => ({ command: '/usr/bin/claude', prefixArgs: [] }) } as never,
    now: () => 0, label: () => 'Claude Code', check: async () => {}, state: () => 'needs_login', urlWaitMs: 0,
  });
  await signIns.login({ id: 'acc_1', provider: 'claude' } as Account);
  t.mock.timers.tick(LOGIN_MS);
  await stopped;
  assert.deepEqual([...killed], [171159]);
});

/** A Windows with the system's programs faked: a process listing prints `rows`, any other command starts the launcher. */
function fakeWindows(rows: string[]) {
  const kills: string[][] = [];
  let listings = 0;
  let launcher: (ChildLike & EventEmitter) | undefined;
  const child = (pid: number) => {
    const one = new EventEmitter() as ChildLike & EventEmitter;
    Object.assign(one, { pid, stdin: null, stdout: new PassThrough(), stderr: null, exitCode: null, kill: () => true });
    return one;
  };
  const end = (one: ChildLike & EventEmitter) => { (one as { exitCode: number | null }).exitCode = 0; one.emit('exit', 0, null); one.emit('close', 0, null); };
  const spawn: SpawnFn = (command, args) => {
    if (command === 'taskkill') {
      kills.push(args);
      const killer = child(2);
      setImmediate(() => { end(killer); if (launcher) end(launcher); });
      return killer;
    }
    if (command === 'powershell.exe') { // the process listing
      listings++;
      const lister = child(3);
      setImmediate(() => {
        (lister.stdout as PassThrough).end(rows.map((row) => `${row}\r\n`).join(''));
        (lister.stdout as PassThrough).once('end', () => end(lister));
      });
      return lister;
    }
    return launcher = child(100);
  };
  return { spawn, kills, listings: () => listings };
}

/** A Windows PC where `grok login` started Chrome: the supervisor's own tree kill. */
function windowsWithGrok() {
  const { spawn, kills } = fakeWindows(['100 1 5 powershell.exe', '101 100 6 powershell.exe', '102 101 7 grok.exe', '103 102 8 chrome.exe', '104 103 9 chrome.exe']);
  const signIns = new SignIns({
    supervisor: new Supervisor({ spawn, os: { platform: 'win32' } }),
    finder: { find: async () => ({ command: 'C:\\tools\\grok.exe', prefixArgs: [] }) } as never,
    now: () => 0, label: () => 'Grok Build', check: async () => {}, state: () => undefined, terminal: { platform: 'win32' },
  });
  return { signIns, kills };
}

const GROK = { id: 'acc_1', provider: 'grok-cli' } as Account;
const WITHOUT_CHROME = [['/F', '/PID', '100', '/PID', '101', '/PID', '102']];

test('removing the account ends the window and the CLI, not the browser the CLI started', async () => {
  const { signIns, kills } = windowsWithGrok();
  await signIns.login(GROK);
  await signIns.cancel(GROK.id);
  assert.deepEqual(kills, WITHOUT_CHROME, 'before: taskkill /PID 100 /T /F – Chrome and every tab with it');
});

test('quitting while the sign-in runs spares the browser too', async () => {
  const { signIns, kills } = windowsWithGrok();
  await signIns.login(GROK);
  await signIns.dispose();
  assert.deepEqual(kills, WITHOUT_CHROME);
});

test('the reaper ends all orphans from one process list with one taskkill, browsers left out', async () => {
  const reap = async (rows: string[]) => {
    const pc = fakeWindows(rows);
    const supervisor = new Supervisor({ spawn: pc.spawn, os: { platform: 'win32' } }); // an injected spawn: no reaping by itself
    const count = await supervisor['defaultReap']({ pid: 100, since: 0, until: 100, spareBrowsers: true });
    return { count, listings: pc.listings(), kills: pc.kills };
  };
  const browsers = ['203 100 8 chrome.exe', '204 203 9 chrome.exe'];
  assert.deepEqual(await reap(['201 100 6 bash.exe', '202 201 7 rg.exe', ...browsers, '205 100 10 node.exe', '206 205 11 msedge.exe', '207 205 12 conhost.exe']),
    { count: 3, listings: 1, kills: [['/F', '/PID', '201', '/PID', '202', '/PID', '205', '/PID', '207']] });
  assert.deepEqual((await reap(browsers)).kills, [], 'only a browser left behind: no taskkill at all');
});

test('real processes: ending a lease that may open a browser leaves the browser running and ends the rest', { skip: process.platform !== 'win32' && process.platform !== 'linux' }, async (t) => {
  const win = process.platform === 'win32';
  const dir = mkdtempSync(path.join(os.tmpdir(), 'spare-browser-'));
  const browser = path.join(dir, win ? 'chrome.exe' : 'chrome');
  copyFileSync(win ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe') : '/bin/sleep', browser);
  const wait = win ? ['ping', ['-n', '600', '127.0.0.1']] as const : ['sleep', ['600']] as const;
  // The fake CLI starts the "browser" and a helper. Windows: detached, outside Node's own job object (a Node parent's
  // children die with it anyway, a CLI's do not). Linux: not detached, in the CLI's process group like xdg-open's.
  const script = `const { spawn } = require('child_process');
    const start = (command, args) => spawn(command, args, { stdio: 'ignore', detached: ${win} }).pid;
    console.log(start(${JSON.stringify(browser)}, ${JSON.stringify(win ? ['/c', 'ping -n 600 127.0.0.1'] : ['600'])}), start(${JSON.stringify(wait[0])}, ${JSON.stringify(wait[1])}));
    setInterval(() => {}, 1000);`;
  const warned: string[] = [];
  const supervisor = new Supervisor({ log: { warn: (message) => { warned.push(message); } } });
  const lease = supervisor.spawn({ command: process.execPath, args: ['-e', script], owner: 'login:test', kind: 'light', stdio: ['ignore', 'pipe', 'ignore'] });
  const out = await new Promise<string>((resolve) => lease.child.stdout!.once('data', (chunk: Buffer) => resolve(chunk.toString())));
  const [chrome, helper] = out.trim().split(/\s+/).map(Number) as [number, number];
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  try {
    lease.mayOpenBrowser();
    await lease.release();
    assert.equal(alive(chrome), true, 'the browser still runs');
    // a PC too loaded to list its processes within 20 s: only the CLI itself is ended then. CI fails on it, so the
    // real path cannot go untested there unnoticed.
    if (warned.some((message) => message.startsWith('processes not listed'))) {
      assert.ok(!process.env.CI, 'CI could not list its processes in time');
      return t.skip('this PC could not list its processes in time');
    }
    for (let waited = 0; alive(helper) && waited < 20_000; waited += 100) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(alive(helper), false, 'the CLI\'s helper ended with it');
    assert.equal(alive(lease.pid!), false, 'the CLI ended');
  } finally {
    if (win) spawnSync('taskkill', ['/PID', String(chrome), '/T', '/F'], { windowsHide: true });
    else if (alive(chrome)) process.kill(chrome, 'SIGKILL');
    if (alive(helper)) process.kill(helper);
    await supervisor.killAll();
    await new Promise((resolve) => setTimeout(resolve, 300));
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
