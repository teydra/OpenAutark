// 3.4.43 (09.12.2026): after the Mac key copy finishes unsuccessfully, the recovery box always ends the process,
// and the next start runs the copy again on the untouched original item (src/main/mac-keyring-copy.ts, keyring-name.ts).
// A signed Mac saw the old box stay open after its one button, and a folder holding only the marker went aside before the copy.
import '../db/synthetic-replacement.ts';
import { unchanged, windows } from '../db/replacement-refusal.ts';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { askInWindow, type BoxWindow } from '../../../src/main/box-in-window.ts';
import { awaitMacKeyringCopy, DENIED_BOX, deniedBox, deniedPage, guideOrigin, keychainDenied, waitingPage, type CopyResult, type DeniedStart } from '../../../src/main/mac-keyring-copy.ts';
import { KEYRING_MARKER, finishKeyringCopy, mayCopyKeyring, readMarker } from '../../../src/main/keyring-name.ts';
import { moveAsideOldProfile } from '../../../src/main/old-profile.ts';
import { OLD_FOLDER, OLD_PROFILE_FILE } from '../../../src/shared/model/old-profile.ts';

const root = mkdtempSync(path.join(os.tmpdir(), 'wf-mac-copy-'));
after(() => rmSync(root, { recursive: true, force: true }));
let counter = 0;

function fakeStart(answer: Promise<number> | number, overrides: Partial<DeniedStart> = {}) {
  const calls: string[] = [];
  let quitListener: (() => void) | undefined;
  const start: DeniedStart = {
    whenReady: async () => { calls.push('ready'); },
    ask: async () => { calls.push('ask'); return answer; },
    markQuit: () => { calls.push('mark'); },
    relaunch: () => { calls.push('relaunch'); },
    exit: (code) => { calls.push(`exit ${code}`); },
    onQuit: (listener) => { quitListener = listener; },
    ...overrides,
  };
  return { start, calls, quit: () => quitListener?.() };
}

/** A fake Electron app on a folder; `keys` stands for the login keychain (service name → key bytes). */
function fakeApp(dir: string) {
  const calls: string[] = [];
  return {
    calls, isPackaged: true, whenReady: () => new Promise<void>(() => {}),
    getName: () => 'Autark',
    setName: (name: string) => { calls.push(`setName ${name}`); },
    getPath: (_name: 'userData') => dir,
    setPath: (_name: 'userData', value: string) => { calls.push(`setPath ${value}`); },
  };
}

test('Quit Autark ends the process at once and marks the quit; it never starts the app again', async () => {
  const { start, calls } = fakeStart(1);
  assert.equal(await keychainDenied(start), 'quit');
  assert.deepEqual(calls, ['ready', 'ask', 'mark', 'exit 0']);
});

test('Try again (the default button) starts the app anew, then ends this process', async () => {
  const { start, calls } = fakeStart(DENIED_BOX.defaultId);
  assert.equal(await keychainDenied(start), 'again');
  assert.deepEqual(calls, ['ready', 'ask', 'mark', 'relaunch', 'exit 0']);
  assert.equal(DENIED_BOX.buttons[DENIED_BOX.defaultId], 'Try again');
  assert.equal(DENIED_BOX.buttons[DENIED_BOX.cancelId], 'Quit Autark', 'Escape quits');
});

test('a quit from the menu or the Dock while the box shows ends the process too, once', async () => {
  let answer: (index: number) => void = () => {};
  const { start, calls, quit } = fakeStart(new Promise<number>((resolve) => { answer = resolve; }));
  const result = keychainDenied(start);
  await new Promise((resolve) => setImmediate(resolve));
  quit();
  assert.deepEqual(calls, ['ready', 'ask', 'mark', 'exit 0']);
  answer(0); // a late click after the quit changes nothing
  assert.equal(await result, 'quit');
  assert.deepEqual(calls, ['ready', 'ask', 'mark', 'exit 0']);
});

test('a run state that cannot be written, a failing box or relaunch still ends the process', async () => {
  for (const overrides of [
    { markQuit: () => { throw new Error('ENOSPC'); } },
    { ask: async () => { throw new Error('no display'); } },
    { relaunch: () => { throw new Error('no bundle'); } },
  ] satisfies Partial<DeniedStart>[]) {
    const { start, calls } = fakeStart(0, overrides);
    await keychainDenied(start);
    assert.equal(calls.at(-1), 'exit 0');
  }
});

test('the box tells what to do: Try again, the Mac password twice, Allow or Don’t Allow', () => {
  assert.match(DENIED_BOX.detail, /original key were not changed/);
  assert.match(DENIED_BOX.detail, /Click Try again.*may ask twice.*Don’t Allow to cancel/);
  assert.doesNotMatch(DENIED_BOX.detail, /Always Allow|Immer/, 'Allow, never Always Allow: the helper is not added to the item\'s trusted apps');
});

/** A fake BrowserWindow: `navigate` is the page leaving for an address, `close` the person closing the window. */
function fakeWindow() {
  const listeners: Record<string, (...args: never[]) => void> = {};
  let url = '';
  let shown = false;
  let destroyed = false;
  const window: BoxWindow = {
    loadURL: async (address) => { url = address; },
    once: (event, listener) => { listeners[event] = listener; },
    on: (event, listener) => { listeners[event] = listener; },
    show: () => { shown = true; },
    close: () => { if (!destroyed) { destroyed = true; listeners.closed?.(); } },
    isDestroyed: () => destroyed,
    webContents: { on: (event, listener) => { listeners[event] = listener as never; } },
  };
  return {
    window,
    page: () => decodeURIComponent(url.slice(url.indexOf(',') + 1)),
    shown: () => shown,
    ready: () => (listeners['ready-to-show'] as () => void)(),
    navigate: (to: string) => {
      let stopped = false;
      (listeners['will-navigate'] as (event: { preventDefault(): void }, url: string) => void)({ preventDefault: () => { stopped = true; } }, to);
      return stopped;
    },
    close: () => window.close(),
  };
}

test('the box is a page in an ordinary window (a native box made macOS refuse Dock quits): its buttons answer, closing quits', async () => {
  const pick = (page: string, label: string) => page.match(new RegExp(`location\\.href='([^']+)'">${label}<`))![1]!;
  const tryAgain = fakeWindow();
  const asked = askInWindow(tryAgain.window, deniedBox());
  assert.equal(tryAgain.shown(), false, 'no empty window before the page is drawn');
  tryAgain.ready();
  assert.ok(tryAgain.shown());
  const page = tryAgain.page();
  assert.match(page, /Autark could not get its storage key from Keychain\./);
  assert.doesNotMatch(page, /within 2 minutes/);
  assert.equal(tryAgain.navigate('https://example.com/'), true, 'the page never leaves');
  assert.equal(tryAgain.navigate(pick(page, 'Try again')), true);
  assert.equal(await asked, DENIED_BOX.defaultId);

  const quit = fakeWindow();
  const askedQuit = askInWindow(quit.window, deniedBox());
  quit.navigate(pick(quit.page(), 'Quit Autark'));
  assert.equal(await askedQuit, DENIED_BOX.cancelId);

  const closed = fakeWindow();
  const askedClosed = askInWindow(closed.window, deniedBox());
  closed.close();
  assert.equal(await askedClosed, DENIED_BOX.cancelId);
  assert.match(deniedPage(), /e\.key==='Escape'\)location\.href='[^']+1'/, 'Escape is Quit');
});

function pendingCopy(acceptCopy = () => true) {
  let resolve!: (result: CopyResult) => void;
  const helper = new Promise<CopyResult>(done => { resolve = done; });
  let quit!: () => void, reopen!: () => void, timer!: () => void;
  const calls: string[] = [];
  const settled = awaitMacKeyringCopy({
    copy: () => { calls.push('copy'); return helper; },
    explain: () => { calls.push('explain'); },
    acceptCopy: () => { calls.push('commit'); return acceptCopy(); },
    watch: (onQuit, onOpen) => { quit = onQuit; reopen = onOpen; return () => { calls.push('unwatch'); }; },
    later: show => { timer = show; return () => { calls.push('cancel timer'); }; },
  });
  return { calls, resolve, settled, quit, reopen, timer };
}

test('a concurrent request has only Quit and cannot trigger Try again', async () => {
  const box = fakeWindow();
  const result = askInWindow(box.window, deniedBox('busy'));
  assert.match(deniedPage('busy'), /Another Autark window/);
  assert.doesNotMatch(deniedPage('busy'), /Try again/);
  box.navigate('https://autark.invalid/pick/0');
  assert.equal(await result, DENIED_BOX.cancelId);
});

test('allow after the help timer: repeated opens only explain, then the original request completes', async () => {
  const p = pendingCopy();
  p.timer();
  p.reopen();
  p.reopen();
  assert.deepEqual(p.calls, ['copy', 'explain', 'explain', 'explain']);
  assert.doesNotMatch(waitingPage(), /Try again|<button/);
  assert.match(waitingPage(), /click Allow to continue or Don’t Allow to cancel/);
  p.resolve('copied');
  assert.equal(await p.settled, 'migrated');
  assert.deepEqual(p.calls, ['copy', 'explain', 'explain', 'explain', 'cancel timer', 'unwatch', 'commit']);
});

test('an open before the help timer (macOS activate on first launch) shows no guide', async () => {
  const p = pendingCopy();
  p.reopen();
  assert.deepEqual(p.calls, ['copy']);
  p.timer();
  p.reopen();
  assert.deepEqual(p.calls, ['copy', 'explain', 'explain']);
  p.resolve('failed');
  assert.equal(await p.settled, 'failed');
});

test('quit while the request is live waits for macOS; denial never commits the marker', async () => {
  const p = pendingCopy();
  p.quit();
  p.quit();
  assert.deepEqual(p.calls, ['copy', 'explain', 'explain']);
  p.resolve('failed');
  assert.equal(await p.settled, 'quit');
  assert.deepEqual(p.calls, ['copy', 'explain', 'explain', 'cancel timer', 'unwatch']);
});

test('Allow after a quit request records the copy, but does not relaunch', async () => {
  const p = pendingCopy();
  p.quit();
  p.resolve('copied');
  assert.equal(await p.settled, 'quit');
  assert.ok(p.calls.includes('commit'));
});

test('only a clean pre-read conflict permits startup under the legacy name', async () => {
  for (const result of ['conflict', 'busy', 'failed'] as const) {
    const p = pendingCopy();
    p.resolve(result);
    assert.equal(await p.settled, result);
    assert.ok(!p.calls.includes('commit'));
  }
  const changedMarker = pendingCopy(() => false);
  changedMarker.resolve('copied');
  assert.equal(await changedMarker.settled, 'failed');
});

test('real profile: a refused copy changes nothing, and the next start copies the original key – no replacement', async () => {
  counter += 1;
  const parent = path.join(root, `real${counter}`);
  const data = path.join(parent, 'Autark');
  mkdirSync(data, { recursive: true });
  const db = new DatabaseSync(path.join(data, 'workforce.db'));
  db.exec(`CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO meta VALUES ('schema', '200');`);
  db.close();
  writeFileSync(path.join(data, KEYRING_MARKER), OLD_FOLDER);
  const before = readdirSync(data).sort();
  const keys = new Map([[`${OLD_FOLDER} Safe Storage`, 'original-key']]);

  // First start: the person cancels.
  assert.equal(moveAsideOldProfile({ dataDir: data, version: '0.3.44' }).kind, 'none');
  assert.equal(mayCopyKeyring(fakeApp(data), 'darwin'), true);
  const denied = pendingCopy(() => finishKeyringCopy(data));
  denied.resolve('failed');
  assert.equal(await denied.settled, 'failed');
  assert.deepEqual(readdirSync(data).sort(), before, 'nothing moved, nothing written');
  assert.deepEqual([...keys.keys()], [`${OLD_FOLDER} Safe Storage`], 'the original item alone, untouched');

  // Start again: the copy runs again and takes the very same bytes.
  assert.equal(moveAsideOldProfile({ dataDir: data, version: '0.3.44' }).kind, 'none');
  const retry = pendingCopy(() => finishKeyringCopy(data));
  keys.set('Autark Safe Storage', keys.get(`${OLD_FOLDER} Safe Storage`)!);
  retry.resolve('copied');
  assert.equal(await retry.settled, 'migrated');
  assert.equal(keys.get('Autark Safe Storage'), 'original-key');
  assert.equal(keys.get(`${OLD_FOLDER} Safe Storage`), 'original-key');
  assert.equal(readMarker(data), null);
  assert.ok(existsSync(path.join(data, 'workforce.db')));
});

test('marker-only test folder beside the old name\'s data: it stays where it is, so the copy still runs on it', () => {
  counter += 1;
  const parent = path.join(root, `marker${counter}`);
  const old = path.join(parent, OLD_FOLDER);
  mkdirSync(old, { recursive: true });
  const db = new DatabaseSync(path.join(old, 'workforce.db'));
  db.exec(`CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO meta VALUES ('schema', '89');`);
  db.close();
  const data = path.join(parent, 'Autark');
  mkdirSync(data);
  writeFileSync(path.join(data, KEYRING_MARKER), OLD_FOLDER);
  writeFileSync(path.join(data, 'Local State'), '{}'); // Electron's own entries stay with their keyring too
  writeFileSync(path.join(data, '.DS_Store'), ''); // Finder writes it as soon as someone opens the folder

  const check = windows && unchanged(parent);
  const moved = moveAsideOldProfile({ dataDir: data, version: '0.3.44' });
  if (check) {
    assert.deepEqual(moved, { kind: 'held' });
    check();
  } else {
    assert.equal(moved.kind, 'moved');
    assert.equal(moved.kind === 'moved' && moved.aside, undefined, 'no "Autark-old-…" folder');
  }
  assert.deepEqual(readdirSync(parent).sort(), ['.Autark.workforce-lock', `.${OLD_FOLDER}.workforce-lock`, 'Autark', OLD_FOLDER]);
  assert.equal(readMarker(data), OLD_FOLDER, 'the marker is still in place before the copy');
  assert.equal(existsSync(path.join(data, OLD_PROFILE_FILE)), !windows);
  assert.ok(mayCopyKeyring(fakeApp(data), 'darwin'), 'the preserved marker selects the copy');
  assert.ok(finishKeyringCopy(data));

  // A repair start's leftovers beside the marker still go aside, as before.
  counter += 1;
  const parent2 = path.join(root, `marker${counter}`);
  mkdirSync(path.join(parent2, OLD_FOLDER), { recursive: true });
  const db2 = new DatabaseSync(path.join(parent2, OLD_FOLDER, 'workforce.db'));
  db2.exec(`CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO meta VALUES ('schema', '89');`);
  db2.close();
  const data2 = path.join(parent2, 'Autark');
  mkdirSync(data2);
  writeFileSync(path.join(data2, KEYRING_MARKER), OLD_FOLDER);
  writeFileSync(path.join(data2, 'boot.json'), '{}');
  const check2 = windows && unchanged(parent2);
  const moved2 = moveAsideOldProfile({ dataDir: data2, version: '0.3.44' });
  if (check2) {
    assert.deepEqual(moved2, { kind: 'held' });
    return check2();
  }
  assert.ok(moved2.kind === 'moved' && moved2.aside);
});

// 3.4.51 (10.12.2026): the signed Mac showed the waiting guide centred right under macOS's password window. Measured there:
// the prompt is centred across, about 460 × 220 points, its top at ~21 % of the screen height.
test('the waiting guide sits below macOS\'s password window on every common Mac screen', () => {
  const guide = { width: 520, height: 208 }; // 180 content + title bar
  for (const [width, height] of [[1280, 800], [1440, 900], [1512, 982], [1728, 1117], [1920, 1080], [2560, 1440]] as const) {
    const area = { x: 0, y: 25, width, height: height - 25 - 70 }; // menu bar and Dock
    const prompt = { x: (width - 460) / 2, y: Math.round(height * 0.21), width: 460, height: 220 };
    const at = guideOrigin(area, guide.width, guide.height);
    assert.ok(at.y >= prompt.y + prompt.height, `${width}×${height}: guide top ${at.y} under the prompt's bottom ${prompt.y + prompt.height}`);
    assert.ok(at.y + guide.height <= area.y + area.height, `${width}×${height}: guide leaves the work area`);
    assert.ok(at.x >= area.x && at.x + guide.width <= area.x + area.width, `${width}×${height}: guide off screen across`);
  }
});

test('a tiny work area keeps the guide inside it', () => {
  assert.deepEqual(guideOrigin({ x: 100, y: 30, width: 600, height: 300 }, 520, 208), { x: 140, y: 122 });
});
