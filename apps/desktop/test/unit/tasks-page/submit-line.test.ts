// The Tasks page field's submit (src/ui/tasks/TaskInput.tsx submitLine, 12.12.2026, Vera's review of design B): when Send of a continued
// recording draft comes back with a refusal (tasks.addLine → failed), the person sees the reason and the field stays whole – its text,
// its audio pieces and the draft mark – so Send can be tried again. A normal line keeps its old way (only the failed part stays).
// The real TaskInput.tsx, page-actions.ts and page-state.ts run here (bundled with esbuild); rpc, the view parts and the icons are stubbed.
// Owns: these assertions. Never: renders the field.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { draftTask, piece } from './draft-fixtures.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');

/** The modules replaced, by their path under src/ui. A new TaskInput import that needs a browser needs a stub line here. */
const STUBS: Record<string, string> = {
  'lib/rpc.ts': `export const desktopPort = undefined; export const rpc = { call: (...args) => globalThis.__rpc(...args) }; export class RpcError extends Error {} export const errorText = (error) => String(error?.message ?? error);`,
  'lib/store.ts': 'export const isMobile = { value: false }; export const todoClock = { value: false };',
  'lib/ui.tsx': 'export const Icon = () => null; export const IconButton = () => null; export const Spinner = () => null;',
  'lib/field/auto-height.ts': 'export const fitHeight = () => undefined;',
  'lib/field/MicCell.tsx': 'export const MicCell = () => null;',
  'tasks/LineExtras.tsx': 'export const FileChips = () => null; export const LinePlus = () => null;',
  'tasks/use-dictation.ts': 'export const useFieldDictation = () => undefined;',
  'tasks/WorkRow.tsx': 'export const doerName = () => "someone";',
};

const bundle = await build({
  stdin: {
    resolveDir: UI, loader: 'ts',
    contents: `export { submitLine } from './tasks/TaskInput.tsx'; export { lineOf } from './tasks/page-state.ts'; export { toasts } from './lib/toasts.ts';`,
  },
  bundle: true, write: false, format: 'esm', jsx: 'automatic', jsxImportSource: 'preact', logLevel: 'silent',
  plugins: [{
    name: 'stubs',
    setup(esbuild) {
      esbuild.onResolve({ filter: /^preact\/hooks$/ }, () => ({ path: 'hooks', namespace: 'hooks' }));
      esbuild.onLoad({ filter: /.*/, namespace: 'hooks' }, () => ({ contents: 'export const useLayoutEffect = () => undefined; export const useRef = (value) => ({ current: value }); export const useState = (value) => [value, () => undefined]; export const useEffect = () => undefined; export const useMemo = (fn) => fn();', loader: 'js' }));
      esbuild.onResolve({ filter: /^\.\.?\/.*\.tsx?$/ }, (args) => {
        const file = path.resolve(args.resolveDir, args.path);
        const name = path.relative(UI, file).split(path.sep).join('/');
        return name in STUBS ? { path: name, namespace: 'stub' } : { path: file };
      });
      esbuild.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ contents: STUBS[args.path]!, loader: 'js', resolveDir: path.join(UI, path.dirname(args.path)) }));
    },
  }],
});

let reply: { tasks: unknown[]; failed: string[] } = { tasks: [], failed: [] };
(globalThis as unknown as { __rpc: unknown }).__rpc = async () => reply;
const { submitLine, lineOf, toasts } = (await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0]!.text).toString('base64'))) as {
  submitLine: (scope: 'main') => Promise<boolean>;
  lineOf: (scope: 'main') => { text: { value: string }; files: { value: unknown[] }; continues: { value: unknown } };
  toasts: { value: Array<{ title: string; body?: string; tone?: string }> };
};

/** The field as Continue leaves it: the draft's text and pieces, and the draft mark. */
function continued() {
  const draft = draftTask({ notes: 'The whole saved text', files: [piece(1), piece(2)] });
  const line = lineOf('main');
  line.text.value = 'The whole saved text';
  line.files.value = draft.files ?? [];
  line.continues.value = { id: 'task_draft0001', clientId: 'bub_1', pieces: [piece(1).fileId, piece(2).fileId] };
  toasts.value = [];
  return line;
}

test('a continued draft whose Send is refused: the reason shows, text, pieces and the draft mark stay', async () => {
  const line = continued();
  reply = { tasks: [], failed: ['The text is too long (max 4000)'] };
  assert.equal(await submitLine('main'), false);
  assert.equal(line.text.value, 'The whole saved text');
  assert.equal(line.files.value.length, 2);
  assert.deepEqual(line.continues.value, { id: 'task_draft0001', clientId: 'bub_1', pieces: [piece(1).fileId, piece(2).fileId] });
  assert.equal(toasts.value.length, 1);
  assert.equal(toasts.value[0]!.tone, 'error');
  assert.match(toasts.value[0]!.body ?? '', /too long/);
});

test('a continued draft that is sent: the field is cleared as before', async () => {
  const line = continued();
  reply = { tasks: [{ id: 'task_draft0001', assigneeKind: 'human' }], failed: [] };
  assert.equal(await submitLine('main'), true);
  assert.equal(line.text.value, '');
  assert.equal(line.files.value.length, 0);
  assert.equal(line.continues.value, null);
});

test('a normal line with a refused part: only the failed part stays in the field', async () => {
  const line = lineOf('main');
  line.text.value = 'one\ntwo';
  line.files.value = [];
  line.continues.value = null;
  reply = { tasks: [], failed: ['two'] };
  assert.equal(await submitLine('main'), false);
  assert.equal(line.text.value, 'two');
});
