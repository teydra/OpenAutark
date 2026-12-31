// The real meeting controls over a synthetic private topic poll: the call can change under a button,
// an agent cannot inherit another's answer and approval is not consent to open a microphone.
// Owns: these screen actions and their outgoing payloads. Never: connects to a service or opens media.

import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import type { RoomTopic } from '../../../src/shared/model/room-topics.ts';
import { Node, tinyDocument } from '../../helpers/dom-node.ts';
import { test } from 'node:test';
import { build } from '../../../scripts/esbuild-api.mjs';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const stubs: Record<string, string> = {
  'calls/call-live-store.ts': 'export const demo = false;',
  'lib/chat-map.ts': `import { signal } from '@preact/signals';
    export const conversationMap = signal(new Map([[lab.chat.id, lab.chat]]));`,
  'lib/session.ts': `import { signal } from '@preact/signals';
    export const session = signal(lab.who), negotiated = session, can = (method) => !lab.blocked.includes(method);
    export const sessionConfirmed = () => true;`,
  'lib/store-text-only.ts': 'export const iosStoreTextOnly = () => false;',
  'lib/rpc.ts': `import { signal } from '@preact/signals';
    export const rpc = { status: signal('open'), async call(method, params) {
      if (method === 'calls.roomTopics') return lab.topics;
      lab.sent.push([method, params]); return { state: 'approved' };
    } };`,
  'lib/toasts.ts': 'export const toastError = (_, message) => lab.errors.push(message);',
  'lib/ui.tsx': 'export const Icon = () => null, Spinner = () => null;',
  'meeting/open-meeting.ts': 'export const joinMeeting = async (...args) => { lab.joins.push(args); };',
  'meeting/RoomVisibility.tsx': 'export const RoomVisibility = () => null;',
  'settings/controls.tsx': `import { h } from 'preact';
    export const Row = ({ children }) => children, Group = Row;
    export const Segmented = (props) => h('entry', { onChoose: (e) => { if (props.again || e.value !== props.value) props.onChange(e.value); } }, props.value);
    export const Toggle = (props) => h('switch', { onChoose: () => props.onChange(!props.checked) }, String(props.checked));`,
};

const bundle = await build({
  stdin: { resolveDir: UI, loader: 'ts', contents: `
    export { h, render } from 'preact';
    export { RoomJoin, RoomResponses } from './meeting/RoomResponses.tsx';
    export { RoomControls } from './meeting/RoomControls.tsx';
    export { watchRoomTopics } from './meeting/room-topics.ts';` },
  bundle: true, write: false, format: 'iife', globalName: 'page', jsx: 'automatic', jsxImportSource: 'preact', logLevel: 'silent',
  plugins: [{
    name: 'meeting-stubs',
    setup(esbuild) {
      esbuild.onResolve({ filter: /^\.\.?\/.*\.tsx?$/ }, (args) => {
        const file = path.resolve(args.resolveDir, args.path);
        const name = path.relative(UI, file).split(path.sep).join('/');
        return name in stubs ? { path: name, namespace: 'stub' } : { path: file };
      });
      esbuild.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path: name }) => ({
        contents: stubs[name]!, loader: 'js', resolveDir: path.join(UI, path.dirname(name)),
      }));
    },
  }],
});

const here = { conversationId: 'standup', callId: 'morning' };
const topic: RoomTopic = { ...here, entry: 'ask', state: 'ready', requests: [] };
const chat = { id: here.conversationId, chatRef: 'ref', settings: { meeting: 'restricted' } };
const settle = () => new Promise<void>((done) => setImmediate(done));
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

async function screen(first: RoomTopic = topic, who = { kind: 'owner', secure: true }) {
  const lab = { who: { ...who, allowedMethods: ['calls.roomTopics', 'calls.roomReply', 'calls.start'] },
    chat: first.offer ? { ...chat, settings: { room: true, roomMatching: true, roomEntry: 'ask' } } : chat, topics: [first], sent: [] as unknown[], joins: [] as unknown[], errors: [] as string[], blocked: [] as string[] };
  let poll: () => void = () => assert.fail('the stage did not subscribe');
  const context = vm.createContext({
    lab, document: tinyDocument, queueMicrotask, console,
    setTimeout(fn: () => void) { poll = fn; return 1; }, clearTimeout() {},
  });
  vm.runInContext(bundle.outputFiles[0]!.text, context);
  const page = context['page'] as {
    watchRoomTopics(calls: () => object[]): () => void;
    h(component: unknown, props: object): unknown; render(node: unknown, root: Node): void;
    RoomJoin: unknown; RoomResponses: unknown; RoomControls: unknown;
  };
  page.watchRoomTopics(() => [{ ...here, state: 'running' }]);
  await settle();
  const root = new Node('main');
  const show = (name: 'RoomJoin' | 'RoomResponses' | 'RoomControls', props: object = here) => {
    page.render(page.h(page[name], props), root);
  };
  const button = (label: string) => {
    const node = root.all('button').find((one) => one.textContent === label);
    assert.ok(node, label);
    return node;
  };
  const change = async (value: RoomTopic) => { lab.topics = [value]; poll(); await settle(); };
  return { lab, root, show, button, change };
}

test('an offer and approval leave the microphone closed until Join on this very call', async () => {
  const { lab, root, show, button, change } = await screen({ ...topic, offer: 'Your agenda item' });
  show('RoomJoin', { chat, callId: here.callId });
  assert.doesNotMatch(root.textContent, /Your agenda item/); // no offers in a restricted meeting, even from a stale poll
  const matching = { ...chat, settings: { room: true, roomMatching: true, roomEntry: 'ask' } };
  show('RoomJoin', { chat: matching, callId: here.callId });
  assert.match(root.textContent, /Your agenda item/);
  button('Decline').fire('Click');
  await settle();
  await change(topic);
  button('Request').fire('Click');
  await settle();
  await change({ ...topic, state: 'pending' });
  assert.ok('disabled' in button('Pending').attributes);
  await change({ ...topic, state: 'approved' });
  assert.deepEqual(plain(lab.sent), [
    ['calls.roomReply', { ...here, action: 'decline' }], ['calls.roomReply', { ...here, action: 'request' }],
  ]);
  assert.equal(lab.joins.length, 0);
  button('Join').fire('Click');
  assert.deepEqual(plain(lab.joins), [['standup', 'morning']]);
  assert.deepEqual(lab.errors, []);
});

test('a different call cannot show the offer, reuse approval or reveal a private question', async () => {
  const { root, show, button, change } = await screen({ ...topic, state: 'approved', offer: 'Old offer' });
  show('RoomJoin', { chat, callId: 'afternoon' });
  assert.ok('disabled' in button('Checking').attributes);
  assert.doesNotMatch(root.textContent, /Old offer/);
  await change({ ...topic, state: 'inside', question: { id: 'q', name: 'Bea', text: 'Ready?' } });
  show('RoomResponses', { ...here, callId: 'afternoon' });
  assert.equal(root.textContent, '');
  show('RoomResponses', { ...here, conversationId: 'outside' });
  assert.equal(root.textContent, '');
});

test('approval decisions address the exact request, not the displayed name', async () => {
  const { lab, show, root } = await screen({ ...topic, state: 'inside', requests: [
    { name: 'Kim', kind: 'person', requestId: 'p' }, { name: 'Kim', kind: 'agent', requestId: 'a' },
  ] });
  show('RoomResponses');
  assert.match(root.textContent, /Kim \(AI\)/);
  const buttons = root.all('button');
  buttons[0]!.fire('Click');
  buttons[3]!.fire('Click');
  await settle();
  assert.deepEqual(plain(lab.sent), [
    ['calls.roomReply', { ...here, action: 'allow', requestId: 'p' }], ['calls.roomReply', { ...here, action: 'deny', requestId: 'a' }],
  ]);
});

test('private answers in a restricted room: discard an old draft, trim text and send no text on Busy', async () => {
  const question = { name: 'Bea', id: 'one', text: 'Ready?' };
  const inside = { ...topic, state: 'inside' as const, question };
  const { lab, root, show, button, change } = await screen(inside);
  show('RoomResponses');
  assert.match(root.textContent, /Ready\?/);
  assert.match(root.textContent, /Busy stops agent questions for the rest of this call/);
  const type = async (value: string) => {
    root.all('textarea')[0]!.fire('Input', { currentTarget: { value } });
    await settle();
  };
  await type('not for the next question');
  await change({ ...inside, question: { ...question, id: 'two' } });
  assert.ok('disabled' in button('Answer').attributes);
  await type(' '.repeat(3));
  assert.ok('disabled' in button('Answer').attributes);
  await type('x'.repeat(2001));
  assert.ok('disabled' in button('Answer').attributes);
  await type('  I am ready.  ');
  button('Answer').fire('Click');
  await settle();
  await change({ ...inside, question: { ...question, id: 'three' } });
  await type('not sent');
  button('Busy').fire('Click');
  await settle();
  assert.deepEqual(plain(lab.sent), [
    ['calls.roomReply', { ...here, action: 'answer', requestId: 'two', text: 'I am ready.' }],
    ['calls.roomReply', { ...here, action: 'busy', requestId: 'three' }],
  ]);
  await change({ ...inside, state: 'ready' });
  assert.equal(root.textContent, '');
});

test('settings use separate patches, no matching for invited meetings or outside links', async () => {
  const { lab, root, show } = await screen();
  show('RoomControls', { chat });
  assert.equal(root.all('entry')[0]!.textContent, 'ask');
  assert.equal(root.all('switch').length, 0);
  root.all('entry')[0]!.fire('Choose', { value: 'open' });
  await settle();
  const company = { id: 'ch_default_company_room', settings: { room: true } };
  show('RoomControls', { chat: company });
  assert.equal(root.all('entry')[0]!.textContent, 'open');
  assert.equal(root.all('switch')[0]!.textContent, 'true');
  root.all('switch')[0]!.fire('Choose');
  await settle();
  assert.deepEqual(plain(lab.sent), [
    ['chats.update', { id: chat.id, chatRef: 'ref', settings: { roomEntry: 'open' } }],
    ['chats.update', { id: company.id, settings: { roomMatching: false } }],
  ]);
  show('RoomControls', { chat: { ...company, settings: { room: true, outsideLink: 'https://example.org/' } } });
  assert.equal(root.all('switch').length, 0);
  show('RoomControls', { chat: { ...company, readOnly: true } });
  assert.equal(root.textContent, '');
  lab.blocked.push('chats.update');
  show('RoomControls', { chat: company });
  assert.equal(root.textContent, '');
});

test('only an owner or their securely paired device can set entry', async () => {
  for (const [kind, secure, expected] of [['device', true, 1], ['device', false, 0], ['owner', false, 0], ['person', true, 0], ['agent', true, 0]] as const) {
    const { root, show } = await screen(topic, { kind, secure });
    show('RoomControls', { chat });
    assert.equal(root.all('entry').length, expected);
  }
});

test('tap the selected Entry to keep it on moving an unused private meeting, but only once', async () => {
  const { lab, root, show } = await screen();
  for (const settings of [{ ...chat.settings, roomEntry: 'ask', automaticEntry: 'ask' }, { ...chat.settings, roomEntry: 'ask' }]) {
    show('RoomControls', { chat: { ...chat, settings, lastSeq: 0 } });
    root.all('entry')[0]!.fire('Choose', { value: 'ask' });
    await settle();
  }
  assert.deepEqual(plain(lab.sent), [['chats.update', { id: chat.id, chatRef: 'ref', settings: { roomEntry: 'ask' } }]]);
});
