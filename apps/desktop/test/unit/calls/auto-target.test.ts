// The bubble's Auto call (CEO 15.12.2026, chat #83; runtime/calls/auto-target.ts): the spoken words pick the chat – an
// agent's 1:1 by name, a group by what it does, a running meeting – and are posted there as the person's quiet line.
// Owns: these assertions only. Never: a real model (the decision hub is a fake), a call or a phone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { autoCall, callTargets, namedTarget } from '../../../src/runtime/calls/auto-target.ts';

const chat = (id: string, title: string, agents: string[], extra: Partial<ConversationSummary> = {}) => ({
  id, title, displayTitle: title, unread: 0, openTasks: 0,
  members: [{ memberId: 'human', kind: 'human' }, ...agents.map((memberId) => ({ memberId, kind: 'agent' }))],
  ...extra,
}) as unknown as ConversationSummary;

const chats = [
  chat('c-paula', 'Paula', ['paula']),
  chat('c-dev', 'Programmers', ['otto', 'mia', 'lena']),
  chat('c-standup', 'Daily standup', ['paula', 'otto']),
  chat('c-old', 'Old', ['mia'], { archivedAt: 1 } as Partial<ConversationSummary>),
  chat('c-task', 'Task room', ['mia'], { task: true }),
  chat('c-empty', 'Just me', []),
];

function services(choose?: (options: string[], context: string) => string | undefined) {
  const sent: { conversationId: string; chatRef?: string; body: string; silent?: boolean; authorKind?: string }[] = [];
  const asked: string[][] = [];
  const s = {
    chats: { send: (input: { conversationId: string; body: string; silent?: boolean; authorKind?: string }) => { sent.push(input); return {}; } },
    decisions: {
      available: () => choose !== undefined,
      decide: async (request: { options: string[]; context: string }) => {
        asked.push(request.options);
        const choice = choose!(request.options, request.context);
        return { choice, reason: choice ? 'the matter fits' : undefined, none: !choice };
      },
    },
  };
  return { s: s as never, sent, asked };
}

test('5.1.22: the PC is removed while a model picks the chat: the words are posted nowhere', async () => {
  const here = new AbortController();
  const { s, sent, asked } = services((options) => { here.abort(); return options.find((option) => option.includes('Programmers')); });
  assert.equal(await autoCall(s, 'Ich möchte mit den Entwicklern reden', chats, new Set(), undefined, here.signal), undefined);
  assert.deepEqual([asked.length, sent], [1, []]);
});

test('Auto returns the picked reference for the phone, even for a room where nothing was posted', async () => {
  const { s, sent } = services((options) => options.find((option) => option.includes('Programmers')));
  const targets = [
    chat('1.2.3', 'Programmers', ['mila'], { chatRef: 'ref-group' }),
    chat('1.2.4', 'Blue room', [], { settings: { room: true }, chatRef: 'ref-room' } as Partial<ConversationSummary>),
  ];
  const group = await autoCall(s, 'Call the developers', targets, new Set());
  assert.deepEqual(group, { conversationId: '1.2.3', name: 'Programmers', chatRef: 'ref-group', why: 'the matter fits' });
  assert.equal(sent[0].chatRef, 'ref-group');
  const room = await autoCall(s, 'Join Blue room', targets, new Set());
  assert.equal(room?.chatRef, 'ref-room');
  assert.equal(sent.length, 1);
});

test('the candidates are the callable chats: no archive, no task room, no chat without an agent; a running call is a meeting', () => {
  const targets = callTargets(services().s, chats, new Set(['c-standup']));
  assert.deepEqual(targets.map((target) => target.id), ['c-paula', 'c-dev', 'c-standup']);
  assert.match(targets[0].label, /^1\. Paula \(1:1: /);
  assert.match(targets[1].label, /^2\. Programmers \(group: /);
  assert.match(targets[2].label, /^3\. Daily standup \(meeting running now: /);
});

test('a meeting room is a candidate without an agent in it; its name joins it and says nothing to the people there', async () => {
  const rooms = [...chats, chat('c-blue', 'Blue room', [], { settings: { room: true } } as Partial<ConversationSummary>)];
  const targets = callTargets(services().s, rooms, new Set());
  assert.equal(targets.at(-1)?.label, '4. Blue room (meeting room)');
  const { s, sent, asked } = services(() => { throw new Error('no model needed'); });
  const pick = await autoCall(s, 'Join meeting Blue Room', rooms, new Set());
  assert.equal(pick?.conversationId, 'c-blue');
  assert.equal(asked.length, 0);
  assert.deepEqual(sent, []);
});

test('a room named after a matter does not take the pick from the person called, unless the words go to a room', () => {
  const rooms = [...chats, chat('c-release', 'Release', [], { settings: { room: true } } as Partial<ConversationSummary>)];
  const targets = callTargets(services().s, rooms, new Set());
  assert.equal(namedTarget('Call Paula, how far is the release?', targets)?.id, 'c-paula');
  assert.equal(namedTarget('Release', targets)?.id, 'c-release');
  assert.equal(namedTarget('Join Release with Paula', targets), undefined);
  assert.equal(namedTarget('Meeting Release, Paula is there', targets), undefined);
});

test('agent words: "Call Paula" picks Paula\'s 1:1 by name, without asking a model, and the words go there quietly', async () => {
  const { s, sent, asked } = services(() => { throw new Error('no model needed'); });
  const pick = await autoCall(s, 'Call Paula, how far is the release?', chats, new Set());
  assert.deepEqual(pick, { conversationId: 'c-paula', name: 'Paula', why: '"Paula" was said.' });
  assert.equal(asked.length, 0);
  assert.deepEqual(sent, [{ conversationId: 'c-paula', body: 'Call Paula, how far is the release?', authorId: 'human', authorKind: 'human', silent: true, meta: { via: 'phone', heard: true } }]);
});

test('group words: "I want to talk to the programmers" – in another wording or language the router picks the group', async () => {
  const { s, sent, asked } = services((options) => options.find((option) => option.includes('Programmers')));
  const pick = await autoCall(s, 'Ich möchte mit den Entwicklern reden', chats, new Set());
  assert.equal(pick?.conversationId, 'c-dev');
  assert.equal(pick?.why, 'the matter fits');
  assert.equal(asked.length, 1);
  assert.equal(sent[0].conversationId, 'c-dev');
  assert.equal(sent[0].body, 'Ich möchte mit den Entwicklern reden');
  assert.equal(sent[0].silent, true);
});

test('meeting words: "into this meeting" goes to the chat with the running call', async () => {
  const { s, sent } = services((options, context) => context.includes('meeting') ? options.find((option) => option.includes('meeting running now')) : undefined);
  const pick = await autoCall(s, 'Put me into this meeting', chats, new Set(['c-standup']));
  assert.equal(pick?.conversationId, 'c-standup');
  assert.equal(sent[0].conversationId, 'c-standup');
});

test('no pick – the router answers none, or no model is there – posts nothing and leaves the head chat to the phone', async () => {
  const none = services(() => undefined);
  assert.equal(await autoCall(none.s, 'hmm, where was I', chats, new Set()), undefined);
  assert.equal(none.sent.length, 0);
  const off = services();
  assert.equal(await autoCall(off.s, 'talk to someone', chats, new Set()), undefined);
  assert.equal(off.sent.length, 0);
});

test('a name two chats share is no sure pick', () => {
  const targets = callTargets(services().s, [chat('a', 'Paula', ['paula']), chat('b', 'Paula', ['paula2'])], new Set());
  assert.equal(namedTarget('call Paula', targets), undefined);
  assert.equal(namedTarget('call Paulaner', callTargets(services().s, chats, new Set())), undefined, 'whole words only');
});

test('a meeting that is not there is asked for: nothing is posted, and the phone does not call its current chat', async () => {
  const room = (id: string) => chat(id, 'Company Room', [], { settings: { room: true } } as Partial<ConversationSummary>);
  const alike = [...chats, chat('person', 'Company Room', ['konrad'])];
  const quick = services((options) => options[0]);
  assert.equal((await autoCall(quick.s, 'Join Company Room', [...alike, room('a')], new Set()))?.conversationId, 'a');
  assert.deepEqual(quick.asked, [], 'its plain name needs no model');
  for (const list of [alike, [...alike, room('a'), room('b')]]) {
    await assert.rejects(autoCall(quick.s, 'Join Company Room', list, new Set()), /Choose the meeting/);
  }
  const router = services((options) => options.at(-1)); // the answer for a meeting that is not there stands behind the chats
  await assert.rejects(autoCall(router.s, 'Geh ins Daily', alike, new Set()), /Choose the meeting/);
  await assert.rejects(autoCall(services().s, 'Join the daily', alike, new Set()), /Choose the meeting/, 'no model there');
  await assert.rejects(autoCall(services().s, 'Gehe ins Company Room', [...alike, room('a')], new Set()), /Choose the meeting/, 'no model there, a room named');
  await assert.rejects(autoCall(services((options) => options[0]).s, 'Please join Konrad', chats, new Set()), /Choose the meeting/, 'a person is no meeting');
  const twins = services((options) => options.at(-2));
  await assert.rejects(autoCall(twins.s, 'Geh in den Company Room', [...alike, room('a'), room('b')], new Set()), /Choose the meeting/, 'two of one name');
  assert.deepEqual([...quick.sent, ...router.sent], []);
});
