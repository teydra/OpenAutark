// Gap b2 G6: per meeting, which agents may join its outside link (optional).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closedBy, mayJoinOutside, meetingUrlOf } from '../../../src/runtime/calls/outside/rights.ts';

const LINK = 'https://meet.google.com/abc-defg-hij';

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
