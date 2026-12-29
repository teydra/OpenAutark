// The People screen without a page (ui/shell/friends): which sentence a state calls for, what an answer of the app must
// look like before it is believed, and how a page of a chat joins what was read before.
// Owns: these cases. Never: the call (friend-call.test.ts), the screen itself (test/ui/friends-window.test.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FriendChat, FriendStop } from '../../../src/shared/model/friends.ts';
import * as say from '../../../src/ui/shell/friends/words.ts';
import { readFriendAnswer, readFriendCalled, readFriends } from '../../../src/ui/shell/friends/answers.ts';
import { joinPage } from '../../../src/ui/shell/friends/state.ts';

const mia = { id: 'person-mia', name: 'Mia' };

test('after wrong digits the tries are counted, and with none left the code is the way', () => {
  assert.match(say.wrongLine(2), /^That did not match\. .* 2 tries left\.$/);
  assert.match(say.wrongLine(1), /1 try left\.$/);
  assert.match(say.wrongLine(0), /Show them your code to scan/);
});

test('every reason a question ends for has a sentence, and none speaks of a device that wants in', () => {
  const stops: FriendStop[] = ['silent', 'late', 'wrong', 'declined', 'busy', 'own', 'ended'];
  const lines = stops.map((stop) => say.stopLine(stop, true));
  assert.equal(new Set(lines).size, stops.length);
  assert.equal(lines[0], 'Nothing answered. Ask them to open Autark and check the number.');
  assert.match(say.stopLine('wrong', true), /Scan their code instead/);
  assert.match(say.stopLine('wrong', false), /Show them your code to scan instead/);
  for (const line of [...lines, say.ASKING_TITLE, say.ASKING_LINE, say.ASKING_SAFE]) assert.doesNotMatch(line, /new device|let .* in|join/i);
});

test('who asks is somebody, until a copied link brings a name', () => {
  assert.equal(say.asksTitle(), 'Somebody wants to be your friend');
  assert.equal(say.asksTitle('Mia'), 'Mia wants to be your friend');
});

test('the hint in the menu: a request goes before unread lines, and quiet says nothing', () => {
  assert.equal(say.newsLine(null), undefined);
  assert.equal(say.newsLine({ is: 'in', friends: [mia] }), undefined);
  assert.equal(say.newsLine({ is: 'in', friends: [{ ...mia, unread: 2 }, { id: 'b', name: 'Ben', unread: 1 }] }), '3 new');
  assert.equal(say.newsLine({ is: 'in', friends: [{ ...mia, unread: 120 }] }), '99+ new');
  assert.equal(say.newsLine({ is: 'in', friends: [{ ...mia, unread: 2 }], asking: { until: 1 } }), 'Request');
});

test('the line under a name is one line and says whose it was', () => {
  assert.equal(say.lastLine(mia), 'No messages yet');
  assert.equal(say.lastLine({ ...mia, last: { at: 1, text: ' one\n\ntwo ' } }), 'one two');
  assert.equal(say.lastLine({ ...mia, last: { at: 1, text: 'one', mine: true } }), 'You: one');
});

test('the state of the friends: what has not its shape is left out, the rest stays', () => {
  const read = readFriends({
    is: 'in', number: '12345678', friends: [mia, { id: 'x' }, 'no', { ...mia, id: 'b', unread: -1, last: { at: 5, text: 'hi', mine: 1 } }],
    adding: { until: 9, digits: '12a4', stop: 'other' }, asking: { until: 'soon' }, added: { id: 'b' },
  });
  assert.deepEqual(read, { is: 'in', friends: [mia, { id: 'b', name: 'Mia', last: { at: 5, text: 'hi' } }], adding: { until: 9 } });
  assert.deepEqual(readFriends({ is: 'no' }), { is: 'no', friends: [] });
  for (const wrong of [undefined, null, [], 'in', {}, { is: 'maybe', friends: [] }]) assert.equal(readFriends(wrong), undefined);
});

test('the answers to a call of People: digits keep their zeros, a code must be a picture and a safe link', () => {
  const full = { is: 'in', number: '012345678', friends: [], adding: { until: 9, digits: '0042' }, asking: { until: 8, left: 0, tap: { id: 't', name: 'Mia' } } };
  assert.deepEqual(readFriendAnswer('myId.friends', full), full);
  assert.deepEqual(readFriendAnswer('myId.friendEnter', { no: 'wrong', left: 0 }), { no: 'wrong', left: 0 });
  assert.equal(readFriendAnswer('myId.friendEnter', { no: 'wrong' }), undefined);
  assert.equal(readFriendAnswer('myId.friendEnter', { ok: true }), undefined);
  const code = { url: 'https://example.org/f#a', qrDataUrl: 'data:image/png;base64,AA', until: 7 };
  assert.deepEqual(readFriendAnswer('myId.friendCode', code), code);
  assert.equal(readFriendAnswer('myId.friendCode', { ...code, url: 'javascript:1' }), undefined);
  assert.equal(readFriendAnswer('myId.friendCode', { ...code, qrDataUrl: 'https://example.org/a.png' }), undefined);
  assert.deepEqual(readFriendAnswer('myId.friendChat', { lines: [{ id: '1', at: 1, text: 'a', got: true }, { id: '2', text: 'b' }], more: 1 }), { lines: [{ id: '1', at: 1, text: 'a', got: true }] });
  assert.equal(readFriendAnswer('myId.friendSend', { id: '1', at: 1 }), undefined);
});

test('a signal of a call without its device, its call or a known step is none', () => {
  const ring = { ...mia, device: 'd', call: 'c', do: 'ring' };
  assert.deepEqual(readFriendCalled({ ...ring, why: 'other' }), ring);
  assert.equal(readFriendCalled({ ...ring, do: 'listen' }), undefined);
  assert.equal(readFriendCalled({ ...ring, device: '' }), undefined);
  assert.equal(readFriendCalled({ ...ring, call: undefined }), undefined);
});

test('a new page keeps the older lines it meets, and drops them over a gap', () => {
  const chat = (ids: string, more?: true): FriendChat => ({ lines: [...ids].map((id, at) => ({ id, at, text: id })), ...(more ? { more } : {}) });
  const ids = (read: FriendChat) => read.lines.map((line) => line.id).join('');
  const joined = joinPage(chat('abcd'), chat('cde', true));
  assert.equal(ids(joined), 'abcde');
  assert.ok(!joined.more, 'the oldest line was there already');
  assert.ok(joinPage(chat('abcd', true), chat('cde')).more);
  assert.equal(ids(joinPage(chat('abcd'), chat('xyz', true))), 'xyz');
  assert.equal(ids(joinPage(undefined, chat('ab'))), 'ab');
});
