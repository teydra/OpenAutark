// The body of a line a plugin's code wrote, as the window draws it (ui/blocks/MessageBody.tsx): a mini-app and a question in it
// are shown as the text they are, so nothing in it runs in the person's window and nobody is asked. The same line from an
// agent draws both. The real component runs here (bundled with esbuild, in node:vm over a small DOM stand-in); the parts it
// would draw are stand-ins, each with a tag of its own.
// Owns: these assertions. Never: what the runtime takes from such a line (security/plugin-calls.test.ts).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { pluginAuthor } from '../../../src/shared/model/external-contacts.ts';
import { Node, tinyDocument } from '../../helpers/dom-node.ts';
import { test } from 'node:test';
import { build } from '../../../scripts/esbuild-api.mjs';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const drawn = (name: string, tag: string) => `import { h } from 'preact'; export const ${name} = () => h('${tag}', null);`;
const STUBS: Record<string, string> = {
  'AppFrame.tsx': drawn('AppFrame', 'iframe'),
  'AskBlock.tsx': drawn('AskBlock', 'form'),
  'registry.tsx': drawn('DisplayBlock', 'table'),
  'TaskChip.tsx': drawn('TaskChip', 'button'),
  'markdown.tsx': `import { h } from 'preact'; export const Markdown = ({ text }) => h('p', null, text);`,
  'Boundary.tsx': 'export const Boundary = ({ children }) => children;',
  'CodeBlock.tsx': `import { h } from 'preact'; export const CodeBlock = ({ code }) => h('pre', null, code); export const SourceFallback = ({ source }) => h('pre', null, source);`,
  'store.ts': 'export const todos = { value: [] };',
  'ask-task-row.ts': `export const askTaskIds = () => ['task1'];`,
  'host.ts': 'export const hash = (text) => text;',
  'ids.ts': 'export const isSuperseded = () => false, registerMessageIds = () => {};',
};
/** Everything else under src/ui: each name the real file exports, as a function that does nothing. */
const nothing = (file: string) => [...new Set([...readFileSync(file, 'utf8')
  .matchAll(/export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+(\w+)/g)].map((match) => match[1]))]
  .map((name) => `export const ${name} = () => undefined;`).join('\n');

const bundle = await build({
  stdin: { resolveDir: UI, loader: 'ts', contents: `export { h, render } from 'preact'; export { MessageBody } from './blocks/MessageBody.tsx';` },
  bundle: true, write: false, format: 'iife', globalName: 'page', jsx: 'automatic', jsxImportSource: 'preact', logLevel: 'silent',
  plugins: [{
    name: 'stubs',
    setup(esbuild) {
      esbuild.onResolve({ filter: /^\.\.?\// }, (args) => {
        const full = path.resolve(args.resolveDir, args.path);
        return !full.startsWith(UI) || full.endsWith('MessageBody.tsx') ? undefined : { path: full, namespace: 'stub' };
      });
      esbuild.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ loader: 'js', resolveDir: UI, contents: STUBS[path.basename(args.path)] ?? nothing(args.path) }));
    },
  }],
});

const BODY = 'Look:\n\n```app title="Beds"\n<script>wf.send("go")</script>\n```\n\n```ui\n{"type":"approve","id":"seeds","action":"Order the seeds","why":"They have to be in the ground by May."}\n```\n';
const TAGS = ['iframe', 'form', 'pre', 'button'];
const element = (name: string) => Object.assign(new Node(name), { style: {} });
const everything = (node: Node): Node[] => node.childNodes.flatMap((child) => [child, ...everything(child)]);

/** The parts of a line by this author, in order, by their tags, and its text. */
function draw(authorId: string, authorKind: string): { tags: string[]; text: string } {
  const body = new Node('body');
  const context: Record<string, unknown> = {
    document: Object.assign(new Node('#document'), tinyDocument, { body, createElement: element, createElementNS: (_: string, name: string) => element(name) }),
    console, setTimeout, clearTimeout, requestAnimationFrame: (run: () => void) => setTimeout(run, 0), cancelAnimationFrame: clearTimeout,
  };
  context.window = context.self = context;
  vm.runInNewContext(`${bundle.outputFiles[0]!.text}\nglobalThis.page = page;`, context);
  const ui = context.page as { h: (type: unknown, props: object) => unknown; render: (what: unknown, into: Node) => void; MessageBody: unknown };
  const root = body.appendChild(element('div'));
  ui.render(ui.h(ui.MessageBody, { message: { id: 'm1', conversationId: 'chat', seq: 1, authorId, authorKind, kind: 'text', body: BODY, state: 'final', meta: {} } }), root);
  return { tags: everything(root).map((node) => node.localName).filter((tag) => TAGS.includes(tag)), text: root.textContent };
}

test('a plugin\'s line shows a mini-app and a question as text, an agent\'s draws them', () => {
  const plugin = draw(pluginAuthor('garden', 'Garden'), 'external');
  assert.deepEqual(plugin.tags, ['pre', 'pre'], 'no frame, no question, no row of a to-do');
  assert.match(plugin.text, /wf\.send\("go"\)/);
  assert.match(plugin.text, /Order the seeds/);
  assert.deepEqual(draw('ag_mira', 'agent').tags, ['iframe', 'form', 'button']);
});
