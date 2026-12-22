// The Tasks page's field takes files like the composer does: a picture pasted into it (Ctrl+V, the phone keyboard's clipboard
// row) or files dropped on it go up and stand as the line's files; plain pasted or dragged text stays text. TaskInput and
// LineExtras run as Preact virtual nodes over a hook-state array (no DOM): real line signals, the upload stood in.

import { test } from '../../helpers/esbuild-gate.ts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { transformSync } from '../../helpers/esbuild-gate.ts';
import { h, Fragment } from 'preact';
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
const uploaded: string[] = [];
let release: (() => void) | null = null;
const files = {
  uploadFile: async (file: File) => {
    uploaded.push(file.name);
    await new Promise<void>((r) => { release = r; });
    return { fileId: `id-${file.name}`, name: file.name, mime: file.type, size: file.size };
  },
  toAttachment: () => { throw new Error('not here'); },
};
const stub: Record<string, unknown> = {
  'preact/hooks': hooks, '../lib/ui.tsx': {}, '../lib/store.ts': { todoClock: { value: Date.now() }, isMobile: { value: false }, agentName: (id: string) => id },
  '../lib/day-store.ts': { dayZone: { value: 'UTC' } }, '../lib/field/MicCell.tsx': {}, '../lib/field/auto-height.ts': {},
  './page-state.ts': page, './page-actions.ts': actions,
  './use-dictation.ts': { useFieldDictation: () => ({ transcribing: false, settle: async () => '' }) },
  '../chat/composer/PlusCancel.tsx': {}, '../lib/field/pick-files.ts': {}, '../lib/platform.ts': { bridge: null },
  '../lib/files.ts': files, '../lib/toasts.ts': { toastError: (e: unknown) => { throw e; } },
};
function component(file: string): Record<string, unknown> {
  const path = resolve(src, 'ui/tasks', `${file}.tsx`);
  const req = createRequire(path);
  const out = { exports: {} as Record<string, unknown> };
  const code = transformSync(readFileSync(path, 'utf8'), { loader: 'tsx', format: 'cjs', target: 'es2022', jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Fragment' }).code;
  Function('module', 'exports', 'require', 'h', 'Fragment', code)(out, out.exports, (id: string) => stub[id] ?? req(id), h, Fragment);
  return out.exports;
}
stub['./LineExtras.tsx'] = component('LineExtras'); // the real upload into the line's files
const { TaskInput } = component('TaskInput') as { TaskInput: (props: { scope: page.PageScope }) => any };
const line = page.lineOf('main');

interface Node { type?: unknown; props: Record<string, any> }
function nodes(n: any): Node[] {
  if (Array.isArray(n)) return n.flatMap(nodes);
  return n?.props ? [n, ...nodes(n.props.children)] : [];
}
const form = () => { index = 0; return TaskInput({ scope: 'main' }); };
const field = () => nodes(form()).find((n) => n.type === 'textarea')!;
const giveDisabled = () => nodes(form()).find((n) => n.props.label === 'Give')!.props.disabled as boolean;
const start = () => { state = []; uploaded.length = 0; release = null; page.clearLine(line); };
const picture = (name: string) => new File([new Uint8Array([137, 80, 78, 71])], name, { type: 'image/png' });
const event = (key: 'clipboardData' | 'dataTransfer', list: File[]) => {
  let prevented = false;
  return { [key]: { files: list, types: list.length ? ['Files'] : ['text/plain'] }, preventDefault() { prevented = true; }, get prevented() { return prevented; } };
};

test('a picture pasted into the field goes up and stands as the line\'s file; Give waits while it goes up', async () => {
  start();
  const paste = event('clipboardData', [picture('image.png')]);
  field().props.onPaste(paste);
  assert.equal(paste.prevented, true, 'the picture does not land in the text');
  await turn();
  assert.deepEqual(uploaded, ['image.png']);
  assert.equal(giveDisabled(), true, 'Give waits for the upload');
  release!(); await turn(); await turn();
  assert.deepEqual(line.files.value.map((file) => file.name), ['image.png']);
  assert.equal(giveDisabled(), false, 'the line with only its picture can be given');
});

test('pasted text stays text: nothing goes up', async () => {
  start();
  const paste = event('clipboardData', []);
  field().props.onPaste(paste);
  await turn();
  assert.equal(paste.prevented, false);
  assert.deepEqual(uploaded, []);
  assert.deepEqual(line.files.value, []);
});

test('files dropped on the field go with the line; dragged text is left to the field', async () => {
  start();
  const f = form();
  const over = event('dataTransfer', [picture('a.png')]);
  f.props.onDragOver(over);
  assert.equal(over.prevented, true, 'the field accepts the drop');
  assert.match(form().props.class, /drag-over/);
  const drop = event('dataTransfer', [picture('a.png'), new File(['x'], 'notes.txt', { type: 'text/plain' })]);
  form().props.onDrop(drop);
  assert.equal(drop.prevented, true);
  assert.doesNotMatch(form().props.class, /drag-over/);
  await turn(); release!(); await turn(); await turn(); release!(); await turn(); await turn();
  assert.deepEqual(line.files.value.map((file) => file.name), ['a.png', 'notes.txt']);

  const text = event('dataTransfer', []);
  form().props.onDrop(text);
  assert.equal(text.prevented, false);
  assert.equal(line.files.value.length, 2);
});
