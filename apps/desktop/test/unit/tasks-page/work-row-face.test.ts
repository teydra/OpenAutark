// Asked by you (Konrad 11.12.2026): a task row shows its owner's face – the chat list's AgentAvatar, a portrait when the
// owner has one, else the initials – above the owner's name; a row with no owner (the team) stays as it was.
// The real WorkRow.tsx and lib/avatar.tsx run here (bundled with esbuild, drawn by a small tree walker); the store, the
// row model and the page's other parts are stubbed.
// Owns: these assertions. Never: lays anything out (tasks-window.test.mjs looks at the rows).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const none = (...names: string[]) => names.map((name) => `export const ${name} = () => undefined;`).join('\n');

/** The modules replaced, by their path under src/ui. A new WorkRow import needs a stub line here. */
const STUBS: Record<string, string> = {
  'lib/store.ts': `import { signal } from '@preact/signals';
    const list = [
      { id: 'ag_mara', name: 'Mara', avatar: { kind: 'image', value: 'f'.repeat(64) } },
      { id: 'ag_ben', name: 'Ben Hart', avatar: { kind: 'initials', value: '' } },
    ];
    const archived = { id: 'ag_old', name: 'Old Pal', avatar: { kind: 'image', value: 'e'.repeat(64) } }; // only in knownAgentMap
    export const agents = signal(list);
    export const knownAgentMap = signal(new Map([...list, archived].map((agent) => [agent.id, agent])));
    export const settings = signal(null);
    export const agentName = (id) => id === 'human' ? 'You' : knownAgentMap.value.get(id)?.name ?? 'Former member';`,
  'lib/files.ts': `export const useFileUrl = (id) => (id ? 'file://' + id.slice(0, 4) : null);`,
  'lib/people.ts': `import { signal } from '@preact/signals'; export const peopleMap = signal(new Map());`,
  'lib/ui.tsx': `export const Icon = (props) => ({ type: 'i', props: { class: 'icon-' + props.name } });`,
  'lib/context-menu.tsx': 'export const useContextMenu = () => ({});',
  'lib/day-store.ts': `export const dayZone = { value: 'UTC' };`,
  'lib/working.ts': 'export const heldTask = () => false;',
  'chat/threads.ts': 'export const hasThreadNews = () => false;',
  'tasks/page-model.ts': `${none('finishedText', 'questHue')}
    export const doerOf = (task) => task.owner; export const isMine = () => false; export const isOpen = () => true;
    export const questProgress = () => ({ done: 0, total: 0 });`,
  'tasks/asks.ts': `${none('askFor')} export const waitsForYou = () => 'waits for you';`,
  'tasks/AskLine.tsx': 'export const AskLine = () => null;',
  'tasks/jump.ts': none('openTask'),
  'tasks/parts.tsx': 'export const MoreButton = () => null;',
  'tasks/task-menu.ts': none('taskMenu'),
  'tasks/waiting.ts': `${none('waitingLine')} export const ageOf = () => undefined;`,
  'tasks/when-text.ts': none('whenOf'),
  'tasks/work-model.ts': none('asView'),
};

const bundle = await build({
  stdin: { resolveDir: UI, loader: 'ts', contents: `export { h } from 'preact'; export { WorkRow } from './tasks/WorkRow.tsx';` },
  bundle: true, write: false, format: 'esm', jsx: 'automatic', jsxImportSource: 'preact', logLevel: 'silent',
  plugins: [{
    name: 'stubs',
    setup(esbuild) {
      esbuild.onResolve({ filter: /^\.\.?\/.*\.tsx?$/ }, (args) => {
        const file = path.resolve(args.resolveDir, args.path);
        const name = path.relative(UI, file).split(path.sep).join('/');
        return name in STUBS ? { path: name, namespace: 'stub' } : { path: file };
      });
      esbuild.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ contents: STUBS[args.path]!, loader: 'js', resolveDir: path.join(UI, path.dirname(args.path)) }));
    },
  }],
});
const exported = (await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0]!.text).toString('base64'))) as { WorkRow: (props: unknown) => unknown };

/** A vnode tree as flat markup: components called, attributes `class` and `src` kept. */
function draw(node: any): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(draw).join('');
  const { type, props } = node;
  if (typeof type === 'function') return draw(type(props));
  const attrs = ['class', 'src', 'role'].filter((name) => props?.[name] !== undefined).map((name) => ` ${name}="${props[name]}"`).join('');
  return `<${type}${attrs}>${draw(props?.children)}</${type}>`;
}

const rowOf = (who: string) => ({ task: { id: 't1', title: 'Plan the offsite', status: 'open', owner: who }, who, parts: [], running: false });
const render = (who: string) => draw(exported.WorkRow({ row: rowOf(who), index: new Map(), now: 0, selected: false, noCreated: true }));

test('the owner has a portrait: the row shows it, above the name', () => {
  const html = render('ag_mara');
  assert.match(html, /<span class="avatar agent"[^>]*><img src="file:\/\/ffff"><\/img><\/span><span class="ai-who-name">Mara<\/span>/);
});

test('the owner has no portrait: the row shows initials, and the name stays', () => {
  const html = render('ag_ben');
  assert.match(html, /<span class="avatar agent"[^>]*><span>BH<\/span><\/span><span class="ai-who-name">Ben Hart<\/span>/);
});

test('a task without an owner yet (the team) has a name and no face', () => {
  const html = render('team');
  assert.match(html, /<span class="ai-who"><span class="ai-who-name">Team<\/span><\/span>/);
  assert.doesNotMatch(html, /class="avatar/);
});

test('the owner is the person: "You" and the round human face', () => {
  const html = render('human');
  assert.match(html, /<span class="avatar human"[^>]*><span>Y<\/span><\/span><span class="ai-who-name">You<\/span>/);
});

test('an archived agent (only in knownAgentMap) keeps its portrait and name', () => {
  const html = render('ag_old');
  assert.match(html, /<span class="avatar agent"[^>]*><img src="file:\/\/eeee"><\/img><\/span><span class="ai-who-name">Old Pal<\/span>/);
});

test('an owner found in no map gets a "?" face and the name "Former member"', () => {
  const html = render('ag_gone');
  assert.match(html, /<span class="avatar agent"[^>]*><span>\?<\/span><\/span><span class="ai-who-name">Former member<\/span>/);
});
