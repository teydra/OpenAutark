// The Tasks page's one field: what Give takes, whose time counts, which files stand under it. TaskInput and LineExtras run as
// Preact virtual nodes over a hook-state array (no DOM), with the real line signals and the real LineSync; the PC's door,
// the file pick and the microphone are stood in. How a line is kept and sent: line-sync.test.ts.

import './line-rig.ts'; // first: a page that has storage
import { test } from 'node:test';
import { transformSync } from '../../../scripts/esbuild-api.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { h, Fragment } from 'preact';
import { addLine } from '../../../src/runtime/tasks/line.ts';
import { lineTodosOf } from '../../../src/shared/model/task-line.ts';
import { fieldTake, takeFieldWords } from '../../../src/ui/chat/composer/field-words.ts';
import * as localFiles from '../../../src/ui/lib/local-files.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { LineSync } from '../../../src/ui/tasks/line-sync.ts';
import * as page from '../../../src/ui/tasks/page-state.ts';
import { joinSaid } from '../../../src/ui/tasks/when-text.ts';

const NOW = Date.parse('2026-03-26T06:00Z');
const ZONE = 'UTC';
const line = page.lineOf('main');
let ids = 0;
const sync = new LineSync({ line, scope: 'owner', kv: null, open: () => true, id: () => `give${++ids}`, zone: () => ZONE });
await sync.begin();

let state: unknown[] = [];
let index = 0;
const hooks = {
  useState(value: unknown) {
    const i = index++;
    if (!(i in state)) state[i] = typeof value === 'function' ? (value as () => unknown)() : value;
    return [state[i], (v: unknown) => { state[i] = typeof v === 'function' ? (v as (old: unknown) => unknown)(state[i]) : v; }];
  },
  useRef(v: unknown) { return (hooks.useState({ current: v }) as [unknown])[0]; },
  useLayoutEffect() {}, useEffect() {},
};
let recording = false;
let toasts = 0;
let picked: File[] = [];
/** What holdChip does with a chip that cannot be read: it asks the field to let go of it. */
const drops = new Map<string, () => boolean>();
const stub: Record<string, unknown> = {
  'preact/hooks': hooks, '../lib/ui.tsx': { Icon: () => null },
  '../lib/store.ts': { todoClock: { value: NOW }, isMobile: { value: false }, agentName: (id: string) => id },
  '../lib/day-store.ts': { dayZone: { value: ZONE } }, '../lib/field/MicCell.tsx': {}, '../lib/field/auto-height.ts': {},
  '../chat/composer/PlusCancel.tsx': { PlusCancel: () => null }, '../chat/composer/take-targets.ts': {},
  '../lib/field/pick-files.ts': { pickFiles: async () => picked }, '../lib/platform.ts': { bridge: null },
  '../lib/toasts.ts': { toastError: () => { toasts += 1; } },
  '../lib/local-files.ts': {
    ...localFiles,
    stageFile(file: File) { if (file.name === 'too-large') throw new Error('too large'); return localFiles.stageFile(file); },
    holdChip: async ({ name }: { name: string }, drop: () => boolean) => { drops.set(name, drop); },
  },
  './line-sync.ts': { activeLineSync: () => sync }, './line-takes.ts': { lineSounds: async () => ({ files: [] }) }, './page-state.ts': page,
  './use-dictation.ts': { useFieldDictation: (key: string) => ({ transcribing: recording, settle: () => takeFieldWords(key) }) },
};
function component(file: string): Record<string, any> {
  const path = resolve(import.meta.dirname, '../../../src/ui/tasks', `${file}.tsx`);
  const req = createRequire(path);
  const out = { exports: {} as Record<string, unknown> };
  const code = transformSync(readFileSync(path, 'utf8'), { loader: 'tsx', format: 'cjs', target: 'es2022', jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Fragment' }).code;
  Function('module', 'exports', 'require', 'h', 'Fragment', code)(out, out.exports, (id: string) => stub[id] ?? req(id), h, Fragment);
  return out.exports;
}
const extras = (stub['./LineExtras.tsx'] = component('LineExtras')) as Record<string, any>;
const { TaskInput } = component('TaskInput');

interface Node { type?: unknown; props: Record<string, any> }
function nodes(n: any): Node[] {
  if (Array.isArray(n)) return n.flatMap(nodes);
  return n?.props ? [n, ...nodes(n.props.children)] : [];
}
const turn = () => new Promise((r) => setTimeout(r, 5));
const form = (scope: page.PageScope = 'main') => { index = 0; return TaskInput({ scope }); };
const field = () => nodes(form()).find((n) => n.type === 'textarea')!;
const type = (value: string) => field().props.onInput({ currentTarget: { value } });
const free = () => !nodes(form()).find((n) => n.props.label === 'Give')!.props.disabled;
const give = () => { if (free()) form().props.onSubmit({ preventDefault() {} }); };
const start = (text = '') => { state = []; recording = false; toasts = 0; page.clearLine(line); type(text); };
const names = () => line.files.peek().map((file) => file.name);
/** The PC's door: every text it got. */
function door(answer: () => Promise<unknown> = async () => ({ tasks: [], failed: [] })) {
  const got: string[] = [];
  (rpc as any).call = (_: string, params: { text: string }) => { got.push(params.text); return answer(); };
  return got;
}

test('given twice while the dictated words are on their way, and from the side pane too: sent once, "Book train"', async () => {
  start('Book');
  const got = door();
  const words = Promise.withResolvers<string>();
  recording = true;
  const heard = fieldTake('tasks:main', words.promise, () => {});
  give(); await turn(); give();
  const main = state;
  state = []; form('pane').props.onSubmit({ preventDefault() {} }); // the pane shows the same line with hooks of its own
  state = main;
  words.resolve('train'); await heard; await turn();
  assert.deepEqual(got, ['Book train']);
  assert.equal(line.giving.peek(), false);
});

test('the field is free at once, while the task is still on its way; an empty one gives nothing and stays free', async () => {
  start('First');
  const slow = Promise.withResolvers<unknown>();
  const got = door(() => slow.promise);
  give(); await turn();
  assert.equal(line.text.peek(), '');
  type('Next');
  slow.resolve({ tasks: [], failed: [] }); await turn();
  assert.equal(line.text.peek(), 'Next');
  start('');
  form().props.onSubmit({ preventDefault() {} }); await turn();
  type('Then'); give(); await turn();
  assert.deepEqual(got, ['First', 'Then']);
});

test('dictating after Shift+Enter keeps the line break: two tasks, not one', () => {
  assert.equal(joinSaid('Call Anna\n', 'Buy milk'), 'Call Anna\nBuy milk');
  assert.equal(joinSaid('Call Anna\r\n', 'Buy milk'), 'Call Anna\r\nBuy milk');
  assert.equal(joinSaid('Call Anna\n  ', 'Buy milk'), 'Call Anna\n  Buy milk');
  assert.equal(joinSaid('Call Anna ', ' about the offer'), 'Call Anna about the offer');
  assert.equal(joinSaid('\n', 'said'), 'said');
});

// ---- the time

const todos = () => lineTodosOf(line.text.peek(), NOW, ZONE, line.choice.peek());
const timed = () => todos().map((todo) => todo.at !== undefined);
const useTime = (at: number) => nodes(form()).filter((n) => n.props.title === 'Use this time')[at]!.props.onClick();
const chipX = () => nodes(form()).find((n) => n.props.title === 'Remove the time');
/** tasks.addLine over a task store that fails the writes whose number (from 0) is in `fail`. */
function failWrites(...fail: number[]) {
  let count = 0;
  (rpc as any).call = async (_: string, params: unknown) => addLine({
    clock: { now: () => NOW }, settings: { get: () => ({ profile: { timezone: ZONE } }) }, db: { get() {} }, org: { list: () => [] },
    tasks: { get() {}, create(task: object) { if (fail.includes(count++)) throw new Error('write failed'); return { ...task, id: `t${count}`, steps: [], status: 'open', rev: 1 }; } },
  } as any, params as any, 'human');
}

test('a line that failed comes back with its time: used, dropped or picked as it was', async () => {
  for (const [text, choose, want] of [
    ['Call 09:00\nShop', () => {}, true],
    ['Call 09:00\nShop', () => chipX()!.props.onClick(), false],
    ['Call tomorrow\nShop', () => useTime(0), true],
  ] as const) {
    start(text); choose();
    failWrites(0); give(); await turn();
    assert.equal(line.text.peek(), text.split('\n')[0]);
    assert.deepEqual(timed(), [want], text);
  }
});

test('lines that left renumber the repeated phrase: the picked third 09:00 stays on Shop', async () => {
  start('Done 09:00\nCall 09:00\nShop 09:00');
  useTime(2);
  failWrites(1, 2); give(); await turn();
  assert.equal(line.text.peek(), 'Call 09:00\nShop 09:00');
  assert.deepEqual(timed(), [false, true]);
});

test('a picked line that is deleted leaves the one clock time left in use, until its × drops it', () => {
  start('Pay 09:00\nShop 10:00');
  useTime(0);
  assert.deepEqual(timed(), [true, false]);
  type('Shop 10:00');
  assert.deepEqual(timed(), [true]);
  chipX()!.props.onClick();
  assert.deepEqual(timed(), [false]);
});

test('a line inserted above keeps the picked second 09:00 on Shop', () => {
  start('Call 09:00\nShop 09:00');
  useTime(1);
  type('Pay 09:00\nCall 09:00\nShop 09:00');
  assert.deepEqual(todos().filter((todo) => todo.at !== undefined).map((todo) => todo.title), ['Shop']);
});

// ---- the files

const file = (name: string, mime = 'application/pdf') => new File(['bytes'], name, { type: mime });
const pick = async (...list: File[]) => {
  picked = list;
  nodes(extras.LinePlus({ line, mic: {}, onBusy() {} })).find((n) => n.props.label === 'Add files')!.props.onClick();
  await turn();
};
const event = (key: 'clipboardData' | 'dataTransfer', ...list: File[]) => {
  const e = { [key]: { files: list, types: list.length ? ['Files'] : ['text/plain'] }, prevented: false, preventDefault() { e.prevented = true; } };
  return e as { prevented: boolean };
};

test('picked files stand at once, in order; one that is too large adds nothing, one that cannot be read goes again, the words stay', async () => {
  start('Send');
  await pick(file('one')); await pick(file('too-large'), file('two'));
  assert.deepEqual([names(), toasts], [['one', 'two'], 1]);
  assert.equal(drops.get('one')!(), true);
  assert.deepEqual([line.text.peek(), names()], ['Send', ['two']]);
  assert.equal(drops.get('one')!(), false, 'gone already: nothing to say');
});

test('a pasted picture and dropped files go with the line, and may go without words; plain text stays the field\'s', () => {
  start();
  const paste = event('clipboardData', file('image.png', 'image/png'));
  field().props.onPaste(paste);
  assert.equal(paste.prevented, true, 'the picture does not land in the text');
  assert.equal(free(), true, 'only the picture is enough');
  const over = event('dataTransfer', file('a.png', 'image/png'));
  form().props.onDragOver(over);
  assert.equal(over.prevented, true, 'the field accepts the drop');
  assert.match(form().props.class, /drag-over/);
  form().props.onDrop(event('dataTransfer', file('a.png', 'image/png'), file('notes.txt', 'text/plain')));
  assert.doesNotMatch(form().props.class, /drag-over/);
  assert.deepEqual(names(), ['image.png', 'a.png', 'notes.txt']);
  const [pasted, dragged] = [event('clipboardData'), event('dataTransfer')];
  field().props.onPaste(pasted); form().props.onDrop(dragged);
  assert.deepEqual([pasted.prevented, dragged.prevented, names().length], [false, false, 3]);
});

test('a recording in the line has "Transcribe again", a picture has not, and neither where nothing can hear', () => {
  start();
  const on = (fileId: string, mime: string) => ({ fileId, name: fileId, mime, size: 1 });
  line.files.value = [on('take', 'audio/wav'), on('shot', 'image/png')];
  const heard: string[] = [];
  const chips = (again?: (recording: { fileId: string }) => void) => nodes(extras.FileChips({ line, busy: 0, again })).filter((n) => n.props.file)
    .map((n) => nodes((n.type as (props: unknown) => unknown)(n.props)).find((part) => part.props['aria-label'] === 'Transcribe again'));
  const [take, shot] = chips((recording) => heard.push(recording.fileId));
  take!.props.onClick();
  assert.deepEqual([heard, shot], [['take'], undefined]);
  assert.deepEqual(chips(), [undefined, undefined]);
  start();
});
