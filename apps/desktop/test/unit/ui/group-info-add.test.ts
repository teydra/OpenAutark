// Render the real details disclosure, member picker and panel over synthetic contacts and a tiny DOM.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { TestContext } from 'node:test';
import * as preact from 'preact';
import * as compat from 'preact/compat';
import * as hooks from 'preact/hooks';
import * as jsx from 'preact/jsx-runtime';
import * as signals from '@preact/signals';
import { act } from 'preact/test-utils';
import { Node, tinyDocument } from '../../helpers/dom-node.ts';
import { test, transformSync } from '../../helpers/esbuild-gate.ts';
import * as leave from '../../../src/ui/chat/leave.ts';

function details(t: TestContext, permissions: string[], { direct = false, meeting = false, task = false } = {}) {
  const root = new Node('main');
  const doc = Object.assign(new Node('document'), tinyDocument, { activeElement: root });
  class Element extends Node {
    get isConnected() { return root.contains(this); }
    closest() { return null; }
    querySelector(selector: string) { return selector === '[autofocus]' ? this.all('input').find(i => 'autofocus' in i.attributes || 'autoFocus' in i.attributes) : null; }
    focus() { doc.activeElement = this; }
  }
  doc.createElementNS = (_, name) => new Element(name);
  const calls: unknown[] = [];
  const agents = [{ id: 'a', name: 'Ada' }, { id: 'b', name: 'Ben' }, { id: 'c', name: 'Cy', archivedAt: 1 }];
  const noop = () => null;
  const chat = { id: meeting ? 'meeting' : task ? 'task' : 'group', task, settings: { direct, room: meeting }, members: [{ kind: 'agent', memberId: 'a' }] };
  const modules: Record<string, any> = {
    preact, 'preact/hooks': hooks, 'preact/jsx-runtime': jsx, 'preact/compat': compat, '@preact/signals': signals,
    'icons.tsx': { Icon: noop }, 'leave.ts': leave,
    'session.ts': { can: (key: string) => permissions.includes(key) },
    'people.ts': { isPersonSession: () => false, colleagues: () => [{ id: 'p', name: 'Pat', status: 'active' }] },
    'guest-host.ts': { guestAccess: () => 'off' },
    'open-meeting.ts': { meetingName: () => 'Meeting', canInvite: () => false },
    'store.ts': { conversationMap: { value: new Map([[chat.id, chat]]) }, agents: { value: agents }, knownAgentMap: { value: new Map(agents.map(a => [a.id, a])) }, conversations: {} },
    'rpc.ts': { rpc: { call: (...args: unknown[]) => calls.push(args) } },
    'avatar.tsx': { agentMembers: () => ['a'] }, 'chat-naming.ts': { otherPeople: () => [] },
    'context-menu.tsx': { useContextMenu: noop }, 'working.ts': { workingIn: () => [] },
    'TaskFacts.tsx': { TaskFacts: () => 'Task facts' },
    'profile-model.ts': { profilePartner: () => direct }, 'chat-face.tsx': { ChatFace: noop, chatTitle: () => 'Group' },
    'MessageSearch.tsx': { MessageSearch: ({ query }: { query: string }) => query }, 'Notes.tsx': { Notes: () => 'Notes' },
    'chat-actions.ts': { parentChoices: () => [] },
    'controls.tsx': { Group: ({ children }: { children: preact.ComponentChildren }) => children, Row: ({ label }: { label: string }) => label },
  };
  Object.assign(globalThis, { document: doc });
  t.after(() => { preact.render(null, root as any); Reflect.deleteProperty(globalThis, 'document'); });
  const load = (file: string) => {
    const source = readFileSync(new URL('../../../src/ui/' + file, import.meta.url), 'utf8');
    const { code } = transformSync(source, { loader: 'tsx', format: 'cjs', jsx: 'automatic', jsxImportSource: 'preact' });
    const mod = { exports: {} };
    new Function('module', 'exports', 'require', code)(mod, mod.exports, (id: string) => modules[id] ?? modules[id.split('/').pop()!] ?? {});
    modules[file.split('/').pop()!] = mod.exports;
  };
  load('lib/shell-state.ts');
  modules['shell-state.ts'] = { ...modules['shell-state.ts'], openMemberProfile: () => calls.push('profile') };
  load('chat/threads.ts');
  load('lib/back-layers.ts');
  load('lib/panel.tsx');
  load('lib/popover.tsx');
  modules['ui.tsx'] = { Icon: noop, AgentAvatar: noop, Popover: modules['popover.tsx'].Popover };
  for (const name of ['PeopleMembers', 'Members', 'Advanced']) load('chat/details/' + name + '.tsx');
  load('chat/ChatDetails.tsx');
  load('meeting/MeetingSettings.tsx');
  act(() => preact.render([
    meeting
      ? preact.h(modules['MeetingSettings.tsx'].MeetingSettings, { conversationId: chat.id })
      : preact.h(modules['ChatDetails.tsx'].ChatDetails, { chat }),
    preact.h(modules['panel.tsx'].PanelHost, {}),
  ], root as any));
  const buttons = (name: string) => root.all('button').filter(b => (b.attributes['aria-label'] ?? b.textContent) === name);
  const click = (name: string) => {
    assert.equal(buttons(name).length, 1, name);
    const button = buttons(name)[0]!;
    doc.activeElement = button;
    act(() => button.fire('Click'));
  };
  return { root, doc, buttons, click, calls, back: modules['back-layers.ts'] };
}

test('Group info keeps search, Profile and Notes visible and offers Add only inside Advanced', t => {
  const { root, click, calls, buttons } = details(t, ['chats.members', 'chats.update']);
  assert.equal(root.all('input')[0]?.attributes.placeholder, 'Search messages');
  assert.match(root.textContent, /Notes/);
  const search = root.all('input')[0]!;
  act(() => search.fire('input', { currentTarget: { value: 'needle' } }));
  assert.match(root.textContent, /needle/);
  assert.doesNotMatch(root.textContent, /Advanced|Notes|Ada/);
  act(() => search.fire('input', { currentTarget: { value: '' } }));
  click('Ada');
  assert.equal(buttons('Add member').length, 0);
  click('Advanced');
  assert.match(root.textContent, /Notifications/);
  click('Add member');
  assert.deepEqual(root.all('button').filter(b => b.attributes.role === 'option').map(b => b.textContent), ['PatPerson', 'Ben']);
  click('Ben');
  assert.deepEqual(calls, ['profile', ['chats.members', { id: 'group', add: ['b'] }]]);
  assert.equal(root.all('input').length, 1);
});

for (const extra of [[], ['chats.archive', 'chats.delete']]) {
  test('membership without update exposes only Add under Advanced even with ' + JSON.stringify(extra), t => {
    const { root, click, buttons, calls } = details(t, ['chats.members', ...extra]);
    assert.equal(buttons('Add member').length, 0);
    click('Advanced');
    assert.equal(root.all('section').find(s => s.attributes['aria-label'] === 'Advanced')?.textContent, 'AdvancedAdd member');
    click('Add member');
    click('Ben');
    assert.deepEqual(calls, [['chats.members', { id: 'group', add: ['b'] }]]);
  });
}

for (const permissions of [['chats.members'], ['chats.members', 'chats.update']]) {
  test('Task room keeps Add in Members with ' + permissions.join(' and '), t => {
    const { root, click, calls, buttons } = details(t, permissions, { task: true });
    assert.match(root.textContent, /Task facts/);
    const members = root.all('section').find(s => s.attributes['aria-label'] === 'Members');
    assert.equal(buttons('Add member').length, 1);
    assert.ok(members?.contains(buttons('Add member')[0]!));
    if (permissions.includes('chats.update')) {
      click('Advanced');
      const advanced = root.all('section').find(s => s.attributes['aria-label'] === 'Advanced');
      assert.equal(advanced?.textContent, 'AdvancedNotifications');
    } else assert.equal(buttons('Advanced').length, 0);
    click('Add member');
    click('Ben');
    assert.deepEqual(calls, [['chats.members', { id: 'task', add: ['b'] }]]);
  });

  test('Meeting settings keeps Add in Members with ' + permissions.join(' and '), t => {
    const { root, click, calls, buttons } = details(t, permissions, { meeting: true });
    assert.equal(buttons('Advanced').length, 0);
    const members = root.all('section').find(s => s.attributes['aria-label'] === 'Members');
    assert.ok(members?.contains(buttons('Add member')[0]!));
    click('Add member');
    click('Ben');
    assert.deepEqual(calls, [['chats.members', { id: 'meeting', add: ['b'] }]]);
  });
}

for (const [label, permissions, direct] of [
  ['read only', [], false], ['update only', ['chats.update'], false],
  ['direct', ['chats.members', 'chats.update'], true], ['direct membership only', ['chats.members'], true],
] as const) {
  test('Meeting settings ' + label + ' has no Add member', t => {
    const { buttons } = details(t, [...permissions], { direct, meeting: true });
    assert.equal(buttons('Ada').length, 1);
    assert.equal(buttons('Add member').length, 0);
  });

  test('Chat details ' + label + ' has no Add member', t => {
    const { buttons, click } = details(t, [...permissions], { direct });
    if (permissions.some(p => p === 'chats.update')) click('Advanced');
    else assert.equal(buttons('Advanced').length, 0);
    assert.equal(buttons('Add member').length, 0);
  });
}

test('Escape, Close and Back restore Add focus, and collapse unmounts the picker and clears its search', async t => {
  const { root, doc, click, buttons, back } = details(t, ['chats.members']);
  click('Advanced');
  for (const close of ['Escape', 'Close', 'collapse', 'Back']) {
    click('Add member');
    await Promise.resolve();
    const search = root.all('input')[1]!;
    assert.equal(doc.activeElement, search);
    assert.match(root.textContent, /Ben/);
    act(() => search.fire('input', { currentTarget: { value: 'absent' } }));
    assert.match(root.textContent, /No matches/);
    if (close === 'collapse') click('Advanced');
    else if (close === 'Close') click('Close');
    else if (close === 'Back') act(() => back.closeBackLayer());
    else act(() => doc.fire('keydown', { key: 'Escape', preventDefault() {} }));
    await Promise.resolve();
    assert.equal(root.all('input').length, 1);
    assert.equal(back.backLayerOpen(), false);
    if (close === 'collapse') {
      assert.equal(buttons('Add member').length, 0);
      assert.equal(doc.activeElement, buttons('Advanced')[0]);
      click('Advanced');
    } else assert.equal(doc.activeElement, buttons('Add member')[0]);
    assert.equal(buttons('Add member')[0]?.attributes['aria-expanded'], 'false');
  }
});
