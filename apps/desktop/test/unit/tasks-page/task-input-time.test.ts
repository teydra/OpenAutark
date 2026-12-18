// The Tasks page's field keeps the person's time choice: a line that failed comes back with its time words and its choice, and a
// picked line that is deleted does not switch off the one clock time left. TaskInput runs as Preact virtual nodes over a hook-state
// array (no DOM); the send goes through the real tasks.addLine rule with a task store whose chosen writes fail.


import { test } from '../../helpers/esbuild-gate.ts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { transformSync } from '../../helpers/esbuild-gate.ts';
import { h, Fragment } from 'preact';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import * as actions from '../../../src/ui/tasks/page-actions.ts';
import { addLine } from '../../../src/runtime/tasks/line.ts';
import { lineTodosOf } from '../../../src/shared/model/task-line.ts';
import * as page from '../../../src/ui/tasks/page-state.ts';

const src = resolve(import.meta.dirname, '../../../src');
const turn = () => new Promise((r) => setImmediate(r));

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
let upload!: PromiseWithResolvers<{ name: string; fileId: string }>;
const stub: Record<string, unknown> = {
  'preact/hooks': hooks, '../lib/ui.tsx': { Icon: () => null }, '../lib/store.ts': { todoClock: { value: Date.now() }, isMobile: { value: false } },
  '../lib/day-store.ts': { dayZone: { value: 'UTC' } }, '../lib/field/MicCell.tsx': {}, '../lib/field/auto-height.ts': {},
  './page-state.ts': page, './page-actions.ts': actions,
  './use-dictation.ts': { useFieldDictation: () => ({ transcribing: false, settle: async () => '' }) },
  '../chat/composer/PlusCancel.tsx': { PlusCancel: () => null }, '../lib/field/pick-files.ts': { pickFiles: async () => [upload] },
  '../lib/platform.ts': { bridge: null }, '../lib/files.ts': { uploadFile: (file: { promise: Promise<unknown> }) => file.promise, toAttachment: (x: unknown) => x },
  '../lib/toasts.ts': { toastError: (e: unknown) => { throw e; } },
};
function component(file: string): Record<string, any> {
  const path = resolve(src, 'ui/tasks', `${file}.tsx`);
  const req = createRequire(path);
  const out = { exports: {} as Record<string, unknown> };
  const code = transformSync(readFileSync(path, 'utf8'), { loader: 'tsx', format: 'cjs', target: 'es2022', jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Fragment' }).code;
  Function('module', 'exports', 'require', 'h', 'Fragment', code)(out, out.exports, (id: string) => stub[id] ?? req(id), h, Fragment);
  return out.exports;
}
const extras = (stub['./LineExtras.tsx'] = component('LineExtras'));
const { TaskInput } = component('TaskInput');
const line = page.lineOf('main');

interface Node { type?: unknown; props: Record<string, any> }
function nodes(n: any): Node[] {
  if (Array.isArray(n)) return n.flatMap(nodes);
  return n?.props ? [n, ...nodes(n.props.children)] : [];
}
const form = () => { index = 0; return TaskInput({ scope: 'main' }); };
const type = (value: string) => nodes(form()).find((n) => n.type === 'textarea')!.props.onInput({ currentTarget: { value } });
const give = () => {
  const f = form();
  if (!nodes(f).find((n) => n.props.label === 'Give')!.props.disabled) f.props.onSubmit({ preventDefault() {} });
};
const start = (text: string) => { state = []; page.clearLine(line); type(text); };
const file = (name: string) => ({ name, fileId: name, mime: 'application/pdf', size: 1 });
const names = () => line.files.peek().map((f) => f.name);

const NOW = Date.parse('2026-03-26T06:00Z');
const ZONE = 'UTC';
const todos = () => lineTodosOf(line.text.peek(), NOW, ZONE, line.choice.peek());
const timed = () => todos().map((t) => t.at !== undefined);
const buttons = () => nodes(form()).filter((n) => n.props.title === 'Use this time');
const chipX = () => nodes(form()).find((n) => n.props.title === 'Remove the time');
/** tasks.addLine over a task store that fails the writes whose number (from 0) is in `fail`. */
function failWrites(...fail: number[]) {
  let count = 0;
  (rpc as any).call = (_: string, p: unknown) => addLine({
    clock: { now: () => NOW }, settings: { get: () => ({ profile: { timezone: ZONE } }) }, db: { get() {} }, org: { list: () => [] },
    tasks: { get() {}, create(t: object) { if (fail.includes(count++)) throw new Error('write failed'); return { ...t, id: `t${count}`, steps: [], status: 'open', rev: 1 }; } },
  } as any, p as any, 'human');
}

test('D: a line that failed comes back with its time words and is timed again', async () => {
  start('Call 09:00\nShop');
  failWrites(0); give(); await turn(); await turn();
  assert.equal(line.text.peek(), 'Call 09:00');
  assert.deepEqual(timed(), [true]);
});

test('D: a dropped time stays dropped and a picked day stays picked on the retry', async () => {
  start('Call 09:00\nShop');
  chipX()!.props.onClick();
  failWrites(0); give(); await turn(); await turn();
  assert.equal(line.text.peek(), 'Call 09:00');
  assert.deepEqual(timed(), [false], 'the dropped time is still dropped');
  start('Call tomorrow\nShop');
  buttons()[0]!.props.onClick();
  failWrites(0); give(); await turn(); await turn();
  assert.equal(line.text.peek(), 'Call tomorrow');
  assert.deepEqual(timed(), [true], 'the picked day still counts');
});

test('D: lines that left renumber the repeated phrase: the picked third 09:00 stays on Shop', async () => {
  start('Done 09:00\nCall 09:00\nShop 09:00');
  buttons()[2]!.props.onClick();
  failWrites(1, 2); give(); await turn(); await turn();
  assert.equal(line.text.peek(), 'Call 09:00\nShop 09:00');
  assert.deepEqual(timed(), [false, true]);
});

test('E: a picked line that is deleted does not switch off the one clock time left', () => {
  start('Pay 09:00\nShop 10:00');
  buttons()[0]!.props.onClick();
  assert.deepEqual(timed(), [true, false]);
  type('Shop 10:00');
  assert.deepEqual(timed(), [true]);
  assert.ok(chipX(), 'the chip shows the used time');
});

test('E: an explicit × on the remaining time is kept after the picked line is deleted', () => {
  start('Pay 09:00\nShop 10:00');
  buttons()[0]!.props.onClick();
  type('Shop 10:00');
  chipX()!.props.onClick();
  assert.deepEqual(timed(), [false]);
});

test('J: a line inserted above keeps the picked second 09:00 on Shop', () => {
  start('Call 09:00\nShop 09:00');
  buttons()[1]!.props.onClick();
  type('Pay 09:00\nCall 09:00\nShop 09:00');
  assert.deepEqual(todos().filter((t) => t.at !== undefined).map((t) => t.title), ['Shop']);
});
