// Today's reach of people, pinned (Einfach-Runde 2, point 22: before one handler per method serves every
// kind of caller, what a person of the organisation and a CEO may call must stay exactly as it was).
// A change here is a decision about who may do what – say it in the commit, never as a side effect of a merge. identity-sync
// P8 (30.11.2026): a person's phone reads a file in pieces (files.piece, the same files as files.read) – no HTTP over a phone's channel any more.
// Calls rebuilt P2 (07.12.2026): a person of the organisation sees a live call's state and stops or resumes it there (calls.*,
// each also checks that the caller reads the call's chat).
// 2.1.118: a person reads and accepts the terms on their own phone, for themselves only (rpc/handlers/terms.ts).
// 23.12.2026: a person of the organisation sees the company's devices and removes any of them, a CEO's too (Stanislaus: "every user can
// it, they trust each other") – over a secure transport alone; until then the list was a CEO's and removing was the PC's own user's.
// 23.12.2026 (2.1.199): a member's phone may end itself: its "Delete from this phone" and "Remove me" reached no PC of a CEO, so
// it stayed in the company's list. Both name only the caller's own row and person (rpc/handlers/phone-use.ts ownPhoneOf).
// 24.12.2026 (16.1.9): a person's device follows the running work (agents.follow) – the runs agents.activity shows them, as changes.
// 27.12.2026: members and CEOs list upcoming meetings from chats they can read (rpc/handlers/chats.ts).
// 27.12.2026: members and CEOs set, move and clear the time of a meeting they started and still belong to, no other meeting's
// (meetings.reschedule; who is refused: calendar/meeting-time.test.ts).
// 28.12.2026: a CEO reads what agents bought (spend.list), over a secure transport alone; a member never does.
// 28.12.2026: the person who made an invite-only meeting opens it to the whole company after a review, over a secure transport
// alone, and not while it is in use (chats.roomVisibility; who is refused: rpc/handlers/chats-room-visibility.ts).
// 30.12.2026: a person asks what their own phone still needs for an agent to talk on its calls (appCalls.missing), as they read its switches.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { scopeDenial } from '../../../src/runtime/rpc/table.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';

/** A person of the organisation (member), on plain LAN http or a secure transport alike. */
const MEMBER = [
   'agents.activity', 'agents.follow', 'agents.list', 'appCalls.choose', 'appCalls.list', 'appCalls.missing', 'appCalls.set', 'browser.input', 'browser.navigate', 'browser.pull', 'browser.pullPart',
   'browser.takeover', 'calendar.add', 'calendar.addIcs', 'calendar.list', 'calendar.move', 'calendar.remove', 'calendar.removeSource', 'calendar.sources', 'calls.state', 'chats.create', 'chats.direct',
   'chats.get', 'chats.list', 'chats.look', 'chats.markRead', 'chats.members', 'chats.oldRemoved', 'chats.search', 'chats.thread', 'chats.threadNews',
   'events.subscribe', 'events.unsubscribe', 'feed.pull', 'files.get', 'files.piece', 'files.read', 'files.upload', 'files.uploadChunk',
   'meetings.reschedule', 'meetings.upcoming', 'messages.delete', 'messages.edit', 'messages.list', 'messages.send', 'messages.stop', 'models.list', 'notes.get',
   'notes.meta', 'notes.save', 'people.list', 'pointers.list', 'pointers.point', 'pwa.pushConfig', 'pwa.pushSubscribe',
   'pwa.pushUnsubscribe', 'session.info', 'settings.get', 'side.input', 'side.nav', 'side.pull', 'side.pullPart',
   'spaces.list', 'system.info', 'tabs.get', 'tasks.addLine', 'tasks.create', 'tasks.finish', 'tasks.get',
   'tasks.give', 'tasks.list', 'tasks.pause', 'tasks.update', 'terms.accept', 'terms.state', 'theme.get', 'todos.decline', 'todos.list', 'ui.state',
   'voice.transcribe',
];
/** A CEO beyond a member: the hire templates and agents (F13). */
const CEO = [
   'agents.archive', 'agents.create', 'agents.instructions', 'agents.newPortrait', 'agents.restore', 'agents.templates', 'agents.update', 'agents.voices',
];

/** Everyone of the company, on a secure transport alone: its devices, removing one (devices/remove.ts), the end of their own phone, and
 *  (24.12.2026) a way of its own for a phone on its tunnel, asked of a runtime on a phone. Whoever else asks gets an empty list
 *  (rpc/handlers/direct.ts), and the way gives the rights the tunnel gives. appCalls.report and .here (27.12.2026): the phone app
 *  says which calls its own person's phone shows; the handler takes a paired phone with its key alone (rpc/handlers/app-calls.ts).
 *  appCalls.list, .missing, .choose and .set are a person's own switches for calls, and only over a secure connection .act presses a button of their own phone's call.
 *  guests.waiting and .decide (30.12.2026): who asks to join a meeting, shown to and answered by the people asked (devices/guest-asks.ts).
 *  phone.ringToken (31.12.2026): an iPhone hands its own ring token to its PC (rpc/handlers/phone-use.ts takes the caller's device). */
const SECURE = ['appCalls.act', 'appCalls.here', 'appCalls.report', 'chats.roomVisibility', 'devices.list', 'devices.revoke', 'direct.open', 'guests.decide', 'guests.waiting', 'phone.forget', 'phone.leave', 'phone.pass', 'phone.ringToken'];

/** A CEO on a secure transport alone: changes to the organisation's people (rpc/handlers/people.ts) and the company's money (rpc/handlers/security.ts). */
const CEO_SECURE = ['people.remove', 'people.removeDevice', 'people.revoke', 'people.save', 'spend.list'];

const person = (role: 'member' | 'ceo', secure: boolean): ClientScope => ({ kind: 'person', personId: 'per_x', deviceId: 'd', tokenId: 't', role, secure });
const reach = (scope: ClientScope): string[] => {
  const table = createHandlerTable();
  return table.methods().filter((method) => scopeDenial(table.get(method)!.rule, scope) === undefined);
};

test('a person of the organisation reaches exactly the member methods on any transport, the company\'s devices, a way of their phone and its end only on a secure one', () => {
  assert.deepEqual(reach(person('member', false)), MEMBER);
  assert.deepEqual(reach(person('member', true)), [...MEMBER, ...SECURE].sort());
});

// identity-sync P5 (30.11.2026): people.invite and people.closeInvite are gone – a person's device joins with a code through
// the one pairing flow (runtime/remote), so a CEO has no invite methods left, on any transport.
test('a CEO reaches the member methods and the CEO ones on any transport, the company\'s devices, its people and money only on a secure one', () => {
  assert.deepEqual(reach(person('ceo', false)), [...MEMBER, ...CEO].sort());
  assert.deepEqual(reach(person('ceo', true)), [...MEMBER, ...CEO, ...SECURE, ...CEO_SECURE].sort());
});

test('one handler serves every kind of caller where the registration says so; a second handler for the same callers is refused', async () => {
  const table = createHandlerTable();
  assert.deepEqual(table.get('events.subscribe')!.rule, { person: 'member' }, 'one events.subscribe for the owner, phones and people');
  const { HandlerTable } = await import('../../../src/runtime/rpc/table.ts');
  const own = new HandlerTable();
  own.add('events.unsubscribe', { agent: 'open', person: 'member', params: { type: 'object' } }, () => ({ ok: true }));
  assert.throws(() => own.addPerson('events.unsubscribe', () => ({ ok: true })), /registered twice/);
});
