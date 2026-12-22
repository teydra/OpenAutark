// The hidden window behind an agent's picture in a call (src/main/picture-window.ts): it may capture exactly the source that is being
// shown just then, two at once come one after the other, a failed first one leaves no window, and a file is read by its own URL only.
// Owns: these assertions only. Never: a real window or capture (fakes; the real ones: test/ui/agent-picture-window.test.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PictureWindows, type PictureWindowDeps } from '../../../src/main/picture-window.ts';

type Shown = { shown: string; file?: { url: string } };

function setup() {
  /** The page's shows in the order it got them; each ends when the test says so. */
  const shows: Array<{ shown: string; url?: string; capture(): string | undefined; done(answer: { width: number; height: number } | { error: string }): void }> = [];
  const windows: Array<{ destroyed: boolean }> = [];
  let grant: ((request: unknown, answer: (streams: { video?: { name: string } }) => void) => void) | undefined;
  let serve: ((request: Request) => Response | Promise<Response>) | undefined;
  const session = {
    setPermissionRequestHandler: () => undefined, setPermissionCheckHandler: () => undefined, setDevicePermissionHandler: () => undefined,
    setDisplayMediaRequestHandler: (handler: typeof grant) => { grant = handler; },
    webRequest: { onBeforeRequest: () => undefined }, protocol: { handle: (_scheme: string, handler: typeof serve) => { serve = handler; } },
  };
  class FakeWindow {
    destroyed = false;
    private readonly closed: Array<() => void> = [];
    readonly webContents = {
      mainFrame: {}, setAudioMuted: () => undefined, on: () => undefined, setWindowOpenHandler: () => undefined,
      executeJavaScript: (code: string) => new Promise((resolve) => {
        const { shown, file } = JSON.parse(/autarkPicture\.show\((.*)\) }; } catch/s.exec(code)![1]) as Shown;
        const capture = () => { let got: string | undefined; grant!({ frame: this.webContents.mainFrame }, ({ video }) => { got = video?.name; }); return got; };
        shows.push({ shown, url: file?.url, capture, done: (answer) => resolve('error' in answer ? answer : { value: answer }) });
      }),
    };
    constructor() { windows.push(this); }
    once(_event: string, gone: () => void) { this.closed.push(gone); }
    loadURL = async () => undefined;
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; for (const gone of this.closed) gone(); }
  }
  const made = new PictureWindows({
    BrowserWindow: FakeWindow, fromPartition: () => session, pictureScript: () => '', screens: () => [],
    getSources: async () => ['Budget', 'Letters'].map((name) => ({ id: name, name, display_id: '' })),
  } as unknown as PictureWindowDeps);
  const show = (source: { window: string } | { file: string }) => made.ask({ id: 'one', do: 'show', source: 'file' in source ? { file: source.file, mime: 'image/png', name: 'plan.png' } : { choice: source } });
  const asked = async (count: number) => { while (shows.length < count) await new Promise((next) => setImmediate(next)); return shows[count - 1]; };
  return { made, shows, windows, show, asked, get: (url: string) => serve!(new Request(url)) };
}

test('two sources at once: the second waits, and each may capture its own window and nothing after it', async (t) => {
  const f = setup();
  t.after(() => f.made.dispose());
  const first = f.show({ window: 'Budget' });
  (await f.asked(1)).done({ width: 800, height: 600 });
  assert.deepEqual(await first, { shown: 'the window "Budget" (800×600)' });

  const both = [f.show({ window: 'Letters' }), f.show({ window: 'Budget' })];
  const letters = await f.asked(2);
  await new Promise((next) => setTimeout(next, 20));
  assert.equal(f.shows.length, 2, 'one at a time');
  assert.equal(letters.capture(), 'Letters');
  letters.done({ width: 300, height: 200 });
  const budget = await f.asked(3);
  assert.equal(budget.capture(), 'Budget');
  budget.done({ width: 800, height: 600 });
  assert.deepEqual((await Promise.all(both)).map(({ shown }) => shown), ['the window "Letters" (300×200)', 'the window "Budget" (800×600)']);
  assert.equal(budget.capture(), undefined, 'once it is shown nothing more may be captured');
  assert.equal(f.windows.length, 1);
});

test('a first source that cannot be shown leaves no window, a later one leaves what was shown', async (t) => {
  const f = setup();
  t.after(() => f.made.dispose());
  const failed = f.show({ window: 'Budget' });
  (await f.asked(1)).done({ error: 'no frame came' });
  await assert.rejects(failed, /This could not be shown: no frame came/);
  assert.equal(f.windows[0].destroyed, true);

  const good = f.show({ window: 'Budget' });
  (await f.asked(2)).done({ width: 800, height: 600 });
  await good;
  const next = f.show({ window: 'Letters' });
  (await f.asked(3)).done({ error: 'no frame came' });
  await assert.rejects(next);
  assert.equal(f.windows[1].destroyed, false);
});

test('when the runtime exits every picture ends at once, and the next runtime can show again', async (t) => {
  const f = setup();
  t.after(() => f.made.dispose());
  const first = f.show({ window: 'Budget' });
  (await f.asked(1)).done({ width: 800, height: 600 });
  await first;
  f.made.dispose();
  assert.equal(f.windows[0].destroyed, true);
  assert.deepEqual(await f.made.ask({ id: 'one', do: 'news' }), { over: 'closed' });
  const again = f.show({ window: 'Budget' });
  (await f.asked(2)).done({ width: 800, height: 600 });
  await again;
  assert.deepEqual(f.windows.map(({ destroyed }) => destroyed), [true, false]);
});

test('only the file shown now is served, by its own address', async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'picture-window-'));
  const f = setup();
  t.after(() => { f.made.dispose(); rmSync(dir, { recursive: true, force: true }); });
  const file = (name: string) => { const at = path.join(dir, name); writeFileSync(at, name); return at; };
  const first = f.show({ file: file('first') });
  const one = await f.asked(1);
  assert.equal(await (await f.get(one.url!)).text(), 'first');
  one.done({ width: 8, height: 8 });
  await first;
  const second = f.show({ file: file('second') });
  const two = await f.asked(2);
  assert.equal(await (await f.get(two.url!)).text(), 'second');
  assert.equal((await f.get(one.url!)).status, 404, 'the last one is not read any more');
  two.done({ width: 8, height: 8 });
  await second;
});
