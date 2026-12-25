// The screen Autark is started on, on a Linux PC (host/linux-screen.ts, 12.1.16): the rules of the sh text, that no start of the app goes
// past it, who has a screen of their own (a real sh, a stand-in for loginctl), and the text itself in a real sh with a real Xvfb, where
// there is one.
// Owns: these assertions only. Never: starts the app, or ends a screen it did not start.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { appStart, linuxScreen } from '../../../src/host/linux-screen.ts';

const SRC = fileURLToPath(new URL('../../../src/', import.meta.url));

test('the text fits into a systemd unit as it is: one line without a single quote, a backslash or a percent sign', () => {
  const text = linuxScreen('first;');
  assert.doesNotMatch(text, /['\\%\n]/);
  assert.match(text, /^real\(\) \{ .* first; own=; /, 'what a start does first can ask `real`, before the choice');
  assert.match(text, /-nolisten tcp/, 'the screen takes no connection from the network');
});

test('only Linux starts the app through sh; its path and arguments stay values of their own', () => {
  assert.deepEqual(appStart('/opt/a b', ['--company=x', 'two words'], 'linux'), ['/bin/sh', ['-c', `${linuxScreen()} exec "$@"`, 'sh', '/opt/a b', '--company=x', 'two words']]);
  for (const platform of ['win32', 'darwin']) assert.deepEqual(appStart('app', ['--background'], platform), ['app', ['--background']]);
});

test('no start of the app goes past it', () => {
  const starts = /spawnDesktopApp\(|\bexec "\$|, RELAUNCH_SCRIPT,|\bapp\.relaunch\(/, onScreen = /\b(?:appStart|linuxScreen)\(/;
  const past = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts'))
    .flatMap((name) => readFileSync(path.join(SRC, name), 'utf8').split('\n').filter((line) => !/^\s*(?:\/\/|\/?\*)/.test(line) && starts.test(line) && !onScreen.test(line)).map(() => name.replaceAll('\\', '/'))).sort();
  assert.deepEqual(past, [ // one line for each place
    'host/child-process.ts', // spawnDesktopApp itself
    'main/app-relaunch.ts', // the script's own exec: both who use it give it appStart's command
    'main/desktop.ts', // app.relaunch: only where app-relaunch.ts does not start the next one itself, never on Linux
    'main/index.ts', // app.relaunch: the Mac's keyring copy
    'main/mac-rights/wiring.ts', // app.relaunch: the Mac
    'main/updates/install-helper.ts', // the text stands on the line before (install-helper.test.ts)
    'main/updates/install-helper.ts',
    'runtime/browser/own-chrome.ts', // Chrome
    'runtime/host-node.ts', // what this PC opens a file or a link with
  ]);
});

const linux = process.platform === 'linux';
/** PATH with a loginctl that answers as logind's does, from the files in `$STUB`: `user` (its sessions) and one for each session;
 *  asked for no name it answers for the session it was called in (`self`). */
const stubLogin = (dir: string): string => {
  mkdirSync(path.join(dir, 'bin'));
  writeFileSync(path.join(dir, 'bin', 'loginctl'), '#!/bin/sh\nif [ "$1" = show-user ]; then [ "$2" = "$(id -u)" ] || exit 1; exec cat "$STUB/user"; fi\n[ "$1" = show-session ] && exec cat "$STUB/${2:-self}"\n', { mode: 0o755 });
  return `${path.join(dir, 'bin')}:${process.env.PATH ?? '/usr/bin:/bin'}`;
};

test('a screen of this user\'s own is a desktop they are signed in to; a terminal, a session that ends and a login screen are none', { skip: linux ? false : 'needs Linux' }, (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'autark login '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const PATH = stubLogin(dir);
  let count = 0;
  const real = (sessions: Record<string, string>, env: Record<string, string> = {}) => {
    const STUB = path.join(dir, String(++count));
    mkdirSync(STUB);
    for (const [name, text] of Object.entries(sessions)) writeFileSync(path.join(STUB, name), `${text}\n`);
    const run = spawnSync('/bin/sh', ['-c', linuxScreen('if real; then echo real; else echo none; fi; exit 0;')], { encoding: 'utf8', env: { PATH, STUB, ...env } });
    assert.equal(run.stderr, '');
    return run.stdout.trim();
  };
  const ssh = 'Type=tty\nState=active';
  assert.equal(real({}), 'none', 'logind does not know this user: what a PC with only a login screen looks like, too');
  assert.equal(real({ user: 'Sessions=', self: 'Type=x11\nState=active' }), 'none', 'a lingering user without a session, also when somebody else\'s desktop started this');
  assert.equal(real({ user: 'Sessions=3', 3: ssh }), 'none', 'a terminal');
  assert.equal(real({ user: 'Sessions=3 c2', 3: ssh, c2: 'Type=x11\nState=online' }), 'real', 'a desktop beside it, also when it is not in front');
  assert.equal(real({ user: 'Sessions=c2 3', 3: ssh, c2: 'State=active\nType=wayland' }), 'real', 'in any order');
  assert.equal(real({ user: 'Sessions=2', 2: 'Type=x11\nState=closing' }), 'none', 'signed out, held open by a program that goes on');
  assert.equal(real({}, { DISPLAY: ':0' }), 'real');
  assert.equal(real({}, { WAYLAND_DISPLAY: 'wayland-0' }), 'real');
  writeFileSync(path.join(dir, 'wayland-0'), '');
  assert.equal(real({}, { XDG_RUNTIME_DIR: dir }), 'real', 'a Wayland socket in this user\'s own folder');
});

const xvfb = linux && spawnSync('/bin/sh', ['-c', 'command -v Xvfb'], { stdio: 'ignore' }).status === 0;

test('on a real sh: each start by a company on our screen gets a live one of its own, which ends after the app; a person\'s stays as it is', { skip: xvfb || (linux && process.env.GITHUB_ACTIONS) ? false : 'needs Linux with Xvfb', timeout: 90_000 }, async (t) => {
  assert.ok(xvfb, 'GitHub\'s Ubuntu has Xvfb; without it this test would be left out and nobody would see it');
  const dir = mkdtempSync(path.join(os.tmpdir(), 'autark screen '));
  const program = path.join(dir, 'app');
  writeFileSync(program, '#!/bin/sh\nprintf \'%s\\n\' "$DISPLAY" "$AUTARK_SCREEN" "$$" "$2" > "$1.part" && mv "$1.part" "$1"\nwhile [ -d "${1%/*}" ] && [ ! -e "$1.end" ]; do sleep 0.1; done\n', { mode: 0o755 });
  t.after(() => rmSync(dir, { recursive: true, force: true })); // ends each program still running, too
  const until = async (what: string, seen: () => boolean) => { for (let i = 0; i < 200; i++) { if (seen()) return; await wait(100); } assert.fail(what); };
  const start = async (name: string, env: Record<string, string>) => {
    const out = path.join(dir, name);
    const [file, args] = appStart(program, [out, 'two words'], 'linux');
    const child = spawn(file, args, { env: { PATH: process.env.PATH ?? '/usr/bin:/bin', ...env }, stdio: 'ignore' });
    await until(`${name} came up`, () => existsSync(out));
    const [display, ours, pid, last] = readFileSync(out, 'utf8').split('\n');
    assert.equal(pid, String(child.pid), 'the app keeps the process id its starter knows');
    assert.equal(last, 'two words');
    return { display: display!, ours: ours!, end: () => writeFileSync(`${out}.end`, '') };
  };
  const lock = (display: string) => `/tmp/.X${display.slice(1)}-lock`;

  const gone = { DISPLAY: ':98765', AUTARK_SCREEN: ':98765' }; // what a company inherits whose screen ended
  const two = await Promise.all([start('one', gone), start('two', gone)]);
  assert.notEqual(two[0].display, two[1].display, 'started at the same moment, and still a screen for each');
  for (const { display, ours } of two) {
    assert.match(display, /^:\d+$/);
    assert.notEqual(display, gone.DISPLAY);
    assert.equal(ours, display, 'marked as ours');
    assert.equal(readFileSync(`/proc/${readFileSync(lock(display), 'utf8').trim()}/comm`, 'utf8').trim(), 'Xvfb');
    assert.ok(existsSync(`/tmp/.X11-unix/X${display.slice(1)}`), 'ready before the app starts');
  }
  two[0].end();
  await until('the first one\'s screen ended', () => !existsSync(lock(two[0].display)));
  assert.ok(existsSync(lock(two[1].display)), 'and only that one');
  two[1].end();
  await until('the second one\'s screen ended', () => !existsSync(lock(two[1].display)));

  const greeter = createServer().listen('/tmp/.X11-unix/X98763'); // a live X server this user is not signed in to
  greeter.on('error', () => undefined); // the socket of a run that was killed: it is there, and that is all it takes
  t.after(() => greeter.close());
  await until('the login screen is up', () => existsSync('/tmp/.X11-unix/X98763'));
  const PATH = stubLogin(dir);
  const alone = await start('alone', { PATH, STUB: dir });
  assert.match(alone.display, /^:\d+$/, 'nothing inherited and nobody signed in, only a login screen: a virtual one');
  assert.equal(alone.ours, alone.display);
  alone.end();
  writeFileSync(path.join(dir, 'user'), 'Sessions=2\n');
  writeFileSync(path.join(dir, '2'), 'Type=x11\nState=active\n');
  const signedIn = await start('signed in', { PATH, STUB: dir });
  assert.deepEqual([signedIn.display, signedIn.ours], ['', ''], 'signed in to a desktop whose DISPLAY has not come yet: no virtual one that would hide the window');
  signedIn.end();

  const person = await start('person', { DISPLAY: ':98764' });
  assert.deepEqual([person.display, person.ours], [':98764', ''], 'no mark: a person\'s, also when nothing answers there');
  const moved = await start('moved', { DISPLAY: ':98764', AUTARK_SCREEN: ':98765' });
  assert.deepEqual([moved.display, moved.ours], [':98764', ''], 'a mark of another screen says nothing about this one');
  person.end();
  moved.end();
});
