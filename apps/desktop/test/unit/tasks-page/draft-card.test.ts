// The Tasks page's "Recording interrupted" card (src/ui/tasks/DraftCard.tsx, 12.12.2026, design B): one card per draft it is given –
// title, the saved text's first lines with the character count, the audio pieces, and Continue / Send / Delete – nothing when none.
// The real DraftCard.tsx and draft-model.ts run here (bundled with esbuild, drawn by a small tree walker); the store, dialogs and the
// actions are stubbed. Which drafts show is draft-model.test.ts (interruptedDrafts); what the buttons do is draft-actions.test.ts.
// Owns: these assertions. Never: lays anything out.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { draftTask, piece, NOW } from './draft-fixtures.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');

/** The modules replaced, by their path under src/ui. A new DraftCard import needs a stub line here. */
const STUBS: Record<string, string> = {
  'chat/Attachments.tsx': `export const AttachmentList = (props) => ({ type: 'ul', props: { class: 'files', children: props.attachments.map((file) => ({ type: 'li', props: { children: file.name } })) } });`,
  'lib/dialog.tsx': 'export const confirm = async () => true;',
  'lib/day-store.ts': `export const dayZone = { value: 'UTC' };`,
  'tasks/when-text.ts': `export const noteWhenText = () => 'just now';`,
  'tasks/draft-actions.ts': 'export const continueDraft = () => "pc"; export const deleteDraft = async () => true; export const sendDraft = async () => true;',
};

const bundle = await build({
  stdin: { resolveDir: UI, loader: 'ts', contents: `export { DraftCards } from './tasks/DraftCard.tsx';` },
  bundle: true, write: false, format: 'esm', jsx: 'automatic', jsxImportSource: 'preact', logLevel: 'silent',
  plugins: [{
    name: 'stubs',
    setup(esbuild) {
      esbuild.onResolve({ filter: /^preact\/hooks$/ }, () => ({ path: 'hooks', namespace: 'hooks' }));
      esbuild.onLoad({ filter: /.*/, namespace: 'hooks' }, () => ({ contents: 'export const useState = (value) => [value, () => undefined];', loader: 'js' }));
      esbuild.onResolve({ filter: /^\.\.?\/.*\.tsx?$/ }, (args) => {
        const file = path.resolve(args.resolveDir, args.path);
        const name = path.relative(UI, file).split(path.sep).join('/');
        return name in STUBS ? { path: name, namespace: 'stub' } : { path: file };
      });
      esbuild.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ contents: STUBS[args.path]!, loader: 'js', resolveDir: path.join(UI, path.dirname(args.path)) }));
    },
  }],
});
const exported = (await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0]!.text).toString('base64'))) as { DraftCards: (props: unknown) => unknown };

/** A vnode tree as flat text with its tags: components called, `class` and `data-draft` kept. */
function draw(node: any): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(draw).join('');
  const { type, props } = node;
  if (typeof type === 'function') return draw(type(props));
  const attrs = ['class', 'data-draft'].filter((name) => props?.[name] !== undefined).map((name) => ` ${name}="${props[name]}"`).join('');
  return `<${type}${attrs}>${draw(props?.children)}</${type}>`;
}
const render = (drafts: unknown[]) => draw(exported.DraftCards({ drafts, scope: 'main', now: NOW }));

test('no draft, no card', () => {
  assert.equal(render([]), '');
});

test('a draft: the title, the text\'s first lines, the counts and the three buttons', () => {
  const html = render([draftTask({ notes: 'Dear team\nplease listen', files: [piece(1), piece(2), piece(3)], draft: { pieces: 5 } })]);
  assert.match(html, /data-draft="task_draft0001"/);
  assert.match(html, /<h4[^>]*>Recording interrupted<\/h4>/);
  assert.match(html, /Dear team · please listen/);
  assert.match(html, /23 characters/);
  assert.match(html, /3\/5 audio pieces on the PC/);
  for (const label of ['Continue', 'Send', 'Delete']) assert.match(html, new RegExp(`<button[^>]*>${label}</button>`));
});

test('a draft with only audio says so; two drafts are two cards', () => {
  const html = render([draftTask({ id: 'a', notes: '', files: [piece(1)] }), draftTask({ id: 'b' })]);
  assert.match(html, /No text yet/);
  assert.equal((html.match(/data-draft=/g) ?? []).length, 2);
});
