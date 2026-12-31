// What a plugin wrote or made, as the window shows it (ui/lib/plugin-author.ts, chat/PluginByline.tsx), drawn for real: its
// title, icon and the mark "Plugin" while it is here, the kept title and a neutral icon once it is gone, never its raw id, never
// a person's or an agent's look – also when its title is somebody's name –, and a click leads to Settings › Plugins. The real
// message, quote, task start, task facts and task row run here with the real store and names (bundled with esbuild, in node:vm
// over a small DOM stand-in); the connection, the router and what stands around them are stand-ins.
// Owns: these assertions. Never: talks to a runtime, or checks what a plugin may do.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import type { Message } from '../../../src/shared/model/chat.ts';
import type { Task } from '../../../src/shared/model/tasks.ts';
import { pluginAuthor } from '../../../src/shared/model/external-contacts.ts';
import { todoActions } from '../../../src/ui/tasks/todo-actions.ts';
import { Node, tinyDocument } from '../../helpers/dom-node.ts';
import { test } from 'node:test';
import { build } from '../../../scripts/esbuild-api.mjs';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const REAL = new RegExp(`(${[
  'chat/(MessageItem|PluginByline|ReplyQuote|TaskStart)\\.tsx', 'chat/(row-preview|message-rows|task-start)\\.ts', 'boot/plugin-authors\\.ts',
  'lib/(avatar|ui)\\.tsx', 'lib/(store|chat-map|chat-lines|chat-order|chat-naming|people|self-identity|task-map|day-store|app-card|member-page|plugin-author|format)\\.ts',
  'plugins/(PluginIcon\\.tsx|icon-kind\\.ts)', 'tasks/(TaskFacts|TodoRow)\\.tsx', 'tasks/when-text\\.ts', 'team/(people-model|model)\\.ts',
].join('|').replaceAll('/', '[\\\\/]')})$`);
const STUBS: Record<string, string> = {
  'rpc.ts': `export const rpc = { call: async () => undefined, on: () => () => {}, onOpen: () => () => {}, status: { value: 'open', peek: () => 'open' } };
    export const desktopPort = undefined; export class RpcError extends Error {} export const errorText = String;`,
  'session.ts': `import { signal } from '@preact/signals'; export const session = signal(null); export const can = () => true; export const loadSession = async () => {}; export const isOwner = () => true; export const sessionConfirmed = () => true;`,
  'platform.ts': `import { signal } from '@preact/signals'; export const isMobile = signal(false); export const bridge = undefined; export const platform = 'desktop';`,
  'router.ts': `import { signal } from '@preact/signals'; export const route = signal({ view: 'tasks' });
    export const foundGone = () => {}, leaveRemovedMeeting = () => {}, thingGone = () => {}, thingHere = () => {};
    const to = (name) => (id) => { globalThis.went.push([name, id]); };
    export const go = { settings: to('settings'), agent: to('agent'), person: to('person'), chat: to('chat'), task: to('task') };`,
  'plugins.ts': `import { signal } from '@preact/signals'; export const plugins = signal(null); export const pluginsLoad = { hold: () => () => {} };`,
  'files.ts': 'export const usePictureUrl = () => null;',
  'icons.tsx': `import { h } from 'preact'; export const Icon = ({ name }) => h('i', { 'data-icon': name });`,
  'MessageBody.tsx': `import { h } from 'preact'; export const MessageBody = ({ message }) => h('p', null, message.body);`,
  'message-keys.ts': 'export const keysIn = () => [], canSaveFrom = () => false, keysLine = () => "", maskedBody = (body) => body, saveAsSecret = async () => {};',
  'context-menu.tsx': 'export const useContextMenu = () => ({}), openContextMenu = () => {};',
  'task-cache.ts': `import { taskViews } from '../lib/task-map.ts'; export const useTask = (id) => taskViews.value.get(id);`,
  'overview.ts': 'export const overviewOf = () => "", waitText = (why) => why;',
};
/** Everything else under src/ui: each name the real file exports, as a function that does nothing. */
const nothing = (file: string) => {
  const source = readFileSync(file, 'utf8');
  const own = [...source.matchAll(/export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+(\w+)/g)].map((match) => match[1]!);
  const listed = [...source.matchAll(/export\s+(?:const\s+)?\{([^}]*)\}/g)].flatMap((match) => match[1]!.split(','))
    .map((name) => name.trim()).filter((name) => name && !name.startsWith('type ')).map((name) => name.split(/\s+as\s+/).at(-1)!);
  return [...new Set([...own, ...listed])].map((name) => `export const ${name} = () => undefined;`).join('\n');
};

const bundle = await build({
  stdin: { resolveDir: UI, loader: 'ts', contents: `export { h, render } from 'preact';
    export { MessageItem } from './chat/MessageItem.tsx'; export { TaskStart } from './chat/TaskStart.tsx'; export { ReplyQuote } from './chat/ReplyQuote.tsx';
    export { TaskFacts } from './tasks/TaskFacts.tsx'; export { TodoRow } from './tasks/TodoRow.tsx'; export { rowPreview } from './chat/row-preview.ts';
    export { memberName, partnerPage } from './lib/chat-naming.ts'; export { openMemberPage } from './lib/member-page.ts';
    export { agentName, allAgents, messagesFor, settings } from './lib/store.ts'; export { people } from './lib/people.ts'; export { putTask } from './lib/task-map.ts';
    export { plugins } from './plugins/plugins.ts'; export { followPluginAuthors } from './boot/plugin-authors.ts'; export { pluginLabel } from './lib/plugin-author.ts';` },
  bundle: true, write: false, format: 'iife', globalName: 'page', jsx: 'automatic', jsxImportSource: 'preact', logLevel: 'silent',
  plugins: [{
    name: 'stubs',
    setup(esbuild) {
      esbuild.onResolve({ filter: /^\.\.?\// }, (args) => {
        const full = path.resolve(args.resolveDir, args.path);
        if (!full.startsWith(UI) || REAL.test(full)) return undefined;
        return { path: full, namespace: 'stub' };
      });
      esbuild.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ loader: 'js', resolveDir: path.dirname(args.path), contents: STUBS[path.basename(args.path)] ?? nothing(args.path) }));
    },
  }],
});

const PICTURE = 'data:image/png;base64,AAAA';
const GARDEN = pluginAuthor('garden', 'Garden');
const settle = () => new Promise((resolve) => setTimeout(resolve, 40));
const element = (name: string) => Object.assign(new Node(name), { style: {} });

interface Page {
  h: (type: unknown, props: object | null) => unknown;
  render: (what: unknown, into: Node) => void;
  rowPreview: (chat: object, nameOf: (id: string) => string | undefined) => string;
  memberName: (id: string) => string | undefined;
  partnerPage: (member: object) => { kind: string; id: string } | undefined;
  openMemberPage: (page: object) => void;
  agentName: (id: string) => string;
  pluginLabel: (id: string) => string | undefined;
  messagesFor: (chat: string) => { value: Message[] };
  putTask: (task: object) => void;
  followPluginAuthors: () => void;
  [name: string]: unknown;
}

/** A window with one agent (Mira), one other person (Robin) and these plugins. */
async function page(plugins: { id: string; title: string; icon?: string }[]) {
  const went: [string, string][] = [];
  const body = new Node('body');
  const context: Record<string, unknown> = {
    document: Object.assign(new Node('#document'), tinyDocument, { body, activeElement: body, querySelector: () => null, createElement: element, createElementNS: (_: string, name: string) => element(name) }),
    console, URL, setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask, requestAnimationFrame: (run: () => void) => setTimeout(run, 0), cancelAnimationFrame: clearTimeout, went,
  };
  context.window = context.self = context;
  vm.runInNewContext(`${bundle.outputFiles[0]!.text}\nglobalThis.page = page;`, context);
  const ui = context.page as Page;
  const set = (name: string, value: unknown) => { (ui[name] as { value: unknown }).value = value; };
  set('settings', { profile: { name: 'Sam' } });
  set('allAgents', [{ id: 'ag_mira', name: 'Mira', avatar: { kind: 'initials', value: 'MI' }, createdAt: 1 }]);
  set('people', [{ id: 'per_robin', name: 'Robin', avatar: { kind: 'initials', value: '' }, role: 'member' }]);
  ui.followPluginAuthors();
  set('plugins', plugins);
  return {
    ui, went: () => JSON.parse(JSON.stringify(went)) as [string, string][],
    list: (now: { id: string; title: string; icon?: string }[]) => set('plugins', now),
    async draw(name: string, props: object) {
      const root = body.appendChild(element('div'));
      ui.render(ui.h(ui[name], props), root);
      await settle();
      return root;
    },
  };
}

const everything = (node: Node): Node[] => node.childNodes.flatMap((child) => [child, ...everything(child)]);
const withClass = (root: Node, name: string) => everything(root).filter((node) => node.attributes.class?.split(' ').includes(name));
/** Every word a person can read or hear there: the text, tooltips and labels for screen readers. */
const words = (root: Node) => [root.textContent, ...everything(root).flatMap((node) => [node.attributes.title, node.attributes['aria-label'], node.attributes.alt])].filter(Boolean).join('\n');
const press = (button: Node) => button.fire('Click', { currentTarget: button, target: button, preventDefault() {}, stopPropagation() {} });

let seq = 0;
const line = (authorId: string, more: Partial<Message> = {}): Message => ({
  id: `m${seq += 1}`, conversationId: 'chat', seq, authorId, authorKind: 'external', kind: 'text', body: 'The beds are dry.', attachments: [], mentions: [],
  priority: 'normal', state: 'final', silent: false, meta: {}, createdAt: 1_000 + seq, ...more,
} as Message);
const task = (more: Partial<Task> = {}): Task => ({
  id: 'task1', title: 'Water the beds', notes: '', kind: 'task', status: 'open', assigneeId: 'human', assigneeKind: 'human', createdBy: GARDEN,
  createdAt: Date.now() - 60_000, updatedAt: 1, blockedBy: [], files: [], ...more,
} as unknown as Task);

test('a line of a plugin that is here: its icon and title of now, the mark beside them, on the side of the others', async () => {
  const at = await page([{ id: 'garden', title: 'Garden plan', icon: PICTURE }]);
  const root = await at.draw('MessageItem', { message: line(GARDEN) });
  assert.equal(withClass(root, 'author-name')[0]!.textContent, 'Garden plan', 'the title it has now, not the one it wrote under');
  assert.equal(withClass(root, 'author-tag')[0]!.textContent, 'Plugin');
  const face = withClass(root, 'avatar')[0]!;
  assert.equal(face.all('img')[0]?.attributes.src, PICTURE);
  assert.equal(face.attributes['aria-label'], 'Garden plan (plugin)');
  assert.ok(!/\b(human|person)\b/.test(`${root.all('article')[0]!.attributes.class} ${face.attributes.class}`), 'neither the own bubble nor a person');
  assert.doesNotMatch(words(root), /ext:/);
});

test('a click on its icon or its name opens Settings › Plugins, also for one that is gone', async () => {
  for (const plugins of [[{ id: 'garden', title: 'Garden' }], []]) {
    const at = await page(plugins);
    const root = await at.draw('MessageItem', { message: line(GARDEN) });
    press(withClass(root, 'avatar')[0]!);
    press(withClass(root, 'author-name')[0]!);
    assert.deepEqual(at.went(), [['settings', 'plugins'], ['settings', 'plugins']]);
  }
});

test('a removed plugin keeps the title it wrote under and a neutral icon; an open chat follows the change', async () => {
  const at = await page([{ id: 'garden', title: 'Garden plan', icon: PICTURE }]);
  const root = await at.draw('MessageItem', { message: line(GARDEN) });
  at.list([]);
  await settle();
  assert.equal(withClass(root, 'author-name')[0]!.textContent, 'Garden');
  assert.equal(withClass(root, 'author-tag')[0]!.textContent, 'Plugin');
  assert.equal(withClass(root, 'avatar')[0]!.all('img').length, 0);
  assert.ok(withClass(root, 'avatar')[0]!.all('i')[0]?.attributes['data-icon'], 'an icon stands there, not an empty spot and not initials');
  assert.doesNotMatch(words(root), /ext:/);
});

test('a plugin of another person\'s PC never shows the title and icon of the one here with the same name, and says where it runs', async () => {
  const at = await page([{ id: 'garden', title: 'Garden plan', icon: PICTURE }]);
  const theirs = 'ext:plugin:garden@per_robin00001:Garden';
  const root = await at.draw('MessageItem', { message: line(theirs) });
  assert.equal(withClass(root, 'author-name')[0]!.textContent, 'Garden');
  assert.equal(withClass(root, 'author-tag')[0]!.textContent, 'Plugin on another PC');
  assert.equal(withClass(root, 'avatar')[0]!.all('img').length, 0);
  assert.deepEqual([at.ui.agentName(theirs), at.ui.memberName(theirs)], ['Garden (plugin on another PC)', 'Garden (plugin on another PC)']);
  at.ui.putTask(task({ createdBy: theirs }));
  const start = await at.draw('TaskStart', { taskId: 'task1', roomId: 'task1', lines: [] });
  assert.equal(withClass(start, 'message-author')[0]!.textContent, 'GardenPlugin on another PC');
  const facts = await at.draw('TaskFacts', { roomId: 'task1' });
  assert.match(facts.textContent, /^Started by Garden \(plugin on another PC\) · /);
  assert.doesNotMatch(words(root) + words(start) + words(facts), /ext:|per_/);
});

test('a plugin of another person\'s PC carries the name of that person, once this window knows it', async () => {
  const at = await page([]);
  const theirs = 'ext:plugin:garden@per_robin00001:Garden';
  const root = await at.draw('MessageItem', { message: line(theirs) });
  (at.ui.people as { value: unknown }).value = [{ id: 'per_robin00001', name: 'Robin', avatar: { kind: 'initials', value: '' }, role: 'member' }];
  await settle();
  assert.equal(withClass(root, 'message-author')[0]!.textContent, 'GardenRobin\'s plugin', 'the open chat follows, and the title still stands first');
  assert.equal(withClass(root, 'plugin').length, 1, 'its icon, no picture of Robin');
  assert.deepEqual([at.ui.agentName(theirs), at.ui.memberName(theirs), at.ui.pluginLabel(theirs)], Array(3).fill('Garden (Robin\'s plugin)'));
  assert.equal(at.ui.pluginLabel(GARDEN), 'Garden (plugin)', 'the own one stays as it is');
});

test('on a member\'s PC the company\'s plugin is never called the reader\'s own', async () => {
  const at = await page([{ id: 'focus', title: 'Focus' }]);
  const theirs = 'ext:plugin:focus@human:Focus'; // 'human' is the reader there, and the CEO is 'owner'
  const reader = { id: 'human', name: 'Lena', avatar: { kind: 'initials', value: '' }, role: 'member' };
  const list = (people: object[]) => { (at.ui.people as { value: unknown }).value = people; };
  list([reader]);
  assert.equal(at.ui.pluginLabel(theirs), 'Focus (plugin on another PC)');
  list([reader, { ...reader, id: 'owner', name: 'Sam' }]);
  assert.equal(at.ui.pluginLabel(theirs), 'Focus (Sam\'s plugin)');
  assert.equal(at.ui.pluginLabel(pluginAuthor('focus', 'Focus')), 'Focus (plugin)', 'the reader\'s own one');
});

test('an id from another device without a title, or one nobody can read, is still a plugin with a readable name', async () => {
  const at = await page([]);
  for (const id of ['ext:plugin:garden:', 'ext:plugin:garden', 'ext:plugin:garden%20plan:', 'ext:plugin:%E0%A4%A:Robin', 'ext:plugin::']) {
    const root = await at.draw('MessageItem', { message: line(id) });
    assert.equal(withClass(root, 'author-tag')[0]?.textContent, 'Plugin', id);
    assert.equal(withClass(root, 'plugin').length, 1, id);
    assert.match(withClass(root, 'author-name')[0]!.textContent, /\w/);
    assert.doesNotMatch(words(root), /ext:|undefined|Former member/, id);
  }
});

test('a plugin with a person\'s or an agent\'s name is never taken for them', async () => {
  const at = await page([{ id: 'r', title: 'Robin' }, { id: 'm', title: 'Mira' }]);
  for (const [id, title] of [['r', 'Robin'], ['m', 'Mira']] as const) {
    const author = pluginAuthor(id, title);
    const root = await at.draw('MessageItem', { message: line(author) });
    assert.equal(withClass(root, 'message-author')[0]!.textContent, `${title}Plugin`);
    assert.equal(withClass(root, 'plugin').length, 1, 'its icon, no initials and no picture of theirs');
    assert.equal(at.ui.agentName(author), `${title} (plugin)`);
    assert.equal(at.ui.memberName(author), `${title} (plugin)`);
  }
  const person = await at.draw('MessageItem', { message: line('per_robin', { authorKind: 'human' }) });
  const agent = await at.draw('MessageItem', { message: line('ag_mira', { authorKind: 'agent' }) });
  for (const [root, name, page] of [[person, 'Robin', 'person'], [agent, 'Mira', 'agent']] as const) {
    assert.equal(withClass(root, 'author-name')[0]!.textContent, name);
    assert.equal(withClass(root, 'author-tag').length + withClass(root, 'plugin').length, 0, `${name} stays without a mark`);
    press(withClass(root, 'author-name')[0]!);
    assert.equal(at.went().at(-1)![0], page);
  }
});

test('a title of now cannot pose as another author by its signs', async () => {
  const at = await page([{ id: 'garden', title: ' Robin\n(CEO) \u202Enimda ' }]);
  assert.equal(at.ui.pluginLabel(GARDEN), 'Robin CEO nimda (plugin)');
});

test('a reply quotes a plugin by its title and mark, above the reply and above the field', async () => {
  const at = await page([{ id: 'garden', title: 'Garden' }]);
  const first = line(GARDEN);
  const reply = line('human', { authorKind: 'human', body: 'Thanks', replyTo: first.id });
  at.ui.messagesFor('chat').value = [first, reply];
  const root = await at.draw('MessageItem', { message: reply });
  assert.equal(withClass(root, 'reply-quote-author')[0]!.textContent, 'Garden (plugin)');
  const field = await at.draw('ReplyQuote', { conversationId: 'chat', messageId: first.id, onCancel: () => {} });
  assert.equal(withClass(field, 'reply-quote-author')[0]!.textContent, 'Replying to Garden (plugin)');
  assert.doesNotMatch(words(root) + words(field), /ext:/);
});

test('a task a plugin made says so: its start, "Started by" and its row', async () => {
  const at = await page([{ id: 'garden', title: 'Garden', icon: PICTURE }]);
  at.ui.putTask(task());
  const start = await at.draw('TaskStart', { taskId: 'task1', roomId: 'task1', lines: [] });
  assert.equal(withClass(start, 'message-author')[0]!.textContent, 'GardenPlugin');
  assert.match(start.all('article')[0]!.attributes.class!, /\bagent\b/, 'on the side of the others');
  press(withClass(start, 'author-name')[0]!);
  assert.deepEqual(at.went(), [['settings', 'plugins']]);
  const facts = await at.draw('TaskFacts', { roomId: 'task1' });
  assert.match(facts.textContent, /^Started by Garden \(plugin\) · /);
  const row = await at.draw('TodoRow', { task: task(), now: Date.now() });
  assert.match(row.textContent, /from Garden \(plugin\)/);
  at.list([]);
  await settle();
  assert.match(facts.textContent, /^Started by Garden \(plugin\) · /, 'also once it is removed');
  assert.doesNotMatch(words(start) + words(facts) + words(row), /ext:/);
});

test('the chat list names the plugin before its line, also in a chat of two', async () => {
  const at = await page([{ id: 'garden', title: 'Garden' }]);
  const members = [{ memberId: 'human', kind: 'human' }, { memberId: 'ag_mira', kind: 'agent' }];
  const nameOf = (id: string) => at.ui.pluginLabel(id) ?? (id === 'ag_mira' ? 'Mira' : undefined);
  at.ui.messagesFor('chat').value = [line(GARDEN)];
  assert.equal(at.ui.rowPreview({ id: 'chat', members }, nameOf), 'Garden (plugin): The beds are dry.');
  at.ui.messagesFor('other').value = [line('ag_mira', { authorKind: 'agent', conversationId: 'other' })];
  assert.equal(at.ui.rowPreview({ id: 'other', members }, nameOf), 'The beds are dry.', 'an agent\'s line in its own chat stays without a name');
});

test('a chat that is only with a plugin leads to Settings › Plugins, not to a page of a person', async () => {
  const at = await page([]);
  const partner = at.ui.partnerPage({ memberId: GARDEN, kind: 'external' });
  assert.equal(partner?.kind, 'plugin');
  at.ui.openMemberPage(partner!);
  assert.deepEqual(at.went(), [['settings', 'plugins']]);
});

test('nobody waits for a plugin\'s to-do: the person removes it instead of declining it', () => {
  const may = (createdBy: string) => { const { decline, remove } = todoActions(task({ createdBy })); return { decline, remove }; };
  assert.deepEqual(may(GARDEN), { decline: false, remove: true });
  assert.deepEqual(may('human'), { decline: false, remove: true });
  assert.deepEqual(may('ag_mira'), { decline: true, remove: false });
});
