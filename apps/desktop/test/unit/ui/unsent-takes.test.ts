// F07 unsent takes in IndexedDB (pwa/idb.ts) against a small in-memory IndexedDB: a saved take
// comes back for "Resume unsent recording", dropping it removes it, and nothing else does: no age, no
// size, no full device (24.12.2026; a take above the size cap or without room waits in memory and says
// so), and writes run in order so a quick Retake never races the save before it. The real useRecorder
// never records over a take that still waits. recordTake (recorder.ts) with a fake MediaRecorder: a
// widget that leaves mid-recording still stores the take (and a mount right after waits for it),
// a discard mid-take stores nothing, and a take counts from the recorder's late 'start' event. A take goes by when it was
// recorded, so two windows on one chat never drop each other's; a phone's Retake drops the old one once the new file is there.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import type { RecorderLike } from '../../../src/ui/blocks/ui/recorder.ts';
import { build } from '../../../scripts/esbuild-api.mjs';

type Callback = (() => void) | undefined;
interface Request { result?: unknown; onsuccess?: Callback; onerror?: Callback; onupgradeneeded?: Callback }
const data = new Map<string, unknown>();
let created = false;
/** The device has no room left: a write aborts and changes nothing. */
let full = false;
const later = (fn: () => void) => setTimeout(fn, 0);

function objectStore(track: { pending: number; failed: boolean; done: () => void }) {
  return {
    get(key: string) {
      const req: Request = {};
      track.pending++; // a transaction stays open while a request of it is under way
      later(() => { req.result = data.get(key); req.onsuccess?.(); track.pending--; track.done(); });
      return req;
    },
    put(value: unknown, key: string) { if (full) track.failed = true; else data.set(key, value); },
    delete(key: string) { data.delete(key); },
    openCursor(range: { lower: string; upper: string }) {
      const req: Request = {};
      const keys = [...data.keys()].filter((key) => key >= range.lower && key <= range.upper).sort();
      let index = 0;
      track.pending++;
      const step = () => later(() => {
        const key = keys[index++];
        if (key === undefined) { req.result = null; req.onsuccess?.(); track.pending--; track.done(); return; }
        let on = false;
        req.result = { value: data.get(key), delete: () => data.delete(key), continue: () => { on = true; step(); } };
        req.onsuccess?.();
        if (!on) { track.pending--; track.done(); }
      });
      step();
      return req;
    },
  };
}

const fakeDb = {
  createObjectStore() { created = true; },
  close() {},
  transaction() {
    const tx: { oncomplete?: Callback; onabort?: Callback; error?: unknown; objectStore?: unknown } = {};
    const track = { pending: 0, failed: false, done: () => later(() => {
      if (track.pending) return;
      if (!track.failed) { tx.oncomplete?.(); return; }
      tx.error = new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      tx.onabort?.();
    }) };
    tx.objectStore = () => objectStore(track);
    track.done();
    return tx;
  },
};

Object.assign(globalThis, {
  IDBKeyRange: { bound: (lower: string, upper: string) => ({ lower, upper }) },
  indexedDB: {
    open() {
      const req: Request = {};
      later(() => { req.result = fakeDb; if (!created) req.onupgradeneeded?.(); req.onsuccess?.(); });
      return req;
    },
  },
});

// Node strips types from .ts only, so the composer's slot (RecordBar.tsx) is built with its .tsx parts in one piece. Its .ts
// modules stay outside: it shares them with this test.
const slotUrl = new URL('../../../src/ui/chat/composer/RecordBar.tsx', import.meta.url);
const built = await build({
  entryPoints: [fileURLToPath(slotUrl)], bundle: true, write: false, format: 'esm', packages: 'external', jsx: 'automatic', jsxImportSource: 'preact',
  plugins: [{ name: 'shared-ts', setup(on: { onResolve: (at: { filter: RegExp }, run: (from: { path: string; resolveDir: string }) => unknown) => void }) {
    on.onResolve({ filter: /\.ts$/ }, (from) => ({ path: pathToFileURL(path.resolve(from.resolveDir, from.path)).href, external: true }));
  } }],
});
registerHooks({ load: (url, context, next) => (url === slotUrl.href ? { format: 'module', shortCircuit: true, source: built.outputFiles[0].text } : next(url, context)) });

const { TAKE_MAX_BYTES, dropTake, loadTake, saveTake, whyUnkept } = await import('../../../src/ui/pwa/idb.ts');
const { dismissToast, toasts } = await import('../../../src/ui/lib/toasts.ts');
const { useRecordSlot } = await import('../../../src/ui/chat/composer/RecordBar.tsx');
const { endUnsaved, leftMidTake, recordTake, unsentTake, useRecorder } = await import('../../../src/ui/blocks/ui/recorder.ts');

const take = (text: string, at = Date.now()) => ({ blob: new Blob([text], { type: 'audio/webm' }), mime: 'audio/webm', seconds: 3, at });
/** The person sends or discards the take they are offered. */
const dropOffered = async (key: string) => { const next = await loadTake(key); if (next) await dropTake(key, next.at); };
const rows = (key: string) => [...data.keys()].filter((name) => name === `take:${key}` || name.startsWith(`take-older:${key}|`)).sort();

/** A started MediaRecorder: stop() hands over the last chunk, then 'stop' fires – both later, as in browsers. */
function fakeRecorder(tail = 'tail') {
  const recorder = {
    state: 'recording',
    mimeType: 'video/webm',
    ondataavailable: null as ((event: { data: Blob }) => void) | null,
    onstop: null as (() => void) | null,
    stop() {
      if (recorder.state === 'inactive') return;
      recorder.state = 'inactive';
      later(() => { recorder.ondataavailable?.({ data: new Blob([tail]) }); later(() => recorder.onstop?.()); });
    },
    chunk(text: string) { recorder.ondataavailable?.({ data: new Blob([text]) }); },
  };
  return recorder;
}
const asRecorder = (recorder: ReturnType<typeof fakeRecorder>) => recorder as unknown as RecorderLike;

/** recordTake on a fake recorder; `ended` resolves with what onEnd got. */
function recording(key: string, options: { tail?: string; now?: () => number } = {}) {
  const recorder = fakeRecorder(options.tail);
  const ended = new Promise<{ blob: Blob; seconds: number }>((resolve) => {
    recordTake(asRecorder(recorder), { key, type: 'video/webm', now: options.now, onEnd: (blob, _mime, seconds) => resolve({ blob, seconds }) });
  });
  return { recorder, ended };
}

test('a saved take comes back for "Resume unsent recording" until it is dropped', async () => {
  await saveTake('task_1', take('hello'));
  const stored = await loadTake('task_1');
  assert.ok(stored, 'kept under the widget key');
  assert.equal(await stored.blob.text(), 'hello');
  assert.equal(stored.mime, 'audio/webm');
  assert.equal(stored.seconds, 3);
  assert.ok(data.has('take:task_1'), 'stored with the take prefix');
  await dropTake('task_1', stored.at);
  assert.equal(await loadTake('task_1'), undefined);
  assert.equal(await loadTake('task_unknown'), undefined);
});

test('a take waits until it is sent or dropped, however old it is (24.12.2026)', async () => {
  const year = 365 * 24 * 60 * 60 * 1000;
  data.set('take:old', take('the only copy', Date.now() - year));
  data.set('take:undated', { ...take('no time'), at: undefined });
  await saveTake('task_2', take('fresh'));
  assert.equal(await (await loadTake('old'))?.blob.text(), 'the only copy', 'offered a year later');
  assert.ok(data.has('take:undated') && data.has('take:task_2'), 'saving and loading another take deletes none');
  for (const key of ['old', 'undated', 'task_2']) await dropOffered(key);
  assert.deepEqual([...data.keys()].filter((key) => key.startsWith('take:')), []);
});

test('a save followed at once by a drop ends dropped (writes run in order)', async () => {
  const saving = saveTake('task_3', take('first', 1));
  const dropping = dropTake('task_3', 1);
  await Promise.all([saving, dropping]);
  assert.equal(await loadTake('task_3'), undefined);
  await saveTake('task_3', take('again', 2));
  await dropTake('task_3', 2);
  assert.deepEqual([...data.keys()].filter((key) => key.includes('task_3')), []);
});

test('a take saved over one nobody sent (a look that failed, a second window) leaves it: it is offered next', async () => {
  void saveTake('task_4', take('first', 1));
  void saveTake('task_4', take('second', 2));
  await saveTake('task_4', take('third', 3));
  await saveTake('task_40', take('another draft', 1));
  const offered: string[] = [];
  for (let next = await loadTake('task_4'); next && offered.length < 9; next = await loadTake('task_4')) {
    offered.push(await next.blob.text());
    await dropTake('task_4', next.at); // sent …
    await dropTake('task_4', next.at); // … and the bar closes: only the take that was offered goes
  }
  assert.deepEqual(offered, ['third', 'first', 'second']);
  assert.equal(await (await loadTake('task_40'))?.blob.text(), 'another draft');
  await dropTake('task_40', 1);
  assert.deepEqual([...data.keys()].filter((key) => key.startsWith('take')), []);
});

test('two windows on one chat: sending the first take leaves the one the other window recorded after it', async () => {
  await saveTake('task_w1', take('from window A', 1));
  await saveTake('task_w1', take('from window B', 2)); // A still holds its own
  await dropTake('task_w1', 1); // A sends it
  assert.deepEqual(rows('task_w1'), ['take:task_w1'], 'the sent one is not kept as an older one');
  assert.equal(await (await loadTake('task_w1'))?.blob.text(), 'from window B', 'the unsent one is offered');
  await saveTake('task_w1', take('A again', 3));
  await dropTake('task_w1', 3); // A sends the newer one: B's stepped aside for it
  assert.equal(await (await loadTake('task_w1'))?.blob.text(), 'from window B');
  await dropTake('task_w1', 2);
  assert.deepEqual(rows('task_w1'), []);
});

test('a take another window stores while an older one is looked for stays', async () => {
  data.set('take-older:task_w2|1', take('older', 1));
  const looking = loadTake('task_w2');
  const get = Map.prototype.get;
  data.get = function (key: string) { // the look read "nothing there" and the other window stores right after
    const value = get.call(data, key);
    if (key === 'take:task_w2') { Reflect.deleteProperty(data, 'get'); later(() => data.set('take:task_w2', take('from window B', 2))); }
    return value;
  };
  assert.equal(await (await looking)?.blob.text(), 'from window B');
  assert.deepEqual(rows('task_w2'), ['take-older:task_w2|1', 'take:task_w2'], 'both wait');
  await dropOffered('task_w2');
  assert.equal(await (await loadTake('task_w2'))?.blob.text(), 'older');
  await dropOffered('task_w2');
});

test('several takes the device had no room for all wait in memory, each until it is sent or dropped itself', async () => {
  full = true;
  assert.match(await saveTake('task_m', take('first', 1)) ?? '', /no room/);
  assert.match(await saveTake('task_m', take('second', 2)) ?? '', /no room/);
  full = false;
  assert.equal(await saveTake('task_m', take('third', 3)), null, 'room again: this one is stored');
  assert.deepEqual([1, 2, 3].map((at) => whyUnkept('task_m', at) !== null), [true, true, false]);
  const offered: string[] = [];
  for (let next = await loadTake('task_m'); next && offered.length < 9; next = await loadTake('task_m')) {
    offered.push(await next.blob.text());
    await dropTake('task_m', next.at);
  }
  assert.deepEqual(offered, ['third', 'second', 'first']);
});

test('an empty blob is not offered', async () => {
  await saveTake('task_5', { blob: new Blob([]), mime: 'video/webm', seconds: 0, at: Date.now() });
  assert.equal(await loadTake('task_5'), undefined);
});

test('a take above the size cap is not copied: it waits in memory, says so and leaves the older take alone', async () => {
  await saveTake('task_6', take('small', 1));
  assert.equal(whyUnkept('task_6', 1), null);
  const large = { blob: { size: TAKE_MAX_BYTES + 1 } as Blob, mime: 'video/mp4', seconds: 3600, at: 2 };
  await saveTake('task_6', large);
  assert.match(whyUnkept('task_6', 2) ?? '', /too large .* until Autark closes/);
  assert.equal(await (data.get('take:task_6') as ReturnType<typeof take>).blob.text(), 'small', 'what was stored stays');
  assert.equal(await loadTake('task_6'), large, 'the newest take is the one offered');
  await dropTake('task_6', 2);
  await dropTake('task_6', 2);
  assert.equal(whyUnkept('task_6', 2), null);
  assert.equal(await (await loadTake('task_6'))?.blob.text(), 'small', 'sent: the older one, never sent, is offered next');
  await dropTake('task_6', 1);
  assert.equal(await loadTake('task_6'), undefined, 'nothing is left');
});

test('a device without room deletes no older take: the new one waits in memory and says so', async () => {
  data.set('take:older', take('older', 0));
  full = true;
  await saveTake('task_7', take('no room for me', 1));
  full = false;
  assert.match(whyUnkept('task_7', 1) ?? '', /no room .* until Autark closes/);
  assert.equal(await (await loadTake('task_7'))?.blob.text(), 'no room for me');
  assert.equal(await (await loadTake('older'))?.blob.text(), 'older');
  await saveTake('task_7', take('no room for me', 1)); // the same one again, with room now
  assert.equal(whyUnkept('task_7', 1), null);
  assert.deepEqual(rows('task_7'), ['take:task_7']);
  await dropOffered('task_7');
  await dropOffered('older');
});

// ------------------------------------------------------------------ recordTake (recorder.ts)

test('a widget that leaves mid-recording still stores the take for "Resume unsent recording"', async () => {
  let clock = Date.now() - 42_000; // started 42 s ago
  const { recorder, ended } = recording('task_r1', { now: () => clock });
  recorder.chunk('first part ');
  clock += 42_000;
  recorder.stop(); // the widget unmounted: its cleanup stops the recorder (and ignores onEnd)
  const end = await ended;
  assert.equal(end.seconds, 42);
  const stored = await loadTake('task_r1');
  assert.ok(stored, 'kept under the widget key');
  assert.equal(await stored.blob.text(), 'first part tail', 'every chunk up to the stop, the last one included');
  assert.equal(stored.mime, 'video/webm');
  assert.equal(stored.seconds, 42, 'offered as "Unsent recording · 0:42"');
  await dropOffered('task_r1');
});

test("a take counts from the recorder's 'start' event (or its first data where none fires)", async () => {
  let clock = Date.now() - 10_000;
  let starts = 0;
  const recorder = fakeRecorder();
  const ended = new Promise<number>((resolve) => {
    recordTake(asRecorder(recorder), { key: 'task_r5', type: 'video/webm', now: () => clock, onStart: () => { starts++; }, onEnd: (_blob, _mime, seconds) => resolve(seconds) });
  });
  assert.equal(starts, 0, 'Record was clicked, the encoder is still starting: "Starting…"');
  clock += 2_000;
  asRecorder(recorder).onstart?.(new Event('start'));
  recorder.chunk('first part ');
  assert.equal(starts, 1, 'once, at the start event');
  clock += 3_000;
  recorder.stop();
  assert.equal(await ended, 3, 'the two seconds before the start are not part of the take');
  assert.equal(starts, 1);
  await dropOffered('task_r5');

  let fallbackStarts = 0;
  const quiet = fakeRecorder(); // no 'start' event: the first data starts it
  const stored = recordTake(asRecorder(quiet), { key: 'task_r6', type: 'video/webm', onStart: () => { fallbackStarts++; }, onEnd: () => undefined });
  quiet.chunk('');
  assert.equal(fallbackStarts, 0, 'an empty chunk is no data');
  quiet.chunk('data');
  quiet.chunk('more');
  assert.equal(fallbackStarts, 1);
  quiet.stop();
  await stored;
  await dropOffered('task_r6');
});

test('"Discard recording?" mid-take stops the recorder and stores nothing', async () => {
  let ended = false;
  const recorder = fakeRecorder();
  recordTake(asRecorder(recorder), { key: 'task_r2', type: 'video/webm', onEnd: () => { ended = true; } });
  recorder.chunk('half a take');
  endUnsaved(asRecorder(recorder));
  assert.equal(recorder.state, 'inactive', 'the camera/microphone is let go');
  await new Promise((resolve) => setTimeout(resolve, 20)); // the recorder's late chunk and stop event
  assert.equal(ended, false, 'no take comes back to the widget');
  assert.equal(await loadTake('task_r2'), undefined, 'and none is stored');
  assert.doesNotThrow(() => endUnsaved(asRecorder(recorder)), 'a stopped recorder is left alone');
});

test('Retake drops the stored take before the new one is recorded', async () => {
  const first = recording('task_r3', { now: () => 1 });
  first.recorder.chunk('take one ');
  first.recorder.stop();
  await first.ended; // its save is queued
  void dropTake('task_r3', 1); // Retake: the take and its stored copy go, then a fresh preview
  assert.equal(await loadTake('task_r3'), undefined, 'nothing to resume between the takes');
  const second = recording('task_r3');
  second.recorder.chunk('take two ');
  second.recorder.stop();
  await second.ended;
  assert.equal(await (await loadTake('task_r3'))!.blob.text(), 'take two tail', 'only the new take is kept');
  await dropOffered('task_r3');
});

test('an empty recording is handed back but not stored', async () => {
  const { recorder, ended } = recording('task_r4', { tail: '' });
  recorder.stop();
  assert.equal((await ended).blob.size, 0, 'the widget says "Nothing was recorded."');
  assert.equal(await loadTake('task_r4'), undefined);
  assert.ok(!data.has('take:task_r4'));
});

test('a widget mounted right after leaving mid-recording waits for that take to be stored', async () => {
  const recorder = fakeRecorder();
  const stored = recordTake(asRecorder(recorder), { key: 'task_r5', type: 'video/webm', onEnd: () => undefined });
  recorder.chunk('left mid-take ');
  leftMidTake('task_r5', stored); // the old widget's cleanup, before it stops the recorder
  recorder.stop(); // its last chunk and 'stop' come later, as in browsers
  const offered = await unsentTake('task_r5'); // the new widget mounts at once
  assert.ok(offered, '"Resume unsent recording" is offered on this mount, not only the next');
  assert.equal(await offered.blob.text(), 'left mid-take tail');
  await dropTake('task_r5', offered.at);
  assert.equal(await unsentTake('task_r5'), undefined, 'nothing is left once dropped');
});

test('a widget left mid-recording without room for the take says so', async () => {
  toasts.value = [];
  full = true;
  const recorder = fakeRecorder();
  const stored = recordTake(asRecorder(recorder), { key: 'task_r7', type: 'video/webm', onEnd: () => undefined });
  recorder.chunk('left ');
  leftMidTake('task_r7', stored);
  recorder.stop();
  assert.equal(await (await unsentTake('task_r7'))?.blob.text(), 'left tail', 'still offered while Autark is open');
  full = false;
  assert.match(toasts.value.map((toast) => toast.body).join(), /no room/);
  for (const toast of toasts.value) dismissToast(toast.id);
  await dropOffered('task_r7');
});

// ------------------------------------------------------------------ the real useRecorder on preact, its camera faked

class CameraRecorder {
  static isTypeSupported() { return true; }
  state = 'inactive';
  mimeType = 'video/webm';
  onstart: (() => void) | null = null;
  onstop: (() => void) | null = null;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  start() { this.state = 'recording'; this.onstart?.(); }
  stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['new take']) }); this.onstop?.(); }
}

interface Page { mount(key: string): void; leave(): void; rec(): ReturnType<typeof useRecorder>; opened(): number }

/** Runs `check` with a camera; `mount` puts a record widget on the page, `leave` takes it off. */
async function withCamera(check: (page: Page) => Promise<void>): Promise<void> {
  const names = ['navigator', 'document', 'MediaRecorder'] as const;
  const before = names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  const put = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  let opened = 0;
  const track = { stop() {}, addEventListener() {}, getSettings: () => ({}) };
  put('navigator', { userAgent: 'test', maxTouchPoints: 0, mediaDevices: { getUserMedia: async () => {
    opened++;
    return { getTracks: () => [track], getAudioTracks: () => [track], getVideoTracks: () => [track] };
  } } });
  put('document', {});
  put('MediaRecorder', CameraRecorder);
  const root = { childNodes: [] } as unknown as Element;
  let rec!: ReturnType<typeof useRecorder>;
  const leave = () => { act(() => render(null, root)); };
  try {
    await check({
      mount: (key) => { act(() => render(h(function Widget() { rec = useRecorder('video', { draftKey: key }); return null; }, {}), root)); },
      leave, rec: () => rec, opened: () => opened,
    });
  } finally {
    leave();
    for (const [name, value] of before) if (value) Object.defineProperty(globalThis, name, value); else Reflect.deleteProperty(globalThis, name);
  }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

test('Start pressed before the unsent take was found offers that take instead of recording over it', async () => {
  data.set('take:task_h1', take('the only copy', 0));
  await withCamera(async (page) => {
    page.mount('task_h1');
    void page.rec().prepare(); // at once: the store has not answered yet
    await settle();
    assert.deepEqual([page.rec().state, page.opened()], ['idle', 0], 'no camera opens');
    assert.equal(await page.rec().resumable?.blob.text(), 'the only copy');
    page.rec().forget(); // Discard: the person's own word
    await settle();
    assert.ok(!data.has('take:task_h1'));
    await page.rec().prepare();
    await settle();
    assert.deepEqual([page.rec().state, page.opened()], ['ready', 1], 'now it records');
  });
});

test('a file picker opened before the unsent take was found asks first', async () => {
  data.set('take:task_h3', take('the only copy', 0));
  await withCamera(async (page) => {
    page.mount('task_h3');
    assert.equal(await page.rec().waits(), true);
    page.leave();
    await dropTake('task_h3', 0);
    page.mount('task_h3');
    assert.equal(await page.rec().waits(), false);
  });
});

test('a take the device has no room for says so and is offered again on the next visit', async () => {
  await withCamera(async (page) => {
    page.mount('task_h2');
    await settle();
    await page.rec().prepare();
    await settle();
    full = true;
    page.rec().start();
    page.rec().stop();
    await settle();
    full = false;
    assert.equal(page.rec().state, 'recorded');
    assert.match(page.rec().unkept ?? '', /no room/);
    page.leave();
    page.mount('task_h2');
    await settle();
    page.rec().resume();
    await settle();
    assert.equal(await page.rec().take?.blob.text(), 'new take');
    assert.match(page.rec().unkept ?? '', /no room/, 'still true');
    page.rec().reset(); // sent
    await settle();
    assert.equal(page.rec().unkept, null);
    assert.equal(await loadTake('task_h2'), undefined);
  });
});

test('Discard mid-take leaves a take another window stored for the same chat', async () => {
  await withCamera(async (page) => {
    page.mount('task_h4');
    await settle();
    await page.rec().prepare();
    await settle();
    page.rec().start();
    await saveTake('task_h4', take('from window B', 1));
    page.rec().discard();
    await settle();
    assert.equal(await (await loadTake('task_h4'))?.blob.text(), 'from window B');
    await dropTake('task_h4', 1);
  });
});

test('Retake with the phone\'s camera app: the old take goes as the new file comes in, and is not offered after it', async () => {
  await saveTake('task_h5', take('old video', 1));
  await withCamera(async (page) => {
    page.mount('task_h5'); // the new bar: the camera app's file is its take
    await page.rec().takeFile(new File(['new video'], 'VID_2.mp4'), 1);
    await settle();
    assert.equal(await page.rec().take?.blob.text(), 'new video');
    assert.deepEqual(rows('task_h5'), ['take:task_h5'], 'the old one does not wait behind it');
    page.rec().reset(); // attached
    await settle();
    assert.equal(await loadTake('task_h5'), undefined, 'and does not come back');
  });
});

test('Retake where the camera app records names the take it replaces; a cancelled camera changes nothing', async () => {
  await saveTake('compose:ch_h6', { ...take('old video', 1), mime: 'video/webm' });
  await withCamera(async () => {
    let files: File[] = [];
    const answers = new Map<string, () => void>();
    const input = { setAttribute() {}, addEventListener: (name: string, run: () => void) => { answers.set(name, run); },
      get files() { return files; }, click() { later(() => answers.get(files.length ? 'change' : 'cancel')?.()); } };
    Object.assign(document, { createElement: () => input });
    const root = { childNodes: [] } as unknown as Element;
    let slot!: ReturnType<typeof useRecordSlot>;
    act(() => render(h(function Slot() { slot = useRecordSlot('ch_h6', () => undefined); return null; }, {}), root));
    await settle();
    const before = slot.bar;
    assert.ok(before, 'the unsent take brought its bar back');
    before.props.onCapture(1); // Retake … and the camera is cancelled
    await settle();
    assert.equal(slot.bar?.key, before.key, 'the bar stays');
    assert.deepEqual(rows('compose:ch_h6'), ['take:compose:ch_h6'], 'and so does its take');
    files = [new File(['new video'], 'VID_2.mp4', { type: 'video/mp4' })];
    before.props.onCapture(1);
    await settle();
    assert.equal(slot.bar?.props.file, files[0]);
    assert.equal(slot.bar?.props.replaces, 1, 'the new bar lets the old take go (takeFile)');
    act(() => render(null, root));
  });
  await dropTake('compose:ch_h6', 1);
});
