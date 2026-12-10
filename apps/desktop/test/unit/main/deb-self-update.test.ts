// A .deb install updating itself behind the system password (updates/deb-self-update.ts): root installs only its own
// checked copy, a no at the prompt leaves the app working, and nothing installs without a click on this PC.
// Owns: these assertions. Never: pkexec, root, apt or a real package – the script runs as this user with stand-ins for
// apt-get and dpkg-deb (Linux only).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn as nodeSpawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { authorizeDebInstall, canInstallDeb, DEB_HELPER, DEB_POLICY, debCommand, debSelfUpdate, PKEXEC, refusal } from '../../../src/main/updates/deb-self-update.ts';
import type { HelperLaunch } from '../../../src/main/updates/install-helper.ts';
import { InstallRefused, type Updater } from '../../../src/main/updates/update-service.ts';
import { DesktopUpdates, updateFromElsewhere } from '../../../src/main/updates-wiring.ts';
import { aboutUpdateAction, installingText, updateControl } from '../../../src/ui/shell/update-control.ts';
import { awayText, type ConnectionFacts } from '../../../src/ui/shell/connection-line.ts';
import { desktopDeps, fakeUpdater, settle } from './update-fakes.ts';

const linux = { skip: process.platform !== 'linux' && 'the root script runs in /bin/sh with coreutils' };
const sha512 = (text: string) => createHash('sha512').update(text).digest('base64');

const root = path.resolve(import.meta.dirname, '..', '..', '..');
const helperFile = path.join(root, 'resources', 'linux', 'autark-update');
const script = readFileSync(helperFile, 'utf8');
/** The two commands pkexec runs: the same lines through /bin/sh, and the installed helper (here: the repo's file). */
const BY_SH = debCommand(script, { statSync: () => { throw new Error('ENOENT'); } });
const BY_HELPER = [DEB_HELPER];
const release = (here: { deb: string; body: string }, change: { file?: string; sha512?: string; command?: string[] } = {}) =>
  ({ file: here.deb, sha512: sha512(here.body), version: '9.9.9', command: BY_SH, ...change });

/** A folder with stand-ins: apt-get records what it was given; `spawn` runs what pkexec would run, as this user. */
function pc(options: { name?: string; version?: string; apt?: string; pkexec?: number } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'autark-debup-'));
  const tool = (name: string, body: string) => { writeFileSync(path.join(dir, name), `#!/bin/sh\n${body}\n`); chmodSync(path.join(dir, name), 0o755); };
  tool('dpkg-deb', `case $3 in Version) echo ${options.version ?? '9.9.9'} ;; *) echo ${options.name ?? 'autark'} ;; esac`);
  tool('apt-get', `for last; do :; done; echo "$last" > '${dir}/installed'; cat "$last" > '${dir}/content'\n${options.apt ?? 'exit 0'}`);
  const seen: string[][] = [];
  const spawn = ((command: string, args: string[], spawnOptions: object) => {
    seen.push([command, ...args]);
    const run = options.pkexec === undefined ? args.slice(1).map((arg) => (arg === DEB_HELPER ? helperFile : arg)) : ['/bin/sh', '-c', `exit ${options.pkexec}`];
    return nodeSpawn(run[0]!, run.slice(1), { ...spawnOptions, env: { PATH: `${dir}:/usr/bin:/bin` } });
  }) as unknown as typeof nodeSpawn;
  const deb = path.join(dir, 'autark linux $(x) \'.deb');
  const body = 'package bytes\n'.repeat(200_000); // 2.8 MB: more than one pipe buffer
  writeFileSync(deb, body);
  const installed = () => (existsSync(path.join(dir, 'installed')) ? readFileSync(path.join(dir, 'installed'), 'utf8').trim() : null);
  return { dir, deb, body, spawn, seen, installed, content: () => readFileSync(path.join(dir, 'content'), 'utf8'), end: () => rmSync(dir, { recursive: true, force: true }) };
}

const refused = (next: InstallRefused['next']) => (error: unknown) => error instanceof InstallRefused && error.next === next;

test('root installs its own checked copy: a file swapped after the password changes nothing', linux, async () => {
  for (const command of [BY_HELPER, BY_SH]) {
    const here = pc();
    try {
      const authorized = await authorizeDebInstall(release(here, { command }), here.spawn);
      assert.deepEqual(here.seen[0], [PKEXEC, '--disable-internal-agent', ...command, '9.9.9'], 'no path of the user reaches root');
      assert.equal(here.installed(), null, 'nothing is installed before the app says so');
      writeFileSync(here.deb, 'something else');
      await authorized.run();
      assert.match(here.installed()!, /^\/var\/tmp\/autark-update\.[^/]+\/autark\.deb$/);
      assert.equal(here.content(), here.body);
      assert.ok(!existsSync(path.dirname(here.installed()!)), 'the copy is gone afterwards');
    } finally { here.end(); }
  }
});

test('an abort, a wrong checksum, another package or another version installs nothing', linux, async () => {
  const here = pc();
  const other = pc({ name: 'evil' });
  const older = pc({ version: '0.0.1' });
  try {
    (await authorizeDebInstall(release(here), here.spawn)).abort();
    await assert.rejects(authorizeDebInstall(release(here, { sha512: sha512('the release') }), here.spawn), refused('redownload'));
    await assert.rejects(authorizeDebInstall(release(other), other.spawn), refused('manual'));
    await assert.rejects(authorizeDebInstall(release(older), older.spawn), refused('manual')); // the password window named 9.9.9
    await assert.rejects(authorizeDebInstall(release(here, { file: path.join(here.dir, 'gone.deb') }), here.spawn), refused('redownload'));
    await settle();
    assert.equal(here.installed(), null);
    assert.equal(other.installed(), null);
    assert.equal(older.installed(), null);
  } finally { here.end(); other.end(); older.end(); }
});

test('a closed prompt, a busy package manager and a failing apt each say their own', linux, async () => {
  const cancelled = pc({ pkexec: 126 });
  const busy = pc({ apt: 'echo "E: Could not get lock /var/lib/dpkg/lock-frontend"; exit 100' });
  const broken = pc({ apt: 'echo "E: broken"; exit 100' });
  try {
    await assert.rejects(authorizeDebInstall(release(cancelled), cancelled.spawn), (error) => refused('retry')(error) && (error as InstallRefused).quiet);
    await assert.rejects((await authorizeDebInstall(release(busy), busy.spawn)).run(), /another program is installing/);
    await assert.rejects((await authorizeDebInstall(release(broken), broken.spawn)).run(), refused('manual'));
  } finally { cancelled.end(); busy.end(); broken.end(); }
});

test('the password window names Autark: the installed helper with its polkit action, else the same lines through /bin/sh', () => {
  const files = (present: string[], uid = 0) => ({ statSync: (file: string) => { if (!present.includes(file)) throw new Error('ENOENT'); return { uid, mode: 0o100755 }; } });
  assert.deepEqual(debCommand(script, files([DEB_HELPER, DEB_POLICY])), [DEB_HELPER]);
  for (const fs of [files([DEB_HELPER]), files([DEB_POLICY]), files([DEB_HELPER, DEB_POLICY], 1000)]) {
    const command = debCommand(script, fs);
    assert.deepEqual([command[0], command[1], command[3]], ['/bin/sh', '-c', 'autark-update']);
    assert.ok(command[2]!.startsWith('# Install the Autark update\n'), 'the line the generic password window shows');
  }
  const policy = readFileSync(path.join(root, 'resources', 'linux', 'com.teydralab.workforce.update.policy'), 'utf8');
  assert.match(policy, /<message>Autark needs your password to install its update: \$\(command_line\)<\/message>/);
  assert.ok(policy.includes(`<annotate key="org.freedesktop.policykit.exec.path">${DEB_HELPER}</annotate>`));
  assert.doesNotMatch(policy, /auth_admin_keep|>yes</, 'every install asks');
  const fpm: string[] = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).build.deb.fpm;
  assert.ok(fpm.includes(`resources/linux/autark-update=${DEB_HELPER}`));
  assert.ok(fpm.includes(`resources/linux/com.teydralab.workforce.update.policy=${DEB_POLICY}`));
  assert.ok(script.startsWith('#!/bin/sh\n'));
  if (process.platform === 'linux') assert.ok(statSync(helperFile).mode & 0o100, 'the .deb keeps the file mode: runnable');
});

test('the exit codes: no prompt and any other failure end with the terminal command', () => {
  for (const code of [127, 13, 15, null]) assert.match(refusal(code).message, /sudo apt install "\$\(ls -t ~\/Downloads\/autark-linux-x64\*\.deb/);
  assert.equal(refusal(126).quiet, true);
  assert.equal(refusal(12).next, 'redownload');
});

test('self-update only with a setuid pkexec, a process that may use it and a program dpkg owns', () => {
  const fs = (change: { mode?: number; uid?: number; nnp?: number; list?: string } = {}) => ({
    statSync: () => ({ uid: change.uid ?? 0, mode: change.mode ?? 0o104755 }),
    readFileSync: (file: string) => (file === '/proc/self/status' ? `Name:\tautark\nNoNewPrivs:\t${change.nnp ?? 0}\n` : change.list ?? '/opt\n/opt/Autark/autark\n'),
  });
  assert.equal(canInstallDeb('/opt/Autark/autark', fs()), true);
  assert.equal(canInstallDeb('/opt/Autark/autark', fs({ mode: 0o100755 })), false);
  assert.equal(canInstallDeb('/opt/Autark/autark', fs({ uid: 1000 })), false);
  assert.equal(canInstallDeb('/opt/Autark/autark', fs({ nnp: 1 })), false);
  assert.equal(canInstallDeb('/home/me/unpacked/autark', fs()), false);
  assert.equal(canInstallDeb('/opt/Autark/autark', { ...fs(), statSync: () => { throw new Error('ENOENT'); } }), false);
});

test('a package installed meanwhile needs no password, only the restart – of this company', async () => {
  const { updater } = fakeUpdater();
  const launches: HelperLaunch[] = [];
  const quits: HelperLaunch[] = [];
  debSelfUpdate(updater, {
    pid: 42, exe: '/opt/Autark/autark', command: () => BY_SH, args: ['--company=company-2'], installedVersion: () => '0.3.0',
    spawnHelper: (launch, events) => { launches.push(launch); events.started(); },
    quit: (launch) => { quits.push(launch); },
    spawn: (() => assert.fail('no pkexec')) as unknown as typeof nodeSpawn,
  });
  await (await updater.authorizeInstall!('0.3.0')).run();
  updater.quitAndInstall(true, true);
  assert.deepEqual(launches[0]!.args.slice(3), ['42', '/opt/Autark/autark', '--updated', '--company=company-2']);
  assert.equal(quits.length, 1);
  await assert.rejects(updater.authorizeInstall!('0.4.0'), refused('redownload'), 'a newer one without a downloaded file');
});

// The three names the install reads are private to electron-updater: renamed by a bump, every .deb would download in a loop.
test('the real electron-updater keeps the checked file and its sha512 where the .deb install reads them', async () => {
  const { AppUpdater } = createRequire(import.meta.url)('electron-updater/out/AppUpdater.js');
  const here = pc();
  try {
    const updater = Object.assign(Object.create(AppUpdater.prototype), { app: { baseCachePath: here.dir }, configOnDisk: { value: Promise.resolve({ updaterCacheDirName: 'cache' }) }, _logger: {} });
    const helper = await updater.getOrCreateDownloadHelper();
    await helper.setDownloadedFile(here.deb, null, null, { info: { sha512: sha512(here.body) } }, 'a.deb', false);
    let asked: string[] = [];
    const spawn = ((_command: string, args: string[]) => {
      asked = args;
      const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
      setImmediate(() => child.emit('close', 126)); // the password window, closed
      return child;
    }) as unknown as typeof nodeSpawn;
    debSelfUpdate(updater, { pid: 1, exe: '/opt/Autark/autark', command: () => BY_SH, installedVersion: () => undefined, spawnHelper: () => {}, quit: () => {}, spawn });
    await assert.rejects(updater.authorizeInstall('9.9.9'), refused('retry'));
    assert.deepEqual(asked.slice(-2), ['autark-update', '9.9.9'], 'the version the password window names');
    assert.equal(typeof helper.clear, 'function');
  } finally { here.end(); }
});

/** The fake updater of a .deb that installs itself: `answers` are what the next prompts do. */
function password(answers: Array<InstallRefused | 'yes' | 'apt fails'>) {
  const order: string[] = [];
  const authorizeInstall: NonNullable<Updater['authorizeInstall']> = async () => {
    const answer = answers.shift() ?? 'yes';
    order.push('prompt');
    if (answer instanceof InstallRefused) throw answer;
    return {
      run: async () => { order.push('apt'); if (answer === 'apt fails') throw refusal(15); },
      abort: () => { order.push('abort'); },
    };
  };
  return { order, authorizeInstall };
}

/** A checked .deb install with an update found and downloaded; `saves: false` – the window does not confirm its drafts. */
async function service(answers: Parameters<typeof password>[0], saves = true) {
  const prompt = password(answers);
  const fake = fakeUpdater();
  fake.updater.authorizeInstall = prompt.authorizeInstall;
  fake.updater.quitAndInstall = () => { prompt.order.push('restart'); };
  const { deps, order } = desktopDeps({ platform: 'linux', deb: true, updater: fake.updater, autoDownload: () => true });
  if (!saves) deps.renderer = { rendererReady: true, prepareRestart: async () => false };
  const updates = new DesktopUpdates(deps);
  await updates.service.check();
  await settle();
  return { prompt, order, updates, fake };
}

test('.deb: one click asks for the password, then drains, installs and restarts', async () => {
  const { prompt, order, updates } = await service(['yes']);
  assert.equal(updates.state().status, 'downloaded');
  assert.equal(updates.state().needsPassword, true);
  assert.equal(updateControl(updates.state(), 'linux')?.label, 'Install update');
  assert.equal(aboutUpdateAction(updates.state())?.hint, 'Asks for your password, then restarts');
  await updates.apply();
  assert.deepEqual(prompt.order, ['prompt', 'apt', 'restart']);
  assert.deepEqual(order, ['drafts', 'pause:0.3.0', 'stop']);
  updates.dispose();
});

test('.deb: a closed prompt stops nothing, offers "Update" again with one line, and the next click asks again', async () => {
  const { prompt, order, updates } = await service([refusal(126), 'yes']);
  await updates.apply();
  const state = updates.state();
  assert.deepEqual([state.status, state.cancelled, state.message, state.failure], ['downloaded', true, 'Update cancelled', undefined]);
  assert.deepEqual(updateControl(state, 'linux'), { glyph: 'download', label: 'Update', action: 'apply', percent: 100 }); // no check mark
  assert.deepEqual(aboutUpdateAction(state), { label: 'Update', primary: true, hint: 'Update cancelled' });
  assert.deepEqual(order, [], 'no drain, no restart of the runtime');
  await updates.apply();
  assert.equal(updates.state().cancelled, undefined);
  assert.deepEqual(prompt.order, ['prompt', 'prompt', 'apt', 'restart']);
  updates.dispose();
});

test('.deb: apt failing after the drain brings the app back and offers the download with the command', async () => {
  const { prompt, order, updates } = await service(['apt fails']);
  await assert.rejects(updates.apply(), /sudo apt install/);
  assert.deepEqual(order, ['drafts', 'pause:0.3.0', 'stop', 'start']);
  assert.deepEqual(prompt.order, ['prompt', 'apt', 'abort']);
  const state = updates.state();
  assert.deepEqual([state.status, state.automaticInstall, state.needsPassword], ['available', false, undefined]);
  assert.match(aboutUpdateAction(state)!.hint!, /sudo apt install/);
  updates.dispose();
});

test('.deb: a file that no longer matches is downloaded again on the next click', async () => {
  const { prompt, updates, fake } = await service([refusal(12), 'yes']);
  await assert.rejects(updates.apply(), /does not match/);
  assert.deepEqual([updates.state().status, updates.state().failure], ['error', 'download']);
  await updates.apply();
  assert.equal(fake.calls.download, 2);
  assert.deepEqual(prompt.order, ['prompt', 'prompt', 'apt', 'restart']);
  updates.dispose();
});

test('.deb: drafts that do not save call the waiting installer off', async () => {
  const { prompt, updates } = await service(['yes'], false);
  await assert.rejects(updates.apply(), /Could not restart/);
  assert.deepEqual(prompt.order, ['prompt', 'abort']);
  updates.dispose();
});

test('.deb: never by itself – not when idle, and not asked from another PC', async () => {
  const { prompt, updates, fake } = await service([]);
  await updates.service.evaluateRestart();
  assert.equal(updates.state().restartAt, undefined);
  await updates.service.install(true);
  const answer = await updateFromElsewhere(updates, () => {});
  await settle();
  assert.deepEqual([answer.status, answer.automaticInstall], ['available', false]);
  assert.equal(fake.calls.download, 1);
  assert.deepEqual(prompt.order, []);
  updates.dispose();
});

test('.deb: while the system asks, the entry says so; while apt unpacks it names the minute and no engine line', () => {
  assert.equal(installingText({ availableVersion: '0.4.0', message: 'Type your password in the system window to install 0.4.0.' }, 'linux'), 'Type your password in the system window to install 0.4.0.');
  assert.match(installingText({ availableVersion: '0.4.0', needsPassword: true }, 'linux'), /in about a minute/);
  assert.match(installingText({ availableVersion: '0.4.0' }, 'linux'), /in a few seconds/);
  const away: ConnectionFacts = { status: 'closed', loaded: true, loadError: null, refused: null, down: true, downSince: 0, cachedAt: null, pc: '', outdated: null, desktop: true, phoneApp: false, chatOpen: false, lostText: '', now: 0 };
  assert.match(awayText(away)!, /engine is not answering/);
  assert.equal(awayText({ ...away, installing: true }), null);
});
