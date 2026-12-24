// Linux: what has to outlive an app that runs as a systemd service (main/linux-service.ts). The rule on given cgroup texts, and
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
import { isServiceCgroup, screenEndsWithApp, serviceArgs } from '../../../src/main/linux-service.ts';

const LAUNCHER = '0::/user.slice/user-1000.slice/user@1000.service/app.slice/autark-launcher.service\n';
const DESKTOP = '0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-gnome-autark-4711.scope\n';

test('a service of its own is told from a desktop scope, a terminal and the service manager itself', () => {
  assert.equal(isServiceCgroup(LAUNCHER), true);
  assert.equal(isServiceCgroup(DESKTOP), false, 'a desktop scope');
  assert.equal(isServiceCgroup('0::/user.slice/user-1000.slice/user@1000.service\n'), false, 'the person\'s own service manager');
  assert.equal(isServiceCgroup('0::/user.slice/user-1000.slice/session-2.scope\n'), false, 'a terminal');
});

test('the service leaves alone what it started, and its command line names only what the app needs', () => {
  const env = { DISPLAY: ':0', SOME_TOKEN: 'x', ELECTRON_RUN_AS_NODE: '1' };
  const args = serviceArgs('/opt/autark', ['/opt/sleeper.mjs', '/data/wake.json', '--'], env, { ELECTRON_RUN_AS_NODE: '1' });
  assert.deepEqual(args.slice(-5), ['--', '/opt/autark', '/opt/sleeper.mjs', '/data/wake.json', '--']);
  assert.ok(args.includes('--property=KillMode=process') && args.includes('--setenv=ELECTRON_RUN_AS_NODE=1') && args.includes('--setenv=DISPLAY=:0'));
  assert.ok(!args.join(' ').includes('SOME_TOKEN'), 'other users can read a command line');
  assert.deepEqual(serviceArgs('/opt/$a', ['pid=$1', '/home/${USER}/$$'], {}).slice(-3), ['/opt/$a', 'pid=$$1', '/home/$${USER}/$$$$'], 'systemd reads variables in the arguments, not in the program');
  assert.ok(!serviceArgs('/bin/sh', [], env).join(' ').includes('ELECTRON_RUN_AS_NODE'), 'the app itself never starts as Node');
});

test('a virtual screen of a launcher service ends with the app, wherever the app itself is; any other screen stays', () => {
  const pc = (files: Record<string, string>) => (file: string) => { if (!(file in files)) throw new Error(`ENOENT ${file}`); return files[file]!; };
  const own = { '/tmp/.X99-lock': '       812\n', '/proc/812/cgroup': LAUNCHER };
  assert.equal(screenEndsWithApp('linux', ':99', pc(own)), true);
  assert.equal(screenEndsWithApp('linux', ':99.0', pc(own)), true);
  assert.equal(screenEndsWithApp('linux', ':99', pc({ ...own, '/proc/self/cgroup': DESKTOP })), true, 'Electron moved the app into a scope of its own');
  assert.equal(screenEndsWithApp('linux', ':99', pc({ ...own, '/proc/812/cgroup': LAUNCHER.replace('autark-', 'autark-c2-') })), true, 'another company\'s launcher brought it');
  const others: Array<[string, string | undefined, Record<string, string>]> = [
    ['the desktop\'s own X server', ':99', { ...own, '/proc/812/cgroup': '0::/system.slice/display-manager.service\n' }],
    ['the desktop\'s own server for X apps', ':99', { ...own, '/proc/812/cgroup': '0::/user.slice/user-1000.slice/user@1000.service/session.slice/org.gnome.Shell@wayland.service\n' }],
    ['a desktop scope with both in it', ':99', { ...own, '/proc/self/cgroup': DESKTOP, '/proc/812/cgroup': DESKTOP }],
    ['a server that is gone', ':99', { '/tmp/.X99-lock': '       812\n' }],
    ['no lock file', ':0', own],
    ['no X screen', undefined, own],
    ['a screen on another PC', 'desk:99', own],
  ];
  for (const [name, display, files] of others) assert.equal(screenEndsWithApp('linux', display, pc(files)), false, name);
  assert.equal(screenEndsWithApp('win32', ':99', pc(own)), false);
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
