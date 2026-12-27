// Gap b2 G6: per meeting, which agents may join its outside link (optional).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closedBy, mayJoinOutside, meetingUrlOf } from '../../../src/runtime/calls/outside/rights.ts';

const LINK = 'https://meet.google.com/abc-defg-hij';

test('another meeting page is closed too, however its room is spelled', () => {
  const settings = { room: true as const, outsideLink: 'https://talk.example.org/BoardRoom', outsideAgents: ['a1'] };
  const chats = [{ id: 'm1', settings }];
  for (const url of ['https://talk.example.org/BoardRoom', 'https://talk.example.org/boardroom/', 'https://talk.example.org/BoardRoom#x', 'https://talk.example.org/BoardRoom?a=1', 'https://talk.example.org/Board%52oom', 'https://talk.example.org//BoardRoom']) {
    assert.equal(closedBy(chats, meetingUrlOf(url)!, 'a2')?.id, 'm1', url);
    assert.equal(closedBy(chats, meetingUrlOf(url)!, 'a1'), undefined, url);
  }
  assert.equal(closedBy(chats, meetingUrlOf('https://talk.example.org/Other')!, 'a2'), undefined);
  const byQuery = [{ id: 'm2', settings: { ...settings, outsideLink: 'https://talk.example.org/r?room=abc' } }];
  assert.equal(closedBy(byQuery, meetingUrlOf('https://talk.example.org/r?x=1&room=abc')!, 'a2')?.id, 'm2');
  assert.equal(closedBy(byQuery, meetingUrlOf('https://talk.example.org/r?room=def')!, 'a2'), undefined);
  assert.equal(closedBy(byQuery, meetingUrlOf('https://talk.example.org/r')!, 'a2')?.id, 'm2', 'a left-out part still closes');
  const byLang = [{ id: 'm3', settings: { ...settings, outsideLink: 'https://talk.example.org/BoardRoom?lang=en' } }];
  assert.equal(closedBy(byLang, meetingUrlOf('https://talk.example.org/BoardRoom?lang=de&utm_source=x')!, 'a2')?.id, 'm3', 'a language or tracking value is not another room');
});

test('no list lets every agent join; a list only those on it', () => {
  assert.equal(mayJoinOutside({}, 'a1'), true);
  assert.equal(mayJoinOutside({ outsideAgents: ['a1'] }, 'a1'), true);
  assert.equal(mayJoinOutside({ outsideAgents: ['a1'] }, 'a2'), false);
});

test('a meeting that keeps an agent out closes its link to it, written any way', () => {
  const chats = [{ id: 'm1', title: 'Weekly', settings: { room: true as const, outsideLink: LINK, outsideAgents: ['a1'] } }];
  assert.equal(closedBy(chats, meetingUrlOf('abc-defg-hij')!, 'a2')?.id, 'm1');
  assert.equal(closedBy(chats, meetingUrlOf(LINK)!, 'a1'), undefined);
  assert.equal(closedBy(chats, meetingUrlOf(`${LINK}/`)!, 'a2')?.id, 'm1', 'a trailing slash is the same meeting');
  assert.equal(closedBy(chats, meetingUrlOf('https://meet.google.com/xyz-abcd-efg')!, 'a2'), undefined, 'another meeting is not closed');
});
