// A .deb install updating itself behind the system password (updates/deb-self-update.ts): root installs only its own
// copy of the bytes the published release names, a no at the prompt leaves the app working, and nothing installs without
// a click on this PC.
// Owns: these assertions. Never: pkexec, root, apt, the network or a real package – the root script runs as this user
// with stand-ins on PATH for curl, dpkg-query, apt-get and dpkg-deb (pkexec gives the real one a fixed PATH; Linux only).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn as nodeSpawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { appStart } from '../../../src/host/linux-screen.ts';
import { authorizeDebInstall, canInstallDeb, DEB_HELPER, DEB_POLICY, debSelfUpdate, PKEXEC, refusal } from '../../../src/main/updates/deb-self-update.ts';
import type { HelperLaunch } from '../../../src/main/updates/install-helper.ts';
import { InstallRefused, type Updater } from '../../../src/main/updates/updater.ts';
import { DesktopUpdates } from '../../../src/main/updates-wiring.ts';
import { updateFromElsewhere } from '../../../src/main/updates/update-elsewhere.ts';
import { aboutUpdateAction, installingText, updateControl } from '../../../src/ui/shell/update-control.ts';
import { awayText, type ConnectionFacts } from '../../../src/ui/shell/connection-line.ts';
import { desktopDeps, fakeUpdater, settle } from './update-fakes.ts';

const linux = { skip: process.platform !== 'linux' && 'the root script runs in /bin/sh with coreutils and dpkg' };
const sha512 = (text: string) => createHash('sha512').update(text).digest('base64');

const root = path.resolve(import.meta.dirname, '..', '..', '..');
const helperFile = path.join(root, 'resources', 'linux', 'autark-update');
const script = readFileSync(helperFile, 'utf8');
const FEED = 'https://github.com/teydra/OpenAutark/releases/download/v9.9.9/latest-linux.yml';

/** latest-linux.yml as electron-builder writes it (the 0.3.44 release's layout): the AppImage first and on top. */
const feedOf = (deb: { sha512: string; size: number }) => `version: 9.9.9
files:
  - url: autark-linux-x64.AppImage
    sha512: ${sha512('the AppImage')}
    size: 153880712
    blockMapSize: 163468
  - url: autark-linux-x64.deb
    sha512: ${deb.sha512}
    size: ${deb.size}
path: autark-linux-x64.AppImage
sha512: ${sha512('the AppImage')}
releaseDate: '2026-12-09T16:47:36.288Z'
`;

/**
 * A folder with stand-ins: curl serves `feed` (null: offline / 404), dpkg-query names the installed version, apt-get
 * records what it was given; `spawn` runs what pkexec would run, as this user; `body` is the published package.
 */
function pc(options: { name?: string; version?: string; installed?: string; apt?: string; pkexec?: number; feed?: string | null } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'autark-debup-'));
  const tool = (name: string, body: string) => { writeFileSync(path.join(dir, name), `#!/bin/sh\n${body}\n`); chmodSync(path.join(dir, name), 0o755); };
  const body = 'package bytes\n'.repeat(200_000); // 2.8 MB: more than one pipe buffer
  const feed = options.feed === undefined ? feedOf({ sha512: sha512(body), size: body.length }) : options.feed;
  if (feed !== null) writeFileSync(path.join(dir, 'feed.yml'), feed);
  tool('curl', `while [ $# -gt 1 ]; do [ "$1" = -o ] && out=$2; shift; done; echo "$1" >> '${dir}/fetched'\n[ -f '${dir}/feed.yml' ] || exit 22\ncp '${dir}/feed.yml' "$out"`);
  tool('dpkg-query', `echo ${options.installed ?? '0.3.0'}`);
  tool('dpkg-deb', `case $3 in Version) echo ${options.version ?? '9.9.9'} ;; *) echo ${options.name ?? 'autark'} ;; esac`);
  tool('apt-get', `for last; do :; done; echo "$last" > '${dir}/installed'; cat "$last" > '${dir}/content'\n${options.apt ?? 'exit 0'}`);
  const env = { PATH: `${dir}:/usr/bin:/bin` };
  const seen: string[][] = [];
  const spawn = ((command: string, args: string[], spawnOptions: object) => {
    seen.push([command, ...args]);
    const run = options.pkexec === undefined ? args.slice(1).map((arg) => (arg === DEB_HELPER ? helperFile : arg)) : ['/bin/sh', '-c', `exit ${options.pkexec}`];
    return nodeSpawn(run[0]!, run.slice(1), { ...spawnOptions, env });
  }) as unknown as typeof nodeSpawn;
  /** Any program of this person starting the root script itself with its own bytes on stdin. */
  const direct = (version: string, input: string | Buffer) => spawnSync(helperFile, [version], { input, env, cwd: '/' });
  const deb = path.join(dir, 'autark linux $(x) \'.deb');
  writeFileSync(deb, body);
  const read = (name: string) => (existsSync(path.join(dir, name)) ? readFileSync(path.join(dir, name), 'utf8') : null);
  return {
    dir, deb, body, spawn, direct, seen,
    installed: () => read('installed')?.trim() ?? null,
    fetched: () => read('fetched')?.trim().split('\n') ?? [],
    content: () => readFileSync(path.join(dir, 'content'), 'utf8'),
    end: () => rmSync(dir, { recursive: true, force: true }),
  };
}

const release = (here: { deb: string }, change: { file?: string; version?: string } = {}) => ({ file: here.deb, version: '9.9.9', ...change });
const refused = (next: InstallRefused['next']) => (error: unknown) => error instanceof InstallRefused && error.next === next;

test('root installs its own copy of the published package: a file swapped after the password changes nothing', linux, async () => {
  const here = pc();
  try {
    const authorized = await authorizeDebInstall(release(here), here.spawn);
    assert.deepEqual(here.seen[0], [PKEXEC, '--disable-internal-agent', DEB_HELPER, '9.9.9'], 'no path of the user reaches root');
    assert.deepEqual(here.fetched(), [FEED], 'root asks the published release itself');
    assert.equal(here.installed(), null, 'nothing is installed before the app says so');
    writeFileSync(here.deb, 'something else');
    await authorized.run();
    assert.match(here.installed()!, /^\/var\/tmp\/autark-update\.[^/]+\/autark\.deb$/);
    assert.equal(here.content(), here.body);
    assert.ok(!existsSync(path.dirname(here.installed()!)), 'the copy is gone afterwards');
  } finally { here.end(); }
});

test('the feed is read as electron-builder writes it: the .deb entry, in any key order, quoted or not', linux, async () => {
  const body = 'package bytes\n'.repeat(200_000);
  const reordered = `version: 9.9.9\nfiles:\n  - url: "autark-linux-x64.deb"\n    size: '${body.length}'\n    sha512: "${sha512(body)}"\n  - url: autark-linux-x64.AppImage\n    sha512: ${sha512('x')}\n    size: 3\npath: autark-linux-x64.AppImage\nsha512: ${sha512('x')}\n`;
  for (const feed of [undefined, reordered]) {
    const here = pc({ feed });
    try {
      await (await authorizeDebInstall(release(here), here.spawn)).run();
      assert.equal(here.content(), here.body);
    } finally { here.end(); }
  }
});

test('any program starting the root script with bytes the release does not name gets nothing installed', linux, () => {
  const here = pc();
  try {
    const evil = 'a package someone else built, Package: autark, Version: 9.9.9\n'.repeat(1000);
    // the old protocol's "<size> <sha512>" line with the evil bytes' own checksum no longer means anything
    const ownSum = `${evil.length} ${createHash('sha512').update(evil).digest('hex')}\n`;
    for (const input of [`${evil}install\n`, `${ownSum}${evil}install\n`]) {
      const run = here.direct('9.9.9', input);
      assert.equal(run.status, 12, String(run.stderr));
    }
    assert.equal(here.direct('9.9.9', `${here.body.slice(0, -1)}Xinstall\n`).status, 12, 'one byte changed');
    assert.equal(here.direct('9.9.9', `${here.body.slice(0, 1000)}`).status, 12, 'cut short');
    const longer = here.direct('9.9.9', `${here.body}more bytes\ninstall\n`);
    assert.equal(String(longer.stdout), 'autark-update ready\n', 'root reads the published size, no more');
    assert.equal(longer.status, 0);
    assert.equal(here.installed(), null);
    const published = here.direct('9.9.9', `${here.body}install\n`);
    assert.equal(String(published.stdout), 'autark-update ready\nautark-update installed\n', 'the published bytes do install');
  } finally { here.end(); }
});

test('an older or the same version is refused before anything is fetched', linux, () => {
  for (const installed of ['9.9.9', '10.0.0', '9.9.10~rc1']) {
    const here = pc({ installed });
    try {
      assert.equal(here.direct('9.9.9', `${here.body}install\n`).status, 17, installed);
      assert.deepEqual(here.fetched(), []);
      assert.equal(here.installed(), null);
    } finally { here.end(); }
  }
  const newer = pc({ installed: '9.9.9~rc1' });
  try { assert.equal(newer.direct('9.9.9', `${newer.body}install\n`).status, 0); } finally { newer.end(); }
});

test('a beta installs over an older version, the official version over its beta, never a beta over the official one', linux, () => {
  for (const [installed, next, status] of [['9.9.8', '9.9.9-beta.2', 0], ['9.9.9~beta.1', '9.9.9-beta.2', 0], ['9.9.9~beta.2', '9.9.9', 0], ['9.9.9', '9.9.9-beta.2', 17]] as const) {
    const here = pc({ installed, version: next.replace('-', '~') }); // electron-builder packages 9.9.9-beta.2 as 9.9.9~beta.2
    try {
      assert.equal(here.direct(next, `${here.body}install\n`).status, status, `${next} over ${installed}`);
      assert.equal(here.fetched().some((url) => url.endsWith(`/download/v${next}/latest-linux.yml`)), status === 0);
    } finally { here.end(); }
  }
});

test('no published release (offline, 404, no .deb in it, a bad checksum) installs nothing and offers the terminal way', linux, async () => {
  const body = 'package bytes\n'.repeat(200_000);
  const feeds = [null, 'version: 9.9.9\nfiles:\n  - url: autark-linux-x64.AppImage\n    sha512: abc\n    size: 3\n', feedOf({ sha512: 'not base64 of 64 bytes', size: body.length }), feedOf({ sha512: sha512(body), size: 0 })];
  for (const feed of feeds) {
    const here = pc({ feed });
    try {
      await assert.rejects(authorizeDebInstall(release(here), here.spawn), (error) => refused('manual')(error) && /could not be checked against the published release/.test((error as Error).message));
      assert.equal(here.installed(), null);
    } finally { here.end(); }
  }
});

test('an abort, a changed file, another package or another version installs nothing', linux, async () => {
  const here = pc();
  const changed = pc();
  const other = pc({ name: 'evil' });
  const older = pc({ version: '0.0.1' });
  try {
    (await authorizeDebInstall(release(here), here.spawn)).abort();
    writeFileSync(changed.deb, `${changed.body.slice(0, -1)}X`);
    await assert.rejects(authorizeDebInstall(release(changed), changed.spawn), refused('redownload'));
    await assert.rejects(authorizeDebInstall(release(other), other.spawn), refused('manual'));
    await assert.rejects(authorizeDebInstall(release(older), older.spawn), refused('manual')); // the password window named 9.9.9
    await assert.rejects(authorizeDebInstall(release(here, { file: path.join(here.dir, 'gone.deb') }), here.spawn), refused('redownload'));
    await settle();
    for (const one of [here, changed, other, older]) assert.equal(one.installed(), null);
  } finally { here.end(); changed.end(); other.end(); older.end(); }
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

test('the password window names Autark: the .deb ships the root script, its polkit action and curl', () => {
  const policy = readFileSync(path.join(root, 'resources', 'linux', 'com.teydralab.workforce.update.policy'), 'utf8');
  assert.match(policy, /<message>Autark needs your password to install its update: \$\(command_line\)<\/message>/);
  assert.ok(policy.includes(`<annotate key="org.freedesktop.policykit.exec.path">${DEB_HELPER}</annotate>`));
  assert.doesNotMatch(policy, /auth_admin_keep|>yes</, 'every install asks');
  const deb: { fpm: string[]; depends: string[] } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).build.deb;
  assert.ok(deb.fpm.includes(`resources/linux/autark-update=${DEB_HELPER}`));
  assert.ok(deb.fpm.includes(`resources/linux/com.teydralab.workforce.update.policy=${DEB_POLICY}`));
  assert.ok(deb.depends.includes('curl'), 'root fetches the release feed with curl');
  assert.ok(script.startsWith('#!/bin/sh\n'));
  assert.ok(script.includes(`https://github.com/teydra/OpenAutark/releases/download`), 'the one place root reads the release from');
  if (process.platform === 'linux') assert.ok(statSync(helperFile).mode & 0o100, 'the .deb keeps the file mode: runnable');
});

test('the exit codes: no prompt and any other failure end with the terminal command', () => {
  for (const code of [127, 13, 15, 16, null]) assert.match(refusal(code).message, /sudo apt install "\$\(ls -t ~\/Downloads\/autark-linux-x64\*\.deb/);
  assert.equal(refusal(126).quiet, true);
  assert.equal(refusal(12).next, 'redownload');
  assert.match(refusal(16).message, /could not be checked/);
  assert.match(refusal(17).message, /already has this version/);
  const codes = [...script.matchAll(/exit (1\d)\b/g)].map((match) => Number(match[1]));
  assert.deepEqual([...new Set(codes)].sort(), [10, 11, 12, 13, 14, 15, 16, 17], 'every code the script uses has its line in its header');
  for (const code of new Set(codes)) assert.match(script.split('\nset -eu')[0]!, new RegExp(`\\b${code} `));
});

test('self-update only with a setuid pkexec, the root-owned script and action, a process that may use it and a program dpkg owns', () => {
  const fs = (change: { mode?: number; uid?: number; nnp?: number; list?: string; missing?: string; owner?: Record<string, number> } = {}) => ({
    statSync: (file: string) => {
      if (file === change.missing) throw new Error('ENOENT');
      return { uid: change.owner?.[file] ?? change.uid ?? 0, mode: file === PKEXEC ? change.mode ?? 0o104755 : 0o100755 };
    },
    readFileSync: (file: string) => (file === '/proc/self/status' ? `Name:\tautark\nNoNewPrivs:\t${change.nnp ?? 0}\n` : change.list ?? '/opt\n/opt/Autark/autark\n'),
  });
  assert.equal(canInstallDeb('/opt/Autark/autark', fs()), true);
  assert.equal(canInstallDeb('/opt/Autark/autark', fs({ mode: 0o100755 })), false);
  assert.equal(canInstallDeb('/opt/Autark/autark', fs({ uid: 1000 })), false);
  assert.equal(canInstallDeb('/opt/Autark/autark', fs({ nnp: 1 })), false);
  assert.equal(canInstallDeb('/home/me/unpacked/autark', fs()), false);
  for (const file of [PKEXEC, DEB_HELPER, DEB_POLICY]) {
    assert.equal(canInstallDeb('/opt/Autark/autark', fs({ missing: file })), false, `${file} missing: the download and the terminal command`);
    assert.equal(canInstallDeb('/opt/Autark/autark', fs({ owner: { [file]: 1000 } })), false, `${file} not root's`);
  }
});

test('a package installed meanwhile needs no password, only the restart – of this company', async () => {
  const { updater } = fakeUpdater();
  const launches: HelperLaunch[] = [];
  const quits: HelperLaunch[] = [];
  debSelfUpdate(updater, {
    pid: 42, exe: '/opt/Autark/autark', args: ['--company=company-2'], installedVersion: () => '0.3.0',
    spawnHelper: (launch, events) => { launches.push(launch); events.started(); },
    quit: (launch) => { quits.push(launch); },
    spawn: (() => assert.fail('no pkexec')) as unknown as typeof nodeSpawn,
  });
  await (await updater.authorizeInstall!('0.3.0')).run();
  updater.quitAndInstall(true, true);
  assert.deepEqual(launches[0]!.args.slice(3), ['42', ...appStart('/opt/Autark/autark', ['--updated', '--company=company-2'], 'linux').flat()]);
  assert.equal(quits.length, 1);
  await assert.rejects(updater.authorizeInstall!('0.4.0'), refused('redownload'), 'a newer one without a downloaded file');
});

// The two names the install reads are private to electron-updater: renamed by a bump, every .deb would download in a loop.
test('the real electron-updater keeps the checked file where the .deb install reads it', async () => {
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
    debSelfUpdate(updater, { pid: 1, exe: '/opt/Autark/autark', installedVersion: () => undefined, spawnHelper: () => {}, quit: () => {}, spawn });
    await assert.rejects(updater.authorizeInstall('9.9.9'), refused('retry'));
    assert.deepEqual(asked, ['--disable-internal-agent', DEB_HELPER, '9.9.9'], 'the version the password window names');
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

test('.deb: a cancelled version does not mark the next one: it is offered and then ready to install', async () => {
  for (const next of ['update-available', 'update-downloaded']) {
    const { updates, fake } = await service([refusal(126)]);
    await updates.apply();
    assert.equal(updates.state().cancelled, true);
    if (next === 'update-available') fake.emit('update-available', { version: '0.3.1' });
    fake.emit('update-downloaded', { version: '0.3.1' });
    await settle();
    assert.equal(updates.state().cancelled, undefined, next);
    assert.equal(updateControl(updates.state(), 'linux')?.label, 'Install update', next);
    updates.dispose();
  }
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
