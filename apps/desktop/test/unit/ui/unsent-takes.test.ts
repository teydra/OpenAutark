// F07 unsent takes in IndexedDB (pwa/takes.ts) against a small in-memory IndexedDB: a saved take
// comes back for "Resume unsent recording", dropping it removes it, and nothing else does: no age, no
// size, no full device (24.12.2026; a take above the size cap or without room waits in memory and says
// so), and writes run in order so a quick Retake never races the save before it. The real useRecorder
// never records over a take that still waits. recordTake (recorder.ts) with a fake MediaRecorder: a
// widget that leaves mid-recording still stores the take (and a mount right after waits for it),
// a discard mid-take stores nothing, and a take counts from the recorder's late 'start' event. A take has its own id, even
// in the same millisecond. Retake drops the old one only once the new one is stored. What the phone's camera app brings back
// after the page changed is not lost: a recording waits for its author, a photo goes to the Composer.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import type { StoredTake } from '../../../src/ui/pwa/takes.ts';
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
    delete(key: string) { if (!track.failed) data.delete(key); },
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
  plugins: [{ name: 'shared-ts', setup(on) {
    on.onResolve({ filter: /\.ts$/ }, (from) => ({ path: pathToFileURL(path.resolve(from.resolveDir, from.path)).href, external: true }));
  } }],
});
registerHooks({ load: (url, context, next) => (url === slotUrl.href ? { format: 'module', shortCircuit: true, source: built.outputFiles[0].text } : next(url, context)) });

const { TAKE_MAX_BYTES, dropTake, loadTake, newTake, saveTake, whyUnkept } = await import('../../../src/ui/pwa/takes.ts');
const { dismissToast, toasts } = await import('../../../src/ui/lib/toasts.ts');
const { conversations } = await import('../../../src/ui/lib/store.ts');
conversations.value = [
  'ch_h6', 'ch_slot_switch', 'ch_camera_true', 'ch_camera_false', 'ch_camera_pc', 'ch_camera_left',
  'ch_camera_again', 'ch_camera_full', 'ch_camera_retake_pc', 'ch_photo_nothing changed',
  'ch_photo_another person came', 'ch_photo_the chat was left',
].map((id) => ({ id, chatRef: `ref/${id}`, members: [] })) as never;
const { useRecordSlot } = await import('../../../src/ui/chat/composer/RecordBar.tsx');
const { endUnsaved, leftMidTake, recordTake, unsentTake, useRecorder } = await import('../../../src/ui/blocks/ui/recorder.ts');

const take = (text: string, at = Date.now()) => newTake(new Blob([text], { type: 'audio/webm' }), 'audio/webm', 3, at);
const legacy = (text: string, at: number) => ({ blob: new Blob([text]), mime: 'audio/webm', seconds: 3, at });
/** The person sends or discards the take they are offered. */
const dropOffered = async (key: string) => { const next = await loadTake(key); if (next) await dropTake(key, next); };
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
  const ended = new Promise<StoredTake>((resolve) => {
    recordTake(asRecorder(recorder), { key, type: 'video/webm', now: options.now, onEnd: resolve });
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
  await dropTake('task_1', stored);
  assert.equal(await loadTake('task_1'), undefined);
  assert.equal(await loadTake('task_unknown'), undefined);
});

test('a take waits until it is sent or dropped, however old it is (24.12.2026)', async () => {
  const year = 365 * 24 * 60 * 60 * 1000;
  data.set('take:old', legacy('the only copy', Date.now() - year));
  data.set('take:undated', { ...legacy('no time', 0), at: undefined });
  await saveTake('task_2', take('fresh'));
  assert.equal(await (await loadTake('old'))?.blob.text(), 'the only copy', 'offered a year later');
  assert.ok(data.has('take:undated') && data.has('take:task_2'), 'saving and loading another take deletes none');
  for (const key of ['old', 'undated', 'task_2']) await dropOffered(key);
  assert.deepEqual([...data.keys()].filter((key) => key.startsWith('take:')), []);
});

test('a save followed at once by a drop ends dropped (writes run in order)', async () => {
  const first = take('first', 1);
  const saving = saveTake('task_3', first);
  const dropping = dropTake('task_3', first);
  await Promise.all([saving, dropping]);
  assert.equal(await loadTake('task_3'), undefined);
  await saveTake('task_3', take('again', 2));
  await dropOffered('task_3');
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
    await dropTake('task_4', next); // sent …
    await dropTake('task_4', next); // … and the bar closes: only the take that was offered goes
  }
  assert.deepEqual(offered, ['third', 'first', 'second']);
  assert.equal(await (await loadTake('task_40'))?.blob.text(), 'another draft');
  await dropOffered('task_40');
  assert.deepEqual([...data.keys()].filter((key) => key.startsWith('take')), []);
});

test('two windows on one chat: sending the first take leaves the one the other window recorded after it', async () => {
  const a = take('from window A', 1);
  await saveTake('task_w1', a);
  await saveTake('task_w1', take('from window B', 2)); // A still holds its own
  await dropTake('task_w1', a); // A sends it
  assert.deepEqual(rows('task_w1'), ['take:task_w1'], 'the sent one is not kept as an older one');
  assert.equal(await (await loadTake('task_w1'))?.blob.text(), 'from window B', 'the unsent one is offered');
  await saveTake('task_w1', take('A again', 3));
  await dropOffered('task_w1'); // A sends the newer one: B's stepped aside for it
  assert.equal(await (await loadTake('task_w1'))?.blob.text(), 'from window B');
  await dropOffered('task_w1');
  assert.deepEqual(rows('task_w1'), []);
});

test('three windows stop at the same instant: sending either displaced take leaves the others alone', async () => {
  const key = 'task_equal';
  const a = take('A', 7), b = take('B', 7), c = take('C', 7);
  assert.equal(new Set([a.id, b.id, c.id]).size, 3);
  await Promise.all([saveTake(key, a), saveTake(key, b), saveTake(key, c)]);
  assert.equal(rows(key).length, 3);
  await dropTake(key, b);
  await dropTake(key, b); // a late reset from the same window
  assert.equal((await loadTake(key))?.id, c.id);
  await dropTake(key, c);
  assert.equal((await loadTake(key))?.id, a.id);
  await dropTake(key, a);
  assert.deepEqual(rows(key), []);
});

test('legacy time-only rows still resume, but a legacy drop cannot delete a new recording at the same time', async () => {
  const key = 'task_legacy', old = legacy('before the update', 9);
  data.set('take:' + key, old);
  const fresh = take('after it', 9);
  await saveTake(key, fresh);
  assert.ok(data.has('take-older:task_legacy|9'));
  await dropTake(key, old);
  assert.equal((await loadTake(key))?.id, fresh.id);
  await dropTake(key, fresh);
  assert.deepEqual(rows(key), []);
});

test('Retake in a second window replaces only its displaced original, and only on commit', async () => {
  const key = 'task_replace';
  const old = take('original', 5), other = take('other', 5), next = take('retaken', 5);
  await saveTake(key, old);
  await saveTake(key, other);
  const before = rows(key);
  full = true;
  try { assert.match(await saveTake(key, next, old) ?? '', /no room/); } finally { full = false; }
  assert.deepEqual(rows(key), before, 'failed replacement kept both stored takes');
  assert.equal((await loadTake(key))?.id, next.id, 'the replacement still waits in memory');
  await saveTake(key, next, old);
  assert.equal(whyUnkept(key, next), null);
  await dropTake(key, next);
  assert.equal((await loadTake(key))?.id, other.id);
  await dropTake(key, other);
  assert.deepEqual(rows(key), []);
});

test('a take another window stores while an older one is looked for stays', async () => {
  data.set('take-older:task_w2|1', legacy('older', 1));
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
  const first = take('first', 1), second = take('second', 1), third = take('third', 3);
  full = true;
  assert.match(await saveTake('task_m', first) ?? '', /no room/);
  assert.match(await saveTake('task_m', second) ?? '', /no room/);
  full = false;
  assert.equal(await saveTake('task_m', third), null, 'room again: this one is stored');
  assert.deepEqual([first, second, third].map((item) => whyUnkept('task_m', item) !== null), [true, true, false]);
  const offered: string[] = [];
  for (let next = await loadTake('task_m'); next && offered.length < 9; next = await loadTake('task_m')) {
    offered.push(await next.blob.text());
    await dropTake('task_m', next);
  }
  assert.deepEqual(offered, ['third', 'second', 'first']);
});

test('an empty blob is not offered', async () => {
  await saveTake('task_5', take(''));
  assert.equal(await loadTake('task_5'), undefined);
});

test('a take above the size cap is not copied: it waits in memory, says so and leaves the older take alone', async () => {
  const small = take('small', 1);
  await saveTake('task_6', small);
  assert.equal(whyUnkept('task_6', small), null);
  const large = newTake({ size: TAKE_MAX_BYTES + 1 } as Blob, 'video/mp4', 3600, 2);
  await saveTake('task_6', large, small);
  assert.match(whyUnkept('task_6', large) ?? '', /too large .* until Autark closes/);
  assert.equal(await (data.get('take:task_6') as ReturnType<typeof take>).blob.text(), 'small', 'what was stored stays');
  assert.equal(await loadTake('task_6'), large, 'the newest take is the one offered');
  await dropTake('task_6', large);
  await dropTake('task_6', large);
  assert.equal(whyUnkept('task_6', large), null);
  assert.equal(await (await loadTake('task_6'))?.blob.text(), 'small', 'sent: the older one, never sent, is offered next');
  await dropTake('task_6', small);
  assert.equal(await loadTake('task_6'), undefined, 'nothing is left');
});

test('a device without room deletes no older take: the new one waits in memory and says so', async () => {
  data.set('take:older', take('older', 0));
  const waiting = take('no room for me', 1);
  full = true;
  await saveTake('task_7', waiting);
  full = false;
  assert.match(whyUnkept('task_7', waiting) ?? '', /no room .* until Autark closes/);
  assert.equal(await (await loadTake('task_7'))?.blob.text(), 'no room for me');
  assert.equal(await (await loadTake('older'))?.blob.text(), 'older');
  await saveTake('task_7', waiting); // the same one again, with room now
  assert.equal(whyUnkept('task_7', waiting), null);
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
    recordTake(asRecorder(recorder), { key: 'task_r5', type: 'video/webm', now: () => clock, onStart: () => { starts++; }, onEnd: ({ seconds }) => resolve(seconds) });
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

test('Retake keeps the previous take until a non-empty replacement commits', async () => {
  const first = recording('task_r3', { now: () => 1 });
  first.recorder.chunk('take one ');
  first.recorder.stop();
  const old = await first.ended;
  const second = fakeRecorder();
  const saved = recordTake(asRecorder(second), { key: 'task_r3', replaces: old, type: 'video/webm', onEnd: () => undefined });
  second.chunk('take two ');
  assert.equal((await loadTake('task_r3'))?.id, old.id, 'the first is recoverable while recording');
  second.stop();
  await saved;
  assert.equal(await (await loadTake('task_r3'))!.blob.text(), 'take two tail', 'only the new take is kept');
  await dropOffered('task_r3');
  assert.equal(await loadTake('task_r3'), undefined);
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
  await dropTake('task_r5', offered);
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
/** A chat that opens reads its draft and its takes from this device, however long its storage takes. */
const until = async (done: () => boolean) => { for (let i = 0; i < 50 && !done(); i++) await settle(); };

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
    await dropOffered('task_h3');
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
    await dropOffered('task_h4');
  });
});

test('Retake with the phone\'s camera app: the old take goes as the new file comes in, and is not offered after it', async () => {
  const old = take('old video', 1);
  await saveTake('task_h5', old);
  await withCamera(async (page) => {
    page.mount('task_h5'); // the new bar: the camera app's file is its take
    await page.rec().takeFile(new File(['new video'], 'VID_2.mp4'), old);
    await settle();
    assert.equal(await page.rec().take?.blob.text(), 'new video');
    assert.deepEqual(rows('task_h5'), ['take:task_h5'], 'the old one does not wait behind it');
    page.rec().reset(); // attached
    await settle();
    assert.equal(await loadTake('task_h5'), undefined, 'and does not come back');
  });
});

test('a picked Retake cannot lose the previous take during metadata loading or when storage fails', async () => {
  const key = 'task_replace_file', old = take('original');
  await saveTake(key, old);
  await withCamera(async (page) => {
    page.mount(key);
    await settle();
    page.rec().resume();
    await settle();
    assert.equal(page.rec().take?.id, old.id);
    const video = { onloadedmetadata: () => {}, duration: 7, removeAttribute() {}, load() {} };
    Object.assign(document, { createElement: () => video });
    const picking = page.rec().takeFile(new File(['replacement'], 'video.mp4', { type: 'video/mp4' }));
    assert.equal((await loadTake(key))?.id, old.id, 'a quit during metadata still leaves the original on disk');
    full = true;
    try {
      video.onloadedmetadata();
      await picking;
      await settle();
      assert.match(page.rec().unkept ?? '', /no room/);
    } finally { full = false; }
    assert.equal((data.get('take:' + key) as StoredTake).id, old.id, 'a restart still finds the original');
    page.rec().discard();
    assert.equal((await loadTake(key))?.id, old.id, 'discarding the failed replacement leaves it too');
    await dropOffered(key);
  });
});

test('a live Retake leaves the old take on disk until the next Stop commits', async () => {
  const key = 'task_replace_live', old = take('original');
  await saveTake(key, old);
  await withCamera(async (page) => {
    page.mount(key);
    await settle();
    page.rec().resume();
    await settle();
    await page.rec().retake();
    assert.equal((await loadTake(key))?.id, old.id);
    page.rec().start();
    page.rec().stop();
    await settle();
    assert.equal(await (await loadTake(key))?.blob.text(), 'new take');
    page.rec().reset();
    assert.equal(await loadTake(key), undefined);
  });
});

test('Retake where the camera app records names the take it replaces; a cancelled camera changes nothing', async () => {
  const old = { ...take('old video', 1), mime: 'video/webm' };
  const { session } = await import('../../../src/ui/lib/session.ts');
  const { recordKey } = await import('../../../src/ui/chat/composer/record-take.ts');
  session.value = { kind: 'device', chatRefs: true, secure: true, allowedMethods: [] };
  const key = recordKey('ch_h6');
  await saveTake(key, old);
  await withCamera(async () => {
    let files: File[] = [];
    const answers = new Map<string, () => void>();
    const input = { setAttribute() {}, addEventListener: (name: string, run: () => void) => { answers.set(name, run); },
      get files() { return files; }, click() { later(() => answers.get(files.length ? 'change' : 'cancel')?.()); } };
    Object.assign(document, { createElement: () => input });
    const root = { childNodes: [] } as unknown as Element;
    let slot!: ReturnType<typeof useRecordSlot>;
    act(() => render(h(function Slot() { slot = useRecordSlot('ch_h6', () => undefined); return null; }, {}), root));
    await until(() => !!slot.bar);
    const before = slot.bar;
    assert.ok(before, 'the unsent take brought its bar back');
    before.props.onCapture(old); // Retake … and the camera is cancelled
    await settle();
    assert.equal(slot.bar?.key, before.key, 'the bar stays');
    assert.deepEqual(rows(key), ['take:' + key], 'and so does its take');
    files = [new File(['new video'], 'VID_2.mp4', { type: 'video/mp4' })];
    before.props.onCapture(old);
    await settle();
    assert.equal(slot.bar?.props.file, files[0]);
    assert.equal(slot.bar?.props.replaces, old, 'the new bar lets the old take go (takeFile)');
    act(() => render(null, root));
  });
  await dropTake(key, old);
});

test('a mounted record slot follows the person as well as the chat', async () => {
  const { loadSession } = await import('../../../src/ui/lib/session.ts');
  const { recordKey } = await import('../../../src/ui/chat/composer/record-take.ts');
  const chat = 'ch_slot_switch';
  const owner = () => loadSession(async () => ({ kind: 'owner', chatRefs: true, secure: true, allowedMethods: [] }));
  await owner();
  const key = recordKey(chat), mine = take('mine', 3);
  await saveTake(key, mine);
  await withCamera(async () => {
    const root = { childNodes: [] } as unknown as Element;
    let slot!: ReturnType<typeof useRecordSlot>;
    const Slot = () => { slot = useRecordSlot(chat, () => undefined); return null; };
    const draw = () => act(() => render(h(Slot, {}), root));
    draw(); await until(() => !!slot.bar);
    assert.ok(slot.bar);
    await loadSession(async () => ({ kind: 'person', chatRefs: true, secure: true, allowedMethods: [], person: { id: 'per_else' } }) as never);
    draw();
    for (let i = 0; i < 10; i++) await settle(); // longer than the look for a take needs
    assert.equal(slot.bar, null);
    assert.equal((await loadTake(key))?.id, mine.id);
    await owner(); draw(); await until(() => !!slot.bar);
    assert.ok(slot.bar);
    act(() => render(null, root));
  });
  await dropTake(key, mine);
});

// ------------------------------------------------------------------ the phone's camera app is open while the page changes

const signIn = async (who: object) => {
  const { loadSession } = await import('../../../src/ui/lib/session.ts');
  await loadSession(async () => ({ chatRefs: true, secure: true, allowedMethods: [], ...who }) as unknown as SessionInfo);
};
const member = (id: string) => signIn({ kind: 'person', person: { id } });

interface CameraApp {
  slot(): ReturnType<typeof useRecordSlot>;
  draw(): void;
  leave(): void;
  /** The person comes back from the camera app with the file. */
  back(): void;
  /** The names of the photos handed to the Composer. */
  photos: string[];
}
/** The record slot of a chat on a phone whose camera app will answer with `file`. */
async function withCameraApp(chat: string, file: File, check: (app: CameraApp) => Promise<void>): Promise<void> {
  const matchMedia = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
  Object.defineProperty(globalThis, 'matchMedia', { configurable: true, value: () => ({ matches: true }) }); // a touch screen
  try {
    await withCamera(async () => {
      let back = () => {};
      const input = { setAttribute() {}, click() {}, files: [file], addEventListener: (name: string, run: () => void) => { if (name === 'change') back = run; } };
      Object.assign(document, { createElement: () => input });
      const root = { childNodes: [] } as unknown as Element, photos: string[] = [];
      let slot!: ReturnType<typeof useRecordSlot>;
      const Slot = () => { slot = useRecordSlot(chat, (files) => { photos.push(...files.map(({ name }) => name)); }); return null; };
      const leave = () => { act(() => render(null, root)); };
      try {
        await check({ slot: () => slot, draw: () => { act(() => render(h(Slot, {}), root)); }, leave, back: () => back(), photos });
      } finally { leave(); }
    });
  } finally {
    if (matchMedia) Object.defineProperty(globalThis, 'matchMedia', matchMedia); else Reflect.deleteProperty(globalThis, 'matchMedia');
  }
}

for (const same of [true, false]) {
  test(`a video of the camera app ${same ? 'goes into the bar while its author is still there' : 'waits for its author when the page changed to another person meanwhile'}`, async () => {
    const { recordKey } = await import('../../../src/ui/chat/composer/record-take.ts');
    const chat = `ch_camera_${same}`, video = new File(['new video'], 'VID_2.mp4', { type: 'video/mp4' });
    await member('per_a');
    const key = recordKey(chat), old = { ...take('old video', 1), mime: 'video/webm' };
    await saveTake(key, old); // it brings the bar back, whose Retake opens the camera app
    await withCameraApp(chat, video, async (app) => {
      app.draw();
      await until(() => !!app.slot().bar);
      app.slot().bar!.props.onCapture(old);
      if (!same) { await member('per_b'); app.draw(); await settle(); }
      app.back();
      if (same) {
        await until(() => app.slot().bar?.props.file === video);
        assert.equal(app.slot().bar?.props.file, video);
        assert.equal((await loadTake(key))?.id, old.id, 'the old take goes only when the bar has the new one');
        return;
      }
      await until(() => (data.get(`take:${key}`) as StoredTake).id !== old.id);
      assert.equal(await (await loadTake(key))?.blob.text(), 'new video');
      assert.deepEqual(rows(key), [`take:${key}`], 'in place of the one it was retaken for');
      assert.equal(app.slot().bar, null, 'the other person sees nothing of it');
      assert.deepEqual([...data.keys()].filter((row) => row.includes('per_b')), []);
    });
    await dropOffered(key);
  });
}

test('a video of the camera app is offered, not attached, when the same chat is open on another PC meanwhile', async () => {
  const { recordKey } = await import('../../../src/ui/chat/composer/record-take.ts');
  await signIn({ kind: 'device', device: 'dev_a' });
  const chat = 'ch_camera_pc', key = recordKey(chat);
  await withCameraApp(chat, new File(['new video'], 'VID_3.mp4', { type: 'video/mp4' }), async (app) => {
    app.draw(); await settle();
    app.slot().actions.recordVideo();
    await settle();
    assert.equal(app.slot().bar, null, 'the camera app is open, not the bar');
    await signIn({ kind: 'device', device: 'dev_b' });
    app.draw(); await settle();
    assert.equal(recordKey(chat), key, 'the same author');
    app.back();
    await until(() => !!app.slot().bar);
    assert.equal(await (await loadTake(key))?.blob.text(), 'new video');
    assert.deepEqual([app.slot().bar?.props.recovered, app.slot().bar?.props.file], [true, undefined], 'Attach is the person\'s click');
  });
  await dropOffered(key);
});

/** A person's recording key for a chat, and what the camera app hands back. */
const keyOf = async (chat: string) => (await import('../../../src/ui/chat/composer/record-take.ts')).recordKey(chat);
const newVideo = () => new File(['new video'], 'VID_9.mp4', { type: 'video/mp4' });

test('a video of the camera app is kept when its chat was left meanwhile, and offered on the next visit', async () => {
  await member('per_a');
  const chat = 'ch_camera_left', key = await keyOf(chat);
  await withCameraApp(chat, newVideo(), async (app) => {
    app.draw(); await settle(); await settle();
    app.slot().actions.recordVideo(); await settle();
    app.leave(); await settle();
    app.back(); await until(() => data.has(`take:${key}`));
    assert.equal(await (data.get(`take:${key}`) as StoredTake | undefined)?.blob.text(), 'new video');
    app.draw(); await until(() => !!app.slot().bar);
    assert.deepEqual([app.slot().bar?.props.recovered, app.slot().bar?.props.file], [true, undefined]);
  });
  assert.equal(rows(key).length, 1);
  await dropOffered(key);
});

test('Retake with the camera app, the chat left and opened again meanwhile: only the new video is kept', async () => {
  await member('per_a');
  const chat = 'ch_camera_again', key = await keyOf(chat), old = { ...take('old video', 1), mime: 'video/webm' };
  await saveTake(key, old);
  await withCameraApp(chat, newVideo(), async (app) => {
    app.draw(); await until(() => !!app.slot().bar);
    app.slot().bar!.props.onCapture(old);
    app.leave(); app.draw(); await until(() => !!app.slot().bar);
    app.back(); await until(() => (data.get(`take:${key}`) as StoredTake).id !== old.id);
    await settle(); await settle();
    assert.deepEqual(rows(key), [`take:${key}`]);
    assert.equal(await (await loadTake(key))?.blob.text(), 'new video');
  });
  await dropOffered(key);
});

test('no room for a video of the camera app while another person is here: it says so, and only its author gets it back', async () => {
  await member('per_a');
  const chat = 'ch_camera_full', key = await keyOf(chat);
  await withCameraApp(chat, newVideo(), async (app) => {
    app.draw(); await settle(); await settle();
    app.slot().actions.recordVideo(); await settle();
    await member('per_b'); app.draw(); await settle();
    full = true;
    try { app.back(); await until(() => toasts.value.some((toast) => /no room/.test(toast.body ?? ''))); await settle(); } finally { full = false; }
    assert.ok(toasts.value.some((toast) => toast.title === 'Recording not saved'));
    for (let i = 0; i < 6; i++) await settle(); // longer than the look for a take needs
    assert.equal(app.slot().bar, null, 'the other person sees nothing of it');
    assert.equal(await loadTake(await keyOf(chat)), undefined);
    await member('per_a'); app.draw(); await until(() => !!app.slot().bar);
    assert.ok(app.slot().bar?.props.recovered);
    assert.equal(app.slot().bar?.props.ownerKey, key);
    assert.equal(await (await loadTake(key))?.blob.text(), 'new video');
  });
  for (const toast of toasts.value) dismissToast(toast.id);
  await dropOffered(key);
});

test('Retake with the camera app, answered on another PC while the old take\'s bar is up: the new video takes its place', async () => {
  await signIn({ kind: 'device', device: 'dev_a' });
  const chat = 'ch_camera_retake_pc', key = await keyOf(chat), old = { ...take('old video', 1), mime: 'video/webm' };
  await saveTake(key, old);
  await withCameraApp(chat, newVideo(), async (app) => {
    app.draw(); await until(() => !!app.slot().bar);
    app.slot().bar!.props.onCapture(old);
    await signIn({ kind: 'device', device: 'dev_b' }); app.draw(); await settle();
    app.back(); await until(() => (data.get(`take:${key}`) as StoredTake).id !== old.id);
    await settle(); await settle();
    assert.deepEqual(rows(key), [`take:${key}`]);
    assert.equal(await (await loadTake(key))?.blob.text(), 'new video');
    assert.equal(app.slot().bar?.props.file, undefined, 'not attached by itself');
  });
  await dropOffered(key);
});

for (const meanwhile of ['nothing changed', 'another person came', 'the chat was left']) {
  test(`a photo of the camera app reaches the Composer, which adds it to its chat or says why not: ${meanwhile}`, async () => {
    await member('per_a');
    await withCameraApp(`ch_photo_${meanwhile}`, new File(['photo'], 'p.jpg', { type: 'image/jpeg' }), async (app) => {
      app.draw(); await settle();
      assert.ok(app.slot().actions.takePhoto, 'this device has a camera app');
      app.slot().actions.takePhoto!();
      if (meanwhile === 'another person came') { await member('per_b'); await settle(); }
      if (meanwhile === 'the chat was left') { app.leave(); await settle(); }
      app.back(); await settle();
      assert.deepEqual(app.photos, ['p.jpg']);
    });
  });
}
