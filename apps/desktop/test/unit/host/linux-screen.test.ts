// The screen Autark is started on, on a Linux PC (host/linux-screen.ts, 12.1.16): the rules of the sh text, that no start of the app goes
// past it, who has a screen of their own (a real sh, a stand-in for loginctl), and the text itself in a real sh with a real Xvfb, where
// there is one.
// Owns: these assertions only. Never: starts the app, or ends a screen it did not start.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { connect, createServer, type Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { appStart, linuxScreen } from '../../../src/host/linux-screen.ts';

const SRC = fileURLToPath(new URL('../../../src/', import.meta.url));

test('the text fits into a systemd unit as it is: one line without a single quote, a backslash or a percent sign', () => {
  const text = linuxScreen('first;');
  assert.doesNotMatch(text, /['\\%\n]/);
  assert.match(text, /^real\(\) \{ .* first; .* own=; /, 'what a start does first can ask `real`, before the choice');
  assert.match(text, /-nolisten tcp -auth "\$k"/, 'no TCP, and a key of its own');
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

/** What a key file says (libXau's format), as a program reads it that looks for its entry. */
const keysIn = (file: string) => {
  const all = readFileSync(file);
  const entries: Array<{ family: number; address: string; number: string; kind: string; key: Buffer }> = [];
  for (let at = 0; at < all.length;) {
    const family = all.readUInt16BE(at);
    at += 2;
    const [address, number, kind, key] = [0, 0, 0, 0].map(() => { const end = at + 2 + all.readUInt16BE(at); const part = all.subarray(at + 2, end); at = end; return part; });
    entries.push({ family, address: String(address), number: String(number), kind: String(kind), key: key! });
  }
  return entries;
};
/** Asks an X server for a connection as any program does (X11 protocol, connection setup); undefined: it stays out. */
const enter = (display: string, kind = '', key: Buffer = Buffer.alloc(0)) => new Promise<Socket | undefined>((resolve, reject) => {
  const padded = (part: Buffer) => Buffer.concat([part, Buffer.alloc((4 - (part.length % 4)) % 4)]);
  const hello = Buffer.alloc(12);
  hello.write('l');
  for (const [at, value] of [[2, 11], [6, kind.length], [8, key.length]] as const) hello.writeUInt16LE(value, at);
  const socket = connect(`/tmp/.X11-unix/X${display.slice(1)}`, () => socket.write(Buffer.concat([hello, padded(Buffer.from(kind)), padded(key)])));
  socket.once('data', (answer) => { if (answer[0] === 1) return resolve(socket); socket.destroy(); resolve(undefined); });
  socket.on('error', reject); // also later, when the screen ends under a connection that stays: nothing hears it then
  socket.once('end', () => reject(new Error('the X server hung up without an answer')));
});
const letsIn = async (...hello: Parameters<typeof enter>): Promise<boolean> => { const socket = await enter(...hello); socket?.destroy(); return socket !== undefined; };

const xvfb = linux && spawnSync('/bin/sh', ['-c', 'command -v Xvfb'], { stdio: 'ignore' }).status === 0;

test('on a real sh: each start by a company on our screen gets a live one of its own, which ends after the app; a person\'s stays as it is', { skip: xvfb || (linux && process.env.GITHUB_ACTIONS) ? false : 'needs Linux with Xvfb', timeout: 90_000 }, async (t) => {
  assert.ok(xvfb, 'GitHub\'s Ubuntu has Xvfb; without it this test would be left out and nobody would see it');
  const dir = mkdtempSync(path.join(os.tmpdir(), 'autark screen '));
  const program = path.join(dir, 'app');
  writeFileSync(program, '#!/bin/sh\nprintf \'%s\\n\' "$DISPLAY" "$AUTARK_SCREEN" "$$" "$2" "$XAUTHORITY" > "$1.part" && mv "$1.part" "$1"\nwhile [ -d "${1%/*}" ] && [ ! -e "$1.end" ]; do sleep 0.1; done\n', { mode: 0o755 });
  t.after(() => rmSync(dir, { recursive: true, force: true })); // ends each program still running, too
  const until = async (what: string, seen: () => boolean) => { for (let i = 0; i < 200; i++) { if (seen()) return; await wait(100); } assert.fail(what); };
  const start = async (name: string, env: Record<string, string>) => {
    const out = path.join(dir, name);
    const [file, args] = appStart(program, [out, 'two words'], 'linux');
    const child = spawn(file, args, { env: { PATH: process.env.PATH ?? '/usr/bin:/bin', ...env }, stdio: 'ignore' });
    await until(`${name} came up`, () => existsSync(out));
    const [display, ours, pid, last, key] = readFileSync(out, 'utf8').split('\n');
    assert.equal(pid, String(child.pid), 'the app keeps the process id its starter knows');
    assert.equal(last, 'two words');
    return { display: display!, ours: ours!, key: key!, pid: pid!, end: () => writeFileSync(`${out}.end`, '') };
  };
  const lock = (display: string) => `/tmp/.X${display.slice(1)}-lock`;

  const gone = { DISPLAY: ':98765', AUTARK_SCREEN: ':98765', XAUTHORITY: '/tmp/autark-screen.ended' }; // what a company inherits whose screen ended
  const own = `/run/user/${process.getuid!()}`; // the runtime folder logind makes for this user
  assert.ok(existsSync(own) || !process.env.GITHUB_ACTIONS, 'GitHub\'s Ubuntu has one; without it the key\'s place there would stay untested and nobody would see it');
  const two = await Promise.all([start('one', { ...gone, XDG_RUNTIME_DIR: dir, c: 'named like the text\'s own' }), start('two', { ...gone, XDG_RUNTIME_DIR: own })]);
  assert.notEqual(two[0].display, two[1].display, 'started at the same moment, and still a screen for each');
  assert.match(two[0].key, /^\/tmp\/autark-screen\.\w{6}\/\w{6}$/, 'a runtime folder that is not the user\'s own: a folder for the key alone');
  if (existsSync(own)) assert.match(two[1].key, new RegExp(`^${own}/xauth_\\w{6}$`), 'in their own: the one name snap programs may read there');
  const keyGone = (key: string) => !existsSync(key.startsWith(own) ? key : path.dirname(key));
  assert.doesNotMatch(readFileSync(`/proc/${two[0].pid}/environ`, 'utf8'), /(?:^|\0)c=/, 'the key goes to the app in its file alone');
  for (const { display, ours, key } of two) {
    assert.match(display, /^:\d+$/);
    assert.notEqual(display, gone.DISPLAY);
    assert.equal(ours, display, 'marked as ours');
    assert.equal(readFileSync(`/proc/${readFileSync(lock(display), 'utf8').trim()}/comm`, 'utf8').trim(), 'Xvfb');
    assert.ok(existsSync(`/tmp/.X11-unix/X${display.slice(1)}`), 'ready before the app starts');
    assert.notEqual(key, gone.XAUTHORITY);
    const [file, folder] = [key, path.dirname(key)].map((name) => statSync(name));
    assert.deepEqual([file!.mode & 0o777, file!.uid], [0o600, process.getuid!()], 'only this user can read the key');
    assert.deepEqual([folder!.mode & 0o777, folder!.uid], [0o700, process.getuid!()], 'or put another file in its place');
    assert.equal(await letsIn(display), false, 'the first program that comes, without the key: it stays out');
    const [any, here, ...more] = keysIn(key);
    assert.equal(more.length, 0);
    assert.deepEqual([any!.family, any!.address, any!.number], [0xffff, '', display.slice(1)], 'for a program that takes a key for any address');
    assert.deepEqual([here!.family, here!.address, here!.number], [256, os.hostname(), display.slice(1)], 'and for one that looks for this PC and this number');
    for (const { kind, key: secret } of [any!, here!]) {
      assert.deepEqual([kind, secret.length], ['MIT-MAGIC-COOKIE-1', 16]);
      // Stays connected, as the app does: Xvfb starts anew when its last program leaves, and hangs up on one that comes just then.
      assert.ok(await enter(display, kind, secret), 'who has the key gets onto the screen');
    }
    assert.equal(await letsIn(display), false, 'nobody else does, also after that');
    assert.equal(await letsIn(display, any!.kind, Buffer.alloc(16)), false);
  }
  const keyOf = (one: { key: string }) => keysIn(one.key)[0]!.key;
  assert.ok(!keyOf(two[0]).equals(keyOf(two[1])), 'each screen has a key of its own');
  assert.equal(await letsIn(two[0].display, 'MIT-MAGIC-COOKIE-1', keyOf(two[1])), false);
  two[0].end();
  await until('the first one\'s screen ended, and its key with it', () => !existsSync(lock(two[0].display)) && keyGone(two[0].key));
  assert.ok(existsSync(lock(two[1].display)) && existsSync(two[1].key), 'and only that one');
  two[1].end();
  await until('the second one\'s screen ended, and its key with it', () => !existsSync(lock(two[1].display)) && keyGone(two[1].key));

  const stopped = await start('stopped', gone);
  const itsShell = new RegExp(`^\\d+ \\(sh\\) \\S ${stopped.pid} `); // a stat line: process id, name, state, parent
  let loops: string[] = [];
  await until('one process beside the app that ends the screen after it', () => {
    loops = readdirSync('/proc').filter((name) => { try { return itsShell.test(readFileSync(`/proc/${name}/stat`, 'utf8')); } catch { return false; } });
    return loops.length === 1;
  });
  process.kill(Number(loops[0]), 'SIGHUP'); // the terminal it was started in closes: it goes on, or nothing would hear the next one
  await wait(300);
  assert.ok(existsSync(`/proc/${loops[0]}`) && existsSync(stopped.key));
  process.kill(Number(loops[0]), 'SIGTERM');
  await until('it ended before the app: no screen stays without its key', () => !existsSync(lock(stopped.display)) && keyGone(stopped.key));
  stopped.end();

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

  mkdirSync(path.join(dir, 'full'));
  writeFileSync(path.join(dir, 'full', 'mktemp'), '#!/bin/sh\n[ "$1" = -d ] && /usr/bin/mktemp "$@" | tee "${0%/*}/made"\n', { mode: 0o755 }); // a folder, but no file
  const keyless = await start('keyless', { ...gone, PATH: `${path.join(dir, 'full')}:${process.env.PATH ?? '/usr/bin:/bin'}` });
  assert.deepEqual([keyless.display, keyless.ours, keyless.key], ['', '', ''], 'no room for a key file: no screen');
  const made = readFileSync(path.join(dir, 'full', 'made'), 'utf8').trim();
  assert.match(made, /^\/tmp\/autark-screen\.\w{6}$/);
  assert.ok(!existsSync(made), 'and its folder is not left behind');
  keyless.end();

  if (existsSync('/run/user')) { // a runtime folder made by hand: `id` says a number here that leads to it
    const [named, hand] = ['named', 'hand'].map((name) => path.join(dir, name)) as [string, string];
    mkdirSync(named);
    mkdirSync(hand);
    writeFileSync(path.join(named, 'id'), `#!/bin/sh\necho "../..${hand}"\n`, { mode: 0o755 });
    for (const [mode, place] of [[0o777, /^\/tmp\/autark-screen\.\w{6}\/\w{6}$/], [0o755, /\/hand\/xauth_\w{6}$/]] as const) {
      chmodSync(hand, mode);
      const there = await start(`made ${mode.toString(8)}`, { ...gone, XDG_RUNTIME_DIR: `/run/user/../..${hand}`, PATH: `${named}:${process.env.PATH ?? '/usr/bin:/bin'}` });
      assert.match(there.key, place, 'the key lies there only when nobody else can write in it');
      there.end();
    }
  }

  const person = await start('person', { DISPLAY: ':98764', XAUTHORITY: '/home/a/key' });
  assert.deepEqual([person.display, person.ours, person.key], [':98764', '', '/home/a/key'], 'no mark: a person\'s, also when nothing answers there');
  const moved = await start('moved', { DISPLAY: ':98764', AUTARK_SCREEN: ':98765' });
  assert.deepEqual([moved.display, moved.ours], [':98764', ''], 'a mark of another screen says nothing about this one');
  person.end();
  moved.end();
});
