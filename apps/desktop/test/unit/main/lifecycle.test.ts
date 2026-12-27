import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after } from 'node:test';
import type { UpdateState } from '../../../src/shared/model/system.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { appInfo, appPaths, launchFlags, secondStart, shouldFailStart } from '../../../src/main/app-paths.ts';
import { PICK_LIMIT, dialogOptions, folderFiles, pickAndUpload } from '../../../src/main/files-pick.ts';
import { stopHarness } from './stop-harness.ts';
import { readRunState } from '../../../src/main/launcher.ts';
import { VoiceHold } from '../../../src/main/window-voice.ts';
import { DesktopUpdates, inactiveUpdater } from '../../../src/main/updates-wiring.ts';
import type { DesktopUpdatesDeps } from '../../../src/main/updates-wiring.ts';
import type { Updater } from '../../../src/main/updates/updater.ts';
import { fakeUpdater } from './update-fakes.ts';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'wf-main-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

test('app paths follow the build layout; AppInfo points the runtime at the app root', () => {
  const paths = appPaths({ appPath: path.join(tmp, 'resources', 'app.asar'), userData: path.join(tmp, 'Autark') });
  assert.equal(paths.runtime, path.join(tmp, 'resources', 'app.asar', 'app', 'runtime.mjs'));
  assert.equal(paths.preload, path.join(tmp, 'resources', 'app.asar', 'app', 'preload.cjs'));
  assert.equal(paths.sitePreload, path.join(tmp, 'resources', 'app.asar', 'app', 'site.cjs'));
  assert.equal(paths.ui, path.join(tmp, 'resources', 'app.asar', 'app', 'ui'));
  assert.equal(paths.blobs, path.join(tmp, 'Autark', 'blobs'));
  const info = appInfo({ version: '0.2.0', packaged: true, paths, executable: 'C:\\Program Files\\Workforce\\Workforce.exe' });
  assert.equal(info.resourcesDir, paths.root);
  assert.equal(info.dataDir, paths.data);
  assert.deepEqual(launchFlags(['app.exe', '--background']), { background: true, launcher: false, restarted: false, signIn: false });
  assert.deepEqual(launchFlags(['app.exe', '--background', '--launcher']), { background: true, launcher: true, restarted: false, signIn: false });
  assert.deepEqual(launchFlags(['app.exe', '--background', '--restarted']), { background: true, launcher: false, restarted: true, signIn: false });
  assert.deepEqual(launchFlags(['app.exe', '--background', '--sign-in']), { background: true, launcher: false, restarted: false, signIn: true });
  assert.deepEqual(launchFlags(['app.exe']), { background: false, launcher: false, restarted: false, signIn: false });
});

test('a start that finds the app here: a window unless it is a background one; while the app ends it starts anew, the launcher\'s excepted', () => {
  const seen = (argv: string[], running: 'up' | 'ending' | 'starting', moves?: boolean) => {
    const calls: string[] = [];
    let ending = running === 'ending';
    const desktop = { requestStop: () => { calls.push('end'); ending = true; }, startAgain: (window: boolean | 'rest') => { calls.push(window === 'rest' ? 'again:rest' : window ? 'again:window' : 'again'); return ending; } };
    secondStart(['app.exe', ...argv], running === 'starting' ? null : desktop, () => calls.push('show'), moves === undefined ? undefined : () => moves);
    return calls;
  };
  assert.deepEqual(seen([], 'up'), ['again:window', 'show']);
  assert.deepEqual(seen(['--background'], 'up'), ['again']);
  assert.deepEqual(seen([], 'ending'), ['again:window'], 'no window of an app that ends');
  assert.deepEqual(seen(['--background'], 'ending'), ['again']);
  assert.deepEqual(seen(['--background', '--launcher'], 'ending'), [], 'the wake helper brings it back');
  assert.deepEqual(seen([], 'starting'), ['show'], 'shown once it is up');
  assert.deepEqual(seen(['--background'], 'starting'), []);
  // Linux: the app is on a virtual screen, and the start came from the person's desktop (linux-service.ts takeScreen)
  assert.deepEqual(seen([], 'up', true), ['end', 'again:window'], 'opened by hand: it moves there, with its window');
  assert.deepEqual(seen(['--background', '--sign-in'], 'up', true), ['end', 'again'], 'the sign-in itself: it moves there, without one');
  assert.deepEqual(seen([], 'up', false), ['again:window', 'show'], 'no desktop, or the app is on one already');
  for (const argv of [['--background'], ['--background', '--launcher'], ['--background', '--rest-only']]) assert.ok(!seen(argv, 'up', true).includes('end'), `nobody signed in or opened it: ${argv.join(' ')}`);
  assert.deepEqual(seen([], 'starting', true), ['show'], 'not up yet: nothing that could end in order');
});

test('forced startup failure requires a test profile and the exact opt-in flag', () => {
  assert.equal(shouldFailStart(null, '1'), false);
  assert.equal(shouldFailStart(tmp, undefined), false);
  assert.equal(shouldFailStart(tmp, '0'), false);
  assert.equal(shouldFailStart(tmp, '1'), true);
});

test('folder picking: sorted, nested, bounded; uploads one by one and skips empty files', async () => {
  const folder = path.join(tmp, 'pick');
  mkdirSync(path.join(folder, 'b-sub'), { recursive: true });
  writeFileSync(path.join(folder, 'c.txt'), 'c');
  writeFileSync(path.join(folder, 'a.txt'), 'a');
  writeFileSync(path.join(folder, 'empty.txt'), '');
  writeFileSync(path.join(folder, 'b-sub', 'inner.md'), '# x');
  assert.deepEqual((await folderFiles(folder)).map(file => path.relative(folder, file)), ['a.txt', path.join('b-sub', 'inner.md'), 'c.txt', 'empty.txt']);
  await assert.rejects(folderFiles(folder, 2), (error: unknown) => error instanceof WorkforceError && error.code === 'bad_request');

  const uploaded: string[] = [];
  const upload = async (file: string) => { uploaded.push(path.basename(file)); return { id: 'f'.repeat(64), name: path.basename(file), mime: 'text/plain', size: 1, createdAt: 0 }; };
  const refs = await pickAndUpload('folder', { showOpenDialog: async () => ({ canceled: false, filePaths: [folder] }), upload });
  assert.equal(refs.length, 3);
  assert.deepEqual(uploaded, ['a.txt', 'inner.md', 'c.txt']);
  assert.deepEqual(await pickAndUpload('files', { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), upload }), []);
  const tooMany = Array.from({ length: PICK_LIMIT + 1 }, (_, i) => path.join(folder, `${i}.txt`));
  await assert.rejects(pickAndUpload('files', { showOpenDialog: async () => ({ canceled: false, filePaths: tooMany }), upload }));
  assert.deepEqual(dialogOptions('folder').properties, ['openDirectory']);
  assert.ok(dialogOptions('images').filters?.[0].extensions.includes('png'));
});

function updatesHarness(overrides: Partial<DesktopUpdatesDeps> = {}) {
  const order: string[] = [];
  const states: UpdateState[] = [];
  let runtimeReady = true;
  const deps: DesktopUpdatesDeps = {
    updater: inactiveUpdater(),
    packaged: true, enabled: true, platform: 'win32', arch: 'x64', version: '0.2.0',
    autoDownload: () => true, beta: () => false,
    renderer: { rendererReady: true, prepareRestart: async () => { order.push('drafts'); return true; } },
    idleSeconds: () => 600,
    runtime: {
      readiness: async () => ({ ready: runtimeReady, personBusy: false }),
      prepareRestart: async cancel => { order.push(cancel ? 'resume' : 'pause'); },
      stop: async () => { order.push('stop'); runtimeReady = false; },
      start: () => { order.push('start'); runtimeReady = true; },
    },
    publish: state => { states.push(state); },
    setTimer: () => 0,
    clearTimer: () => {},
    ...overrides,
  };
  return { deps, order, states };
}

/** An updater whose download completes immediately and whose installer start is recorded. */
function readyUpdater(onInstall: () => void): Updater {
  const listeners = new Map<string, (value: unknown) => void>();
  return {
    ...inactiveUpdater(),
    on: (event, listener) => { listeners.set(event, listener); },
    checkForUpdates: async () => { listeners.get('update-available')?.({ version: '0.3.0' }); return null; },
    downloadUpdate: async () => { listeners.get('update-downloaded')?.({ version: '0.3.0' }); return null; },
    quitAndInstall: () => onInstall(),
  };
}

test('update install drains in order and only then starts the installer', async () => {
  let installed = false;
  const h = updatesHarness();
  const updates = new DesktopUpdates({ ...h.deps, updater: readyUpdater(() => { h.order.push('install'); installed = true; }) });
  await updates.service.check();
  assert.equal(updates.state().status, 'downloaded');
  await updates.service.install(false);
  assert.ok(installed);
  assert.deepEqual(h.order, ['drafts', 'pause', 'stop', 'install']);
  assert.equal(updates.phase, 'drained', 'quit after the installer must not drain again');
  updates.dispose();
});

test('an asynchronous installer error restarts the actual drained runtime wiring', async () => {
  const fake = fakeUpdater();
  const h = updatesHarness({ updater: fake.updater });
  const updates = new DesktopUpdates(h.deps);
  await updates.service.check();
  await updates.service.install(false);
  assert.equal(updates.phase, 'drained');
  fake.emit('error', Object.assign(new Error('installer refused'), { code: 'EACCES' }));
  assert.deepEqual(h.order, ['drafts', 'pause', 'stop', 'start']);
  assert.equal(updates.phase, 'active');
  assert.equal(updates.state().status, 'downloaded');
  assert.equal(updates.state().failure, 'restart');
  const q = stopHarness(tmp, { updates });
  const voice = new VoiceHold();
  voice.setLive(true);
  q.stop.beforeUpdate(); // BaseUpdater emits this immediately before its queued app.quit
  assert.equal(voice.close(q.stop.closing()), 'hide', 'a failed attempt never releases the call');
  q.stop.beforeQuit(q.event);
  q.stop.requestStop('update', 'stale helper');
  assert.deepEqual(q.calls, ['defer'], 'neither the queued nor the late helper quit stops the resumed app');
  assert.equal(q.writes(), 0);
  assert.equal(q.lines.includes('stale helper'), false);
  assert.equal(voice.close(q.stop.closing()), 'hide');
  assert.equal(voice.setLive(false), true, 'the waiting close still works');
  q.stop.beforeQuit(q.event);
  await q.done;
  assert.equal(q.marks.by, 'person', 'only the failed update was vetoed');
});

test('native installs can close windows first; failure before quit restores the voice hold', async () => {
  const fake = fakeUpdater();
  const updates = new DesktopUpdates(updatesHarness({ updater: fake.updater }).deps);
  await updates.service.check();
  await updates.service.install(false);
  const q = stopHarness(tmp, { updates });
  q.stop.beforeUpdate();
  assert.equal(q.stop.closing(), true);
  fake.emit('error', new Error('installer failed'));
  q.stop.beforeQuit(q.event);
  assert.equal(q.stop.closing(), false);
  assert.equal(q.writes(), 0);
  updates.dispose();
});

test('a refused draft flush aborts before anything stops; a cancelled automatic restart resumes', async () => {
  const refusing = updatesHarness({ renderer: { rendererReady: true, prepareRestart: async () => false } });
  const updates = new DesktopUpdates({ ...refusing.deps, updater: readyUpdater(() => refusing.order.push('install')) });
  await updates.service.check();
  await assert.rejects(updates.service.install(false));
  assert.deepEqual(refusing.order, [], 'nothing was paused or stopped');
  assert.equal(updates.state().status, 'downloaded', 'the download stays; a click retries');
  assert.ok(updates.state().message);
  updates.dispose();

  // Automatic install: after draining, the gate closes (the user came back) → everything resumes.
  let idle = 600;
  const h = updatesHarness({ idleSeconds: () => idle });
  const auto = new DesktopUpdates({ ...h.deps, updater: readyUpdater(() => h.order.push('install')) });
  await auto.service.check();
  h.deps.renderer.prepareRestart = async () => { h.order.push('drafts'); idle = 0; return true; };
  await auto.service.install(true);
  assert.deepEqual(h.order, ['drafts', 'pause', 'stop', 'start']);
  assert.equal(auto.state().status, 'downloaded');
  assert.equal(auto.phase, 'active');
  auto.dispose();
});


test('repeated quits have one mark, drain, helper and deadline; the final quit goes through', async () => {
  const dir = path.join(tmp, 'person');
  const q = stopHarness(dir);
  q.stop.beforeQuit(q.event);
  q.stop.requestStop('system');
  q.stop.beforeQuit(q.event);
  assert.deepEqual(readRunState(dir), { state: 'quit', by: 'person', at: 1 });
  await q.done;
  assert.equal(q.writes(), 1);
  assert.deepEqual(q.calls, ['defer', 'commit', 'disable-gpu-process-crash-limit', 'defer', 'drafts', 'quit', 'stop', 'helper', 'power', 'tray', 'due:person', 'finished']);
  assert.deepEqual(q.timers.map(t => t.ms), [10_000]);
  q.timers[0].fn();
  assert.equal(q.calls.at(-1), 'exit');
});

test('one deadline limits the child, never a race that finishes while the child still drains', async () => {
  const child = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<number>();
  const q = stopHarness(tmp, {
    bye: async () => { q.at(15_000); return { sleeper: true }; },
    stopRuntime: ms => { entered.resolve(ms); return child.promise; },
  });
  q.stop.requestStop();
  assert.equal(await entered.promise, 5000);
  q.at(20_001);
  q.stop.beforeQuit(q.event);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(q.timers.length, 0);
  assert.ok(!q.calls.includes('finished'));
  child.resolve();
  await q.done;
  assert.deepEqual(q.calls.slice(-4), ['helper', 'power', 'tray', 'finished']);
  assert.deepEqual(q.timers.map(t => t.ms), [1], 'no fresh 10 seconds after the deadline');
});

test('failure does not skip cleanup or authorize hard exit or a wake helper', async () => {
  for (const failed of ['drafts', 'runtime']) {
    const q = stopHarness(tmp, {
      cleanup: [() => { throw new Error('cleanup'); }],
      flushDrafts: async () => failed !== 'drafts',
      bye: async () => ({ sleeper: failed === 'runtime' }),
      stopRuntime: async () => { if (failed === 'runtime') throw new Error('runtime'); },
    });
    q.stop.requestStop();
    await q.done;
    assert.ok(q.lines.some(line => line.includes('cleanup')));
    assert.equal(q.timers.length, 0);
    assert.ok(!q.calls.includes('helper'));
    assert.deepEqual(q.calls.slice(-4), ['power', 'tray', 'due:person', 'finished']);
  }
});

test('a drained update attests only its own attempt synchronously and never drains twice', async () => {
  for (const native of [true, false]) {
    const q = stopHarness(tmp, { updates: { phase: 'drained', commitQuit() {} } });
    if (native) { q.stop.beforeUpdate(); q.stop.beforeQuit(q.event); }
    else q.stop.requestStop('update', 'current attempt');
    q.stop.requestStop('update', 'late attempt');
    assert.equal(q.lines.includes('current attempt'), !native);
    assert.ok(!q.lines.includes('late attempt'));
    assert.equal(q.marks.by, 'update');
    await q.done;
    assert.equal(q.writes(), 1);
    assert.ok(!q.calls.includes('drafts') && !q.calls.includes('stop') && !q.calls.includes('helper'));
    assert.deepEqual(q.calls.slice(-4), ['power', 'tray', 'due:update', 'finished']);
    assert.deepEqual(q.timers.map(t => t.ms), [10_000]);
  }
});

test('only the install\'s own quit of a drained company counts as one for the install', async () => {
  for (const [source, forInstall] of [['person', false], ['system', false], ['update', true]] as const) {
    const seen: boolean[] = [];
    const q = stopHarness(tmp, { updates: { phase: 'drained', commitQuit(install) { seen.push(install); } } });
    q.stop.requestStop(source);
    await q.done;
    assert.deepEqual(seen, [forInstall], source);
  }
  const seen: boolean[] = [];
  const q = stopHarness(tmp, { updates: { phase: 'drained', commitQuit(install) { seen.push(install); } } });
  q.stop.beforeUpdate(); // the library's own installer, when the helper could not start
  q.stop.beforeQuit(q.event);
  await q.done;
  assert.deepEqual(seen, [true], 'the fallback install');
});

test('one update phase: active → paused → drained → committed; one drain, no rollback after the commit', async () => {
  const fake = fakeUpdater();
  const seen: string[] = [];
  const h = updatesHarness({ updater: fake.updater });
  const updates = new DesktopUpdates({ ...h.deps, runtime: { ...h.deps.runtime, stop: async () => { seen.push(updates.phase); h.order.push('stop'); } } });
  assert.equal(updates.phase, 'active');
  await updates.service.check();
  await updates.service.install(false);
  assert.deepEqual(seen, ['paused'], 'the runtime stops while paused');
  assert.equal(updates.phase, 'drained');
  const q = stopHarness(path.join(tmp, 'phase'), { updates });
  q.stop.requestStop('update', 'helper ready');
  assert.equal(updates.phase, 'committed');
  q.stop.beforeUpdate(); // the native quit that follows is consumed by the running stop, not a second one
  q.stop.beforeQuit(q.event);
  fake.emit('error', new Error('late installer error'));
  await q.done;
  assert.equal(q.marks.by, 'update');
  assert.deepEqual(h.order, ['drafts', 'pause', 'stop'], 'drained once; no resume, no second drain');
  assert.ok(!q.calls.includes('drafts') && !q.calls.includes('stop'), 'the quit did not drain again');
  assert.equal(q.writes(), 1);
});
