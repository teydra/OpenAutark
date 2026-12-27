// 3.1.91 (owner 07.12.2026 21:13, Felix's CALLS-PAGE.md): the Calls page's list (src/ui/calls/calls-list-model.ts) – one
// entry per chat with its newest call, day sections newest first, a live call on top; groups are bars, 1:1s rows; the
// entry speaks the call item's own words; the 1:1s nobody called yet; the missed-calls badge counts from the seen time.
// Owns: these assertions. Never: renders (test/ui/calls-window.test.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RecentCall } from '../../../src/shared/model/call-live.ts';
import type { Member } from '../../../src/shared/model/chat.ts';
import { callSections, dayTitle, entryTrail, missedCount, notCalledYet, recordOf, variantOf, type ListChat, roomList } from '../../../src/ui/calls/calls-list-model.ts';
import { itemLine } from '../../../src/ui/chat/call/call-card-model.ts';
import { fakeRecent } from '../../../src/ui/calls/fake-live.ts';
import { dayMonth } from '../../../src/ui/lib/format.ts';

const NOW = new Date(2026, 11, 7, 21, 0).getTime(); // a Monday evening, local time (the sections are local days)
const HOUR = 3600_000;
const DAY = 24 * HOUR;

const member = (conversationId: string, memberId: string, leftAt?: number): Member => ({ conversationId, memberId, kind: memberId === 'human' ? 'human' : 'agent', role: 'member', readSeq: 0, joinedAt: 0, ...(leftAt ? { leftAt } : {}) } as Member);
const chat = (id: string, ids: string[], over: Partial<ListChat> = {}): ListChat => ({ id, members: ['human', ...ids].map((one) => member(id, one)), settings: {}, ...over } as ListChat);

const CHATS = new Map<string, ListChat>([
  ['g1', chat('g1', ['ava', 'ben'])], ['g2', chat('g2', ['ava', 'cleo'])], ['g3', chat('g3', ['ben', 'cleo', 'dan'])],
  ['d1', chat('d1', ['ava'])], ['d2', chat('d2', ['ben'])],
  ['d3', chat('d3', ['cleo'])], ['d4', chat('d4', ['dan'], { archivedAt: 1 })], ['t1', chat('t1', ['ava'], { task: true })],
  ['a1', { ...chat('a1', ['ava']), members: [member('a1', 'ava'), member('a1', 'ben')] } as ListChat], // two agents, no person
]);
const ended = (callId: string, conversationId: string, startedAt: number, length = 48_000, over: Partial<RecentCall> = {}): RecentCall =>
  ({ callId, conversationId, title: conversationId, startedAt, endedAt: startedAt + length, state: 'ended', agents: ['Ava'], ...over });
const CALLS: RecentCall[] = [
  ended('c1', 'g1', NOW - 2 * HOUR), ended('c2', 'g1', NOW - 30 * HOUR), ended('c3', 'g1', NOW - 3 * DAY),
  ended('c4', 'g2', NOW - 26 * HOUR), ended('c5', 'g3', NOW - 9 * DAY),
  { callId: 'c6', conversationId: 'd1', title: 'Ava', startedAt: NOW - HOUR, state: 'missed', agents: ['Ava'], ring: { until: NOW - HOUR + 45_000 } },
  ended('c7', 'd2', NOW - 27 * HOUR, 125_000),
];
const title = (id: string) => id;
const sections = (calls = CALLS, options: { seenAt?: number; query?: string } = {}) => callSections(calls, (id) => CHATS.get(id), NOW, { seenAt: options.seenAt ?? 0, query: options.query, title });

test('one entry per chat (its newest call, with how many), in day sections newest first; groups are bars, 1:1s rows', () => {
  const list = sections();
  assert.deepEqual(list.map((section) => section.title), ['Today', 'Yesterday', dayTitle(NOW - 9 * DAY, NOW)]);
  assert.deepEqual(list.map((section) => section.entries.map((entry) => entry.conversationId)), [['d1', 'g1'], ['g2', 'd2'], ['g3']]);
  const g1 = list[0].entries[1];
  assert.deepEqual([g1.variant, g1.count, g1.last.callId], ['bar', 3, 'c1'], 'the newest call stands for the chat');
  assert.deepEqual(list.flatMap((section) => section.entries).map((entry) => [entry.conversationId, entry.variant]), [['d1', 'row'], ['g1', 'bar'], ['g2', 'bar'], ['d2', 'row'], ['g3', 'bar']]);
  assert.equal(dayTitle(NOW - 9 * DAY, NOW), dayMonth(NOW - 9 * DAY), 'older than a week: the app\'s date ("28 Nov", in the machine\'s locale)');
  assert.equal(dayTitle(NOW - 3 * DAY, NOW), 'Friday', 'within the week: the weekday');
});

test('the entry speaks the call item\'s own words; the direction is the ring\'s; an older PC\'s state word stands', () => {
  const [today, yesterday] = sections();
  assert.equal(today.entries[1].line, itemLine({ startedAt: NOW - 2 * HOUR, endedAt: NOW - 2 * HOUR + 48_000 }, NOW));
  assert.match(today.entries[1].line, /^Call ended · \d{1,2}:\d{2}.* · 0:48$/);
  assert.match(today.entries[0].line, /^Missed call · /);
  assert.deepEqual([today.entries[0].incoming, today.entries[1].incoming], [true, false], 'an agent rang ↙; the person called ↗');
  assert.match(yesterday.entries[1].line, / · 2:05$/);
  // a PC on 0.3.35 sends no ring: its state word stands
  const old = { callId: 'o1', conversationId: 'd2', title: 'Ben', startedAt: NOW - HOUR, state: 'declined', agents: ['Ben'] } as RecentCall;
  assert.match(callSections([old], (id) => CHATS.get(id), NOW, { seenAt: 0, title })[0].entries[0].line, /^Declined call · /);
  assert.equal(recordOf({ ...old, state: 'missed' }).ring?.until, old.startedAt);
});

test('a running or ringing call heads Today, wherever its chat stood', () => {
  const running: RecentCall = { callId: 'c9', conversationId: 'g3', title: 'g3', startedAt: NOW - 5 * 60_000, state: 'running', agents: ['Ben'], devices: 'S23' };
  const [today] = sections([...CALLS, running]);
  assert.equal(today.entries[0].conversationId, 'g3');
  assert.equal(today.entries[0].state, 'running');
  assert.match(today.entries[0].line, /^On call · .* · 5:00$/);
  const ringing: RecentCall = { callId: 'c10', conversationId: 'd2', title: 'Ben', startedAt: NOW - 10_000, state: 'ringing', agents: ['Ben'], ring: { until: NOW + 35_000 } };
  assert.deepEqual(sections([...CALLS, ringing])[0].entries.map((entry) => [entry.conversationId, entry.state]).slice(0, 1), [['d2', 'ringing']]);
});

test('the search filters by the chat\'s name; a 1:1 or group nobody called yet is a row to call from', () => {
  assert.deepEqual(sections(CALLS, { query: 'G1' }).flatMap((section) => section.entries.map((entry) => entry.conversationId)), ['g1']);
  assert.deepEqual(sections(CALLS, { query: 'zzz' }), []);
  const rest = notCalledYet([...CHATS.values()], CALLS, { title: (one) => one.id });
  assert.deepEqual(rest.map((one) => one.id), ['d3'], 'not a called chat, an archived one, a task room or an agents\' chat');
  const more = [chat('g9', ['ava', 'ben']), chat('r9', ['ava'], { settings: { room: true } })];
  assert.deepEqual(notCalledYet(more, CALLS, { title: (one) => one.id }).map((one) => one.id), ['g9'], 'a group is called from here; a room is a meeting');
  assert.deepEqual(notCalledYet([...CHATS.values()], CALLS, { query: 'x', title: (one) => one.id }), []);
});

test('bar or row: a 1:1 with someone who left is still a row; a task room is a bar; a chat not held here goes by its agents', () => {
  assert.equal(variantOf({ ...chat('x', ['ava', 'ben']), members: [member('x', 'human'), member('x', 'ava'), member('x', 'ben', 5)] } as ListChat), 'row');
  assert.equal(variantOf(CHATS.get('t1')), 'bar');
  assert.equal(variantOf(undefined, ended('u', 'u', NOW, 1, { agents: ['Ava', 'Ben'] })), 'bar');
  assert.equal(variantOf(undefined, ended('u', 'u', NOW)), 'row');
});

test('missed calls: bold and counted for the tab until the page was shown here', () => {
  assert.equal(missedCount(CALLS, 0, NOW), 1);
  assert.equal(missedCount(CALLS, NOW - 30 * 60_000, NOW), 0, 'shown since');
  assert.equal(sections(CALLS, { seenAt: 0 })[0].entries[0].unseen, true);
  assert.equal(sections(CALLS, { seenAt: NOW })[0].entries[0].unseen, false);
  // a ring still ringing is no missed call yet; once its time is over it is
  const ringing: RecentCall = { callId: 'r', conversationId: 'd3', title: 'Cleo', startedAt: NOW - 10_000, state: 'ringing', agents: ['Cleo'], ring: { until: NOW + 35_000 } };
  assert.equal(missedCount([ringing], 0, NOW), 0);
  assert.equal(missedCount([ringing], 0, NOW + 40_000), 1);
});

test('the demo\'s calls spread over the chats the window test names', () => {
  const calls = fakeRecent('g1', NOW, { direct: 'd1', other: 'g2', itemId: 'msg_1' });
  const list = callSections(calls, (id) => CHATS.get(id), NOW, { seenAt: 0, title });
  assert.deepEqual(list.flatMap((section) => section.entries.map((entry) => [entry.conversationId, entry.count])), [['d1', 1], ['g1', 2], ['g2', 1]]);
  assert.equal(list[0].entries[1].last.itemId, 'msg_1');
});

test('Meetings: the rooms the person may come into – not groups, not agents-only or archived rooms', () => {
  const without = (id: string, ids: string[], over: Partial<ListChat> = {}): ListChat => ({ ...chat(id, ids, over), members: ids.map((one) => member(id, one)) });
  const list = [
    chat('ch_group', ['ag_alex', 'ag_sam']),
    chat('ch_mine', ['ag_alex', 'ag_sam'], { settings: { room: true } }),
    without('ch_theirs', ['ag_alex', 'ag_sam']),
    without('ch_room', ['ag_alex'], { settings: { room: true } }),
    chat('ch_company', [], { settings: { room: true, everyone: true } }),
    chat('ch_one', ['ag_alex']),
    chat('ch_gone', ['ag_alex', 'ag_sam'], { archivedAt: 1, settings: { room: true } }),
    { ...chat('ch_left', ['ag_alex', 'ag_sam']), members: [member('ch_left', 'human', 5), member('ch_left', 'ag_alex'), member('ch_left', 'ag_sam')] },
  ];
  assert.deepEqual(roomList(list, { query: '', title: (one) => one.id }).map((one) => one.id), ['ch_mine', 'ch_room', 'ch_company']);
  assert.deepEqual(roomList(list, { query: 'MINE', title: (one) => one.id }).map((one) => one.id), ['ch_mine']);
  const invited = chat('ch_invited', ['ag_alex'], { settings: { meeting: 'restricted' } });
  const uninvited = without('ch_uninvited', ['ag_alex'], { settings: { meeting: 'restricted' } });
  assert.deepEqual(roomList([invited, uninvited], { query: '', title: (one) => one.id }).map((one) => one.id), ['ch_invited'], 'an invite-only meeting is offered to the invited only');
  assert.deepEqual(notCalledYet([invited], [], { title: (one) => one.id }), [], 'and it is a meeting, not a group to call from');
});

test('one Join for a running meeting; its history returns after it ends', () => {
  const room = chat('room', ['ava'], { settings: { room: true } });
  const call: RecentCall = { callId: 'live', conversationId: room.id, title: 'Room', startedAt: NOW - HOUR, state: 'running', agents: [] };
  const list = (last: RecentCall, rooms: ListChat[]) => callSections([last], () => room, NOW, { title, seenAt: 0, rooms });
  assert.deepEqual(list(call, [room]), []);
  assert.equal(list(call, [])[0].entries[0].state, 'running', 'no card shown: keep the row');
  assert.equal(list({ ...call, endedAt: NOW, state: 'ended' }, [room])[0].entries[0].state, 'ended');
});

test('a running call while the page\'s PC does not answer: the row says Connection lost, and an ended one stays as it is (7.1.10)', () => {
  const run: RecentCall = { callId: 'r1', conversationId: 'd1', title: 'Ava', startedAt: NOW - 60_000, state: 'running', agents: ['Ava'] };
  const lines = (lost?: boolean) => callSections([run, CALLS[6]], (id) => CHATS.get(id), NOW, { seenAt: 0, title, lost: () => lost === true }).flatMap((section) => section.entries.map((entry) => entry.line));
  assert.match(lines()[0], /^On call · .+ · 1:00$/);
  assert.match(lines(true)[0], /^Connection lost · /);
  assert.equal(lines(true)[1], lines()[1]);
});

test('of two running calls only the one whose PC is gone says Connection lost, and an ended call is never asked about (2.1.217)', () => {
  const run = (callId: string, conversationId: string): RecentCall => ({ callId, conversationId, title: conversationId, startedAt: NOW - 60_000, state: 'running', agents: ['Ava'] });
  const asked: string[] = [];
  const entries = callSections([run('gone', 'd1'), run('on', 'd2'), CALLS[6]], (id) => CHATS.get(id), NOW, { seenAt: 0, title, lost: (callId) => { asked.push(callId); return callId === 'gone'; } }).flatMap((section) => section.entries);
  const of = (callId: string) => entries.find((entry) => entry.last.callId === callId)!;
  assert.deepEqual([of('gone').lost, of('on').lost], [true, false]);
  assert.match(of('gone').line, /^Connection lost · /);
  assert.match(of('on').line, /^On call · .+ · 1:00$/);
  assert.deepEqual(asked.sort(), ['gone', 'on']);
});

test('an entry\'s end: a running call nobody can join can be called again; while editing no tap there calls (7.1.10)', () => {
  const at = { rings: false, here: false, offered: false, editing: false, deletable: false };
  assert.equal(entryTrail('running', { ...at, here: true }), 'open', 'this device talks in it');
  assert.equal(entryTrail('running', { ...at, offered: true }), 'join');
  assert.equal(entryTrail('running', at), 'again', 'its PC is gone: only that PC writes the end, so the row says running until it is back');
  assert.equal(entryTrail('running', { ...at, editing: true }), 'none');
  assert.equal(entryTrail('running', { ...at, editing: true, offered: true }), 'join', 'Join stays while editing, as before');
  assert.equal(entryTrail('ringing', { ...at, rings: true }), 'accept');
  assert.equal(entryTrail('ended', at), 'again');
  assert.equal(entryTrail('ended', { ...at, editing: true, deletable: true }), 'delete');
});
