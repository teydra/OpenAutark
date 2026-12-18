// The Tasks page's field keeps what the person did meanwhile: a late answer does not erase a draft typed after a view switch, and
// a file removed while another upload goes up does not come back. TaskInput and LineExtras run as Preact virtual nodes over a
// hook-state array (no DOM): real draft signals, rpc, upload and file picker stood in.

import { test } from '../../helpers/esbuild-gate.ts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { transformSync } from '../../helpers/esbuild-gate.ts';
import { h, Fragment } from 'preact';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import * as actions from '../../../src/ui/tasks/page-actions.ts';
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
let upload: PromiseWithResolvers<{ name: string; fileId: string }>;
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

test('a late success after a view switch leaves the draft typed since: "Next" stays', async () => {
  start('First');
  const answer = Promise.withResolvers<{ tasks: never[]; failed: string[] }>();
  (rpc as any).call = () => answer.promise;
  give(); await turn();
  state = []; // the pane was left and reopened: the new field is not busy
  type('Next');
  answer.resolve({ tasks: [], failed: [] }); await turn(); await turn();
  assert.equal(line.text.peek(), 'Next');
});

test('a late partial answer keeps the new draft and puts the failed line before it', async () => {
  start('First\nSecond');
  const answer = Promise.withResolvers<{ tasks: never[]; failed: string[] }>();
  (rpc as any).call = () => answer.promise;
  give(); await turn();
  state = [];
  type('Next');
  answer.resolve({ tasks: [], failed: ['Second'] }); await turn(); await turn();
  assert.equal(line.text.peek(), 'Second\nNext');
});

test('an answer for a draft nobody touched still empties the field, a failed line stays to try again', async () => {
  start('First\nSecond');
  (rpc as any).call = async () => ({ tasks: [], failed: ['Second'] });
  give(); await turn(); await turn();
  assert.equal(line.text.peek(), 'Second');
  assert.deepEqual(names(), []);
});

test('the first line failed: its files stay for the retry; a later line failing uses them up', async () => {
  start('Review\nShop');
  line.files.value = [file('quote.pdf')];
  (rpc as any).call = async () => ({ tasks: [], failed: ['Review'], keepFiles: true });
  give(); await turn(); await turn();
  assert.equal(line.text.peek(), 'Review');
  assert.deepEqual(names(), ['quote.pdf']);
  start('Review\nShop');
  line.files.value = [file('quote.pdf')];
  (rpc as any).call = async () => ({ tasks: [], failed: ['Shop'] });
  give(); await turn(); await turn();
  assert.deepEqual(names(), []);
});

test('two uploads that overlap both stay, in either order of finishing; a refused one adds nothing', async () => {
  start('Send');
  const picks: PromiseWithResolvers<{ name: string; fileId: string }>[] = [];
  const busy: number[] = [];
  const pick = async () => {
    upload = Promise.withResolvers(); picks.push(upload);
    nodes(extras.LinePlus({ line, mic: {}, onBusy: (d: number) => busy.push(d) })).find((n) => n.props.label === 'Add files')!.props.onClick();
    await turn();
  };
  await pick(); await pick(); await pick();
  picks[1].resolve(file('two')); await turn();
  picks[0].resolve(file('one')); await turn();
  const toasts = stub['../lib/toasts.ts'] as { toastError: (e: unknown) => void };
  const toast = toasts.toastError;
  toasts.toastError = () => {}; // the refusal is told by a toast, which the other tests make throw
  picks[2].reject(new Error('refused')); await turn();
  toasts.toastError = toast;
  assert.deepEqual(names().sort(), ['one', 'two']);
  assert.equal(busy.reduce((sum, d) => sum + d, 0), 0);
});

test('a file removed while another one uploads does not come back', async () => {
  start('Send');
  line.files.value = [file('private.pdf')];
  upload = Promise.withResolvers();
  nodes(extras.LinePlus({ line, mic: {}, onBusy() {} })).find((n) => n.props.label === 'Add files')!.props.onClick();
  await turn();
  nodes(extras.FileChips({ line, busy: 1 })).find((n) => n.props.onRemove)!.props.onRemove();
  assert.deepEqual(names(), []);
  upload.resolve(file('public.pdf')); await turn();
  assert.deepEqual(names(), ['public.pdf']);
});
