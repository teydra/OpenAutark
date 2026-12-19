// The Tasks page's field: giving a task twice while the dictated words are still on their way sends it once; dictation after
// Shift+Enter stays a task of its own. TaskInput runs as Preact virtual nodes over a hook-state array (no DOM): real draft
// signals, real pending-words hand-over, rpc and recording stood in.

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
import { fieldTake, takeFieldWords } from '../../../src/ui/chat/composer/field-words.ts';
import { joinSaid } from '../../../src/ui/tasks/when-text.ts';

const src = resolve(import.meta.dirname, '../../../src');
const turn = () => new Promise((r) => setImmediate(r));

let state: unknown[] = [];
let index = 0;
let recording = false;
const hooks = {
  useState(value: unknown) {
    const i = index++;
    if (!(i in state)) state[i] = typeof value === 'function' ? (value as () => unknown)() : value;
    return [state[i], (v: unknown) => { state[i] = typeof v === 'function' ? (v as (old: unknown) => unknown)(state[i]) : v; }];
  },
  useRef(v: unknown) { return (hooks.useState({ current: v }) as [unknown])[0]; },
  useLayoutEffect() {}, useEffect() {},
};
const stub: Record<string, unknown> = {
  'preact/hooks': hooks, '../lib/ui.tsx': {}, '../lib/store.ts': { todoClock: { value: Date.now() }, isMobile: { value: false } },
  '../lib/day-store.ts': { dayZone: { value: 'UTC' } }, '../lib/field/MicCell.tsx': {}, '../lib/field/auto-height.ts': {},
  './page-state.ts': page, './page-actions.ts': actions,
  './use-dictation.ts': { useFieldDictation: (key: string) => ({ transcribing: recording, settle: () => takeFieldWords(key) }) },
  '../chat/composer/PlusCancel.tsx': {}, '../lib/field/pick-files.ts': {}, '../lib/platform.ts': { bridge: null },
  '../lib/files.ts': {}, '../lib/toasts.ts': { toastError: (e: unknown) => { throw e; } },
  './LineExtras.tsx': { LinePlus: () => null, FileChips: () => null },
};
function component(file: string): Record<string, unknown> {
  const path = resolve(src, 'ui/tasks', `${file}.tsx`);
  const req = createRequire(path);
  const out = { exports: {} as Record<string, unknown> };
  const code = transformSync(readFileSync(path, 'utf8'), { loader: 'tsx', format: 'cjs', target: 'es2022', jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Fragment' }).code;
  Function('module', 'exports', 'require', 'h', 'Fragment', code)(out, out.exports, (id: string) => stub[id] ?? req(id), h, Fragment);
  return out.exports;
}
const { TaskInput } = component('TaskInput') as { TaskInput: (props: { scope: page.PageScope }) => any };
const { FileChips } = component('LineExtras') as { FileChips: (props: object) => any };
const line = page.lineOf('main');

interface Node { type?: unknown; props: Record<string, any> }
function nodes(n: any): Node[] {
  if (Array.isArray(n)) return n.flatMap(nodes);
  return n?.props ? [n, ...nodes(n.props.children)] : [];
}
const form = (scope: page.PageScope = 'main') => { index = 0; return TaskInput({ scope }); };
const type = (value: string) => nodes(form()).find((n) => n.type === 'textarea')!.props.onInput({ currentTarget: { value } });
const give = () => {
  const f = form();
  if (!nodes(f).find((n) => n.props.label === 'Give')!.props.disabled) f.props.onSubmit({ preventDefault() {} });
};
const start = (text: string) => { state = []; recording = false; page.clearLine(line); type(text); };
const answer = { tasks: [], failed: [] };

test('giving a task twice while the dictated words are on their way sends it once, "Book train"', async () => {
  start('Book');
  const gate = Promise.withResolvers<string>();
  const pending = Promise.withResolvers<typeof answer>();
  const sent: { clientId: string; text: string }[] = [];
  (rpc as any).call = (_: string, p: { clientId: string; text: string }) => { sent.push(p); return pending.promise; };
  recording = true;
  const stop = fieldTake('tasks:main', gate.promise, () => {});
  give(); await turn(); give();
  gate.resolve('train'); await stop; await turn();
  assert.deepEqual(sent.map((p) => p.text), ['Book train']);
  pending.resolve(answer); await turn();
});

test('main page and side pane show one line: what one of them is giving, the other cannot give again', async () => {
  start('Book');
  assert.equal(page.lineOf('pane').text.peek(), 'Book');
  const pending = Promise.withResolvers<typeof answer>();
  const sent: string[] = [];
  (rpc as any).call = (_: string, p: { text: string }) => { sent.push(p.text); return pending.promise; };
  give(); await turn();
  assert.equal(line.giving.peek(), true, 'line-sync.ts holds still meanwhile');
  const main = state; state = []; // the pane's own hooks
  form('pane').props.onSubmit({ preventDefault() {} }); await turn();
  state = main;
  assert.deepEqual(sent, ['Book']);
  pending.resolve(answer); await turn(); await turn();
  assert.equal(line.giving.peek(), false);
});

test('a recording in the line has "Transcribe again", a picture has not, and neither where nothing can hear', () => {
  const file = (fileId: string, mime: string) => ({ fileId, name: fileId, mime, size: 1 });
  page.clearLine(line);
  line.files.value = [file('take', 'audio/wav'), file('shot', 'image/png')];
  const heard: string[] = [];
  const chips = (again?: (recording: { fileId: string }) => void) => nodes(FileChips({ line, busy: 0, again })).filter((n) => n.props.file)
    .map((n) => nodes((n.type as (props: unknown) => unknown)(n.props)).find((part) => part.props['aria-label'] === 'Transcribe again'));
  const [take, shot] = chips((recording) => heard.push(recording.fileId));
  take!.props.onClick();
  assert.deepEqual([heard, shot], [['take'], undefined]);
  assert.deepEqual(chips(), [undefined, undefined]);
  page.clearLine(line);
});

test('the guard lets go: Enter then Give, an empty result, and a failed send each leave the field ready again', async () => {
  start('Book');
  const sent: string[] = [];
  (rpc as any).call = async (_: string, p: { text: string }) => { sent.push(p.text); if (sent.length === 1) throw new Error('down'); return answer; };
  (stub['../lib/toasts.ts'] as any).toastError = () => {};
  give(); await turn(); await turn(); // the send failed: nothing stood, the text stays
  assert.equal(page.lineOf('main').text.peek(), 'Book');
  give(); await turn(); await turn();
  assert.deepEqual(sent, ['Book', 'Book']);
  (stub['../lib/toasts.ts'] as any).toastError = (e: unknown) => { throw e; };
  start('');
  give(); await turn(); // nothing to give: returns early, must not stay claimed
  type('Next'); give(); await turn(); await turn();
  assert.equal(sent.at(-1), 'Next');
});

test('dictating after Shift+Enter keeps the line break: two tasks, not one', () => {
  assert.equal(joinSaid('Call Anna\n', 'Buy milk'), 'Call Anna\nBuy milk');
  assert.equal(joinSaid('Call Anna\r\n', 'Buy milk'), 'Call Anna\r\nBuy milk');
  assert.equal(joinSaid('Call Anna\n  ', 'Buy milk'), 'Call Anna\n  Buy milk');
  assert.equal(joinSaid('Call Anna ', ' about the offer'), 'Call Anna about the offer');
  assert.equal(joinSaid('\n', 'said'), 'said');
});
