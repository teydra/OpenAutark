// 22.4.7 (11.12.2026): the start-error boxes are pages in an ordinary window, never native boxes: on a Mac any native
// box makes AppKit cancel a Dock / osascript quit (src/main/box-in-window.ts, index.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { askInWindow, boxHeight, failStart, noticeBox, specPage, tellInWindow, type BoxWindow, type NoticeStart } from '../../../src/main/box-in-window.ts';

function fakeWindow() {
  const listeners: Record<string, (...args: never[]) => void> = {};
  let url = '';
  let destroyed = false;
  const window: BoxWindow = {
    loadURL: async (address) => { url = address; },
    once: (event, listener) => { listeners[event] = listener; },
    on: (event, listener) => { listeners[event] = listener; },
    show: () => {},
    close: () => { if (!destroyed) { destroyed = true; listeners.closed?.(); } },
    isDestroyed: () => destroyed,
    webContents: { on: (event, listener) => { listeners[event] = listener as never; } },
  };
  return {
    window,
    page: () => decodeURIComponent(url.slice(url.indexOf(',') + 1)),
    navigate: (to: string) => (listeners['will-navigate'] as (event: { preventDefault(): void }, url: string) => void)({ preventDefault: () => {} }, to),
    close: () => window.close(),
    closed: () => destroyed,
  };
}

function fakeStart(overrides: Partial<NoticeStart> = {}) {
  const calls: string[] = [];
  const boxes = fakeWindow();
  let quit: () => void = () => {};
  const start: NoticeStart = {
    whenReady: async () => { calls.push('ready'); },
    ask: (box) => { calls.push('ask ' + box.message); return askInWindow(boxes.window, box); },
    exit: (code) => { calls.push('exit ' + code); },
    onQuit: (listener) => { quit = listener; },
    ...overrides,
  };
  return { start, calls, boxes, quit: () => quit() };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

test('the source never opens a native box: no dialog.showMessageBox or showErrorBox anywhere in src/main', () => {
  const dir = new URL('../../../src/main/', import.meta.url);
  const files = readdirSync(dir, { recursive: true }).map(String).filter(file => file.endsWith('.ts'));
  assert.ok(files.includes('window.ts') && files.includes('index.ts'));
  const native = files.filter(file => file !== 'broker-consent.ts') // Windows only: no Dock there
    .filter(file => /dialog\.(showMessageBox|showErrorBox)\w*\(/.test(readFileSync(new URL(file, dir), 'utf8')));
  assert.deepEqual(native, []);
});

test('a click answers and closes the window – in a running app nothing else would (the old-data notice stayed up)', async () => {
  const w = fakeWindow();
  const asked = askInWindow(w.window, { message: 'The window stopped working', detail: 'x', buttons: ['Try again', 'Close window'], defaultId: 0, cancelId: 1 });
  assert.equal(w.closed(), false);
  w.navigate('https://autark.invalid/pick/0');
  assert.equal(await asked, 0, 'the click, not the close that follows it');
  assert.equal(w.closed(), true);
  w.navigate('https://autark.invalid/pick/1'); // a late second click changes nothing
  assert.equal(await asked, 0);
});

test('a notice is a one-button page; its button, Escape or closing the window answers', async () => {
  const box = noticeBox('Could not start fresh', 'Something <b>failed</b>.\n\nSecond line.');
  const page = specPage(box);
  assert.match(page, /<h1>Could not start fresh<\/h1>/);
  assert.match(page, /&lt;b&gt;failed&lt;\/b&gt;/, 'the text is escaped');
  assert.equal((page.match(/<button/g) ?? []).length, 1);
  assert.match(page, /e\.key==='Escape'\)location\.href='[^']+0'/);
  const w = fakeWindow();
  const asked = askInWindow(w.window, box);
  w.navigate('https://autark.invalid/pick/7'); // an index outside the box answers as cancel
  assert.equal(await asked, 0);
  assert.ok(boxHeight(box) >= 150 && boxHeight(noticeBox('x', 'y'.repeat(5000))) <= 520);
});

test('a start that failed shows the notice in a window once ready, and the process ends with 1 when it is answered', async () => {
  const t = fakeStart();
  const done = failStart(t.start, 'Could not start', 'No database.');
  await tick();
  assert.deepEqual(t.calls, ['ready', 'ask Could not start']);
  assert.match(t.boxes.page(), /No database\./);
  t.boxes.navigate('https://autark.invalid/pick/0');
  await done;
  assert.deepEqual(t.calls, ['ready', 'ask Could not start', 'exit 1']);
});

test('a Dock or osascript quit while the start-error box shows ends the process at once, once', async () => {
  const t = fakeStart();
  const done = failStart(t.start, 'Could not start', 'No database.');
  await tick();
  t.quit();
  assert.deepEqual(t.calls, ['ready', 'ask Could not start', 'exit 1']);
  t.boxes.close(); // the window closing after the quit changes nothing
  await done;
  assert.deepEqual(t.calls, ['ready', 'ask Could not start', 'exit 1']);
});

test('a window that cannot be made still ends the process', async () => {
  const t = fakeStart({ ask: async () => { throw new Error('no display'); } });
  await failStart(t.start, 'Could not start', 'x');
  assert.deepEqual(t.calls, ['ready', 'exit 1']);
  const late = fakeStart({ whenReady: async () => { throw new Error('never ready'); } });
  await failStart(late.start, 'Could not start', 'x');
  assert.deepEqual(late.calls, ['exit 1']);
});

test('a notice after a start that worked waits for ready, never ends the app and swallows a failing window', async () => {
  const t = fakeStart();
  const done = tellInWindow(t.start, 'Could not bring back your old data', 'Left it where it is.');
  await tick();
  assert.deepEqual(t.calls, ['ready', 'ask Could not bring back your old data']);
  t.boxes.close();
  await done;
  assert.ok(!t.calls.some((call) => call.startsWith('exit')));
  await tellInWindow(fakeStart({ ask: async () => { throw new Error('no display'); } }).start, 'x', 'y');
});
