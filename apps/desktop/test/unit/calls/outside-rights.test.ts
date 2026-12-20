// Gap b2 G6: per meeting, which agents may join its outside link, and the time they join by themselves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closedBy, mayJoinOutside, meetingUrlOf } from '../../../src/runtime/calls/outside/rights.ts';
import { AUTO_JOIN_LATE_MS, ringDue, type AutoJoinChats } from '../../../src/runtime/calls/outside/auto-join.ts';
import type { ConversationSettings, Member } from '../../../src/shared/model/chat.ts';

const LINK = 'https://meet.google.com/abc-defg-hij';
const member = (memberId: string, kind: Member['kind'] = 'agent', leftAt?: number): Member => ({ conversationId: 'm1', memberId, kind, role: 'member', readSeq: 0, joinedAt: 0, ...(leftAt ? { leftAt } : {}) });

function fakeChats(settings: ConversationSettings, members: Member[]) {
  const chat = { id: 'm1', title: 'Weekly', settings: { ...settings } };
  const sent: Array<{ body: string; mentions: string[] }> = [];
  const chats: AutoJoinChats = {
    list: () => [chat],
    members: () => members,
    update: (_id, patch) => { Object.assign(chat.settings, patch.settings); for (const [k, v] of Object.entries(chat.settings)) if (v === undefined) delete (chat.settings as Record<string, unknown>)[k]; return chat; },
    send: (input) => { sent.push({ body: input.body, mentions: input.mentions }); return input; },
  };
  return { chat, chats, sent };
}

test('no list lets every agent join; a list only those on it', () => {
  assert.equal(mayJoinOutside({}, 'a1'), true);
  assert.equal(mayJoinOutside({ outsideAgents: ['a1'] }, 'a1'), true);
  assert.equal(mayJoinOutside({ outsideAgents: ['a1'] }, 'a2'), false);
});

test('a meeting that keeps an agent out closes its link to it, written any way', () => {
  const chats = [{ id: 'm1', title: 'Weekly', settings: { room: true as const, outsideLink: LINK, outsideAgents: ['a1'] } }];
  assert.equal(closedBy(chats, meetingUrlOf('abc-defg-hij')!, 'a2')?.id, 'm1');
  assert.equal(closedBy(chats, meetingUrlOf(LINK)!, 'a1'), undefined);
  assert.equal(closedBy(chats, meetingUrlOf('https://meet.google.com/xyz-abcd-efg')!, 'a2'), undefined, 'another meeting is not closed');
});

test('at the set time the allowed agents are woken to join, once', () => {
  const at = 1_000_000;
  const { chat, chats, sent } = fakeChats({ room: true, outsideLink: LINK, outsideAgents: ['a1', 'a3'], outsideAt: at }, [member('a1'), member('a2'), member('a3', 'agent', 5), member('human', 'human')]);
  assert.deepEqual(ringDue(chats, at - 1), [], 'not yet');
  assert.deepEqual(ringDue(chats, at + 10), ['m1']);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0]!.mentions, ['a1'], 'only the allowed agents still there');
  assert.match(sent[0]!.body, /Google Meet meeting now \(call\.outside join/);
  assert.equal(chat.settings.outsideAt, undefined, 'the time is cleared');
  assert.deepEqual(ringDue(chats, at + 20), [], 'it rings once');
});

test('a time missed by long (the PC was off) is cleared without a ring', () => {
  const { chat, chats, sent } = fakeChats({ room: true, outsideLink: LINK, outsideAt: 1000 }, [member('a1')]);
  assert.deepEqual(ringDue(chats, 1000 + AUTO_JOIN_LATE_MS + 1), []);
  assert.equal(sent.length, 0);
  assert.equal(chat.settings.outsideAt, undefined);
});
