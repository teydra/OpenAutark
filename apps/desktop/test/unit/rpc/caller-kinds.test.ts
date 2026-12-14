// Today's reach of people and connectors, pinned (Einfach-Runde 2, point 22: before one handler per method serves every
// kind of caller, what a person of the organisation, a CEO and an external agent may call must stay exactly as it was).
// A change here is a decision about who may do what – say it in the commit, never as a side effect of a merge. identity-sync
// P8 (30.11.2026): a person's phone reads a file in pieces (files.piece, the same files as files.read) and its interface over
// its link (phone.ui, phone.uiPiece – the device's own UI build) – no HTTP over a phone's channel any more.
// Calls rebuilt P2 (07.12.2026): a person of the organisation sees a live call's state and stops or resumes it there (calls.*,
// each also checks that the caller reads the call's chat).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { scopeDenial } from '../../../src/runtime/rpc/table.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';

/** A person of the organisation (member), on plain LAN http or a secure transport alike. */
const MEMBER = [
   'agents.activity', 'agents.list', 'browser.input', 'browser.navigate', 'browser.pull', 'browser.pullPart',
   'browser.takeover', 'calendar.add', 'calendar.addIcs', 'calendar.list', 'calendar.move', 'calendar.remove', 'calendar.removeSource', 'calendar.sources', 'calls.resume', 'calls.state', 'calls.stop', 'chats.create', 'chats.direct',
   'chats.get', 'chats.list', 'chats.markRead', 'chats.members', 'chats.search', 'chats.thread', 'chats.threadNews',
   'events.subscribe', 'events.unsubscribe', 'feed.pull', 'files.get', 'files.piece', 'files.read', 'files.upload', 'files.uploadChunk',
   'messages.delete', 'messages.edit', 'messages.list', 'messages.send', 'messages.stop', 'models.list', 'notes.get',
   'notes.meta', 'notes.save', 'people.list', 'phone.ui', 'phone.uiPiece', 'pointers.list', 'pointers.point', 'pwa.pushConfig', 'pwa.pushSubscribe',
   'pwa.pushUnsubscribe', 'session.info', 'settings.get', 'side.input', 'side.nav', 'side.pull', 'side.pullPart',
   'spaces.list', 'system.info', 'tabs.get', 'tasks.addLine', 'tasks.create', 'tasks.finish', 'tasks.get',
   'tasks.give', 'tasks.list', 'tasks.update', 'theme.get', 'todos.decline', 'todos.list', 'ui.state',
   'voice.transcribe',
];
/** A CEO beyond a member: the hire templates, agents, the organisation's people (F13). */
const CEO = [
   'agents.archive', 'agents.create', 'agents.instructions', 'agents.newPortrait', 'agents.restore', 'agents.templates', 'agents.update', 'agents.voiceSample', 'agents.voices',
   'people.audit', 'people.chats', 'people.remove', 'people.removeDevice', 'people.revoke', 'people.save',
];
/** An external agent (a connector token): its own chat only. */
const EXTERNAL = [
   'chats.get', 'events.subscribe', 'events.unsubscribe', 'files.upload', 'messages.list', 'messages.send',
];

const person = (role: 'member' | 'ceo', secure: boolean): ClientScope => ({ kind: 'person', personId: 'per_x', deviceId: 'd', tokenId: 't', role, secure });
const reach = (scope: ClientScope): string[] => {
  const table = createHandlerTable();
  return table.methods().filter((method) => scopeDenial(table.get(method)!.rule, scope) === undefined);
};

test('a person of the organisation reaches exactly the member methods, on any transport', () => {
  assert.deepEqual(reach(person('member', false)), MEMBER);
  assert.deepEqual(reach(person('member', true)), MEMBER);
});

// identity-sync P5 (30.11.2026): people.invite and people.closeInvite are gone – a person's device joins with a code through
// the one pairing flow (runtime/remote), so a CEO has no invite methods left, on any transport.
test('a CEO reaches the member methods and the CEO ones, on any transport', () => {
  assert.deepEqual(reach(person('ceo', false)), [...MEMBER, ...CEO].sort());
  assert.deepEqual(reach(person('ceo', true)), [...MEMBER, ...CEO].sort());
});

test('an external agent reaches exactly its connector methods', () => {
  assert.deepEqual(reach({ kind: 'external', memberId: 'ext:api:k:x', conversationId: 'ch_x', tokenId: 't' }), EXTERNAL);
});

test('one handler serves every kind of caller where the registration says so; a second handler for the same callers is refused', async () => {
  const table = createHandlerTable();
  assert.deepEqual(table.get('events.subscribe')!.rule, { external: true, person: 'member' }, 'one events.subscribe for the owner, phones, people and connectors');
  const { HandlerTable } = await import('../../../src/runtime/rpc/table.ts');
  const own = new HandlerTable();
  own.add('events.unsubscribe', { agent: 'open', person: 'member', external: true, params: { type: 'object' } }, () => ({ ok: true }));
  assert.throws(() => own.addPerson('events.unsubscribe', () => ({ ok: true })), /registered twice/);
  assert.throws(() => own.addExternal('events.unsubscribe', () => ({ ok: true })), /registered twice/);
});
