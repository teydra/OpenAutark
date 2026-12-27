// Linux: what has to outlive an app that runs as a systemd service (main/linux-service.ts). The rules on given texts of /proc, and
// the start after a quit (main/app-relaunch.ts) in a real service of this user's systemd, where there is one – not in a
// container or a plain CI login: there that test says so and is left out.
// Owns: these assertions only. Never: touches a service it did not start.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { adoptScreen, isServiceCgroup, onOwnScreen, onPassingScreen, ownScope, screenOfStart, serviceArgs, systemdEnds, takeScreen } from '../../../src/main/linux-service.ts';

const LAUNCHER = '0::/user.slice/user-1000.slice/user@1000.service/app.slice/autark-launcher.service\n';
const DESKTOP = '0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-gnome-autark-4711.scope\n';

test('a service of its own is told from a desktop scope, a terminal and the service manager itself', () => {
  assert.equal(isServiceCgroup(LAUNCHER), true);
  assert.equal(isServiceCgroup(DESKTOP), false, 'a desktop scope');
  assert.equal(isServiceCgroup('0::/user.slice/user-1000.slice/user@1000.service\n'), false, 'the person\'s own service manager');
  assert.equal(isServiceCgroup('0::/user.slice/user-1000.slice/session-2.scope\n'), false, 'a terminal');
});

const OWN = '0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-autark\\x2dbeta-4711.scope\n';

test('the name of this app\'s own scopes comes from the one it is in, never from a scope that only holds it', () => {
  const name = (cgroup: string, pid = 4711) => ownScope(() => cgroup, pid);
  assert.equal(name(OWN), 'app-autark\\x2dbeta-', 'as systemd writes it');
  assert.equal(name(DESKTOP), 'app-gnome-autark-', 'the one the desktop made for this process');
  assert.equal(name(OWN, 4712), undefined, 'another process is its first: a terminal, whose other programs are not ours');
  assert.equal(name(LAUNCHER), undefined);
  assert.equal(name('0::/user.slice/user-1000.slice/session-4711.scope\n'), undefined);
  assert.equal(ownScope(() => { throw new Error('ENOENT'); }, 4711), undefined, 'no cgroups');
});

test('systemd ends this app only while its unit is being stopped; without an answer it does not', () => {
  const asked: string[] = [];
  const ends = (cgroup: string, answer: string, platform = 'linux') => systemdEnds(platform, () => cgroup, (unit) => { asked.push(unit); return answer; });
  assert.equal(ends(OWN, 'ActiveState=deactivating\nResult=oom-kill\n'), 'app-autark\\x2dbeta-4711.scope (oom-kill)');
  assert.equal(ends(LAUNCHER, 'Result=success\nActiveState=deactivating\n'), 'autark-launcher.service (success)');
  assert.equal(ends(OWN, 'ActiveState=active\nResult=success\n'), undefined, 'the person\'s quit, or a plain kill');
  assert.equal(ends(OWN, ''), undefined, 'no systemctl, or none that answers in time');
  assert.equal(asked.length, 4);
  assert.equal(ends('0::/user.slice/user-1000.slice/session-2.scope\n', 'ActiveState=deactivating\n'), undefined, 'not a unit of the user\'s own systemd');
  assert.equal(ends(OWN, 'ActiveState=deactivating\n', 'win32'), undefined);
  assert.equal(asked.length, 4, 'and nobody is asked');
});

test('the service leaves alone what it started, and its command line names only what the app needs', () => {
  const env = { DISPLAY: ':0', SOME_TOKEN: 'x', ELECTRON_RUN_AS_NODE: '1' };
  const args = serviceArgs('/opt/autark', ['/opt/sleeper.mjs', '/data/wake.json', '--'], env, { ELECTRON_RUN_AS_NODE: '1' });
  assert.deepEqual(args.slice(-5), ['--', '/opt/autark', '/opt/sleeper.mjs', '/data/wake.json', '--']);
  assert.ok(args.includes('--property=KillMode=process') && args.includes('--setenv=ELECTRON_RUN_AS_NODE=1') && args.includes('--setenv=DISPLAY=:0'));
  assert.ok(!args.join(' ').includes('SOME_TOKEN'), 'other users can read a command line');
  assert.deepEqual(serviceArgs('/opt/$a', ['pid=$1', '/home/${USER}/$$'], {}).slice(-3), ['/opt/$a', 'pid=$$1', '/home/$${USER}/$$$$'], 'systemd reads variables in the arguments, not in the program');
  assert.ok(!serviceArgs('/bin/sh', [], env).join(' ').includes('ELECTRON_RUN_AS_NODE'), 'the app itself never starts as Node');
  const screen = serviceArgs('/bin/sh', [], { DISPLAY: ':99', AUTARK_SCREEN: ':99' });
  assert.ok(screen.includes('--setenv=DISPLAY=:99') && screen.includes('--setenv=AUTARK_SCREEN=:99'), 'our own screen never goes on without its mark: it would pass for a person\'s (host/linux-screen.ts)');
});

test('a screen that may be gone after the app: a virtual one, told by its server, and one outside this PC; the desktop\'s own stays', () => {
  const lock = { '/tmp/.X99-lock': '       812\n' }, xvfb = { '/proc/812/comm': 'Xvfb\n' }, desktop = { '/proc/7/comm': 'Xorg\n' };
  const on = (display: string | undefined, files: Record<string, string>, platform = 'linux', ours = '') => onPassingScreen(platform, display,
    (file) => { if (!(file in files)) throw new Error(`ENOENT ${file}`); return files[file]!; },
    (dir) => ['self', 'uptime', ...Object.keys(files).filter((file) => file.startsWith(`${dir}/`)).map((file) => file.split('/')[2]!)], ours);
  const passing: Array<[string, string, Record<string, string>]> = [
    ['Xvfb', ':99', { ...lock, ...xvfb }],
    ['Xvfb, with the screen\'s number', ':99.0', { ...lock, ...xvfb }],
    ['Xvfb without a lock file (-displayfd)', ':0', { ...desktop, ...xvfb }],
    ['Xvfb beside a lock file whose server is gone', ':99', { '/tmp/.X99-lock': '       44\n', ...xvfb }],
    ['an SSH session', 'localhost:10.0', desktop],
    ['another PC', 'desk:0', desktop],
  ];
  for (const [name, display, files] of passing) assert.equal(on(display, files), true, name);
  const lasting: Array<[string, string | undefined, Record<string, string>]> = [
    ['the desktop\'s own X server', ':99', { ...lock, '/proc/812/comm': 'Xorg\n' }],
    ['the desktop\'s own server for X apps', ':99', { ...lock, '/proc/812/comm': 'Xwayland\n' }],
    ['the desktop\'s own, while an Xvfb runs beside it', ':0', { '/tmp/.X0-lock': '         7\n', ...desktop, ...xvfb }],
    ['the same with a number of two digits', ':99', { ...lock, '/proc/812/comm': 'Xorg\n', '/proc/7/comm': 'Xvfb\n' }],
    ['no lock file and no Xvfb', ':0', desktop],
    ['no X screen', undefined, { ...lock, ...xvfb }],
  ];
  for (const [name, display, files] of lasting) assert.equal(on(display, files), false, name);
  assert.equal(on(':99', { ...lock, ...xvfb }, 'linux', ':99'), false, 'our own virtual one: the next start gets a new one');
  assert.equal(on(':99', { ...lock, ...xvfb }, 'linux', ':98'), true, 'a virtual one beside a mark of another screen');
  assert.equal(on(':99', { ...lock, ...xvfb }, 'win32'), false);
  assert.equal(on('localhost:10.0', {}, 'darwin'), false);
});

test('the screen of a service an older version wrote gets its mark: an Xvfb that is this app\'s own child', () => {
  const mark = (env: NodeJS.ProcessEnv, stat = '812 (Xvfb) S 500 498 498 0 -1', platform = 'linux') => {
    const files: Record<string, string> = { '/tmp/.X99-lock': '       812\n', '/proc/812/stat': stat };
    adoptScreen(env, 500, (file) => { if (!(file in files)) throw new Error(`ENOENT ${file}`); return files[file]!; }, platform);
    return env.AUTARK_SCREEN;
  };
  assert.equal(mark({ DISPLAY: ':99' }), ':99');
  assert.equal(mark({ DISPLAY: ':99' }, '812 (Xvfb) S 5001 498 498 0 -1'), undefined, 'a person\'s xvfb-run: it started both');
  assert.equal(mark({ DISPLAY: ':99' }, '812 (Xorg) S 500 498 498 0 -1'), undefined, 'no virtual one');
  assert.equal(mark({ DISPLAY: ':98' }), undefined, 'no lock file');
  assert.equal(mark({ DISPLAY: ':99', AUTARK_SCREEN: ':98' }), ':98', 'a mark that is there stays');
  assert.equal(mark({ DISPLAY: 'localhost:99' }), undefined, 'another PC\'s');
  assert.equal(mark({}), undefined);
  assert.equal(mark({ DISPLAY: ':99' }, undefined, 'darwin'), undefined);
  assert.match(readFileSync(new URL('../../../src/main/index.ts', import.meta.url), 'utf8'), /\nadoptScreen\(\);[^\n]*\r?\nconst brokerRun = /, 'before the first start of anything');
});

test('an app on our virtual screen goes to the desktop a later start came from; one on a person\'s screen stays', () => {
  const ours = { DISPLAY: ':99', AUTARK_SCREEN: ':99', XDG_CURRENT_DESKTOP: 'old', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus', HOME: '/home/a' };
  const x11 = { DISPLAY: ':0', XAUTHORITY: '/run/user/1000/xauth', XDG_SESSION_TYPE: 'x11', SOME_TOKEN: 'x' };
  assert.deepEqual(screenOfStart(x11, 'linux'), { DISPLAY: ':0', XAUTHORITY: '/run/user/1000/xauth', XDG_SESSION_TYPE: 'x11' }, 'only what names the desktop goes to the other process');
  assert.deepEqual(screenOfStart({ WAYLAND_DISPLAY: 'wayland-0' }, 'linux'), { WAYLAND_DISPLAY: 'wayland-0' });
  assert.equal(screenOfStart(ours, 'linux'), null, 'another company on our screens opened it: no desktop');
  assert.equal(screenOfStart({ XDG_SESSION_TYPE: 'tty' }, 'linux'), null, 'an ssh login');
  assert.equal(screenOfStart(x11, 'win32'), null);

  // This PC: :0 is a desktop's X server, :99 ours, :5 a person's xvfb-run; :1 chose its number itself and wrote no lock file.
  const pc: Record<string, string> = { '/tmp/.X0-lock': '  20\n', '/proc/20/comm': 'Xorg\n', '/tmp/.X99-lock': '  30\n', '/proc/30/comm': 'Xvfb\n', '/tmp/.X5-lock': '  40\n', '/proc/40/comm': 'Xvfb\n' };
  const read = (file: string) => { const text = pc[file]; if (text === undefined) throw new Error(`no ${file}`); return text; };
  const taken = (env: NodeJS.ProcessEnv, screen: unknown) => { const now = { ...env }; return [takeScreen(screen, now, read), now] as const; };
  assert.deepEqual(taken(ours, screenOfStart(x11, 'linux')), [true, { DISPLAY: ':0', XAUTHORITY: '/run/user/1000/xauth', XDG_SESSION_TYPE: 'x11', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus', HOME: '/home/a' }], 'without the mark: the next start stays on it');
  assert.deepEqual(taken(ours, { WAYLAND_DISPLAY: 'wayland-0' }), [true, { WAYLAND_DISPLAY: 'wayland-0', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus', HOME: '/home/a' }], 'and the old number is gone');
  for (const [env, screen] of [[ours, null], [ours, undefined], [ours, {}], [ours, { DISPLAY: 7 }], [ours, 'x'], [{ DISPLAY: ':0' }, x11], [{ DISPLAY: ':1', AUTARK_SCREEN: ':99' }, x11], [{}, x11]] as Array<[NodeJS.ProcessEnv, unknown]>) {
    assert.deepEqual(taken(env, screen), [false, env], JSON.stringify([env, screen]));
  }
  assert.equal(taken(ours, { DISPLAY: ':1' })[0], true, 'no lock file names its server: a desktop, although our own Xvfb runs beside it');
  for (const [display, why] of [['localhost:10.0', 'ssh -X: it ends with the login'], [':5', 'a person\'s xvfb-run: it ends with that start'], [':99', 'the screen it is on, without our mark'], [':99.0', 'the same, written out']] as const) {
    assert.deepEqual(taken(ours, screenOfStart({ DISPLAY: display }, 'linux')), [false, ours], why);
  }
  assert.equal(taken(ours, { DISPLAY: 'localhost:10.0', WAYLAND_DISPLAY: 'wayland-0' })[0], true, 'a Wayland desktop is one, whatever its DISPLAY');
  for (const XAUTHORITY of ['/tmp/xvfb-run.Ab12Cd/Xauthority', '/tmp/xvfb-run.Ab12Cd/Xauthority.x9Yz01']) { // Debian's and Red Hat's script
    assert.equal(taken(ours, { DISPLAY: ':1', XAUTHORITY })[0], false, 'xvfb-run -d: no lock file, but it ends with that start');
    assert.equal(taken(ours, { DISPLAY: ':1', XAUTHORITY, WAYLAND_DISPLAY: 'wayland-0' })[0], false, 'also from a terminal on a Wayland desktop');
  }
  const unlocked = { DISPLAY: ':98', AUTARK_SCREEN: ':98' };
  assert.deepEqual(taken(unlocked, { DISPLAY: ':98.0' }), [false, unlocked], 'the screen it is on, also when its lock file is gone');
  const index = readFileSync(new URL('../../../src/main/index.ts', import.meta.url), 'utf8');
  assert.match(index, /requestSingleInstanceLock\(\{ screen: screenOfStart\(\) \}\)/);
  assert.match(index, /app\.on\('second-instance', \(_event, argv, _folder, start\) => \{[\s\S]{0,700}?secondStart\(argv, desktop, show, \(\) => takeScreen\(/);
});

test('the app asks for its own screen before it lets a still company rest, and opens no bubble on one of ours', () => {
  const own = [{ DISPLAY: ':99', AUTARK_SCREEN: ':99' }, { DISPLAY: ':0' }, { DISPLAY: ':0', AUTARK_SCREEN: ':99' }, { AUTARK_SCREEN: ':99' }, {}].map((env) => onOwnScreen(env));
  assert.deepEqual(own, [true, false, false, false, false], 'the mark counts only beside its own screen');
  const source = readFileSync(new URL('../../../src/main/desktop.ts', import.meta.url), 'utf8');
  assert.match(source, /watchRest\(\{[^\n]*\bpassingScreen: onPassingScreen\(\),/);
  assert.match(source, /watchRest\(\{[^\n]*\bunseen: onOwnScreen\(\),/);
  assert.match(source, /wireBubble\([\s\S]{0,1200}?\bunseen: onOwnScreen\(\),/);
});

const systemd = process.platform === 'linux' && spawnSync('systemctl', ['--user', 'show-environment'], { stdio: 'ignore', timeout: 5000 }).status === 0;

test('a company in a systemd service starts again after its end; without a service of its own the successor ends with it', { skip: systemd ? false : 'needs a systemd user session', timeout: 60_000 }, async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'autark $$ ${HOME} service '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const program = path.join(dir, 'successor');
  writeFileSync(program, '#!/bin/sh\nsleep 1\ncat /proc/self/cgroup > "$1.part" && mv "$1.part" "$1"\n', { mode: 0o755 });
  const app = path.join(dir, 'app.mts');
  writeFileSync(app, [
    `import { startAfterQuit } from ${JSON.stringify(new URL('../../../src/main/app-relaunch.ts', import.meta.url).href)};`,
    'const [program, out, own] = process.argv.slice(2);',
    "startAfterQuit({ platform: 'linux', pid: process.pid, execPath: program, args: [out] }, () => {}, undefined, own === 'own' ? undefined : () => false);",
    'setTimeout(() => process.exit(0), 300);',
  ].join('\n'));
  const run = async (own: 'own' | 'plain') => {
    const out = path.join(dir, own);
    // As our launcher unit runs the app: a service with systemd's default end, which takes everything in it down. --wait: until it ended.
    const service = spawnSync('systemd-run', ['--user', '--quiet', '--collect', '--wait', `--setenv=PATH=${process.env.PATH}`, '--', process.execPath, ...[app, program, out, own].map((arg) => arg.replaceAll('$', '$$$$'))], { encoding: 'utf8', timeout: 20_000 });
    assert.equal(service.status, 0, service.stderr);
    for (let i = 0; i < 50 && !existsSync(out); i++) await wait(100);
    return existsSync(out) ? readFileSync(out, 'utf8') : undefined;
  };
  assert.equal(isServiceCgroup(await run('own') ?? ''), true, 'it came up, in a service of its own');
  assert.equal(await run('plain'), undefined, 'the reason for it');
});
