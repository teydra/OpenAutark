// "Team activity" in the chat list (owner 26.12.2026; src/ui/chat/team-activity.ts, list-order.ts nestChats, lib/chat-naming.ts):
// the rooms agents share stand on top – a feature's room (a task's room two or more agents write in) and an agent-only group
// such as one for planning –, the chats of two agents wait below them; a room only one agent writes in, an archived one and
// the person's own chats are no rows here; a room is named by its task, also while this window holds no copy of that task.
// Owns: these assertions. Never: renders (test/ui/team-activity.test.mjs) or decides which rooms are shared (chat/shared-rooms.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import { sidebarChat } from '../../../src/shared/text/chat-sections.ts';
import { listSection } from '../../../src/ui/chat/archive.ts';
import { teamActivity } from '../../../src/ui/chat/team-activity.ts';
import { nestChats } from '../../../src/ui/chat/list-order.ts';
import { chatTitle } from '../../../src/ui/lib/chat-naming.ts';
import { CHAT_LIST } from '../../../src/ui/lib/load.ts';
import { route } from '../../../src/ui/lib/router.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { conversations } from '../../../src/ui/lib/store.ts';
import { dropTask, putTask } from '../../../src/ui/lib/task-map.ts';
import { rememberLastChat, teamFolds } from '../../../src/ui/shell/navigation.ts';

function chat(id: string, members: string[], extra: Partial<ConversationSummary> = {}): ConversationSummary {
  return {
    id, title: id, titleNamed: true, createdBy: members[0], pinned: false, settings: {}, lastSeq: 1, createdAt: 1, updatedAt: 1, lastMessageAt: 1,
    members: members.map((memberId) => ({ conversationId: id, memberId, kind: memberId === 'human' || memberId.startsWith('per_') ? 'human' : 'agent', role: 'member', readSeq: 0, joinedAt: 1 })),
    unread: 0, working: [], openTasks: 0, ...extra,
  } as ConversationSummary;
}

const ids = (chats: readonly { id: string }[]): string[] => chats.map((one) => one.id);

test('the rooms agents share are on top, the chats of two agents below, each part in the order given', () => {
  const feature = chat('1.3.58', ['ag_ben', 'ag_tom', 'ag_mara'], { task: true, shared: true });
  const pairRoom = chat('1.3.59', ['ag_tom', 'ag_mara'], { task: true, shared: true });
  const planning = chat('planning', ['ag_tom', 'ag_mara', 'ag_ben']);
  const split = teamActivity([
    chat('tom-mara', ['ag_tom', 'ag_mara'], { settings: { direct: true } }), feature, chat('own', ['human', 'ag_tom']), planning,
    chat('1.3.60', ['ag_tom', 'ag_mara'], { task: true }), // only one agent wrote there: it stays with its task
    chat('1.3.61', ['ag_tom', 'ag_mara'], { task: true, shared: true, archivedAt: 5 }),
    chat('old', ['ag_tom', 'ag_mara', 'ag_ben'], { archivedAt: 5 }), pairRoom, chat('ben-mara', ['ag_ben', 'ag_mara'], { settings: { direct: true } }),
  ]);
  assert.deepEqual(ids(split.rooms), ['1.3.58', 'planning', '1.3.59'], 'a feature\'s room is no pair, whoever is in it');
  assert.deepEqual(ids(split.pairs), ['tom-mara', 'ben-mara']);
  assert.deepEqual(ids(nestChats(split.rooms).map((node) => node.chat)), ids(split.rooms), 'every one of them is a row');
});

test('only my own chats and agent rooms in the list, including its archive and shared tasks', () => {
  const colleague = chat('theirs', ['per_anna', 'ag_tom']);
  const hidden = chat('hidden', ['human', 'ag_tom'], { settings: { hiddenFromList: true } });
  const departed = chat('left', ['per_anna', 'ag_tom'], { settings: { peopleChat: true } });
  departed.members[0].leftAt = 3;
  const mine = chat('both', ['human', 'per_anna', 'ag_tom']);
  const groupTask = chat('1.3.70', ['human', 'ag_mara', 'ag_tom'], { task: true, shared: true });
  assert.equal(sidebarChat(colleague, 'per_anna'), true);
  assert.equal(listSection(mine), 'main');
  assert.equal(listSection({ ...mine, archivedAt: 4 }), 'archived');
  assert.deepEqual([listSection(hidden), listSection({ ...hidden, archivedAt: 4 })], ['archived', 'archived'], 'my hidden chat is under Archived, not nowhere');
  for (const other of [colleague, departed, { ...hidden, members: colleague.members }, { ...mine, readOnly: true }, chat('nobody', [])]) {
    assert.equal(listSection(other), undefined);
    assert.equal(listSection({ ...other, archivedAt: 4 }), undefined);
  }
  assert.deepEqual(teamActivity([colleague, hidden, departed, mine, groupTask, { ...groupTask, members: colleague.members }]), { rooms: [], pairs: [] });
});

test('a chat of two agents placed under a shared chat stays under it; an unnamed chat whose third member left is a pair', () => {
  const planning = chat('planning', ['ag_tom', 'ag_mara', 'ag_ben']);
  const under = chat('beside', ['ag_tom', 'ag_mara'], { settings: { parentId: 'planning', direct: true } });
  const left = chat('left', ['ag_tom', 'ag_mara', 'ag_ben'], { titleNamed: false });
  left.members[2].leftAt = 5;
  const split = teamActivity([left, planning, under]);
  assert.deepEqual([ids(split.rooms), ids(split.pairs)], [['planning', 'beside'], ['left']]);
  assert.deepEqual(nestChats(split.rooms).map((node) => [node.chat.id, ids(node.children)]), [['planning', ['beside']]]);
});

test('a named planning group of two stays above direct messages, also after a departure', () => {
  const named = chat('planning', ['ag_tom', 'ag_mara']);
  const direct = chat('direct', ['ag_tom', 'ag_mara'], { settings: { direct: true } });
  direct.members[0].leftAt = 2;
  assert.deepEqual(teamActivity([direct, named]), { rooms: [named], pairs: [direct] });
});

test('a team of only two-agent chats shows them as the rows, without a second fold', () => {
  const split = teamActivity([chat('tom-mara', ['ag_tom', 'ag_mara'], { settings: { direct: true } }), chat('ben-mara', ['ag_ben', 'ag_mara'], { settings: { direct: true } })]);
  assert.deepEqual([ids(split.rooms), split.pairs], [['tom-mara', 'ben-mara'], []]);
  assert.deepEqual(teamActivity([chat('own', ['human', 'ag_tom'])]), { rooms: [], pairs: [] });
});

test('a shared room is named by its task: this window\'s copy, else the name the PC sent, else "Task"', (t) => {
  const room = chat('1.3.58', ['ag_tom', 'ag_mara'], { task: true, shared: true, title: '', displayTitle: 'Cut the launch video' });
  assert.equal(chatTitle(room), 'Cut the launch video');
  assert.equal(chatTitle({ ...room, displayTitle: undefined }), 'Task');
  t.after(() => dropTask('1.3.58'));
  putTask({
    id: '1.3.58', kind: 'todo', title: 'Cut and publish the launch video', notes: '', status: 'open', assigneeKind: 'agent', assigneeId: 'ag_tom', createdBy: 'human', priority: 0,
    sort: 0, rev: 2, createdAt: 1, updatedAt: 1, steps: [], progress: { done: 0, total: 0 }, conversationTitle: '', running: false,
  } as unknown as TaskView);
  assert.equal(chatTitle(room), 'Cut and publish the launch video', 'renamed since');
});

test('both manual folds survive visiting team rooms without a mounted list, until my own chat or another viewer', (t) => {
  const before = route.peek(), original = conversations.peek(), viewer = session.peek();
  const room = chat('room', ['ag_mara', 'ag_tom']);
  const direct = chat('pair', ['ag_mara', 'ag_tom'], { settings: { direct: true } });
  const mine = chat('mine', ['human', 'ag_mara']);
  route.value = { view: 'chats' };
  conversations.value = [room, direct];
  session.value = { kind: 'owner', secure: true, allowedMethods: [] };
  const stop = rememberLastChat();
  t.after(() => {
    stop();
    route.value = before;
    conversations.value = original;
    session.value = viewer;
    teamFolds.team.value = teamFolds.direct.value = false;
  });
  const expand = () => { teamFolds.team.value = teamFolds.direct.value = true; };
  const folds = () => [teamFolds.team.peek(), teamFolds.direct.peek()];
  expand();
  for (const id of [room.id, direct.id]) {
    route.value = { view: 'chat', id };
    route.value = { view: 'chats' };
    assert.deepEqual(folds(), [true, true]);
  }
  route.value = { view: 'chat', id: mine.id };
  assert.deepEqual(folds(), [true, true], 'wait for the actual row');
  conversations.value = [room, direct, mine];
  assert.deepEqual(folds(), [false, false], 'my chat arrived');
  expand();
  conversations.value = [room, direct, { ...mine, lastSeq: 2 }];
  assert.deepEqual(folds(), [true, true], 'a new preview is not a click');
  route.value = { view: 'chat', id: mine.id };
  assert.deepEqual(folds(), [false, false], 'entering the same chat again counts');
  route.value = { view: 'chats' };
  expand();
  session.value = null;
  assert.deepEqual(folds(), [false, false], 'the viewer left');
});

test('the window asks for the shared rooms and draws both parts', () => {
  assert.deepEqual(CHAT_LIST, { includeHidden: true, rooms: true });
  const list = readFileSync(new URL('../../../src/ui/chat/ChatList.tsx', import.meta.url), 'utf8');
  assert.match(list, /chats=\{team\.rooms\} pairs=\{team\.pairs\} activeId=\{shownConversationId\.value\}/, 'a room is open as its task\'s page, not as the chat route');
  assert.match(list, /<Folded label="Direct messages" [^>]*chats=\{pairs\}/);
});
